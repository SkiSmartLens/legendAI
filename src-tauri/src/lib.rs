//! New Horizon desktop shell.
//!
//! - Starts the right local engine for the chosen model as a hidden sidecar on a
//!   free 127.0.0.1 port (BitNet engine for New Horizon, llama.cpp for New Horizon Pro).
//! - Downloads bigger models on demand, with resume and checksum.
//! - Gives the UI workspace tools (files, search, commands) inside a folder the
//!   user picked, plus local MCP servers (plugins).
//! - Stops everything when the app closes, and cleans up after a crash.

mod agent;
mod autobackup;
mod gpu;
mod crashlog;
mod api;
mod armpack;
mod browser;
mod extension;
mod imagegen;
mod licence;
mod chrome;
mod codedocs;
mod codeindex;
mod coder;
mod cpu;
mod docs;
mod enginekey;
mod folders;
mod idle;
mod movemac;
mod fsretry;
mod mcp;
mod runtimes;
mod builtin;
mod catalog;
mod models;
mod hfimport;
mod lora;
mod preview;
mod quit;
mod sampling;
mod tabsbridge;
mod secrets;
mod db;
mod permissions;
mod providers;
mod share;
mod starters;
mod store;
mod speed;
mod terminal;
mod tools;
mod updates;
mod voice;
mod vision;
mod verify;
mod websearch;
mod winpath;

use std::collections::HashMap;
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

#[derive(Default)]
struct AppState {
    model: Mutex<Option<String>>,
    port: Mutex<Option<u16>>,
    error: Mutex<Option<String>>,
    child: Mutex<Option<CommandChild>>,
    workspace: Mutex<Option<PathBuf>>,
    downloads: Mutex<HashMap<String, Arc<AtomicBool>>>,
    mcp: Arc<Mutex<HashMap<String, mcp::Server>>>,
    /// The engine's last output lines, shown when something goes wrong.
    log: Arc<Mutex<std::collections::VecDeque<String>>>,
    /// Set if the llama.cpp engine refused the compressed (8-bit) conversation memory; it then
    /// runs with the normal 16-bit memory for the rest of the session.
    plain_kv: AtomicBool,
    /// Set if the engine refused 4-bit conversation memory (Ultra, Coder): 8-bit from then on.
    kv8: AtomicBool,
    /// Set if the engine couldn't use the MoE cache (`moe_args`): Qwen 4 runs without it from then on.
    no_moe_cache: AtomicBool,
}

// ---------------- helpers ----------------

fn data_file(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join(name))
}

fn config_file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(name))
}

fn saved_model(app: &AppHandle) -> String {
    data_file(app, "settings.json")
        .and_then(|p| store::read_file(&p))
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v["model"].as_str().map(String::from))
        .unwrap_or_else(|| "legend".into())
}

/// Shown until the first model is downloaded (the window replaces it with its own download screen).
fn needs_model_text() -> String {
    let size = models::spec(cpu::starter()).map(|m| m.size as f64 / 1e9).unwrap_or(1.2);
    format!("New Horizon needs to download its AI once ({size:.1} GB). After that it works offline.")
}

/// The model to start: the one picked last, else the starter model, else any model that is here.
/// None on a new install, before the starter model is downloaded.
/// Models this processor can't run (BitNet without AVX2, cpu.rs) are passed over while another is here.
fn first_model(app: &AppHandle) -> Option<String> {
    let runs = |m: &models::ModelSpec| m.engine != models::Engine::Bitnet || cpu::avx2();
    let here = |id: &str| models::spec(id).map(|m| models::installed(app, m) && runs(m)).unwrap_or(false);
    let saved = saved_model(app);
    if here(&saved) {
        return Some(saved);
    }
    if here(cpu::starter()) {
        return Some(cpu::starter().into());
    }
    let all = models::all();
    all.iter()
        .copied()
        .find(|m| models::installed(app, m) && runs(m))
        .or_else(|| all.iter().copied().find(|m| models::installed(app, m)))
        .map(|m| m.id.to_string())
}

fn save_model(app: &AppHandle, id: &str) {
    if let Some(p) = data_file(app, "settings.json") {
        let _ = store::write_file(&p, json!({ "model": id }).to_string().as_bytes(), false);
    }
}

/// Kill an engine left running by a crash of a previous session.
fn kill_stale_engine(app: &AppHandle) {
    let Some(pid_file) = data_file(app, "engine.pid") else { return };
    let Some(pid) = std::fs::read_to_string(&pid_file).ok().and_then(|s| s.trim().parse::<usize>().ok()) else {
        return;
    };
    // Look up only that process (listing every process on the computer is slow on some machines).
    let pid = sysinfo::Pid::from(pid);
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
    if let Some(p) = sys.process(pid) {
        let name = p.name().to_string_lossy().to_lowercase();
        if name.contains("bitnet-server") || name.contains("gguf-server") {
            p.kill();
        }
    }
    let _ = std::fs::remove_file(pid_file);
}

fn free_port() -> std::io::Result<u16> {
    Ok(TcpListener::bind("127.0.0.1:0")?.local_addr()?.port())
}

/// Threads for the engine: (writing the answer, reading the question). llama.cpp runs best with one
/// thread per physical core: on a 4-core/8-thread laptop, 7 threads fight over 4 cores and answers get
/// slower. On Apple Silicon only the performance cores count, because the fast cores would wait for the
/// slow efficiency cores at every step. Writing is limited by memory speed, so more than 8 threads gains
/// nothing; reading the question is pure arithmetic and may use up to 16.
fn thread_count() -> (usize, usize) {
    let logical = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
    engine_threads(performance_cores(), logical)
}

/// Pure part of `thread_count` (unit tested). `cores`: physical (or performance) cores if known.
fn engine_threads(cores: Option<usize>, logical: usize) -> (usize, usize) {
    let n = match cores {
        // Without hyperthreading every core is busy with the AI: leave one for the app and the system.
        Some(c) if c >= logical && c > 2 => c - 1,
        Some(c) if c > 0 => c,
        // Unknown: as before 0.5.5, all but one logical processor.
        _ => logical.saturating_sub(1),
    };
    (n.clamp(1, 8), n.clamp(1, 16))
}

/// Physical cores; on a Mac the performance cores only (`hw.perflevel0.physicalcpu`).
fn performance_cores() -> Option<usize> {
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("/usr/sbin/sysctl").args(["-n", "hw.perflevel0.physicalcpu"]).output();
        if let Some(n) = out.ok().and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<usize>().ok()) {
            if n > 0 {
                return Some(n);
            }
        }
    }
    sysinfo::System::new().physical_core_count()
}

/// Memory settings for the llama.cpp engine (Pro, Ultra, Titan, Coder):
/// - `--cache-ram`: llama-server keeps earlier conversations in RAM so switching back is quick, up to
///   8 GB by default. Capped by the computer's memory: 512 MB on 8 GB, 1 GB on 16 GB, 2 GB from 32 GB.
///
/// Letting go of the model when nobody asks anything is the app's job since 0.6 (idle.rs): the whole
/// engine stops, for every model, after the minutes chosen in Settings.
fn engine_memory_args(ram_gb: u64) -> Vec<String> {
    let cache_mb = (ram_gb.max(8) * 64).min(2048);
    vec!["--cache-ram".into(), cache_mb.to_string()]
}

/// Qwen 4 on a Mac: which parts of the model run where. A Mac's graphics chip may only use part of the
/// memory (macOS's limit, about two thirds of it on a 16 GB Mac; `sudo sysctl iogpu.wired_limit_mb=N`
/// raises it until the next restart, and New Horizon never runs that itself). When the whole model fits
/// under the limit (`gpu_budget`), everything runs on the graphics chip as for the other models: the
/// fastest. When it doesn't (Qwen 4's 11.9 GB on a 16 GB Mac at the usual limit), the experts (most of
/// the model, only 8 of 256 used for each word) stay in ordinary memory and the processor works on them
/// (`-cmoe`), while the rest runs on the graphics chip, and the MoE cache (llama.cpp v1.1.1,
/// `--moe-cache-mib`) keeps the experts used most often on the graphics chip too: every part of the
/// computer works on each answer. Unsloth measured the cache at about twice the speed on graphics cards;
/// nobody has published Mac numbers yet, so this is our best setting, not a measured one. The cache
/// size is an eighth of the memory (2 GB on 16 GB): it is a copy, so a bigger one would push more of
/// the model itself out of memory. PCs run every model on the processor, and the cache needs a graphics
/// chip, so nothing changes there. If the engine can't use the cache, `no_moe_cache` starts it without.
fn moe_args(m: &models::ModelSpec, mac: bool, ram_gb: u64, gpu_budget: u64, cache: bool) -> Vec<String> {
    // Qwen 4 only (a mixture of experts): models added from Hugging Face are optional too, and most aren't.
    if !mac || !m.optional || m.engine != models::Engine::Gguf || !m.id.starts_with("qwen4") {
        return vec![];
    }
    // The model plus its conversation memory and working buffers (see the catalog's estimates).
    if m.size - models::table_in_file(m) + 1_200_000_000 <= gpu_budget {
        return vec![];
    }
    let mut a = vec!["-cmoe".to_string()];
    if cache {
        a.extend(["--moe-cache-mib".to_string(), (ram_gb * 128).clamp(1024, 8192).to_string()]);
    }
    a
}

/// Bytes of memory the Mac's graphics chip may use: macOS's `iogpu.wired_limit_mb` when someone raised
/// it, otherwise its default (about two thirds of the memory up to 36 GB, three quarters above).
fn gpu_budget(ram_gb: u64) -> u64 {
    let set = std::process::Command::new("/usr/sbin/sysctl")
        .args(["-n", "iogpu.wired_limit_mb"])
        .output()
        .ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u64>().ok())
        .unwrap_or(0);
    default_gpu_budget(ram_gb, set)
}

fn default_gpu_budget(ram_gb: u64, wired_limit_mb: u64) -> u64 {
    if wired_limit_mb > 0 {
        return wired_limit_mb * 1024 * 1024;
    }
    let bytes = ram_gb * 1_073_741_824;
    if ram_gb <= 36 {
        bytes / 3 * 2
    } else {
        bytes / 4 * 3
    }
}

/// One engine start at a time (the start at launch runs beside the window, and a model switch could
/// otherwise start a second engine whose process would be left running).
static ENGINE_START: Mutex<()> = Mutex::new(());
/// Counts engine starts: an automatic restart goes ahead only if no other start came after the engine it
/// restarts (a model picked meanwhile isn't replaced by the old one).
static START_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// Notes on why the engine was restarted, carried into the new engine's log (it starts empty).
static NEXT_NOTES: Mutex<Vec<String>> = Mutex::new(Vec::new());
fn carry_note(log: &Arc<Mutex<std::collections::VecDeque<String>>>, note: String) {
    log.lock().unwrap().push_back(note.clone());
    NEXT_NOTES.lock().unwrap_or_else(|e| e.into_inner()).push(note);
}
/// Is an engine being started right now (another thread holds ENGINE_START)?
fn starting_now() -> bool {
    matches!(ENGINE_START.try_lock(), Err(std::sync::TryLockError::WouldBlock))
}

fn stop_engine(app: &AppHandle) {
    let state = app.state::<AppState>();
    *state.port.lock().unwrap() = None;
    if let Some(child) = state.child.lock().unwrap().take() {
        let _ = child.kill();
    }
    if let Some(p) = data_file(app, "engine.pid") {
        let _ = std::fs::remove_file(p);
    }
}

// ---------------- 0.6: the model is loaded only while it's used (idle.rs) ----------------

/// One wake or unload at a time.
static WAKE: Mutex<()> = Mutex::new(());

/// The window hears this when the model is loaded or unloaded (src/main.js).
fn engine_changed(app: &AppHandle) {
    let _ = app.emit("engine-state", ());
}

/// The model the app would load now: the one chosen, else the first one on this computer.
fn chosen_model(app: &AppHandle) -> Option<String> {
    let current = app.state::<AppState>().model.lock().unwrap().clone();
    current.or_else(|| first_model(app))
}

/// Make sure the engine is running and ready for a question, and return its port. Loads the model
/// when it was unloaded to save memory, and starts it again with its picture reader when `pictures`
/// asks for one it was started without. Waits until the engine answers /health (loading can take a
/// minute on a slow disk); several requests at once wait for the same load.
fn ensure_engine(app: &AppHandle, pictures: bool) -> Result<u16, String> {
    let _one = WAKE.lock().unwrap_or_else(|e| e.into_inner());
    let state = app.state::<AppState>();
    let Some(id) = chosen_model(app) else {
        return Err(needs_model_text());
    };
    let running = *state.port.lock().unwrap();
    let add_pictures = pictures && !vision::active(Some(&id)) && vision::can_see(app, &id);
    match running {
        Some(port) if !add_pictures => {
            idle::touch();
            return wait_ready(app, port);
        }
        None if !idle::asleep() => {
            // Stopped by itself, or never started: say why rather than loop on a crash.
            if let Some(e) = state.error.lock().unwrap().clone() {
                return Err(e);
            }
        }
        _ => {}
    }
    if add_pictures {
        vision::want(&id);
    }
    engine_changed(app);
    let result = start_engine(app, &id);
    if let Err(e) = &result {
        *state.error.lock().unwrap() = Some(e.clone());
        idle::set_asleep(false);
    }
    engine_changed(app);
    result?;
    let port = state.port.lock().unwrap().ok_or("The AI engine stopped while loading.")?;
    wait_ready(app, port)
}

/// Wait until the engine answers /health with 200 (it answers 503 while it loads the model). Follows
/// a restart on a new port (the engine steps down to a build or setting it can run, lib.rs above).
fn wait_ready(app: &AppHandle, mut port: u16) -> Result<u16, String> {
    let state = app.state::<AppState>();
    let until = std::time::Instant::now() + std::time::Duration::from_secs(600);
    loop {
        if health_ok(port) {
            return Ok(port);
        }
        if std::time::Instant::now() > until {
            return Err("The AI is taking too long to load. Press Restart the AI to try again.".into());
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
        let now = *state.port.lock().unwrap();
        match now {
            Some(p) => port = p,
            // An automatic restart (another build, no adapter, 8-bit memory…) is under way: follow it.
            None if starting_now() && state.error.lock().unwrap().is_none() => {}
            None => {
                let e = state.error.lock().unwrap().clone();
                return Err(e.unwrap_or_else(|| "The AI engine stopped while loading.".into()));
            }
        }
    }
}

/// GET /health on the local engine: true only for 200 (loaded).
fn health_ok(port: u16) -> bool {
    let mut req = enginekey::local().get(&format!("http://127.0.0.1:{port}/health")).timeout(std::time::Duration::from_secs(2));
    if let Some(b) = enginekey::bearer() {
        req = req.set("Authorization", &b);
    }
    matches!(req.call(), Ok(r) if r.status() == 200)
}

/// Unload the model to free its memory (after the chosen minutes, or Free memory now). The model stays
/// chosen: the next question loads it again.
fn unload_engine(app: &AppHandle) {
    let _one = WAKE.lock().unwrap_or_else(|e| e.into_inner());
    unload_locked(app);
}

/// `unload_engine`'s work, with WAKE already held.
fn unload_locked(app: &AppHandle) {
    if app.state::<AppState>().port.lock().unwrap().is_none() {
        return;
    }
    stop_engine(app);
    idle::set_asleep(true);
    vision::forget();
    engine_changed(app);
}

/// Every 15 seconds: unload the model once nobody has used it for the chosen minutes.
fn start_idle_watch(app: &AppHandle) {
    let h = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(15));
        let loaded = h.state::<AppState>().port.lock().unwrap().is_some();
        if loaded && idle::time_to_sleep() {
            // A load in progress holds WAKE: try again next time rather than wait for it. Asked again once WAKE
            // is held: a question that started just now keeps the model loaded.
            if let Ok(_one) = WAKE.try_lock() {
                if idle::time_to_sleep() {
                    unload_locked(&h);
                }
            }
        }
    });
}

/// The minutes before the model is unloaded, kept in memory.json.
fn load_idle_minutes(app: &AppHandle) {
    let saved = data_file(app, "memory.json")
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v["idle_minutes"].as_u64());
    idle::set_minutes(saved.unwrap_or(idle::DEFAULT_MINUTES));
}

fn start_engine(app: &AppHandle, id: &str) -> Result<(), String> {
    start_engine_if(app, id, None)
}

/// `expect`: an automatic restart, made only if no other engine was started since `expect` (Ok when skipped).
fn start_engine_if(app: &AppHandle, id: &str, expect: Option<u64>) -> Result<(), String> {
    let m = models::spec(id).ok_or("Unknown model")?;
    let path = models::model_path(app, m)?;
    if !path.exists() {
        return Err(format!("{} is not downloaded yet. Open Models to download it.", m.name));
    }
    // cpu.rs: the BitNet engine needs AVX2 on a PC; say so instead of crashing.
    if m.engine == models::Engine::Bitnet && !cpu::avx2() {
        return Err(format!(
            "{} {}. Pick New Horizon Mini or Lite in Models: they run on this computer.",
            m.name,
            cpu::BITNET_NEEDS_AVX2
        ));
    }
    let _one = ENGINE_START.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(g) = expect {
        if START_GEN.load(Ordering::SeqCst) != g {
            return Ok(()); // another model was started meanwhile: that one stays
        }
    }
    // Checked before the running engine stops: a file that fails leaves the model in use answering.
    // A model downloaded on a Mac by 0.5.2 or older still has the x86 layout: fix it once.
    armpack::ensure(&path, m)?;
    // n-verify: never load a damaged or changed download (hashed once, then remembered).
    models::check_on_disk(&path, m)?;
    stop_engine(app);
    let gen = START_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let port = free_port().map_err(|e| format!("No free local port: {e}"))?;
    let threads = thread_count();
    let mut args: Vec<String> = vec![
        "-m".into(),
        path.to_string_lossy().into(),
        "--host".into(),
        "127.0.0.1".into(),
        "--port".into(),
        port.to_string(),
        "-c".into(),
        sampling::context(m).to_string(),
        "-t".into(),
        threads.0.to_string(),
        "-tb".into(),
        threads.1.to_string(),
        // The name programs see through the API (instead of the file's path).
        "--alias".into(),
        api::model_id(id),
    ];
    let state = app.state::<AppState>();
    // Conversation memory type for llama.cpp models: 4-bit where the catalog asks for it, else 8-bit,
    // stepping down after a refusal (see the Terminated handler below). None = the engine's 16-bit.
    let kv: Option<&str> = match m.engine {
        models::Engine::Gguf if !state.plain_kv.load(Ordering::Relaxed) => {
            Some(if m.kv4 && !state.kv8.load(Ordering::Relaxed) { "q4_0" } else { "q8_0" })
        }
        _ => None,
    };
    args.extend(repeat_guard(m.engine));
    // The model's own recommended sampling as the engine's defaults (sampling.rs).
    args.extend(sampling::engine_args(id));
    let sidecar = match m.engine {
        models::Engine::Bitnet => "bitnet-server",
        models::Engine::Gguf => {
            args.push("--jinja".into()); // needed for tool calling
            if cfg!(target_os = "macos") {
                args.extend(["-ngl".into(), "99".into()]); // use the Apple Silicon GPU
            }
            // Conversation memory (KV cache) at 8 bits instead of 16 (4 for Ultra and Coder): half (a
            // quarter of) the memory, answers practically unchanged. A quantized V cache needs flash
            // attention, which the engine turns on by itself where it can (CPU and Metal); if it can't,
            // see `kv8` and `plain_kv` below.
            if let Some(t) = kv {
                args.extend(["-ctk", t, "-ctv", t].map(String::from));
            }
            // One conversation at a time: llama-server otherwise sets up 4 slots, each with its own
            // copy of the Qwen models' DeltaNet state. Requests from the API or extension just wait.
            args.extend(["--parallel", "1"].map(String::from));
            args.extend(engine_memory_args(models::total_ram_gb()));
            // Qwen 4 on a Mac: split between the graphics chip and the processor when it doesn't fit.
            if cfg!(target_os = "macos") && m.optional {
                let ram = models::total_ram_gb();
                args.extend(moe_args(m, true, ram, gpu_budget(ram), !state.no_moe_cache.load(Ordering::Relaxed)));
            }
            // Faster answers: the model's draft, once downloaded and switched on (speed.rs).
            args.extend(speed::engine_args(app, id, kv.is_some()));
            // The model's adapter (Qwen 4 Uncensored's V2), see lora.rs.
            args.extend(lora::engine_args(app, id));
            cpu::gguf_sidecar() // the build this processor can run (cpu.rs)
        }
    };
    // Pictures: the model's vision projector, once downloaded (see vision.rs).
    args.extend(vision::engine_args(app, id));

    // A new private key for this start, in the engine's environment (enginekey.rs), so websites can't use it.
    let key = enginekey::for_start();
    // Windows user folders with non-English letters (C:\Users\José): see winpath.rs.
    let moe_cache = args.iter().any(|a| a == "--moe-cache-mib");
    let plan = winpath::for_engine(args)?;
    let mut command = app.shell().sidecar(sidecar).map_err(|e| engine_missing(&e.to_string()))?.args(plan.args);
    if let Some(dir) = &plan.cwd {
        command = command.current_dir(dir);
    }
    if let Some(k) = &key {
        command = command.env(enginekey::ENV, k);
    }
    let (mut rx, child) = command.spawn().map_err(|e| engine_missing(&e.to_string()))?;
    let key_used = key.is_some();
    enginekey::set(key);
    let started = std::time::Instant::now();

    if let Some(p) = data_file(app, "engine.pid") {
        let _ = std::fs::write(p, child.pid().to_string());
    }
    let state = app.state::<AppState>();
    *state.port.lock().unwrap() = Some(port);
    *state.error.lock().unwrap() = None;
    idle::set_asleep(false); // and counts as a use, so a new engine isn't unloaded right away
    *state.model.lock().unwrap() = Some(id.to_string());
    *state.child.lock().unwrap() = Some(child);
    save_model(app, id);

    let kv_used = kv.map(String::from);
    let gguf = m.engine == models::Engine::Gguf;
    let drafting = speed::active(Some(id));
    let model_id = id.to_string();
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let log = handle.state::<AppState>().log.clone();
        log.lock().unwrap().clear();
        // Why the engine before this one was restarted (said in its log, which this one replaces).
        for n in NEXT_NOTES.lock().unwrap_or_else(|e| e.into_inner()).drain(..) {
            log.lock().unwrap().push_back(n);
        }
        if !key_used && enginekey::was_refused() {
            log.lock().unwrap().push_back(enginekey::REFUSED_NOTE.into());
        }
        while let Some(event) = rx.recv().await {
            if let CommandEvent::Stderr(line) | CommandEvent::Stdout(line) = &event {
                let mut l = log.lock().unwrap();
                l.push_back(String::from_utf8_lossy(line).trim_end().to_string());
                while l.len() > 80 {
                    l.pop_front();
                }
            }
            if let CommandEvent::Terminated(status) = event {
                let state = handle.state::<AppState>();
                // If the engine refused the compressed conversation memory, start it again with the next
                // bigger kind (4-bit -> 8-bit -> 16-bit).
                let refused = kv_used.is_some() && {
                    let l = log.lock().unwrap();
                    l.iter().any(|x| {
                        let x = x.to_lowercase();
                        x.contains("requires flash attention") || x.contains("unsupported cache type")
                    })
                };
                if refused && *state.port.lock().unwrap() == Some(port) {
                    if kv_used.as_deref() == Some("q4_0") {
                        state.kv8.store(true, Ordering::Relaxed);
                    } else {
                        state.plain_kv.store(true, Ordering::Relaxed);
                    }
                    if let Err(e) = start_engine_if(&handle, &model_id, Some(gen)) {
                        *state.port.lock().unwrap() = None;
                        *state.error.lock().unwrap() = Some(e);
                    }
                    break;
                }
                // Qwen 4 on a Mac: if the engine couldn't use the MoE cache, start it again without it.
                if moe_cache
                    && log.lock().unwrap().iter().any(|x| x.contains("MoE cache"))
                    && *state.port.lock().unwrap() == Some(port)
                {
                    state.no_moe_cache.store(true, Ordering::Relaxed);
                    carry_note(&log, "New Horizon: the engine couldn't use the MoE cache; it is off until the app restarts.".into());
                    if let Err(e) = start_engine_if(&handle, &model_id, Some(gen)) {
                        *state.port.lock().unwrap() = None;
                        *state.error.lock().unwrap() = Some(e);
                    }
                    break;
                }
                // If the engine couldn't load the picture reader, start it again without it.
                if vision::active(Some(&model_id))
                    && vision::load_failed(log.lock().unwrap().iter())
                    && *state.port.lock().unwrap() == Some(port)
                {
                    vision::disable();
                    if let Err(e) = start_engine_if(&handle, &model_id, Some(gen)) {
                        *state.port.lock().unwrap() = None;
                        *state.error.lock().unwrap() = Some(e);
                    }
                    break;
                }
                // If the engine couldn't load the model's adapter, start it again without it.
                if lora::active(Some(&model_id))
                    && lora::load_failed(log.lock().unwrap().iter())
                    && *state.port.lock().unwrap() == Some(port)
                {
                    lora::disable();
                    carry_note(&log, "New Horizon: the engine couldn't use the model's adapter; it is off until the app restarts.".into());
                    if let Err(e) = start_engine_if(&handle, &model_id, Some(gen)) {
                        *state.port.lock().unwrap() = None;
                        *state.error.lock().unwrap() = Some(e);
                    }
                    break;
                }
                // An engine using a draft (Faster answers) that stops: start it again without the draft for
                // this session, so a draft the engine can't use never keeps the AI from running.
                if drafting && *state.port.lock().unwrap() == Some(port) {
                    let why = if speed::load_failed(log.lock().unwrap().iter()) { "could not use" } else { "stopped with" };
                    carry_note(&log, format!("New Horizon: the engine {why} the Faster answers draft; it is off until the app restarts."));
                    speed::disable();
                    if let Err(e) = start_engine_if(&handle, &model_id, Some(gen)) {
                        *state.port.lock().unwrap() = None;
                        *state.error.lock().unwrap() = Some(e);
                    }
                    break;
                }
                // An engine that stopped right away over its private key: start it again without one.
                let key_refused = key_used && enginekey::refused(started.elapsed(), log.lock().unwrap().iter());
                if key_refused && *state.port.lock().unwrap() == Some(port) {
                    eprintln!("{}", enginekey::REFUSED_NOTE);
                    enginekey::refuse();
                    if let Err(e) = start_engine_if(&handle, &model_id, Some(gen)) {
                        *state.port.lock().unwrap() = None;
                        *state.error.lock().unwrap() = Some(e);
                    }
                    break;
                }
                // cpu.rs: the build used an instruction this processor doesn't have. Start the next
                // lower build (AVX2 -> AVX -> basic x86-64) instead of reporting a crash.
                if gguf
                    && cpu::illegal_instruction(status.code, status.signal)
                    && *state.port.lock().unwrap() == Some(port)
                    && cpu::step_down()
                {
                    carry_note(&log, format!(
                        "New Horizon: this processor can't run that engine build; using {} instead.",
                        cpu::gguf_sidecar()
                    ));
                    if let Err(e) = start_engine_if(&handle, &model_id, Some(gen)) {
                        *state.port.lock().unwrap() = None;
                        *state.error.lock().unwrap() = Some(e);
                    }
                    break;
                }
                // Only report it if this engine is still the current one.
                let mut current = state.port.lock().unwrap();
                if *current == Some(port) {
                    *current = None;
                    *state.error.lock().unwrap() = Some(engine_stopped(status.code, status.signal));
                }
            }
        }
    });
    Ok(())
}

/// Defaults against answers that repeat themselves, for every request that doesn't set its own (the
/// app's, the API's, the browser extension's, shared links). Checked against each engine's source:
/// - llama.cpp (gguf-server, v1.1.1) has DRY sampling: it penalizes continuing a sequence that already
///   appeared. Newline is one of its default sequence breakers, so only repeats inside a line count, and
///   allowed length 12 leaves ordinary code (a repeated `document.getElementById(` and the like) alone
///   while a long line copied over and over is pushed off its loop. Window: the last 1,024 tokens.
///   Requests that must copy text (Canvas edits) send dry_multiplier 0.
/// - The BitNet engine (microsoft/BitNet's llama.cpp fork, Jan 2026) has no DRY; it gets llama.cpp's
///   classic repeat penalty 1.1 over the last 64 tokens.
/// - `-n`: the longest answer a request gets when it doesn't say (the app always says; see main.js
///   EFFORTS/QWEN), so nothing can write forever: 4,096 tokens (the BitNet models' whole context) and
///   12,288 for the llama.cpp models (the app's Max effort).
fn repeat_guard(engine: models::Engine) -> Vec<String> {
    let a: &[&str] = match engine {
        models::Engine::Bitnet => &["--repeat-penalty", "1.1", "--repeat-last-n", "64", "-n", "4096"],
        models::Engine::Gguf => &[
            "--dry-multiplier", "0.8", "--dry-base", "1.75", "--dry-allowed-length", "12",
            "--dry-penalty-last-n", "1024", "-n", "12288",
        ],
    };
    a.iter().map(|s| s.to_string()).collect()
}

/// The status line when the engine program can't be started.
fn engine_missing(detail: &str) -> String {
    let av = if cfg!(windows) { " Antivirus programs sometimes block or remove it." } else { "" };
    format!(
        "New Horizon couldn't start its AI engine.{av} Reinstalling New Horizon usually fixes this. (Details: {detail})"
    )
}

/// The model to suggest when memory is short.
const SMALLEST: &str = "New Horizon Mini (it needs the least memory)";

/// The status line when the engine stopped by itself, in plain words with what to do next.
fn engine_stopped(code: Option<i32>, signal: Option<i32>) -> String {
    // Windows 0xC000001D / signal 4: not memory, the processor (cpu.rs).
    if cpu::illegal_instruction(code, signal) {
        return "The AI engine stopped because this computer's processor doesn't support an instruction it needs. \
                Update New Horizon to the newest version, or pick New Horizon Mini or Lite in Models."
            .into();
    }
    match (code, signal) {
        // 9 = killed, which on Linux almost always means the system ran out of memory.
        (_, Some(9)) => format!("The AI stopped because the computer ran out of memory. Close other apps, or pick {SMALLEST} in Models, then press Restart the AI."),
        (_, Some(sig)) => format!("The AI engine crashed (signal {sig}). Press Restart the AI to try again. If it keeps happening, pick {SMALLEST} in Models."),
        (Some(c), None) => format!("The AI engine stopped (code {c}). The computer may not have enough memory for this model: close other apps, or pick {SMALLEST} in Models, then press Restart the AI."),
        (None, None) => "The AI engine stopped. Press Restart the AI to try again.".into(),
    }
}

fn engine_port_fn(app: &AppHandle) -> Arc<dyn Fn() -> Option<u16> + Send + Sync> {
    let h = app.clone();
    Arc::new(move || *h.state::<AppState>().port.lock().unwrap())
}

fn api_ctx(app: &AppHandle) -> api::Ctx {
    let h = app.clone();
    let model: Arc<dyn Fn() -> Option<String> + Send + Sync> = Arc::new(move || {
        let state = h.state::<AppState>();
        let running = state.port.lock().unwrap().is_some() || idle::asleep();
        running.then(|| state.model.lock().unwrap().clone()).flatten()
    });
    api::ctx(app, engine_port_fn(app), model)
}

fn workspace(state: &State<'_, AppState>) -> Result<PathBuf, String> {
    state.workspace.lock().unwrap().clone().ok_or_else(|| "Pick a workspace folder first.".into())
}

// ---------------- commands: engine and models ----------------

#[derive(Serialize)]
struct EngineInfo {
    model: Option<String>,
    port: Option<u16>,
    error: Option<String>,
    tools: bool,
    /// How many tokens the model can see at once.
    context: Option<u32>,
    /// The engine was started with a vision projector: it can read pictures.
    vision: bool,
    /// The model is made for code (New Horizon Coder).
    coder: bool,
    /// The engine runs with a draft (Faster answers).
    faster: bool,
    /// No model is on this computer yet (a new install): the window downloads the starter model.
    needs_model: bool,
    /// The starter model for this processor: New Horizon, or Mini without AVX2 (cpu.rs).
    starter: &'static str,
    /// The model is unloaded to save memory and loads with the next question (idle.rs).
    asleep: bool,
    /// Its template's switches and stop words (models::traits): the page builds every request from these.
    traits: Option<models::Traits>,
}

#[tauri::command]
fn engine_log(state: State<'_, AppState>) -> Vec<String> {
    state.log.lock().unwrap().iter().cloned().collect()
}

/// Start the current model's engine again (after a crash or a failed answer).
#[tauri::command]
async fn restart_engine(app: AppHandle) -> Result<(), String> {
    let id = app.state::<AppState>().model.lock().unwrap().clone().unwrap_or_else(|| saved_model(&app));
    tauri::async_runtime::spawn_blocking(move || {
        let _wake = WAKE.lock().unwrap_or_else(|e| e.into_inner());
        start_engine(&app, &id)
    })
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn engine_info(app: AppHandle, state: State<'_, AppState>) -> EngineInfo {
    let model = state.model.lock().unwrap().clone();
    let spec = model.as_deref().and_then(models::spec);
    let tools = spec.map(|m| m.tools).unwrap_or(false);
    let context = spec.map(sampling::context);
    let port = *state.port.lock().unwrap();
    let asleep = port.is_none() && idle::asleep() && model.is_some();
    // Pictures can be sent when the picture reader is loaded or downloaded: it loads with the first picture.
    let vision = (port.is_some() || asleep)
        && model.as_deref().is_some_and(|m| vision::active(Some(m)) || vision::can_see(&app, m));
    let coder = spec.map(|m| m.coder).unwrap_or(false);
    let faster = (port.is_some() && speed::active(model.as_deref())) || (asleep && model.as_deref().is_some_and(|m| speed::chosen(&app, m)));
    let needs_model = port.is_none() && models::none_installed(&app);
    let traits = model.as_deref().map(models::traits);
    EngineInfo { model, port, error: state.error.lock().unwrap().clone(), tools, context, vision, coder, faster, needs_model, starter: cpu::starter(), asleep, traits }
}

/// Load the model now (the person started typing), without waiting for it.
#[tauri::command(async)] // off the window's thread (n-perf)
fn engine_wake(app: AppHandle) {
    let asleep = idle::asleep() && app.state::<AppState>().port.lock().unwrap().is_none();
    if asleep {
        std::thread::spawn(move || {
            let _ = ensure_engine(&app, false);
        });
    } else {
        idle::touch();
    }
}

/// Free memory now: unload the model (it loads again with the next question).
#[tauri::command(async)]
fn engine_sleep(app: AppHandle) {
    unload_engine(&app);
}

/// Something in the window is still using the model (a long Coder task between requests).
#[tauri::command(async)] // off the window's thread (n-perf)
fn engine_touch() {
    idle::touch();
}

/// Settings: minutes without a question before the model is unloaded (0 = never) and the choices.
#[tauri::command(async)] // off the window's thread (n-perf)
fn memory_settings() -> Value {
    json!({ "minutes": idle::minutes(), "choices": idle::CHOICES })
}

#[tauri::command(async)] // off the window's thread (n-perf)
fn memory_settings_save(app: AppHandle, minutes: u64) -> Value {
    let m = idle::set_minutes(minutes);
    idle::touch(); // the new time counts from now
    if let Some(p) = data_file(&app, "memory.json") {
        let _ = std::fs::write(p, json!({ "idle_minutes": m }).to_string());
    }
    memory_settings()
}

/// Free space on the drive that holds downloaded models (None when the app can't tell).
fn free_bytes(app: &AppHandle) -> Option<u64> {
    models::free_space(&models::models_dir(app).ok()?)
}

/// Memory the running engine uses right now (bytes), measured from its process.
#[tauri::command]
fn engine_memory(state: State<'_, AppState>) -> Value {
    let pid = state.child.lock().unwrap().as_ref().map(|c| c.pid());
    let model = state.model.lock().unwrap().clone();
    let bytes = pid.and_then(|pid| {
        let mut sys = sysinfo::System::new();
        let pid = sysinfo::Pid::from_u32(pid);
        sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
        sys.process(pid).map(|p| p.memory())
    });
    json!({ "model": model, "bytes": bytes })
}

#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
fn list_models(app: AppHandle) -> Value {
    let (ram_gb, free) = (models::total_ram_gb(), free_bytes(&app));
    // Unknown free space doesn't count against a model (the download checks again before it starts).
    let recommended = models::recommended(ram_gb, free.unwrap_or(u64::MAX), |m| models::installed(&app, m));
    json!({ "models": models::list(&app), "ram_gb": ram_gb, "free_bytes": free, "recommended": recommended })
}

#[tauri::command]
async fn switch_model(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        // A question that comes in meanwhile waits for the new model (it would start the old one again).
        let _wake = WAKE.lock().unwrap_or_else(|e| e.into_inner());
        start_engine(&app, &id)
    })
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn download_model(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    let cancel = Arc::new(AtomicBool::new(false));
    {
        // Coder and Ultra are one file: one download at a time, under either name.
        let mut d = state.downloads.lock().unwrap();
        // The same model pressed twice (or Resume before a pause has finished): one run only.
        if d.contains_key(&id) {
            return Err("This model is already downloading.".into());
        }
        if let Some(o) = models::spec(&id).and_then(|m| models::sharing(m).find(|o| d.contains_key(o.id))) {
            return Err(format!("This is the same download as {}, which is already downloading.", o.name));
        }
        d.insert(id.clone(), cancel.clone());
    }
    let result = models::download(app.clone(), id.clone(), cancel).await;
    state.downloads.lock().unwrap().remove(&id);
    result
}

#[tauri::command]
fn cancel_download(state: State<'_, AppState>, id: String) {
    if let Some(flag) = state.downloads.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
fn delete_model(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    let m = models::spec(&id).ok_or("Unknown model")?;
    if m.url.is_none() {
        return Err("The built-in model can't be removed.".into());
    }
    // The starter model is a download since 0.5.7 too, but the app always keeps one model to answer with.
    // Keeping the last model is about a finished one: a paused first download can still be thrown away.
    let runs = |o: &models::ModelSpec| o.engine != models::Engine::Bitnet || cpu::avx2();
    let others = models::all().into_iter().any(|o| o.file != m.file && models::installed(&app, o) && runs(o));
    if !others && models::installed(&app, m) {
        return Err(format!("{} is the only model on this computer, so New Horizon keeps it. Download another model first.", m.name));
    }
    // Not while it (or a model sharing its file) downloads: the download would fail or bring it back.
    {
        let d = state.downloads.lock().unwrap();
        if d.contains_key(&id) || models::sharing(m).any(|o| d.contains_key(o.id)) {
            return Err("This model is downloading. Stop the download first, then remove it.".into());
        }
    }
    // Not while a model is being started (it may be this one, checked and about to load).
    let Ok(_starting) = ENGINE_START.try_lock() else {
        return Err("New Horizon is starting a model. Try again in a moment.".into());
    };
    let running = state.model.lock().unwrap().clone();
    // Coder and Ultra are one file: neither can go while the other is in use.
    if running.as_deref() == Some(id.as_str()) || models::sharing(m).any(|o| running.as_deref() == Some(o.id)) {
        return Err("Switch to another model before removing this one.".into());
    }
    let path = models::model_path(&app, m)?;
    models::remove_partial(&path, m.size);
    let _ = std::fs::remove_file(armpack::marker(&path));
    verify::forget(&path); // a file downloaded again later is checked again
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| format!("Couldn't remove the model file ({e}). Close other programs that may be using it, then try again."))?;
    }
    // After the model file is gone: models that share it (Ultra and Coder) no longer count as keeping its
    // picture reader, so the reader goes too instead of staying on disk with nothing to remove it.
    vision::remove(&app, &id);
    speed::remove(&app, &id);
    models::remove_shard(&app, m);
    Ok(())
}

// ---------------- commands: workspace tools ----------------

#[tauri::command]
async fn choose_workspace(app: AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let picked = app.dialog().file().set_title("Choose a workspace folder").blocking_pick_folder();
    let Some(folder) = picked else { return Ok(None) };
    let path = folder.into_path().map_err(|e| e.to_string())?;
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    *state.workspace.lock().unwrap() = Some(path.clone());
    terminal::set_cwd(&app, &path); // the terminal starts in the chosen folder
    Ok(Some(dunce::simplified(&path).to_string_lossy().to_string())) // C:\... rather than \\?\C:\... on Windows
}

/// Runs one built-in tool. Writing files and running commands are approved in the UI first.
#[tauri::command]
async fn run_tool(app: AppHandle, state: State<'_, AppState>, name: String, args: Value) -> Result<String, String> {
    let root = workspace(&state)?;
    let a2 = args.clone();
    let s = move |k: &str| a2[k].as_str().unwrap_or("").to_string();
    tauri::async_runtime::spawn_blocking(move || match name.as_str() {
        "list_folder" => tools::list_dir(&root, &s("path")),
        "read_file" => tools::read_file(&root, &s("path")),
        "search_files" => tools::search(&root, &s("text")),
        "write_file" => tools::write_file(&root, &s("path"), &s("content")),
        // Commands run in the app's terminal, so the person can watch them. Checked like every AI command
        // (coder::check_command), so this older way in can't skip the check (n-security).
        "run_command" => coder::check_command(&agent::command_root(&app), &terminal::cwd(&app), &s("command"))
            .and_then(|_| terminal::run(&app, args["id"].as_u64().unwrap_or(0), &s("command"), 120).map(|d| terminal::for_ai(&d))),
        other => Err(format!("Unknown tool: {other}")),
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------- commands: the AI's terminal ----------------

#[tauri::command]
fn terminal_cwd(app: AppHandle) -> String {
    dunce::simplified(&terminal::cwd(&app)).to_string_lossy().to_string()
}

/// Runs a command in the terminal (the person's own, or the AI's after it was approved).
/// The AI's commands (`ai`) are checked first: destructive ones and anything that deletes or
/// writes outside its folder are refused (coder::check_command).
#[tauri::command]
async fn terminal_run(app: AppHandle, id: u64, command: String, timeout: Option<u64>, ai: Option<bool>) -> Result<terminal::Done, String> {
    if ai.unwrap_or(false) {
        coder::check_command(&agent::command_root(&app), &terminal::cwd(&app), &command)?;
    }
    tauri::async_runtime::spawn_blocking(move || terminal::run(&app, id, &command, timeout.unwrap_or(120)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn terminal_stop(app: AppHandle) -> bool {
    terminal::stop(&app)
}

#[tauri::command]
fn terminal_set_cwd(app: AppHandle, path: String) -> Result<String, String> {
    let p = PathBuf::from(path.trim());
    let p = if p.is_absolute() { p } else { terminal::cwd(&app).join(p) };
    let p = p.canonicalize().map_err(|_| "That folder doesn't exist.".to_string())?;
    if !p.is_dir() {
        return Err("That isn't a folder.".into());
    }
    terminal::set_cwd(&app, &p);
    Ok(dunce::simplified(&p).to_string_lossy().to_string())
}

// ---------------- commands: Chrome ----------------

/// The browser New Horizon would use, or null if none is installed.
#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
fn chrome_available() -> Option<String> {
    if tabsbridge::bridge().connected() { return Some("your browser".to_string()); }
    chrome::available()
}

/// Where the Chrome tools work now: "yours" (your own Chrome through the extension), "window" (a
/// separate Chrome window) or "none".
#[tauri::command(async)] // off the window's thread (n-perf)
fn chrome_mode() -> &'static str {
    chrome::mode()
}

/// One Chrome step for the AI. Opening, clicking and typing are approved in the UI first.
#[tauri::command]
async fn chrome_call(app: AppHandle, tool: String, args: Value) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || chrome::call(&app, &tool, &args))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn chrome_close(app: AppHandle) {
    chrome::close(&app);
}

// ---------------- commands: MCP servers (plugins) ----------------

#[tauri::command]
fn mcp_get_config(app: AppHandle) -> Result<Value, String> {
    let path = config_file(&app, "mcp.json")?;
    let text = store::read_file(&path).unwrap_or_else(|| mcp::EXAMPLE_CONFIG.to_string());
    // A hand-edited file that couldn't be read: one calm line in the Plugins settings (store.rs).
    let note = store::fell_back_note(&path);
    Ok(json!({ "path": path.to_string_lossy(), "text": text, "note": note }))
}

#[tauri::command]
fn mcp_save_config(app: AppHandle, text: String) -> Result<(), String> {
    serde_json::from_str::<mcp::Config>(&text).map_err(|e| format!("That isn't valid settings JSON: {e}"))?;
    // A key pasted into the file goes to the password store; the file keeps a marker (secrets.rs).
    let (text, _) = secrets::sweep(&text, &[])?;
    let path = config_file(&app, "mcp.json")?;
    let old: mcp::Config = store::read_file(&path).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    let new: mcp::Config = serde_json::from_str(&text).unwrap_or_default();
    store::write_file(&path, text.as_bytes(), false).map_err(|e| e.to_string())?;
    // A plugin changed or removed here is another program now (or gone): "Always allow" for it ends.
    for (name, was) in &old.servers {
        if new.servers.get(name) != Some(was) {
            permissions::forget(name);
        }
    }
    Ok(())
}

// mcp_start, mcp_stop, mcp_status and mcp_call are in mcp.rs (plugins start when first switched on or used).

// ---------------- commands: share online ----------------

#[tauri::command]
fn share_get(app: AppHandle) -> Value {
    json!({ "settings": share::for_page(&app), "status": share::status(&app) })
}

#[tauri::command]
fn share_save_settings(app: AppHandle, settings: share::Settings) -> Result<(), String> {
    share::save_settings(&app, &settings)
}

#[tauri::command]
async fn share_start(app: AppHandle) -> Result<(), String> {
    let engine_port = engine_port_fn(&app);
    let api = Arc::new(api_ctx(&app));
    tauri::async_runtime::spawn_blocking(move || share::start(app, engine_port, Some(api)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn share_stop(app: AppHandle) {
    share::stop(&app);
}

#[tauri::command]
fn share_status(app: AppHandle) -> share::Status {
    share::status(&app)
}

// ---------------- commands: API ----------------

#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
fn api_get(app: AppHandle) -> Value {
    json!({ "settings": api::load_settings(&app), "status": api::status(&app), "share": share::status(&app) })
}

/// Save the API settings and start or stop the local API to match.
#[tauri::command]
fn api_save(app: AppHandle, settings: api::Settings) -> Result<api::Status, String> {
    api::save_settings(&app, &settings)?;
    if settings.enabled {
        let running_on = api::status(&app).url;
        let wanted = format!("http://127.0.0.1:{}/v1", settings.port);
        if running_on.as_deref() != Some(wanted.as_str()) {
            api::start(&app, api_ctx(&app))?;
        }
    } else {
        api::stop(&app);
    }
    Ok(api::status(&app))
}

#[tauri::command]
fn api_new_key(app: AppHandle) -> Result<String, String> {
    let s = api::Settings { key: api::new_key(), ..api::load_settings(&app) };
    api::save_settings(&app, &s)?;
    extension::forget_connection(&app, &app.state::<api::Api>().pairing);
    Ok(s.key)
}

// ---------------- commands: use in your browser ----------------

fn browser_info(app: &AppHandle) -> browser::Info {
    let (h1, h2) = (app.clone(), app.clone());
    browser::Info {
        engine_port: engine_port_fn(app),
        model: Arc::new(move || h1.state::<AppState>().model.lock().unwrap().clone()),
        error: Arc::new(move || h2.state::<AppState>().error.lock().unwrap().clone()),
        frame: {
            let h3 = app.clone();
            Arc::new(move |p: &str| preview::file(&h3, p))
        },
        // The page's files from the frontend bundled into the app (no second copy in browser.rs).
        // The resolver answers index.html for a name it doesn't have, so check the name first.
        page: {
            let h4 = app.clone();
            Arc::new(move |p: &str| {
                let r = h4.asset_resolver();
                if !r.iter().any(|(k, _)| k == p) {
                    return None;
                }
                r.get(p.to_string()).map(|a| a.bytes)
            })
        },
    }
}

#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
fn browser_get(app: AppHandle) -> Value {
    let s = browser::load_settings(&app);
    json!({ "settings": { "enabled": s.enabled, "port": s.port }, "status": browser::status(&app) })
}

/// Turn browser use on or off (and whether it starts with the app).
#[tauri::command]
fn browser_save(app: AppHandle, enabled: bool, port: u16, running: bool) -> Result<browser::Status, String> {
    let old = browser::load_settings(&app);
    let s = browser::Settings { enabled, port, ..old.clone() };
    browser::save_settings(&app, &s)?;
    if running {
        if !browser::status(&app).running || old.port != port {
            browser::start(&app, browser_info(&app))?;
        }
    } else {
        browser::stop(&app);
    }
    Ok(browser::status(&app))
}

/// Opens the private link in the computer's web browser, starting the server if needed.
#[tauri::command]
fn browser_open(app: AppHandle) -> Result<browser::Status, String> {
    if !browser::status(&app).running {
        browser::start(&app, browser_info(&app))?;
    }
    let st = browser::status(&app);
    if let Some(link) = &st.link {
        #[allow(deprecated)]
        app.shell().open(link.clone(), None).map_err(|e| e.to_string())?;
    }
    Ok(st)
}

/// A new private link: browsers that have the old one must open the new one.
#[tauri::command]
fn browser_new_key(app: AppHandle) -> Result<browser::Status, String> {
    let s = browser::Settings { key: api::new_key(), ..browser::load_settings(&app) };
    browser::save_settings(&app, &s)?;
    Ok(browser::status(&app))
}

// ---------------- commands: files ----------------

/// Save text the user chose to keep (a code block, a chat) where they pick.
#[tauri::command]
async fn save_text_file(app: AppHandle, name: String, text: String) -> Result<bool, String> {
    let safe: String = name.chars().map(|c| if r#"/\:*?"<>|"#.contains(c) { '_' } else { c }).collect();
    let picked = app.dialog().file().set_file_name(&safe).blocking_save_file();
    let Some(path) = picked else { return Ok(false) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| format!("Couldn't save the file: {e}"))?;
    Ok(true)
}

/// 0.8: save a Word file the page made (docx.js): its parts are packed here (docs.rs office_zip).
#[tauri::command]
async fn save_office_file(app: AppHandle, name: String, parts: Vec<(String, String)>) -> Result<bool, String> {
    let bytes = docs::office_zip(&parts)?;
    let safe: String = name.chars().map(|c| if r#"/\:*?"<>|"#.contains(c) { '_' } else { c }).collect();
    let picked = app.dialog().file().set_file_name(&safe).blocking_save_file();
    let Some(path) = picked else { return Ok(false) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| format!("Couldn't save the file: {e}"))?;
    Ok(true)
}

// ---------------- browser extension (side panel) ----------------

/// Turns the local API on and opens its small chat page (where the extension gets connected)
/// in the default browser with a one-time pairing code.
#[tauri::command]
fn extension_page_open(app: AppHandle) -> Result<String, String> {
    let link = connect_page_link(&app)?;
    #[allow(deprecated)]
    app.shell().open(link.clone(), None).map_err(|e| e.to_string())?;
    Ok(link.split('#').next().unwrap_or(&link).to_string())
}

/// Turns the local API on and returns a connect-page address with a fresh pairing code.
fn connect_page_link(app: &AppHandle) -> Result<String, String> {
    let mut s = api::load_settings(app);
    if !s.enabled {
        s.enabled = true;
        api::save_settings(app, &s)?;
    }
    let wanted = format!("http://127.0.0.1:{}/v1", s.port);
    if api::status(app).url.as_deref() != Some(wanted.as_str()) {
        api::start(app, api_ctx(app))?;
    }
    let code = app.state::<api::Api>().pairing.new_code();
    Ok(format!("http://127.0.0.1:{}/#pair={code}", s.port))
}

/// Writes the browser extension to the Downloads folder and shows it.
#[tauri::command]
fn extension_save(app: AppHandle) -> Result<String, String> {
    let root = extension::save_to_downloads(&app)?;
    let _ = extension::reveal(&root);
    Ok(root.display().to_string())
}

/// One step: API on, extension written to Downloads (remembered), connect page opened.
#[tauri::command]
fn extension_setup(app: AppHandle) -> Result<Value, String> {
    let root = extension::save_to_downloads(&app)?;
    // 0.6: open the extensions page and the connect page together in the person's own
    // Chrome (or Edge or Brave), so the extension is added and connected in the same browser.
    if let Some(exe) = chrome::find_browser() {
        let (_, page) = chrome::browser_kind(&exe);
        let link = connect_page_link(&app)?;
        if let Some(name) = chrome::open_in_your_browser(&[link, page.to_string()]) {
            return Ok(json!({ "folder": root.display().to_string(), "browser": name, "extensions_page": page, "opened": true }));
        }
    }
    let url = extension_page_open(app)?;
    Ok(json!({ "folder": root.display().to_string(), "url": url, "opened": false }))
}

#[tauri::command]
fn extension_status(app: AppHandle) -> Value {
    let mut v = extension::status(&app, &app.state::<api::Api>().pairing);
    v["api"] = json!(api::status(&app));
    v
}

/// Shows the extension's folder in Finder / File Explorer.
#[tauri::command]
fn extension_show(app: AppHandle) -> Result<String, String> {
    let saved = extension::load_saved(&app).folder.filter(|f| std::path::Path::new(f).is_dir());
    let root = match saved {
        Some(f) => std::path::PathBuf::from(f),
        None => extension::save_to_downloads(&app)?,
    };
    extension::reveal(&root)?;
    Ok(root.display().to_string())
}

// ---------------- updates ----------------

const DOWNLOADS: &str = "https://github.com/SkiSmartLens/legendAI/releases/download/downloads/";

fn installer_name() -> &'static str {
    if cfg!(windows) {
        "LegendAI-Windows-Setup.exe"
    } else if cfg!(target_os = "macos") {
        "LegendAI-Mac-AppleSilicon.dmg"
    } else {
        "LegendAI-Linux.AppImage"
    }
}

fn version_parts(v: &str) -> Vec<u64> {
    v.trim_start_matches('v').split('.').map(|p| p.parse().unwrap_or(0)).collect()
}

/// Asks GitHub whether a newer installer for this computer has been published.
#[tauri::command]
async fn check_update() -> Value {
    let current = env!("CARGO_PKG_VERSION");
    let latest = tauri::async_runtime::spawn_blocking(|| -> Option<String> {
        let release: Value = ureq::get("https://api.github.com/repos/SkiSmartLens/legendAI/releases/tags/downloads")
            .set("User-Agent", concat!("LegendAI/", env!("CARGO_PKG_VERSION")))
            .timeout(std::time::Duration::from_secs(15))
            .call()
            .ok()?
            .into_json()
            .ok()?;
        let asset = release["assets"].as_array()?.iter().find(|a| a["name"] == installer_name())?;
        // The label looks like "LegendAI-Windows-Setup.exe (v0.4.0)".
        let label = asset["label"].as_str()?;
        let v = label.rsplit("(v").next()?.trim_end_matches(')');
        Some(v.to_string())
    })
    .await
    .ok()
    .flatten();
    let newer = latest.as_deref().is_some_and(|l| version_parts(l) > version_parts(current));
    json!({ "current": current, "latest": latest, "newer": newer })
}

#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
fn update_status(app: AppHandle) -> Value {
    updates::status(&app)
}

/// Settings → Check now: checks for an update right away (the answer comes as an update-status event).
#[tauri::command]
fn update_check_now(app: AppHandle) {
    updates::check_now(&app);
}

/// Stops everything, installs the downloaded update and starts the new version.
#[tauri::command]
fn update_install_now(app: AppHandle) -> Result<(), String> {
    share::stop(&app);
    api::stop(&app);
    browser::stop(&app);
    stop_engine(&app);
    app.state::<AppState>().mcp.lock().unwrap().clear();
    match updates::install_pending(&app, true) {
        Ok(true) => app.restart(),
        Ok(false) => Err("No update is waiting.".into()),
        Err(e) => {
            // Put the AI back so the app keeps working.
            let id = saved_model(&app);
            let _ = start_engine(&app, &id);
            Err(e)
        }
    }
}

/// Opens the installer download for this computer in the web browser.
#[tauri::command]
fn open_update(app: AppHandle) -> Result<(), String> {
    #[allow(deprecated)]
    app.shell().open(format!("{DOWNLOADS}{}", installer_name()), None).map_err(|e| e.to_string())
}

// ---------------- app ----------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // One copy at a time: a second copy would stop this one's AI (kill_stale_engine) and load a second
        // model into memory. Opening the app again just brings the open window to the front.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .manage(AppState::default())
        .manage(share::Share::default())
        .manage(api::Api::default())
        .manage(browser::Browser::default())
        .manage(terminal::Terminal::default())
        .manage(chrome::Chrome::default())
        // The locked preview frame and its files (preview.rs): nhframe://localhost/...
        .register_asynchronous_uri_scheme_protocol(preview::SCHEME, |ctx, req, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(preview::protocol(&app, req)));
        })
        .manage(agent::Agent::default())
        .manage(quit::Quit::default())
        // Saved a moment after each change: every way of quitting waits for the page to write first (quit.rs).
        .on_window_event(quit::on_window_event)
        .invoke_handler(tauri::generate_handler![
            engine_info,
            engine_log,
            restart_engine,
            enginekey::engine_fetch,
            enginekey::engine_fetch_cancel,
            providers::providers_get,
            providers::providers_save,
            providers::providers_remove,
            providers::providers_local_only,
            providers::provider_models,
            providers::provider_try_key,
            providers::provider_test,
            providers::providers_detect,
            providers::providers_budget,
            providers::cloud_fetch,
            providers::cloud_fetch_cancel,
            providers::usage_get,
            enginekey::engine_page_started,
            engine_memory,
            engine_wake,
            engine_sleep,
            engine_touch,
            memory_settings,
            memory_settings_save,
            check_update,
            open_update,
            update_status,
            update_check_now,
            update_install_now,
            list_models,
            switch_model,
            download_model,
            cancel_download,
            delete_model,
            vision::vision_info,
            vision::vision_download,
            speed::faster_set,
            speed::faster_download,
            imagegen::image_model_info,
            imagegen::image_model_download,
            imagegen::image_model_delete,
            imagegen::image_generate,
            imagegen::image_cancel,
            imagegen::image_read,
            imagegen::image_save,
            choose_workspace,
            run_tool,
            terminal_cwd,
            terminal_run,
            terminal_stop,
            terminal_set_cwd,
            chrome_available,
            chrome_call,
            chrome_close,
            chrome_mode,
            mcp_get_config,
            mcp_save_config,
            mcp::mcp_start,
            mcp::mcp_stop,
            mcp::mcp_status,
            mcp::mcp_call,
            permissions::mcp_grant,
            agent::coder_overview,
            agent::coder_read,
            agent::coder_text,
            agent::coder_change,
            agent::coder_undo,
            agent::coder_search,
            agent::coder_find_symbol,
            agent::coder_read_symbol,
            agent::coder_rename,
            agent::coder_starter,
            agent::coder_docs,
            agent::coder_starters,
            agent::coder_checks,
            agent::coder_command_check,
            agent::coder_server_start,
            agent::coder_server_stop,
            agent::coder_open_url,
            agent::folder_pick,
            agent::folder_index,
            agent::folder_cancel,
            agent::folder_list,
            agent::folder_forget,
            agent::folder_search,
            agent::folder_new_files,
            agent::folder_names,
            agent::folder_open_file,
            agent::plugin_catalog,
            agent::plugin_add,
            agent::plugin_add_found,
            agent::plugin_remove,
            agent::plugin_search,
            agent::plugin_keys_where,
            agent::plugin_progress,
            hfimport::hf_search,
            hfimport::hf_files,
            hfimport::hf_add,
            hfimport::hf_forget,
            agent::mcp_set_enabled,
            share_get,
            share_save_settings,
            share_start,
            share_stop,
            share_status,
            api_get,
            extension_page_open,
            extension_save,
            extension_setup,
            extension_status,
            extension_show,
            api_save,
            api_new_key,
            browser_get,
            browser_save,
            browser_open,
            browser_new_key,
            save_text_file,
            save_office_file,
            gpu::gpu_info,
            autobackup::autobackup_get,
            autobackup::autobackup_pick,
            autobackup::autobackup_off,
            autobackup::autobackup_write,
            docs::read_document,
            store::store_load,
            store::store_save,
            store::store_search,
            store::store_kv_get,
            store::store_kv_set,
            store::store_note,
            quit::store_flushed,
            quit::store_dirty,
            voice::voice_info,
            voice::voice_download,
            voice::voice_cancel,
            voice::voice_delete,
            voice::voice_transcribe,
            websearch::web_search_get,
            websearch::web_search_set,
            websearch::web_search,
            websearch::web_page,
            websearch::web_meta,
            websearch::web_open,
            licence::licence_status,
            licence::licence_enter,
            licence::licence_buy,
            preview::preview_vendor,
            preview::preview_open,
            preview::preview_save_image,
            preview::pyodide_info,
            preview::pyodide_download,
            preview::pyodide_cancel,
            preview::pyodide_delete
        ])
        // The microphone (for talking to New Horizon) is the only device permission the app's own
        // page uses. WebKitGTK refuses unhandled requests, so allow it here; the OS may still ask.
        .on_permission_request(|_, kind| match kind {
            tauri::webview::PermissionKind::Microphone => tauri::webview::PermissionResponse::Allow,
            _ => tauri::webview::PermissionResponse::Default,
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            quit::mac::install(app.handle()); // Cmd+Q, Quit in the Dock: the page saves first (quit.rs)
            let handle = app.handle().clone();
            crashlog::install(&handle); // a note in crash-log.txt if the app itself ever crashes
            voice::enable_microphone(&handle);
            preview::setup(&handle);
            kill_stale_engine(&handle);
            licence::init(&handle);
            // 0.7.0: where plugins' Node.js and Python tools live (runtimes.rs); old versions tidied away.
            if let (Ok(dir), Ok(cfg)) = (handle.path().app_data_dir(), handle.path().app_config_dir()) {
                builtin::init(dir.clone(), cfg.clone());
                runtimes::init(dir.clone());
                // 0.7.1: plugin keys and the tunnel token move out of the settings files into the
                // computer's password store (secrets.rs), off the window's thread.
                secrets::init(dir.clone());
                let (mcp_file, h2) = (cfg.join("mcp.json"), handle.clone());
                std::thread::spawn(move || {
                    secrets::sweep_saved(&mcp_file);
                    share::move_token(&h2);
                });
                hfimport::init(&dir); // models added from Hugging Face come back into Models
                std::thread::spawn(move || runtimes::tidy(&dir));
            }
            load_idle_minutes(&handle); // before the engine thread reads it (idle.rs)
            // Start the engine beside the window instead of before it (the window says "Starting the AI...";
            // on a Mac, a model downloaded by an old version is checked and rearranged first, which takes time).
            let h = handle.clone();
            std::thread::spawn(move || {
                // An update from 0.5.6 or older may have left the starter model inside the app: keep it.
                models::adopt_old_starter(&h);
                let Some(id) = first_model(&h) else {
                    // A new install: the window downloads the starter model first (firstrun.js), then starts it.
                    *h.state::<AppState>().error.lock().unwrap() = Some(needs_model_text());
                    return;
                };
                // 0.6: the model isn't loaded when the app opens, only when the person starts typing or
                // a question arrives (idle.rs). "Never" in Settings keeps the old way: load it now.
                *h.state::<AppState>().model.lock().unwrap() = Some(id);
                idle::set_asleep(true);
                if idle::minutes() == 0 {
                    let _ = ensure_engine(&h, false);
                }
                engine_changed(&h);
            });
            let h = handle.clone();
            idle::set_waker(Box::new(move |pictures| ensure_engine(&h, pictures)));
            start_idle_watch(&handle);
            movemac::offer(&handle);
            if api::load_settings(&handle).enabled {
                let _ = api::start(&handle, api_ctx(&handle));
            }
            if browser::load_settings(&handle).enabled {
                let _ = browser::start(&handle, browser_info(&handle));
            }
            // A newer app brings its newer extension files to the folder the browser loads.
            let h = handle.clone();
            std::thread::spawn(move || extension::refresh_saved(&h));
            updates::start(handle.clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building New Horizon");

    app.run(|handle, event| {
        if let RunEvent::ExitRequested { code, api, .. } = &event {
            quit::on_exit_requested(handle, *code, api); // the page saves what's waiting first (quit.rs)
        }
        if let RunEvent::Exit = event {
            share::stop(handle);
            api::stop(handle);
            browser::stop(handle);
            terminal::stop(handle);
            agent::stop_server(handle);
            chrome::close(handle);
            stop_engine(handle);
            imagegen::stop(); // a picture being made
            handle.state::<AppState>().mcp.lock().unwrap().clear();
            // A downloaded update installs as the app closes; the next start is the new version.
            // Windows: install without opening the app again (the person just quit it).
            let _ = updates::install_pending(handle, false);
        }
    });
}

#[cfg(test)]
mod setup_tests {
    use super::*;

    #[test]
    fn engine_memory_is_capped_by_the_computer() {
        let mb = |ram| engine_memory_args(ram)[1].parse::<u64>().unwrap();
        assert_eq!((mb(0), mb(8), mb(16), mb(32), mb(128)), (512, 512, 1024, 2048, 2048));
        let a = engine_memory_args(16);
        assert_eq!(a[0], "--cache-ram");
        // 0.6: unloading after idle minutes is the app's (idle.rs), not the engine's own sleep.
        assert_eq!(a.len(), 2);
    }

    #[test]
    fn qwen4_splits_across_the_mac_only_when_it_has_to() {
        let q = models::spec("qwen4").unwrap();
        let gb16 = default_gpu_budget(16, 0);
        // A 16 GB Mac at macOS's usual limit (about 10.7 GB): experts on the processor, 2 GB cache.
        assert_eq!(moe_args(q, true, 16, gb16, true), ["-cmoe", "--moe-cache-mib", "2048"]);
        assert_eq!(moe_args(q, true, 16, gb16, false), ["-cmoe"]);
        // After sudo sysctl iogpu.wired_limit_mb=13312: the whole model fits on the graphics chip.
        assert!(moe_args(q, true, 16, default_gpu_budget(16, 13312), true).is_empty());
        // PCs, and every other model, never change.
        assert!(moe_args(q, false, 16, 0, true).is_empty());
        assert!(moe_args(models::spec("titan").unwrap(), true, 16, 0, true).is_empty());
        // Bigger Macs: the size listed for them, a bigger cache.
        assert_eq!(moe_args(models::spec("qwen4-iq3").unwrap(), true, 24, default_gpu_budget(24, 0), true), ["-cmoe", "--moe-cache-mib", "3072"]);
        assert!(moe_args(models::spec("qwen4-iq4").unwrap(), true, 64, default_gpu_budget(64, 0), true).is_empty());
        // Qwen 4 Uncensored keeps its token table inside its one file; it stays on the drive, so it
        // doesn't count against the graphics chip: a 32 GB Mac runs it whole.
        let h = models::spec("qwen4-heretic").unwrap();
        assert!(moe_args(h, true, 32, default_gpu_budget(32, 0), true).is_empty());
        assert_eq!(moe_args(h, true, 16, gb16, false), ["-cmoe"]);
        assert_eq!(moe_args(models::spec("qwen4-iq1").unwrap(), true, 16, gb16, false), ["-cmoe"]);
        assert_eq!(default_gpu_budget(64, 0), 64 * 1_073_741_824 / 4 * 3);
    }

    #[test]
    fn engine_messages_are_plain() {
        assert!(engine_stopped(Some(1), None).contains("(code 1)"));
        assert!(!engine_stopped(Some(1), None).contains("Some("));
        assert!(engine_stopped(None, Some(9)).contains("ran out of memory"));
        assert!(engine_stopped(None, Some(11)).contains("Restart the AI"));
        // Windows 0xC000001D (an instruction the processor lacks) is not blamed on memory.
        assert!(engine_stopped(Some(-1073741795), None).contains("processor"));
        assert!(!engine_stopped(Some(-1073741795), None).contains("memory"));
        assert!(engine_stopped(None, Some(4)).contains("processor"));
        assert!(engine_missing("x").contains("Reinstalling"));
    }

    #[test]
    fn threads_follow_physical_cores() {
        // 4 cores / 8 threads laptop: 4, not 7.
        assert_eq!(engine_threads(Some(4), 8), (4, 4));
        // 8 performance cores on a Mac with 12 logical (8P + 4E): all 8 P cores.
        assert_eq!(engine_threads(Some(8), 12), (8, 8));
        // No hyperthreading: leave one core for the app.
        assert_eq!(engine_threads(Some(4), 4), (3, 3));
        assert_eq!(engine_threads(Some(2), 2), (2, 2));
        // Big desktop: writing stops at 8, reading the question may use 16.
        assert_eq!(engine_threads(Some(24), 48), (8, 16));
        // Unknown core count: as before.
        assert_eq!(engine_threads(None, 8), (7, 7));
        assert_eq!(engine_threads(None, 1), (1, 1));
        assert_eq!(engine_threads(Some(0), 1), (1, 1));
    }
}
