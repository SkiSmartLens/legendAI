//! The model catalog and download-on-demand for the bigger models.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Engine {
    /// microsoft/BitNet build, for 1.58-bit models.
    Bitnet,
    /// upstream llama.cpp build, for regular GGUF models.
    Gguf,
}

pub struct ModelSpec {
    pub id: &'static str,
    pub name: &'static str,
    /// The real model behind the tier, shown in gray under its name (e.g. "Gemma 4").
    pub base: &'static str,
    /// Its parameter count as people write it (e.g. "12B").
    pub params: &'static str,
    pub detail: &'static str,
    pub engine: Engine,
    pub file: &'static str,
    /// None = shipped inside the installer.
    pub url: Option<&'static str>,
    pub size: u64,
    pub sha256: &'static str,
    pub context: u32,
    pub tools: bool,
    /// Memory the computer should have in total.
    pub min_ram_gb: u64,
    /// Memory the model itself uses while running (measured on a test PC).
    pub uses_gb: f32,
    /// Memory the same model would need uncompressed: every weight at 16 bits (2 bytes per
    /// parameter, counted from the GGUF file's tensors by scripts/gguf_info.py) plus the same
    /// working memory as the compressed model. Shown struck through next to `uses_gb`.
    pub full_gb: f32,
}

pub const CATALOG: &[ModelSpec] = &[
    ModelSpec {
        id: "legend",
        name: "New Horizon",
        base: "Microsoft BitNet b1.58",
        params: "2.4B",
        detail: "1.58-bit · fast and light",
        engine: Engine::Bitnet,
        file: "ggml-model-i2_s.gguf",
        url: None,
        size: 1_187_801_280,
        sha256: "4221b252fdd5fd25e15847adfeb5ee88886506ba50b8a34548374492884c2162",
        context: 4096,
        tools: false,
        min_ram_gb: 4,
        uses_gb: 1.5,
        full_gb: FULL_LEGEND,
    },
    ModelSpec {
        id: "plus",
        name: "New Horizon Plus",
        base: "Falcon3 Instruct",
        params: "10B",
        detail: "1.58-bit · smarter, still light",
        engine: Engine::Bitnet,
        file: "falcon3-10b-instruct-1.58bit-i2_s.gguf",
        url: Some("https://huggingface.co/tiiuae/Falcon3-10B-Instruct-1.58bit-GGUF/resolve/main/ggml-model-i2_s.gguf"),
        size: 3_991_393_696,
        sha256: "e37945ee82693a6541b5fa5484f0e24787c04a9ce95e6e377f68a6b15f139c1f",
        context: 4096,
        tools: false,
        min_ram_gb: 8,
        uses_gb: 4.7,
        full_gb: FULL_PLUS,
    },
    ModelSpec {
        id: "pro",
        name: "New Horizon Pro",
        base: "Ternary Bonsai 2 (Qwen3.5)",
        params: "9B",
        detail: "1.58-bit ternary · smarter, thinks before answering, works with files, tools and pictures",
        engine: Engine::Gguf,
        file: "ternary-bonsai-2-9b-q2_0.gguf",
        // PrismML's ternary conversion of Qwen3.5-9B, Apache 2.0 (replaced the 4-bit Gemma 4 12B in
        // 0.5.4: about as smart on published benchmarks, a third of the download). Q2_0 is the file
        // stock llama.cpp b11556+ runs; PQ2_0/PTQ1_0 need PrismML's fork.
        url: Some(PRO_URL),
        size: 2_556_640_128,
        sha256: "1f884aa56aacd2bbbb2e4b7abaead2b1102b74a9c75a23fc33dab916813a384d",
        context: 16384,
        tools: true,
        min_ram_gb: 8,
        uses_gb: PRO_USES_GB,
        full_gb: FULL_PRO,
    },
    ModelSpec {
        id: "ultra",
        name: "New Horizon Ultra",
        base: "Ternary Bonsai 2.5 (Qwen3.8)",
        params: "27B",
        detail: "1.58-bit ternary · smartest, thinks before answering, works with files, tools and pictures",
        engine: Engine::Gguf,
        file: "ternary-bonsai-2.5-27b-q2_0.gguf",
        // PrismML's ternary conversion of Qwen3.8-27B, Apache 2.0. Q2_0 (group 64) is the upstream
        // llama.cpp packing; it needs llama.cpp b11556+ for the Hadamard-rotated weights (we pin
        // v1.1.1 = b12977). The PQ2_0/PTQ1_0 files need PrismML's fork and would not load.
        url: Some(ULTRA_URL),
        size: ULTRA_SIZE,
        sha256: ULTRA_SHA256,
        context: 16384,
        tools: true,
        min_ram_gb: 16,
        uses_gb: ULTRA_USES_GB,
        full_gb: FULL_ULTRA,
    },
];

// Pinned to the repo revision whose file facts we read (Hugging Face, Dec 2026).
const PRO_URL: &str = "https://huggingface.co/prism-ml/Ternary-Bonsai-2-9B-gguf/resolve/5b2abb02362efbed46bbe204014b02837778b2c2/Ternary-Bonsai-2-9B-Q2_0.gguf";
// Estimate: 2.56 GB file + 8-bit conversation memory for 16K tokens + working buffers.
const PRO_USES_GB: f32 = 3.6;
/// Model files the app no longer offers; deleted from the models folder to give the space back.
const RETIRED_FILES: &[&str] = &["gemma-4-12B-it-qat-UD-Q4_K_XL.gguf"];

// Pinned to the repo revision we tested (PrismML has renamed files in earlier repos).
const ULTRA_URL: &str = "https://huggingface.co/prism-ml/Ternary-Bonsai-2.5-27B-GGUF/resolve/28a7093cc25bc151cc2b284c5570f12ce343fdcf/Ternary-Bonsai-2.5-27B-Q2_0.gguf";
const ULTRA_SIZE: u64 = 7_673_194_848;
const ULTRA_SHA256: &str = "84496171ca79d4d33fb45612a2afd8303ec494baf916281023b7dc9cb3b3b9fa";
// Estimate: 7.67 GB file + 8-bit conversation memory for 16K tokens + working buffers.
const ULTRA_USES_GB: f32 = 9.0;

// Uncompressed memory (see `full_gb`): parameters x 2 bytes + the compressed model's working
// memory (uses_gb minus its file size). Parameter counts from scripts/gguf_info.py, Dec 2026:
// BitNet 2,412,820,480 · Falcon3 10,305,653,760 · Bonsai 2.5 26,895,998,464 (Bonsai 2 9B: ~8.95B,
// from PrismML's model card; the 4-bit Gemma 4 12B it replaced had 11,907,350,576).
const FULL_LEGEND: f32 = 5.1; // 4.83 GB of weights + 0.31
const FULL_PLUS: f32 = 21.3; // 20.61 + 0.71
const FULL_PRO: f32 = 18.9; // 8.95B language-model parameters = 17.9 GB + (PRO_USES_GB - 2.56)
const FULL_ULTRA: f32 = 55.1; // 53.79 + (ULTRA_USES_GB - 7.67)

pub fn spec(id: &str) -> Option<&'static ModelSpec> {
    CATALOG.iter().find(|m| m.id == id)
}

pub fn models_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Where the model file lives (bundled models in the app, downloads in app data).
pub fn model_path<R: Runtime>(app: &AppHandle<R>, m: &ModelSpec) -> Result<PathBuf, String> {
    if m.url.is_none() {
        app.path()
            .resolve(format!("resources/models/{}", m.file), BaseDirectory::Resource)
            .map_err(|e| e.to_string())
    } else {
        Ok(models_dir(app)?.join(m.file))
    }
}

pub fn installed<R: Runtime>(app: &AppHandle<R>, m: &ModelSpec) -> bool {
    model_path(app, m).map(|p| p.exists()).unwrap_or(false)
}

pub fn total_ram_gb() -> u64 {
    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    // Round to the nearest GB so a "16 GB" machine (15.6 usable) counts as 16.
    (sys.total_memory() as f64 / 1_073_741_824.0).round() as u64
}

/// The strongest model that runs comfortably on this computer: it needs no more memory than the
/// computer has (`min_ram_gb`), uses at most 60% of it while running (`uses_gb`, leaving room for
/// the system and other apps), and, if it still has to be downloaded, fits on the drive with 2 GB to
/// spare. The catalog is ordered weakest to strongest. With unknown memory it plays safe.
pub fn recommended(ram_gb: u64, free_bytes: u64, installed: impl Fn(&ModelSpec) -> bool) -> &'static str {
    CATALOG
        .iter()
        .filter(|m| {
            let memory = ram_gb >= m.min_ram_gb && f64::from(m.uses_gb) <= ram_gb as f64 * 0.6;
            let disk = installed(m) || m.size + 2_000_000_000 <= free_bytes;
            memory && disk
        })
        .last()
        .map(|m| m.id)
        .unwrap_or("legend")
}

#[derive(Serialize)]
pub struct ModelInfo {
    id: &'static str,
    name: &'static str,
    base: &'static str,
    params: &'static str,
    detail: &'static str,
    size: u64,
    installed: bool,
    downloadable: bool,
    tools: bool,
    min_ram_gb: u64,
    uses_gb: f32,
    full_gb: f32,
    /// Bytes already downloaded of an unfinished download.
    partial: u64,
}

/// Deletes retired model files (and their unfinished download pieces) from the models folder.
fn remove_retired<R: Runtime>(app: &AppHandle<R>) {
    let Ok(dir) = models_dir(app) else { return };
    let Ok(entries) = std::fs::read_dir(&dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if RETIRED_FILES.iter().any(|f| name.starts_with(f)) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

pub fn list<R: Runtime>(app: &AppHandle<R>) -> Vec<ModelInfo> {
    remove_retired(app);
    CATALOG
        .iter()
        .map(|m| ModelInfo {
            id: m.id,
            name: m.name,
            base: m.base,
            params: m.params,
            detail: m.detail,
            size: m.size,
            installed: installed(app, m),
            downloadable: m.url.is_some(),
            tools: m.tools,
            min_ram_gb: m.min_ram_gb,
            uses_gb: m.uses_gb,
            full_gb: m.full_gb,
            partial: model_path(app, m).map(|p| partial_bytes(&p, m.size)).unwrap_or(0),
        })
        .collect()
}

#[derive(Clone, Serialize)]
struct Progress {
    id: String,
    received: u64,
    total: u64,
    stage: &'static str, // "downloading" | "checking" | "done" | "error"
    message: Option<String>,
}

/// Downloads are split into 64 MB pieces fetched by 8 connections at once. Small pieces
/// mean one slow connection (Hugging Face sometimes slows a single stream) can't hold up
/// the end of the download, and a paused download resumes piece by piece.
const PIECE: u64 = 64 * 1024 * 1024;
const WORKERS: u64 = 8;

fn piece_count(size: u64) -> u64 {
    size.div_ceil(PIECE)
}

fn piece_path(dest: &std::path::Path, i: u64) -> PathBuf {
    dest.with_extension(format!("gguf.p{i}"))
}

/// Bytes already downloaded for a model (for showing "Resume").
pub fn partial_bytes(dest: &std::path::Path, size: u64) -> u64 {
    (0..piece_count(size)).map(|i| std::fs::metadata(piece_path(dest, i)).map(|m| m.len()).unwrap_or(0)).sum()
}

/// Removes unfinished download pieces (also the older .part files of v0.2 and v0.3).
pub fn remove_partial(dest: &std::path::Path, size: u64) {
    for i in 0..piece_count(size) {
        let _ = std::fs::remove_file(piece_path(dest, i));
    }
    let _ = std::fs::remove_file(dest.with_extension("gguf.part"));
    for i in 0..8 {
        let _ = std::fs::remove_file(dest.with_extension(format!("gguf.part{i}")));
    }
}

async fn fetch_segment(
    client: reqwest::Client,
    url: &'static str,
    path: PathBuf,
    start: u64,
    end: u64, // inclusive
    received: Arc<AtomicU64>,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    let want = end - start + 1;
    let mut have = tokio::fs::metadata(&path).await.map(|m| m.len()).unwrap_or(0);
    if have > want {
        let _ = tokio::fs::remove_file(&path).await;
        received.fetch_sub(have, Ordering::Relaxed);
        have = 0;
    }
    let mut attempts = 0;
    while have < want {
        if cancel.load(Ordering::Relaxed) {
            return Err("Download paused".into());
        }
        let res = client
            .get(url)
            .header("Range", format!("bytes={}-{}", start + have, end))
            .send()
            .await;
        let res = match res {
            Ok(r) if r.status() == reqwest::StatusCode::PARTIAL_CONTENT => r,
            Ok(r) => return Err(format!("Download failed (HTTP {})", r.status())),
            Err(e) => {
                attempts += 1;
                if attempts > 5 {
                    return Err(format!("Could not connect: {e}"));
                }
                tokio::time::sleep(std::time::Duration::from_secs(2 * attempts)).await;
                continue;
            }
        };
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .await
            .map_err(|e| e.to_string())?;
        let mut stream = res.bytes_stream();
        let mut broke = false;
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::Relaxed) {
                file.flush().await.ok();
                return Err("Download paused".into());
            }
            match chunk {
                Ok(chunk) => {
                    file.write_all(&chunk).await.map_err(|e| e.to_string())?;
                    have += chunk.len() as u64;
                    received.fetch_add(chunk.len() as u64, Ordering::Relaxed);
                }
                Err(_) => {
                    broke = true; // connection dropped: reconnect and continue from here
                    break;
                }
            }
        }
        file.flush().await.map_err(|e| e.to_string())?;
        if broke {
            attempts += 1;
            if attempts > 5 {
                return Err("The connection kept dropping. Press Resume to continue.".into());
            }
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        }
    }
    Ok(())
}

/// Download a model over several connections at once, with resume, then join the
/// pieces while checking the SHA-256.
pub async fn download<R: Runtime>(app: AppHandle<R>, id: String, cancel: Arc<AtomicBool>) -> Result<(), String> {
    let m = spec(&id).ok_or("Unknown model")?;
    let url = m.url.ok_or("This model is already part of the app")?;
    let dest = models_dir(&app)?.join(m.file);
    let joined = fetch_checked(&app, &id, url, &dest, m.size, m.sha256, cancel).await?;
    let emit = |received: u64, stage: &'static str, message: Option<String>| {
        let _ = app.emit("download-progress", Progress { id: id.clone(), received, total: m.size, stage, message });
    };
    // Apple Silicon: rearrange the weights for the Mac engine (see armpack.rs) before the file
    // gets its final name, so a half-done rearrangement is never used.
    if crate::armpack::needed(m) {
        let j = joined.clone();
        let res = tauri::async_runtime::spawn_blocking(move || crate::armpack::repack_file(&j)).await.map_err(|e| e.to_string());
        if let Err(e) = res.and_then(|r| r) {
            let _ = tokio::fs::remove_file(&joined).await;
            emit(0, "error", Some(e.clone()));
            return Err(e);
        }
    }
    tokio::fs::rename(&joined, &dest).await.map_err(|e| e.to_string())?;
    if crate::armpack::needed(m) {
        let _ = tokio::fs::write(crate::armpack::marker(&dest), b"arm64 I2_S layout\n").await;
    }
    emit(m.size, "done", None);
    Ok(())
}

/// Downloads `url` in pieces (8 connections, resume), joins them while checking the SHA-256 and
/// returns the joined file (`<dest>.joining`), which the caller moves to `dest`. Progress goes out
/// as "download-progress" events under `event_id`.
pub async fn fetch_checked<R: Runtime>(
    app: &AppHandle<R>,
    event_id: &str,
    url: &'static str,
    dest: &std::path::Path,
    size: u64,
    sha256: &str,
    cancel: Arc<AtomicBool>,
) -> Result<PathBuf, String> {
    let dest = dest.to_path_buf();
    // Pieces from older versions used a different layout: start those over.
    let _ = tokio::fs::remove_file(dest.with_extension("gguf.part")).await;
    for i in 0..8 {
        let _ = tokio::fs::remove_file(dest.with_extension(format!("gguf.part{i}"))).await;
    }
    let id = event_id.to_string();
    let emit = |received: u64, stage: &'static str, message: Option<String>| {
        let _ = app.emit("download-progress", Progress { id: id.clone(), received, total: size, stage, message });
    };

    let received = Arc::new(AtomicU64::new(partial_bytes(&dest, size)));
    let client = reqwest::Client::builder()
        .user_agent(concat!("LegendAI/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let pieces = piece_count(size);
    let next = Arc::new(AtomicU64::new(0));
    let mut tasks = Vec::new();
    for _ in 0..WORKERS.min(pieces) {
        let (client, dest, received, cancel, next) = (client.clone(), dest.clone(), received.clone(), cancel.clone(), next.clone());
        tasks.push(tokio::spawn(async move {
            loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                if i >= pieces || cancel.load(Ordering::Relaxed) {
                    return Ok::<(), String>(());
                }
                let start = i * PIECE;
                let end = ((i + 1) * PIECE).min(size) - 1;
                fetch_segment(client.clone(), url, piece_path(&dest, i), start, end, received.clone(), cancel.clone()).await?;
            }
        }));
    }
    // Report progress twice a second while the pieces download.
    let done = Arc::new(AtomicBool::new(false));
    {
        let (app, id, received, done) = (app.clone(), id.clone(), received.clone(), done.clone());
        tokio::spawn(async move {
            while !done.load(Ordering::Relaxed) {
                let _ = app.emit(
                    "download-progress",
                    Progress { id: id.clone(), received: received.load(Ordering::Relaxed), total: size, stage: "downloading", message: None },
                );
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            }
        });
    }
    let mut first_err = None;
    for t in tasks {
        if let Err(e) = t.await.map_err(|e| e.to_string()).and_then(|r| r) {
            cancel.store(true, Ordering::Relaxed); // stop the other pieces too
            first_err.get_or_insert(e);
        }
    }
    done.store(true, Ordering::Relaxed);
    if let Some(e) = first_err {
        emit(received.load(Ordering::Relaxed), "error", Some(e.clone()));
        return Err(e);
    }

    // Join the pieces into the final file, hashing as we go.
    emit(size, "checking", None);
    let joined = dest.with_extension("gguf.joining");
    let mut out = tokio::fs::File::create(&joined).await.map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    for i in 0..pieces {
        let p = piece_path(&dest, i);
        let Ok(mut f) = tokio::fs::File::open(&p).await else {
            return Err("A piece of the download is missing. Press Download to continue.".into());
        };
        loop {
            let n = f.read(&mut buf).await.map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
            out.write_all(&buf[..n]).await.map_err(|e| e.to_string())?;
        }
    }
    out.flush().await.map_err(|e| e.to_string())?;
    drop(out);
    for i in 0..pieces {
        let _ = tokio::fs::remove_file(piece_path(&dest, i)).await;
    }
    if hex::encode(h.finalize()) != sha256 {
        let _ = tokio::fs::remove_file(&joined).await;
        let msg = "The download was damaged. Please download it again.".to_string();
        emit(0, "error", Some(msg.clone()));
        return Err(msg);
    }
    Ok(joined)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recommends_the_strongest_model_that_fits() {
        let none = |_: &ModelSpec| false;
        let all = |_: &ModelSpec| true;
        let big_disk = 500_000_000_000;
        assert_eq!(recommended(0, big_disk, none), "legend"); // memory unknown
        assert_eq!(recommended(4, big_disk, none), "legend");
        assert_eq!(recommended(6, big_disk, none), "legend");
        assert_eq!(recommended(8, big_disk, none), "pro");
        assert_eq!(recommended(12, big_disk, none), "pro");
        assert_eq!(recommended(16, big_disk, none), "ultra");
        assert_eq!(recommended(32, big_disk, none), "ultra");
        // Not enough free space for Ultra: the next one that fits.
        assert_eq!(recommended(16, 5_000_000_000, none), "pro");
        assert_eq!(recommended(16, 1_000_000_000, none), "legend");
        // Already downloaded models need no space.
        assert_eq!(recommended(16, 0, all), "ultra");
    }

    /// Real download of New Horizon Plus (4 GB). Runs only when LEGEND_DOWNLOAD_TEST is set.
    /// Pauses part-way, resumes, and checks the SHA-256.
    #[test]
    fn download_with_pause_and_resume() {
        if std::env::var("LEGEND_DOWNLOAD_TEST").is_err() {
            return;
        }
        let id = std::env::var("LEGEND_DOWNLOAD_TEST").unwrap();
        let id = if id == "1" { "plus".to_string() } else { id };
        let app = tauri::test::mock_app();
        let handle = app.handle().clone();
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let started = std::time::Instant::now();
        rt.block_on(async {
            let cancel = Arc::new(AtomicBool::new(false));
            let c2 = cancel.clone();
            tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(10)).await;
                c2.store(true, Ordering::Relaxed);
            });
            let first = download(handle.clone(), id.clone(), cancel).await;
            assert_eq!(first.unwrap_err(), "Download paused");
            let dest = models_dir(&handle).unwrap().join(spec(&id).unwrap().file);
            let partial = partial_bytes(&dest, spec(&id).unwrap().size);
            println!("paused at {partial} bytes after 10 s, resuming");
            assert!(partial > 0);
            download(handle.clone(), id.clone(), Arc::new(AtomicBool::new(false))).await.unwrap();
        });
        let m = spec(&id).unwrap();
        assert!(installed(&handle, m));
        let secs = started.elapsed().as_secs_f64();
        println!("installed {} in {secs:.0} s ({:.0} MB/s)", m.file, m.size as f64 / secs / 1e6);
        std::fs::remove_file(model_path(&handle, m).unwrap()).unwrap();
    }
}
