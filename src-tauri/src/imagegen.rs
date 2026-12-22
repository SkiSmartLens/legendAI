//! Making pictures ("New Horizon Imagine"): an optional download, separate from the chat models.
//!
//! The model is Z-Image-Turbo (Tongyi-MAI, Alibaba; Apache 2.0), a 6B diffusion transformer
//! distilled to 8 steps, which reads the prompt with Qwen3-4B and paints with the FLUX VAE.
//! Three files, all pinned to a Hugging Face revision and checked with SHA-256 after download.
//! Pictures are made by stable-diffusion.cpp's command-line tool, bundled as the `sd-cli`
//! sidecar (built by scripts/build_engine.py --engine image). Each picture is one run of the
//! tool, so nothing stays in memory once the picture is done.
//!
//! Chosen from published results only (the owner asked for no test runs; never run by Claude):
//! Artificial Analysis text-to-image arena (open weights, Dec 2026): Z-Image Turbo Elo 935, above
//! FLUX.2 [klein] 4B (836) and FLUX.1 [schnell] (743); the open models ranked higher are 20B-class,
//! need 30 GB+ of memory, or have non-commercial licences (FLUX 3 Image Klein: FLUX Kommunity
//! License). Z-Image report (arXiv 2511.22699): Alibaba AI Arena Elo 1025, best open-source model
//! there; GenEval 0.82 (FLUX.1 dev 0.66); DPG-Bench 84.86 (FLUX.1 dev 83.84); CVTG-2K word
//! accuracy 0.8585 (FLUX.1 dev 0.4965).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

pub struct ImageFile {
    /// Short id; download progress events use "imagine-<role>".
    pub role: &'static str,
    pub file: &'static str,
    pub url: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

// Sizes and SHA-256 from Hugging Face's file listing (LFS metadata) at the pinned revisions, Dec 2026.
pub const FILES: &[ImageFile] = &[
    // The picture model: leejet's GGUF of Z-Image-Turbo (Apache 2.0), Q4_K (4-bit k-quant).
    // Q4_K over Q4_0: published CPU timings with stable-diffusion.cpp had Q4_0 slower despite its size.
    ImageFile {
        role: "dit",
        file: "imagine-z-image-turbo-q4_k.gguf",
        url: "https://huggingface.co/leejet/Z-Image-Turbo-GGUF/resolve/c61c0e422dc8b541b7548cf33a4ef8302b0f8085/z_image_turbo-Q4_K.gguf",
        size: 3_864_250_304,
        sha256: "14b375ab4f226bc5378f68f37e899ef3c2242b8541e61e2bc1aff40976086fbd",
    },
    // The prompt reader: Qwen3-4B-Instruct-2507 (Apache 2.0), Unsloth's Q4_K_M GGUF, the text
    // encoder stable-diffusion.cpp's Z-Image guide uses.
    ImageFile {
        role: "te",
        file: "imagine-qwen3-4b-instruct-2507-q4_k_m.gguf",
        url: "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
        size: 2_497_281_120,
        sha256: "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597",
    },
    // The FLUX.1 VAE (Apache 2.0, from FLUX.1 [schnell]) as shipped with Z-Image-Turbo by Comfy-Org.
    ImageFile {
        role: "vae",
        file: "imagine-flux-ae.safetensors",
        url: "https://huggingface.co/Comfy-Org/z_image_turbo/resolve/6fc90a3b1b653e935a0d175e260736de25b84df5/split_files/vae/ae.safetensors",
        size: 335_304_388,
        sha256: "afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38",
    },
];

pub const ID: &str = "imagine";
pub const NAME: &str = "New Horizon Imagine";
pub const BASE: &str = "Z-Image-Turbo (Alibaba Tongyi)";
pub const PARAMS: &str = "6B";
pub const DETAIL: &str = "Makes pictures from your words · 4-bit · not a chat model";
pub const MIN_RAM_GB: u64 = 8;
/// Memory while making a picture. Published: stable-diffusion.cpp with this Q4_K file and a
/// Q4 Qwen3-4B on a CPU used 7.1 GB at 512x512 and ~7.3 GB at 1024x576 (ai-suka.pages.dev,
/// 2026-04). With --mmap and --max-ram (below) it can keep less of it in memory at once.
pub const USES_GB: f32 = 7.3;
/// Uncompressed: the same three parts at 16 bits (Comfy-Org's BF16 files: 12,309,866,400 bytes
/// for the 6.15B picture model, 8,044,982,048 for Qwen3-4B, plus the 0.34 GB VAE = 20.69 GB) plus
/// the same working memory (USES_GB minus the 6.70 GB download).
pub const FULL_GB: f32 = 21.3;
/// Z-Image-Turbo is distilled to 8 steps (the model card's 9 scheduler steps = 8 model passes).
pub const STEPS: u32 = 8;

pub fn total_size() -> u64 {
    FILES.iter().map(|f| f.size).sum()
}

fn path<R: Runtime>(app: &AppHandle<R>, f: &ImageFile) -> Result<PathBuf, String> {
    Ok(crate::models::models_dir(app)?.join(f.file))
}

pub fn installed<R: Runtime>(app: &AppHandle<R>) -> bool {
    FILES.iter().all(|f| path(app, f).map(|p| p.exists()).unwrap_or(false))
}

/// Where finished pictures are kept (app data, so they still show when an old chat is opened).
fn pictures_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("pictures");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// A picture's file name as the page knows it: only names the app made are accepted.
fn picture_file<R: Runtime>(app: &AppHandle<R>, name: &str) -> Result<PathBuf, String> {
    let ok = name.starts_with("nh-")
        && name.ends_with(".png")
        && name.len() < 80
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    if !ok {
        return Err("Unknown picture.".into());
    }
    let p = pictures_dir(app)?.join(name);
    if !p.exists() {
        return Err("This picture is no longer on this computer.".into());
    }
    Ok(p)
}

/// The picture being made now (one at a time), from the moment it's asked for: while its files are checked
/// (no engine yet) and while the engine runs. Each run has its own id and Stop flag, so a run that ends late
/// (Stop, then a new picture straight away) can't take the next run's engine out of here.
struct Run {
    id: u64,
    child: Option<CommandChild>,
    stopped: bool,
}
static RUNNING: Mutex<Option<Run>> = Mutex::new(None);
static NEXT_RUN: AtomicU64 = AtomicU64::new(1);

/// This run's place in RUNNING, given up when the run ends however it ends.
struct Claim(u64);
impl Claim {
    fn stopped(&self) -> bool {
        RUNNING.lock().unwrap().as_ref().is_some_and(|r| r.id == self.0 && r.stopped)
    }
}
impl Drop for Claim {
    fn drop(&mut self) {
        let mut g = RUNNING.lock().unwrap();
        if g.as_ref().is_some_and(|r| r.id == self.0) {
            *g = None;
        }
    }
}

/// Stops a picture in progress (Stop button, or the app closing), also while its files are being checked.
pub fn stop() {
    if let Some(r) = RUNNING.lock().unwrap().as_mut() {
        r.stopped = true;
        if let Some(child) = r.child.take() {
            let _ = child.kill();
        }
    }
}

/// Default picture size: 1024x1024 with the Apple Silicon GPU; 512x512 on a PC's processor,
/// where each step takes far longer (published CPU timings: about 1-2 minutes per step at
/// 512x512 on a low-power laptop processor, roughly twice that at 1024x576).
pub fn default_size() -> u32 {
    if cfg!(target_os = "macos") {
        1024
    } else {
        512
    }
}

fn clamp_size(v: Option<u32>) -> u32 {
    let v = v.unwrap_or_else(default_size).clamp(256, 1536);
    v - v % 64
}

/// How much memory (GiB) the engine may keep model weights in: what is free now, minus room for
/// the rest of the computer. The rest is read from the files again when needed (--mmap).
fn ram_budget_gib() -> u64 {
    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    let free = sys.available_memory() as f64 / 1_073_741_824.0;
    ((free - 1.5).floor() as i64).clamp(2, 24) as u64
}

pub enum Progress {
    /// Reading the model files: done/total.
    Loading(u32, u32),
    /// Making the picture: step/steps.
    Step(u32, u32),
}

/// Reads one line of stable-diffusion.cpp's progress output, e.g.
/// `  |=====>        | 3/8 - 12.34s/it - ETA 01:02` (sampling) or `| 40/120 - 512.00MB/s` (loading).
pub fn parse_progress(segment: &str) -> Option<Progress> {
    // Drop terminal escape codes (ESC [ ... letter).
    let mut text = String::with_capacity(segment.len());
    let mut chars = segment.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for d in chars.by_ref() {
                    if d.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        text.push(c);
    }
    let bar_end = text.rfind('|')?;
    let rest = text[bar_end + 1..].trim_start();
    let (count, after) = rest.split_once(" - ")?;
    let (a, b) = count.trim().split_once('/')?;
    let (a, b) = (a.trim().parse::<u32>().ok()?, b.trim().parse::<u32>().ok()?);
    if b == 0 {
        return None;
    }
    if after.contains("s/it") || after.contains("it/s") || after.contains("first step") {
        Some(Progress::Step(a, b))
    } else if after.contains("B/s") {
        Some(Progress::Loading(a, b))
    } else {
        None
    }
}

/// A friendlier message for the engine's last lines when it failed.
fn failure_message(log: &[String], code: Option<i32>) -> String {
    let all = log.join("\n").to_lowercase();
    if all.contains("out of memory") || all.contains("failed to allocate") || all.contains("bad_alloc") {
        return "There wasn't enough free memory to make the picture. Close other apps and try again.".into();
    }
    if all.contains("failed to load") || all.contains("no such file") || (all.contains("invalid") && all.contains("gguf")) {
        return "The picture model couldn't be loaded. Remove New Horizon Imagine and download it again.".into();
    }
    format!("The picture engine stopped (exit code {}). The computer may not have enough memory.", code.map(|c| c.to_string()).unwrap_or_else(|| "?".into()))
}

/// What the model picker shows: the same fields as a chat model's card.
#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
pub fn image_model_info(app: AppHandle) -> Value {
    let files: Vec<Value> = FILES
        .iter()
        .map(|f| {
            let p = path(&app, f).ok();
            json!({
                "role": f.role,
                "size": f.size,
                "installed": p.as_ref().is_some_and(|p| p.exists()),
                "partial": p.map(|p| crate::models::partial_bytes(&p, f.size)).unwrap_or(0),
            })
        })
        .collect();
    let partial: u64 = files.iter().map(|f| if f["installed"].as_bool() == Some(true) { 0 } else { f["partial"].as_u64().unwrap_or(0) }).sum();
    json!({
        "id": ID,
        "name": NAME,
        "base": BASE,
        "params": PARAMS,
        "detail": DETAIL,
        "size": total_size(),
        "min_ram_gb": MIN_RAM_GB,
        "uses_gb": USES_GB,
        "full_gb": FULL_GB,
        "installed": installed(&app),
        "partial": partial,
        "files": files,
        "busy": RUNNING.lock().unwrap().is_some(),
        "steps": STEPS,
        "size_px": default_size(),
    })
}

/// Downloads whatever is missing, one file after another (progress as "download-progress" events
/// with ids "imagine-dit", "imagine-te", "imagine-vae"; cancel with cancel_download id "imagine").
#[tauri::command]
pub async fn image_model_download(app: AppHandle, state: State<'_, crate::AppState>) -> Result<(), String> {
    let cancel = Arc::new(AtomicBool::new(false));
    state.downloads.lock().unwrap().insert(ID.to_string(), cancel.clone());
    let result = download_all(&app, cancel).await;
    state.downloads.lock().unwrap().remove(ID);
    if result.is_ok() {
        let _ = app.emit("download-progress", json!({ "id": ID, "received": total_size(), "total": total_size(), "stage": "done" }));
    }
    result
}

async fn download_all(app: &AppHandle, cancel: Arc<AtomicBool>) -> Result<(), String> {
    for f in FILES {
        let dest = path(app, f)?;
        if dest.exists() {
            continue;
        }
        let event_id = format!("{ID}-{}", f.role);
        let joined = crate::models::fetch_checked(app, &event_id, f.url, &dest, f.size, f.sha256, cancel.clone()).await?;
        crate::fsretry::rename_download(&joined, &dest).await.map_err(|e| e.to_string())?;
        crate::verify::remember(&dest, f.sha256); // checked while joining

        let _ = app.emit("download-progress", json!({ "id": event_id, "received": f.size, "total": f.size, "stage": "done" }));
    }
    Ok(())
}

/// Checks the three files before a picture is made (verify.rs).
fn check_files<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    for f in FILES {
        crate::verify::ensure(&path(app, f)?, f.size, f.sha256, NAME)?;
    }
    Ok(())
}

/// Deletes the picture model's files (and unfinished downloads). Pictures already made stay.
#[tauri::command]
pub fn image_model_delete(app: AppHandle) -> Result<(), String> {
    if RUNNING.lock().unwrap().is_some() {
        return Err("Wait until the picture is finished, or press Stop.".into());
    }
    for f in FILES {
        let p = path(&app, f)?;
        crate::models::remove_partial(&p, f.size);
        let _ = std::fs::remove_file(p.with_extension("gguf.joining"));
        if p.exists() {
            std::fs::remove_file(&p).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn data_url(bytes: &[u8]) -> String {
    format!("data:image/png;base64,{}", data_encoding::BASE64.encode(bytes))
}

/// Makes one picture. Progress goes out as "image-progress" events
/// {stage: "loading" | "steps" | "finishing", step, steps}. Returns {file, data, seed, width, height}.
#[tauri::command]
pub async fn image_generate(
    app: AppHandle,
    prompt: String,
    width: Option<u32>,
    height: Option<u32>,
    seed: Option<i64>,
) -> Result<Value, String> {
    if !installed(&app) {
        return Err("New Horizon Imagine isn't downloaded yet.".into());
    }
    let prompt: String = prompt.trim().chars().take(2000).collect();
    if prompt.is_empty() {
        return Err("Describe the picture you want.".into());
    }
    // The picture engine is built for AVX2 on PCs (cpu.rs): say so instead of crashing.
    if !crate::cpu::avx2() {
        return Err(format!("New Horizon Imagine {}.", crate::cpu::BITNET_NEEDS_AVX2));
    }
    let claim = {
        let mut running = RUNNING.lock().unwrap();
        if running.is_some() {
            return Err("A picture is already being made.".into());
        }
        let id = NEXT_RUN.fetch_add(1, Ordering::Relaxed);
        *running = Some(Run { id, child: None, stopped: false });
        Claim(id)
    };
    // n-verify: every part must match its pinned size and SHA-256 before it is loaded (hashed the first
    // time, then remembered); a damaged part is deleted so it can be downloaded again. Stop works here too.
    {
        let a = app.clone();
        tauri::async_runtime::spawn_blocking(move || check_files(&a)).await.map_err(|e| e.to_string())??;
    }
    if claim.stopped() {
        return Err("Stopped.".into());
    }
    let (w, h) = (clamp_size(width), clamp_size(height));
    let seed = seed.unwrap_or_else(|| {
        let mut b = [0u8; 4];
        let _ = getrandom::getrandom(&mut b);
        i64::from(u32::from_le_bytes(b) >> 1)
    });
    let out_name = format!(
        "nh-{}-{seed}.png",
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
    );
    let out = pictures_dir(&app)?.join(&out_name);
    let p = |role: &str| -> Result<String, String> {
        let f = FILES.iter().find(|f| f.role == role).expect("known role");
        Ok(path(&app, f)?.to_string_lossy().into_owned())
    };
    let args: Vec<String> = vec![
        "--diffusion-model".into(),
        p("dit")?,
        "--llm".into(),
        p("te")?,
        "--vae".into(),
        p("vae")?,
        "-p".into(),
        prompt,
        // Distilled model: no guidance, 8 steps (Z-Image-Turbo model card and sd.cpp's guide).
        "--cfg-scale".into(),
        "1.0".into(),
        "--steps".into(),
        STEPS.to_string(),
        "-W".into(),
        w.to_string(),
        "-H".into(),
        h.to_string(),
        "-s".into(),
        seed.to_string(),
        "-o".into(),
        out.to_string_lossy().into_owned(),
        // Read the files through the page cache and keep at most this much in memory, so it
        // also works next to a running chat model on an 8 GB computer.
        "--mmap".into(),
        "--max-ram".into(),
        ram_budget_gib().to_string(),
    ];

    let mut rx = {
        let mut running = RUNNING.lock().unwrap();
        let Some(run) = running.as_mut().filter(|r| r.id == claim.0) else { return Err("Stopped.".into()) };
        if run.stopped {
            return Err("Stopped.".into());
        }
        // Windows user folders with non-English letters (C:\Users\José): see winpath.rs.
        let plan = crate::winpath::for_engine(args)?;
        let mut command = app
            .shell()
            .sidecar("sd-cli")
            .map_err(|e| format!("The picture engine is missing: {e}"))?
            .args(plan.args)
            .set_raw_out(true); // progress lines end in \r, not \n
        if let Some(dir) = &plan.cwd {
            command = command.current_dir(dir);
        }
        let (rx, child) = command
            .spawn()
            .map_err(|e| format!("The picture engine failed to start: {e}"))?;
        run.child = Some(child);
        rx
    };

    let _ = app.emit("image-progress", json!({ "stage": "loading", "step": 0, "steps": STEPS }));
    let mut log: Vec<String> = Vec::new();
    let mut pending = String::new();
    let mut code = None;
    let mut last_step = 0;
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) | CommandEvent::Stderr(bytes) => {
                pending.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(i) = pending.find(['\r', '\n']) {
                    let segment: String = pending.drain(..=i).collect();
                    let segment = segment.trim_end();
                    if segment.is_empty() {
                        continue;
                    }
                    match parse_progress(segment) {
                        Some(Progress::Step(s, n)) if s != last_step || s == 0 => {
                            last_step = s;
                            let stage = if s >= n { "finishing" } else { "steps" };
                            let _ = app.emit("image-progress", json!({ "stage": stage, "step": s, "steps": n }));
                        }
                        Some(Progress::Loading(a, b)) => {
                            let _ = app.emit("image-progress", json!({ "stage": "loading", "step": 0, "steps": STEPS, "loaded": a, "total": b }));
                        }
                        _ => {
                            log.push(segment.to_string());
                            if log.len() > 60 {
                                log.remove(0);
                            }
                        }
                    }
                }
            }
            CommandEvent::Terminated(status) => {
                code = status.code;
                break;
            }
            CommandEvent::Error(e) => log.push(e),
            _ => {}
        }
    }
    let stopped = claim.stopped();
    drop(claim); // the next picture can start now
    if stopped {
        let _ = std::fs::remove_file(&out);
        return Err("Stopped.".into());
    }
    if code != Some(0) || !out.exists() {
        let _ = std::fs::remove_file(&out);
        return Err(failure_message(&log, code));
    }
    let bytes = tokio::fs::read(&out).await.map_err(|e| e.to_string())?;
    prune(&app);
    Ok(json!({ "file": out_name, "data": data_url(&bytes), "seed": seed, "width": w, "height": h }))
}

/// Keeps the newest 300 pictures (about 0.3-1.5 MB each).
fn prune<R: Runtime>(app: &AppHandle<R>) {
    let Ok(dir) = pictures_dir(app) else { return };
    let Ok(entries) = std::fs::read_dir(&dir) else { return };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("nh-"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    if files.len() <= 300 {
        return;
    }
    files.sort();
    for (_, p) in files.iter().take(files.len() - 300) {
        let _ = std::fs::remove_file(p);
    }
}

/// Stops the picture being made.
#[tauri::command]
pub fn image_cancel() {
    stop();
}

/// A picture made earlier, for showing it full size again.
#[tauri::command]
pub fn image_read(app: AppHandle, file: String) -> Result<String, String> {
    let p = picture_file(&app, &file)?;
    std::fs::read(p).map(|b| data_url(&b)).map_err(|e| e.to_string())
}

/// Saves a picture where the person chooses (a Save dialog). Returns false if they cancelled.
#[tauri::command]
pub async fn image_save(app: AppHandle, file: String, name: Option<String>) -> Result<bool, String> {
    let src = picture_file(&app, &file)?;
    let base: String = name
        .unwrap_or_else(|| "New Horizon picture".into())
        .chars()
        .map(|c| if r#"/\:*?"<>|"#.contains(c) || c.is_control() { ' ' } else { c })
        .take(60)
        .collect();
    let base = base.trim();
    let suggested = format!("{}.png", if base.is_empty() { "New Horizon picture" } else { base });
    let picked = app.dialog().file().set_file_name(&suggested).add_filter("PNG picture", &["png"]).blocking_save_file();
    let Some(dest) = picked else { return Ok(false) };
    let dest = dest.into_path().map_err(|e| e.to_string())?;
    copy_to(&src, &dest)?;
    Ok(true)
}

fn copy_to(src: &Path, dest: &Path) -> Result<(), String> {
    std::fs::copy(src, dest).map(|_| ()).map_err(|e| format!("Couldn't save the picture: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_pinned_and_checked() {
        for f in FILES {
            assert!(f.url.starts_with("https://huggingface.co/"));
            assert!(f.url.contains("/resolve/"), "pinned revision: {}", f.url);
            let rev = f.url.split("/resolve/").nth(1).unwrap().split('/').next().unwrap();
            assert_eq!(rev.len(), 40, "full commit hash in {}", f.url);
            assert_eq!(f.sha256.len(), 64);
            assert!(f.sha256.chars().all(|c| c.is_ascii_hexdigit()));
            assert!(f.file.starts_with("imagine-"));
            // Its own file names: never the same as a chat model's.
            assert!(crate::models::CATALOG.iter().all(|m| m.file != f.file));
        }
        // 6.70 GB in all; the picker's numbers stay honest.
        assert_eq!(total_size(), 6_696_835_812);
        assert!(FULL_GB > USES_GB && USES_GB > total_size() as f32 / 1e9);
    }

    #[test]
    fn reads_progress_lines() {
        let step = "  |==============>                   | 3/8 - 12.34s/it - ETA 01:02\u{1b}[K";
        assert!(matches!(parse_progress(step), Some(Progress::Step(3, 8))));
        assert!(matches!(parse_progress("  |>          | 0/8 - first step"), Some(Progress::Step(0, 8))));
        assert!(matches!(parse_progress("  |=====| 8/8 - 1.50it/s"), Some(Progress::Step(8, 8))));
        assert!(matches!(parse_progress("  |###>   | 40/120 - 512.00MB/s"), Some(Progress::Loading(40, 120))));
        assert!(parse_progress("[INFO ] stable-diffusion.cpp:312  - Using flash attention --- x").is_none());
        assert!(parse_progress("generate_image 512x512 | done").is_none());
    }

    #[test]
    fn sizes_and_names() {
        assert_eq!(clamp_size(Some(100)), 256);
        assert_eq!(clamp_size(Some(5000)), 1536);
        assert_eq!(clamp_size(Some(700)), 640);
        assert!(clamp_size(None) == 512 || clamp_size(None) == 1024);
        let fail = failure_message(&["ggml: failed to allocate buffer".into()], Some(1));
        assert!(fail.contains("memory"));
    }
}
