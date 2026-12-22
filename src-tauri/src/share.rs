//! "Share online": lets people on the internet use the AI running on this computer,
//! controlled entirely from the app.
//!
//!   visitor → Cloudflare → cloudflared (child process) → share server (127.0.0.1) → engine
//!
//! The share server serves a small chat page and forwards questions to whichever
//! engine is running, with limits (one answer at a time, a waiting line, questions
//! per visitor per hour, answer length). The engine itself is never exposed.
//! cloudflared is downloaded on first use (or taken from PATH), and run either as a
//! free "quick tunnel" (random trycloudflare.com address) or with a tunnel token for
//! the user's own domain.

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};

const PAGE: &str = include_str!("../../web-demo/index.html");

#[derive(Serialize, Deserialize, Clone)]
pub struct Settings {
    pub port: u16,
    pub per_hour: u32,
    pub max_tokens: u32,
    pub max_queue: u32,
    /// "quick" (random address) or "token" (own domain).
    pub mode: String,
    pub token: String,
    pub hostname: String,
    pub download_link: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            port: 8787,
            per_hour: 20,
            max_tokens: 400,
            max_queue: 8,
            mode: "quick".into(),
            token: String::new(),
            hostname: String::new(),
            download_link: String::new(),
        }
    }
}

#[derive(Serialize, Clone, Default)]
pub struct Status {
    /// "off" | "preparing" | "starting" | "online" | "error"
    pub state: String,
    pub url: Option<String>,
    pub message: Option<String>,
    pub served: u64,
    pub waiting: u64,
}

#[derive(Default)]
pub struct Share {
    pub status: Mutex<Status>,
    server: Mutex<Option<Arc<tiny_http::Server>>>,
    tunnel: Mutex<Option<Child>>,
    /// This start's stop flag: a new start gets a new one (setting one flag back to false let the old threads
    /// run on and keep the port).
    stop: Mutex<Arc<AtomicBool>>,
    served: Arc<AtomicU64>,
    waiting: Arc<AtomicU64>,
}

// ---------------- settings ----------------

fn settings_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("share.json"))
}

pub fn load_settings<R: Runtime>(app: &AppHandle<R>) -> Settings {
    settings_path(app)
        .ok()
        .and_then(|p| crate::store::read_file(&p))
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

/// The tunnel token's account in the password store (secrets.rs, 0.7.1).
const TOKEN_ACCOUNT: &str = "share/tunnel-token";

/// The settings as the page sees them: the token itself never leaves the app; `token_saved` says one is kept.
pub fn for_page<R: Runtime>(app: &AppHandle<R>) -> serde_json::Value {
    let s = load_settings(app);
    let saved = !s.token.trim().is_empty();
    let mut v = serde_json::to_value(Settings { token: String::new(), ..s }).unwrap_or_default();
    v["token_saved"] = serde_json::Value::Bool(saved);
    v
}

/// Saves the settings. A new token goes to the password store and the file keeps a marker; an empty
/// token box keeps the token already saved.
pub fn save_settings<R: Runtime>(app: &AppHandle<R>, s: &Settings) -> Result<(), String> {
    let mut s = s.clone();
    let typed = s.token.trim().to_string();
    if typed.is_empty() || crate::secrets::account_of(&typed).is_some() {
        s.token = load_settings(app).token; // the saved one (a marker), or nothing
    } else {
        crate::secrets::write(TOKEN_ACCOUNT, &typed)?;
        s.token = crate::secrets::marker(TOKEN_ACCOUNT);
    }
    if s.mode == "token" && s.token.trim().is_empty() {
        return Err("Paste your Cloudflare tunnel token, or choose the quick address.".into());
    }
    if !(1024..=65535).contains(&s.port) {
        return Err("Use a port between 1024 and 65535.".into());
    }
    let text = serde_json::to_string_pretty(&s).map_err(|e| e.to_string())?;
    // It can hold the tunnel token: only this user may read it (n-security).
    crate::api::write_private(&settings_path(app)?, text.as_bytes()).map_err(|e| e.to_string())
}

/// Startup: a token saved in share.json by 0.7.0 or before moves to the password store.
pub fn move_token<R: Runtime>(app: &AppHandle<R>) {
    let s = load_settings(app);
    let t = s.token.trim();
    if t.is_empty() || crate::secrets::account_of(t).is_some() {
        return;
    }
    if crate::secrets::write(TOKEN_ACCOUNT, t).is_ok() {
        let s = Settings { token: crate::secrets::marker(TOKEN_ACCOUNT), ..s };
        if let (Ok(text), Ok(path)) = (serde_json::to_string_pretty(&s), settings_path(app)) {
            if crate::api::write_private(&path, text.as_bytes()).is_ok() {
                crate::store::drop_copies(&path); // the older copy still has the token
            }
        }
    }
}

/// The token itself, for cloudflared (read from the password store when the file holds a marker).
fn real_token(saved: &str) -> Result<String, String> {
    match crate::secrets::account_of(saved.trim()) {
        Some(a) => crate::secrets::read(a)?.ok_or_else(|| "Your tunnel token isn't saved on this computer any more. Paste it again in Share online.".to_string()),
        None => Ok(saved.trim().to_string()),
    }
}

// ---------------- the share server ----------------

struct Limits {
    per_hour: u32,
    max_tokens: u32,
    max_queue: u64,
}

struct Gate {
    busy: Mutex<bool>,
    cv: Condvar,
}

fn json_response(code: u16, v: Value) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    tiny_http::Response::from_string(v.to_string())
        .with_status_code(code)
        .with_header(tiny_http::Header::from_bytes("Content-Type", "application/json").unwrap())
}

fn start_server(
    settings: &Settings,
    engine_port: Arc<dyn Fn() -> Option<u16> + Send + Sync>,
    stop: Arc<AtomicBool>,
    served: Arc<AtomicU64>,
    waiting: Arc<AtomicU64>,
    api: Option<Arc<crate::api::Ctx>>,
    restarting: bool,
) -> Result<Arc<tiny_http::Server>, String> {
    // Started again: the old threads finish the answer they're on before the port is free.
    let server = crate::api::bind_retrying(settings.port, if restarting { 25 } else { 0 })
        .map_err(|e| format!("Port {} is busy ({e}). Choose another port in the settings.", settings.port))?;
    let server = Arc::new(server);
    let page = PAGE.replace(
        "[YOUR WEBSITE]/#download",
        if settings.download_link.is_empty() { "#" } else { &settings.download_link },
    );
    let limits = Arc::new(Limits {
        per_hour: settings.per_hour.max(1),
        max_tokens: settings.max_tokens.clamp(32, 2000),
        max_queue: settings.max_queue as u64,
    });
    let hits: Arc<Mutex<HashMap<String, VecDeque<Instant>>>> = Arc::default();
    let gate = Arc::new(Gate { busy: Mutex::new(false), cv: Condvar::new() });

    // A few worker threads; answers themselves are one at a time (the gate). At most WAITERS of them wait
    // for an answer, so the page and the API always have a thread free.
    for _ in 0..WORKERS {
        let server = server.clone();
        let page = page.clone();
        let (limits, hits, gate) = (limits.clone(), hits.clone(), gate.clone());
        let (engine_port, stop, served, waiting) = (engine_port.clone(), stop.clone(), served.clone(), waiting.clone());
        let api = api.clone();
        std::thread::spawn(move || loop {
            if stop.load(Ordering::Relaxed) {
                break;
            }
            let Ok(Some(mut req)) = server.recv_timeout(Duration::from_millis(500)) else { continue };
            let url = req.url().to_string();
            let method = req.method().clone();
            // The API (key required), when the owner allowed it online.
            if let Some(ctx) = api.as_ref().filter(|c| c.online.load(Ordering::Relaxed)) {
                if url.starts_with("/v1/") || url == "/v1" {
                    crate::api::handle(req, ctx);
                    continue;
                }
            }
            let resp = if method == tiny_http::Method::Get && (url == "/" || url == "/index.html") {
                let r = tiny_http::Response::from_string(page.clone())
                    .with_header(tiny_http::Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
                let _ = req.respond(r);
                continue;
            } else if method == tiny_http::Method::Post && url == "/api/chat" {
                // The running model, for its own settings (the API context knows it).
                let model = api.as_ref().and_then(|c| (c.model)());
                handle_chat(&mut req, &limits, &hits, &gate, &*engine_port, &served, &waiting, model.as_deref())
            } else {
                json_response(404, json!({ "error": "Not found" }))
            };
            let _ = req.respond(resp);
        });
    }
    Ok(server)
}

const WORKERS: usize = 8;
const WAITERS: u64 = 5;
/// Visitors remembered for the hourly limit; past this, ones with no question in the last hour are dropped.
const MAX_VISITORS: usize = 5000;

#[allow(clippy::too_many_arguments)]
fn handle_chat(
    req: &mut tiny_http::Request,
    limits: &Limits,
    hits: &Mutex<HashMap<String, VecDeque<Instant>>>,
    gate: &Gate,
    engine_port: &(dyn Fn() -> Option<u16> + Send + Sync),
    served: &AtomicU64,
    waiting: &AtomicU64,
    model: Option<&str>,
) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    if !crate::licence::chat_allowed() {
        return json_response(402, json!({ "error": "This New Horizon demo is paused right now." }));
    }
    let ip = req
        .headers()
        .iter()
        .find(|h| h.field.equiv("CF-Connecting-IP"))
        .map(|h| h.value.to_string())
        .unwrap_or_else(|| req.remote_addr().map(|a| a.ip().to_string()).unwrap_or_default());
    let hour = Duration::from_secs(3600);
    {
        let mut map = hits.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() >= MAX_VISITORS {
            // Visitors with nothing in the last hour are forgotten; if every one is recent, new ones wait.
            map.retain(|_, q| q.back().is_some_and(|t| t.elapsed() <= hour));
            if map.len() >= MAX_VISITORS && !map.contains_key(&ip) {
                return json_response(503, json!({ "error": "The demo is busy right now. Please try again in a minute." }));
            }
        }
        let q = map.entry(ip.clone()).or_default();
        while q.front().is_some_and(|t| t.elapsed() > hour) {
            q.pop_front();
        }
        if q.len() as u32 >= limits.per_hour {
            return json_response(429, json!({ "error": format!("You've reached the limit of {} questions an hour. Download New Horizon to use it without limits.", limits.per_hour) }));
        }
    }
    let mut body = String::new();
    let _ = req.as_reader().take(200_000).read_to_string(&mut body);
    let data: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
    let mut msgs = vec![json!({ "role": "system", "content": "You are New Horizon, a helpful assistant. This is a public demo running on one person's computer. Keep answers short and friendly." })];
    for m in data["messages"].as_array().cloned().unwrap_or_default().iter().rev().take(6).rev() {
        let role = m["role"].as_str().unwrap_or("");
        if let (true, Some(c)) = (role == "user" || role == "assistant", m["content"].as_str()) {
            msgs.push(json!({ "role": role, "content": c.chars().take(2000).collect::<String>() }));
        }
    }
    if msgs.len() < 2 || msgs.last().unwrap()["role"] != "user" {
        return json_response(400, json!({ "error": "Ask a question first." }));
    }
    // A place in the line, taken in one step (several visitors at once could all pass a separate check and
    // take every thread, leaving none for the page).
    let cap = limits.max_queue.min(WAITERS);
    if waiting.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |w| (w < cap).then_some(w + 1)).is_err() {
        return json_response(503, json!({ "error": "The demo is busy right now. Please try again in a minute." }));
    }
    // Counted toward the hourly limit only now that it is taken (and given back if no answer comes).
    hits.lock().unwrap_or_else(|e| e.into_inner()).entry(ip.clone()).or_default().push_back(Instant::now());
    // 6. Wait our turn, one answer at a time, but not past what Cloudflare waits for (about 100 seconds):
    // a visitor who has gone doesn't use the engine or a question of their hour.
    {
        let deadline = Instant::now() + Duration::from_secs(80);
        let mut busy = gate.busy.lock().unwrap();
        while *busy {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                drop(busy);
                waiting.fetch_sub(1, Ordering::Relaxed);
                if let Some(q) = hits.lock().unwrap_or_else(|e| e.into_inner()).get_mut(&ip) {
                    q.pop_back();
                }
                return json_response(503, json!({ "error": "The demo is busy right now. Please try again in a minute." }));
            }
            busy = gate.cv.wait_timeout(busy, left).unwrap().0;
        }
        *busy = true;
    }
    let result = (|| -> Result<String, String> {
        let _busy = crate::idle::Busy::new();
        let port = crate::idle::port(engine_port, false).ok_or("The AI is starting or switched off. Please try again shortly.")?;
        // No thinking (it would use the small answer budget up), the model's own settings, and only the latest
        // messages that fit what it can see (sampling.rs). cache_prompt: the BitNet engine's llama.cpp re-reads
        // the whole conversation without it (off by default there).
        let context = model.and_then(crate::models::spec).map_or(4096, crate::sampling::context);
        let body = crate::sampling::share_body(model, msgs.clone(), limits.max_tokens, context);
        // Under Cloudflare's wait for an answer: past it the visitor has gone anyway.
        let resp: Value = crate::enginekey::with_key(crate::enginekey::local().post(&format!("http://127.0.0.1:{port}/v1/chat/completions")))
            .timeout(Duration::from_secs(95))
            .send_json(body)
            .map_err(|_| "The AI is offline at the moment. Please try again later.".to_string())?
            .into_json()
            .map_err(|e| e.to_string())?;
        Ok(resp["choices"][0]["message"]["content"].as_str().unwrap_or("").trim().to_string())
    })();
    {
        *gate.busy.lock().unwrap() = false;
        gate.cv.notify_one();
    }
    waiting.fetch_sub(1, Ordering::Relaxed);
    match result {
        Ok(answer) => {
            served.fetch_add(1, Ordering::Relaxed);
            json_response(200, json!({ "answer": answer }))
        }
        Err(e) => {
            if let Some(q) = hits.lock().unwrap_or_else(|e| e.into_inner()).get_mut(&ip) {
                q.pop_back();
            }
            json_response(502, json!({ "error": e }))
        }
    }
}

// ---------------- cloudflared ----------------

/// cloudflared's arguments, and the tunnel token for its TUNNEL_TOKEN variable: a token on the command
/// line can be read by every program on the computer (the process list); n-security.
fn tunnel_command(settings: &Settings, local: &str) -> (Vec<String>, Option<String>) {
    if settings.mode == "token" {
        (["tunnel", "--no-autoupdate", "run"].map(String::from).to_vec(), Some(settings.token.trim().to_string()))
    } else {
        (["tunnel", "--no-autoupdate", "--url", local].map(String::from).to_vec(), None)
    }
}

fn cloudflared_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("bin");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(if cfg!(windows) { "cloudflared.exe" } else { "cloudflared" }))
}

fn cloudflared_on_path() -> Option<PathBuf> {
    let name = if cfg!(windows) { "cloudflared.exe" } else { "cloudflared" };
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths).map(|p| p.join(name)).find(|p| p.is_file())
    })
}

/// Cloudflare's connector, pinned (n-verify) to one release instead of "latest", with the size and
/// SHA-256 of each file we fetch, so a damaged or swapped download is never run.
pub const CLOUDFLARED_VERSION: &str = "2026.12.0";

pub struct Connector {
    /// The release file for this computer.
    pub asset: &'static str,
    pub size: u64,
    pub sha256: &'static str,
    /// The program itself (inside the .tgz on a Mac; the same file elsewhere): checked again before
    /// each use (remembered after the first check, verify.rs).
    pub bin_size: u64,
    pub bin_sha256: &'static str,
}

// cloudflared 2026.12.0 (built 2026-12-03), files from github.com/cloudflare/cloudflared/releases/download/2026.12.0/.
// Sizes and SHA-256 measured on the release files (Dec 11, 2026). The release has no Windows ARM file, so
// Windows on ARM uses the x64 program (Windows 11 runs it under its built-in x64 emulation).
const WIN_X64: Connector = Connector {
    asset: "cloudflared-windows-amd64.exe",
    size: 55_584_112,
    sha256: "d0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba",
    bin_size: 55_584_112,
    bin_sha256: "d0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba",
};
const MAC_ARM: Connector = Connector {
    asset: "cloudflared-darwin-arm64.tgz",
    size: 19_979_778,
    sha256: "898c3fbb9660b56c1badc03e9cb978e9c503c206dc9ce611126da681de726d60",
    bin_size: 39_678_976,
    bin_sha256: "95b34a85e06aa1d11e3b62fc305fa41078f33db0774f9c6ef5a298f52b1ba9dc",
};
const MAC_X64: Connector = Connector {
    asset: "cloudflared-darwin-amd64.tgz",
    size: 21_901_409,
    sha256: "09d1bf18ac1659e14d008e4111be2e312b0227173ace39f96219c8e1fa3bf5a7",
    bin_size: 42_676_272,
    bin_sha256: "0a36e20797f48bf8db09baa95a99a5f1293ebdc027b46ad9bc82b3166e0d791b",
};
const LINUX_X64: Connector = Connector {
    asset: "cloudflared-linux-amd64",
    size: 40_420_102,
    sha256: "55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef",
    bin_size: 40_420_102,
    bin_sha256: "55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef",
};
const LINUX_ARM: Connector = Connector {
    asset: "cloudflared-linux-arm64",
    size: 37_846_263,
    sha256: "113022beb797eb4bb1fa4a32f451aac7ea013dbfad1a55ee22b59c424bf2d373",
    bin_size: 37_846_263,
    bin_sha256: "113022beb797eb4bb1fa4a32f451aac7ea013dbfad1a55ee22b59c424bf2d373",
};

fn connector_for(os: &str, arch: &str) -> Result<&'static Connector, String> {
    Ok(match (os, arch) {
        ("windows", "x86_64" | "aarch64") => &WIN_X64,
        ("macos", "aarch64") => &MAC_ARM,
        ("macos", "x86_64") => &MAC_X64,
        ("linux", "x86_64") => &LINUX_X64,
        ("linux", "aarch64") => &LINUX_ARM,
        (os, arch) => return Err(format!("Sharing isn't available on {os}/{arch} yet.")),
    })
}

fn connector_url(c: &Connector) -> String {
    format!("https://github.com/cloudflare/cloudflared/releases/download/{CLOUDFLARED_VERSION}/{}", c.asset)
}

/// Checks the downloaded release file, then saves the program to `tmp` and checks it too.
/// Err(verify::DAMAGED) when either doesn't match.
fn save_connector(c: &Connector, bytes: &[u8], tmp: &std::path::Path) -> Result<(), String> {
    let mut sum = crate::verify::Running::default();
    sum.update(bytes);
    if !sum.matches(c.size, c.sha256) {
        return Err(crate::verify::DAMAGED.into());
    }
    if c.asset.ends_with(".tgz") {
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(bytes));
        let mut found = false;
        for entry in archive.entries().map_err(|e| e.to_string())? {
            let mut entry = entry.map_err(|e| e.to_string())?;
            let is_bin = entry.path().map(|p| p.file_name().is_some_and(|n| n == "cloudflared")).unwrap_or(false);
            if is_bin {
                entry.unpack(tmp).map_err(|e| e.to_string())?;
                found = true;
                break;
            }
        }
        if !found {
            return Err("The connector download was not in the expected format.".into());
        }
    } else {
        std::fs::write(tmp, bytes).map_err(|e| e.to_string())?;
    }
    if !crate::verify::check(tmp, c.bin_size, c.bin_sha256).unwrap_or(false) {
        let _ = std::fs::remove_file(tmp);
        crate::verify::forget(tmp);
        return Err(crate::verify::DAMAGED.into());
    }
    Ok(())
}

/// Use an installed cloudflared, or download Cloudflare's official one (the pinned release) once.
fn ensure_cloudflared<R: Runtime>(app: &AppHandle<R>, status: &dyn Fn(&str, Option<String>)) -> Result<PathBuf, String> {
    if let Some(p) = cloudflared_on_path() {
        return Ok(p);
    }
    let dest = cloudflared_path(app)?;
    let c = connector_for(std::env::consts::OS, std::env::consts::ARCH)?;
    if dest.exists() {
        // Checked once, then remembered. A copy that isn't the pinned release (earlier versions fetched
        // "latest") or was changed is replaced.
        if crate::verify::check(&dest, c.bin_size, c.bin_sha256).unwrap_or(false) {
            return Ok(dest);
        }
        let _ = std::fs::remove_file(&dest);
        crate::verify::forget(&dest);
    }
    status("preparing", Some("Downloading Cloudflare's connector (about 40 MB, one time only)…".into()));
    let url = connector_url(c);
    let tmp = dest.with_extension("part");
    // A damaged download is fetched once more before giving up.
    let mut tries = 0;
    loop {
        let resp = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(20))
            .build()
            .get(&url)
            .timeout(Duration::from_secs(600))
            .call()
            .map_err(|e| format!("Couldn't download Cloudflare's connector: {e}"))?;
        let mut bytes = Vec::new();
        // Never more than the pinned size (plus one byte, so a bigger file shows as damaged).
        resp.into_reader()
            .take(c.size + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("Download interrupted: {e}"))?;
        match save_connector(c, &bytes, &tmp) {
            Ok(()) => break,
            Err(e) if e == crate::verify::DAMAGED && tries == 0 => tries += 1,
            Err(e) => return Err(e),
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    }
    crate::fsretry::rename_download_blocking(&tmp, &dest).map_err(|e| e.to_string())?;
    crate::verify::forget(&tmp);
    crate::verify::remember(&dest, c.bin_sha256);
    Ok(dest)
}

fn find_quick_url(line: &str) -> Option<String> {
    let start = line.find("https://")?;
    let rest = &line[start..];
    let end = rest.find(|c: char| c.is_whitespace() || c == '|').unwrap_or(rest.len());
    let url = &rest[..end];
    (url.contains(".trycloudflare.com")).then(|| url.to_string())
}

// ---------------- start / stop ----------------

pub fn start<R: Runtime>(
    app: AppHandle<R>,
    engine_port: Arc<dyn Fn() -> Option<u16> + Send + Sync>,
    api: Option<Arc<crate::api::Ctx>>,
) -> Result<(), String> {
    let share = app.state::<Share>();
    let was_running = share.server.lock().unwrap().is_some();
    stop(&app);
    let settings = load_settings(&app);
    let set = |state: &str, message: Option<String>| {
        let share = app.state::<Share>();
        let mut st = share.status.lock().unwrap();
        st.state = state.into();
        st.message = message;
        let snapshot = st.clone();
        drop(st);
        let _ = app.emit("share-status", snapshot);
    };

    let flag = Arc::new(AtomicBool::new(false));
    *share.stop.lock().unwrap_or_else(|e| e.into_inner()) = flag.clone();
    share.served.store(0, Ordering::Relaxed);
    let server = start_server(&settings, engine_port, flag, share.served.clone(), share.waiting.clone(), api, was_running)
        .inspect_err(|e| set("error", Some(e.clone())))?;
    *share.server.lock().unwrap() = Some(server);

    let exe = ensure_cloudflared(&app, &set).inspect_err(|e| {
        set("error", Some(e.clone()));
    })?;
    set("starting", Some("Connecting to Cloudflare…".into()));

    let local = format!("http://127.0.0.1:{}", settings.port);
    let mut cmd = Command::new(exe);
    let mut settings = settings;
    if settings.mode == "token" {
        settings.token = real_token(&settings.token).inspect_err(|e| set("error", Some(e.clone())))?;
    }
    let (args, token) = tunnel_command(&settings, &local);
    cmd.args(args);
    if let Some(t) = token {
        cmd.env("TUNNEL_TOKEN", t);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Couldn't start Cloudflare's connector: {e}"))
        .inspect_err(|e| set("error", Some(e.clone())))?;
    let stderr = child.stderr.take();
    *share.tunnel.lock().unwrap() = Some(child);

    // Watch the connector's log for the address / connection.
    let handle = app.clone();
    let token_mode = settings.mode == "token";
    let hostname = settings.hostname.trim().trim_start_matches("https://").trim_end_matches('/').to_string();
    std::thread::spawn(move || {
        let Some(stderr) = stderr else { return };
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            let share = handle.state::<Share>();
            let mut st = share.status.lock().unwrap();
            let mut changed = false;
            if !token_mode {
                if let Some(url) = find_quick_url(&line) {
                    st.url = Some(url);
                    st.state = "online".into();
                    st.message = None;
                    changed = true;
                }
            } else if line.contains("Registered tunnel connection") && st.state != "online" {
                st.state = "online".into();
                st.url = (!hostname.is_empty()).then(|| format!("https://{hostname}"));
                st.message = None;
                changed = true;
            }
            if line.contains("quick tunnel provisioning failed") || line.contains("Tunnelstore request failed") {
                st.state = "error".into();
                st.message = Some(if line.contains("429") {
                    "Cloudflare's free quick addresses are busy right now. Try again in a few minutes, or use your own domain.".into()
                } else {
                    "Cloudflare couldn't create a quick address. Check the internet connection and try again.".into()
                });
                changed = true;
            }
            if line.contains("Unauthorized") || line.contains("Invalid tunnel secret") || line.contains("failed to unmarshal") {
                st.state = "error".into();
                st.message = Some("Cloudflare didn't accept the tunnel token. Copy it again from the Cloudflare dashboard.".into());
                changed = true;
            }
            if changed {
                let _ = handle.emit("share-status", st.clone());
            }
        }
        // The connector exited.
        let share = handle.state::<Share>();
        let mut st = share.status.lock().unwrap();
        if st.state != "off" && st.state != "error" {
            st.state = "error".into();
            st.url = None;
            st.message = Some("The connection to Cloudflare closed. Press Start sharing to try again.".into());
            let _ = handle.emit("share-status", st.clone());
        }
    });
    Ok(())
}

pub fn stop<R: Runtime>(app: &AppHandle<R>) {
    let share = app.state::<Share>();
    share.stop.lock().unwrap_or_else(|e| e.into_inner()).store(true, Ordering::Relaxed);
    if let Some(mut child) = share.tunnel.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    if let Some(server) = share.server.lock().unwrap().take() {
        server.unblock();
    }
    let mut st = share.status.lock().unwrap();
    *st = Status { state: "off".into(), ..Default::default() };
    let _ = app.emit("share-status", st.clone());
}

pub fn status<R: Runtime>(app: &AppHandle<R>) -> Status {
    let share = app.state::<Share>();
    let mut st = share.status.lock().unwrap().clone();
    if st.state.is_empty() {
        st.state = "off".into();
    }
    st.served = share.served.load(Ordering::Relaxed);
    st.waiting = share.waiting.load(Ordering::Relaxed);
    st
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tunnel_token_stays_off_the_command_line() {
        let s = Settings { mode: "token".into(), token: " eyJsecret ".into(), ..Settings::default() };
        let (args, token) = tunnel_command(&s, "http://127.0.0.1:8787");
        assert_eq!(args, ["tunnel", "--no-autoupdate", "run"]);
        assert_eq!(token.as_deref(), Some("eyJsecret"));
        let (args, token) = tunnel_command(&Settings::default(), "http://127.0.0.1:8787");
        assert_eq!(args, ["tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:8787"]);
        assert!(token.is_none());
    }

    /// Needs a running engine: LEGEND_SHARE_TEST_ENGINE=<port>.
    #[test]
    fn share_server_answers_and_limits() {
        let Ok(port) = std::env::var("LEGEND_SHARE_TEST_ENGINE") else { return };
        let port: u16 = port.parse().unwrap();
        let settings = Settings { port: 18787, per_hour: 2, ..Default::default() };
        let stop = Arc::new(AtomicBool::new(false));
        let served = Arc::new(AtomicU64::new(0));
        let waiting = Arc::new(AtomicU64::new(0));
        let server = start_server(&settings, Arc::new(move || Some(port)), stop.clone(), served.clone(), waiting, None, false).unwrap();
        let page = ureq::get("http://127.0.0.1:18787/").call().unwrap().into_string().unwrap();
        assert!(page.contains("New Horizon"));
        let ask = || ureq::post("http://127.0.0.1:18787/api/chat")
            .set("CF-Connecting-IP", "9.9.9.9")
            .send_json(json!({ "messages": [{ "role": "user", "content": "Say hi in three words." }] }));
        let first: Value = ask().unwrap().into_json().unwrap();
        println!("answer: {}", first["answer"]);
        assert!(!first["answer"].as_str().unwrap().is_empty());
        ask().unwrap();
        match ask() {
            Err(ureq::Error::Status(429, _)) => {}
            other => panic!("expected limit, got {other:?}"),
        }
        assert_eq!(served.load(Ordering::Relaxed), 2);
        // The engine's own API is not reachable through the share server.
        assert!(matches!(ureq::get("http://127.0.0.1:18787/v1/models").call(), Err(ureq::Error::Status(404, _))));
        stop.store(true, Ordering::Relaxed);
        server.unblock();
    }

    /// Every platform gets a pinned release file (never "latest") with its size and SHA-256.
    #[test]
    fn connector_is_pinned() {
        for (os, arch) in [("windows", "x86_64"), ("windows", "aarch64"), ("macos", "aarch64"), ("macos", "x86_64"), ("linux", "x86_64"), ("linux", "aarch64")] {
            let c = connector_for(os, arch).unwrap();
            let url = connector_url(c);
            assert!(url.starts_with("https://github.com/cloudflare/cloudflared/releases/download/2026.12.0/"), "{url}");
            assert!(!url.contains("latest"));
            for sha in [c.sha256, c.bin_sha256] {
                assert_eq!(sha.len(), 64);
                assert!(sha.chars().all(|ch| ch.is_ascii_hexdigit() && !ch.is_ascii_uppercase()));
            }
            assert!(c.size > 10_000_000 && c.bin_size >= c.size);
            if !c.asset.ends_with(".tgz") {
                assert_eq!((c.size, c.sha256), (c.bin_size, c.bin_sha256));
            }
        }
        assert!(connector_for("freebsd", "x86_64").is_err());
    }

    /// A release file that doesn't match its SHA-256 or size is refused and nothing is saved; a matching
    /// one is saved (and its program checked) for both a plain file and a Mac .tgz.
    #[test]
    fn connector_download_is_checked() {
        use sha2::{Digest, Sha256};
        let dir = std::env::temp_dir().join(format!("nh-cf-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let tmp = dir.join("cloudflared.part");
        let body = b"#!/bin/sh\necho pretend connector\n".to_vec();
        let sha: &'static str = Box::leak(hex::encode(Sha256::digest(&body)).into_boxed_str());
        let plain = Connector { asset: "cloudflared-linux-amd64", size: body.len() as u64, sha256: sha, bin_size: body.len() as u64, bin_sha256: sha };
        assert_eq!(save_connector(&plain, &body, &tmp), Ok(()));
        assert_eq!(std::fs::read(&tmp).unwrap(), body);
        std::fs::remove_file(&tmp).unwrap();
        let mut bad = body.clone();
        bad[3] ^= 1;
        assert_eq!(save_connector(&plain, &bad, &tmp).unwrap_err(), crate::verify::DAMAGED);
        assert_eq!(save_connector(&plain, &body[..10], &tmp).unwrap_err(), crate::verify::DAMAGED);
        assert!(!tmp.exists());

        // A .tgz holding the program: the archive and the program inside are both checked.
        let mut tgz = Vec::new();
        {
            let gz = flate2::write::GzEncoder::new(&mut tgz, flate2::Compression::fast());
            let mut t = tar::Builder::new(gz);
            let mut h = tar::Header::new_gnu();
            h.set_size(body.len() as u64);
            h.set_mode(0o755);
            h.set_cksum();
            t.append_data(&mut h, "cloudflared", &body[..]).unwrap();
            t.into_inner().unwrap().finish().unwrap();
        }
        let tsha: &'static str = Box::leak(hex::encode(Sha256::digest(&tgz)).into_boxed_str());
        let mac = Connector { asset: "cloudflared-darwin-arm64.tgz", size: tgz.len() as u64, sha256: tsha, bin_size: body.len() as u64, bin_sha256: sha };
        assert_eq!(save_connector(&mac, &tgz, &tmp), Ok(()));
        assert_eq!(std::fs::read(&tmp).unwrap(), body);
        std::fs::remove_file(&tmp).unwrap();
        let wrong_bin = Connector { bin_sha256: tsha, ..mac };
        assert_eq!(save_connector(&wrong_bin, &tgz, &tmp).unwrap_err(), crate::verify::DAMAGED);
        assert!(!tmp.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn finds_quick_tunnel_address() {
        let line = "2026-12-10T15:00:00Z INF |  https://calm-river-test.trycloudflare.com                                 |";
        assert_eq!(find_quick_url(line).as_deref(), Some("https://calm-river-test.trycloudflare.com"));
        assert_eq!(find_quick_url("INF Requesting new quick Tunnel on trycloudflare.com..."), None);
        assert_eq!(find_quick_url("see https://www.cloudflare.com/website-terms/"), None);
    }
}
