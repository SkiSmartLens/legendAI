//! "API": lets other programs use the AI running in this app through an
//! OpenAI-compatible API, protected by an API key.
//!
//!   program → http://127.0.0.1:8788/v1 (key checked here) → engine
//!
//! Optionally the same API is reachable through the "Share online" address
//! (https://<address>/v1), still protected by the key. The engine itself never
//! listens anywhere but 127.0.0.1 on a random port.
//!
//! The local server also serves New Horizon's chat page for web browsers on `/`
//! (see browser.rs); it gets the key through a one-time pairing code.

use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime};

#[derive(Serialize, Deserialize, Clone)]
pub struct Settings {
    /// Start the API when the app starts.
    pub enabled: bool,
    pub port: u16,
    pub key: String,
    /// Also answer on the Share online address (…/v1).
    pub online: bool,
    /// The browser extension's own secret for doing steps in your browser (/nh/tabs/*), handed over only
    /// when it is paired: a program given the API key can't take those steps over. New with every new key.
    #[serde(default)]
    pub tabs: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { enabled: false, port: 8788, key: new_key(), online: false, tabs: new_key() }
    }
}

/// The extension's secret now in use (Settings.tabs).
static TABS: Mutex<String> = Mutex::new(String::new());
fn tabs_ok(req: &tiny_http::Request) -> bool {
    let want = TABS.lock().unwrap_or_else(|e| e.into_inner()).clone();
    !want.is_empty() && header_value(req, "X-NH-Tabs").is_some_and(|got| same(got.trim(), &want))
}

#[derive(Serialize, Clone, Default)]
pub struct Status {
    pub running: bool,
    pub url: Option<String>,
    pub error: Option<String>,
    pub requests: u64,
}

/// Everything a request needs to be answered.
pub struct Ctx {
    pub key: Arc<Mutex<String>>,
    pub engine_port: Arc<dyn Fn() -> Option<u16> + Send + Sync>,
    pub model: Arc<dyn Fn() -> Option<String> + Send + Sync>,
    pub requests: Arc<AtomicU64>,
    /// Whether the Share online address may answer API requests too.
    pub online: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Api {
    server: Mutex<Option<Arc<tiny_http::Server>>>,
    /// The running server's own stop flag (a new one for each start, so old threads see their stop).
    stop: Mutex<Arc<AtomicBool>>,
    pub requests: Arc<AtomicU64>,
    /// The current key, shared with running servers so a new key takes effect at once.
    pub key: Arc<Mutex<String>>,
    pub online: Arc<AtomicBool>,
    status: Mutex<Status>,
    /// One-time codes that let the extension's connect page get the key (extension.rs).
    pub pairing: Arc<crate::extension::Pairing>,
}

/// A new random key like `lgd-3f9a…` (40 hex characters).
pub fn new_key() -> String {
    let mut bytes = [0u8; 20];
    getrandom::getrandom(&mut bytes).expect("random numbers unavailable");
    format!("lgd-{}", hex::encode(bytes))
}

// ---------------- settings ----------------

fn settings_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("api.json"))
}

pub fn load_settings<R: Runtime>(app: &AppHandle<R>) -> Settings {
    let loaded: Option<Settings> = settings_path(app)
        .ok()
        .and_then(|p| crate::store::read_file(&p))
        .and_then(|t| serde_json::from_str(&t).ok());
    match loaded {
        Some(s) if s.key.len() >= 20 && s.tabs.len() >= 20 => {
            *TABS.lock().unwrap_or_else(|e| e.into_inner()) = s.tabs.clone();
            s
        }
        Some(s) if s.key.len() >= 20 => {
            // From before the extension had its own secret: one is made and kept.
            let s = Settings { tabs: new_key(), ..s };
            let _ = save_settings(app, &s);
            s
        }
        other => {
            // First use (or a damaged file): make a key and keep it.
            let s = Settings { key: new_key(), ..other.unwrap_or_default() };
            let _ = save_settings(app, &s);
            s
        }
    }
}

pub fn save_settings<R: Runtime>(app: &AppHandle<R>, s: &Settings) -> Result<(), String> {
    if !(1024..=65535).contains(&s.port) {
        return Err("Use a port between 1024 and 65535.".into());
    }
    // Spaces pasted around the key would make it never match (the header is read trimmed).
    let mut s = s.clone();
    s.key = s.key.trim().to_string();
    // A new key (or none kept yet) also makes a new extension secret: the extension connects again.
    let before: Option<Settings> = settings_path(app).ok().and_then(|p| crate::store::read_file(&p)).and_then(|t| serde_json::from_str(&t).ok());
    match before {
        // Same key: the extension's secret stays (settings saved from the page don't carry it).
        Some(b) if b.key == s.key && b.tabs.len() >= 20 => {
            if s.tabs.len() < 20 {
                s.tabs = b.tabs;
            }
        }
        Some(b) if b.key != s.key => s.tabs = new_key(),
        _ if s.tabs.len() < 20 => s.tabs = new_key(),
        _ => {}
    }
    let s = &s;
    if s.key.len() < 20 {
        return Err("The API key is too short. Press New key to make one.".into());
    }
    // Reachable from the internet, a key has to be hard to guess: one with too few different letters isn't.
    if s.enabled && s.online && s.key.chars().collect::<std::collections::HashSet<_>>().len() < 12 {
        return Err("This key is too easy to guess for use online. Press New key to make one.".into());
    }
    let text = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    let path = settings_path(app)?;
    write_private(&path, text.as_bytes()).map_err(|e| e.to_string())?;
    if let Some(api) = app.try_state::<Api>() {
        *api.key.lock().unwrap() = s.key.clone();
        api.online.store(s.enabled && s.online, Ordering::Relaxed);
    }
    *TABS.lock().unwrap_or_else(|e| e.into_inner()) = s.tabs.clone();
    Ok(())
}

/// Writes a file that holds a key so only this user can read it, from the moment it is made (writing
/// first and narrowing it after left a moment where others could read a new file; n-security), and
/// so that a crash mid-write keeps the last good copy (store.rs write_file; n-quit).
pub fn write_private(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    crate::store::write_file(path, bytes, true)
}

// ---------------- request handling ----------------

type Resp = tiny_http::Response<Box<dyn Read + Send>>;

fn header(name: &str, value: &str) -> tiny_http::Header {
    tiny_http::Header::from_bytes(name, value).unwrap()
}

fn with_cors(r: Resp) -> Resp {
    r.with_header(header("Access-Control-Allow-Origin", "*"))
        .with_header(header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Api-Key"))
        .with_header(header("Access-Control-Allow-Methods", "GET, POST, OPTIONS"))
        // Chrome asks a server on this computer to confirm that a public site (like New Horizon's own
        // website, "My app") may talk to it (Private Network Access). The key is still required.
        .with_header(header("Access-Control-Allow-Private-Network", "true"))
}

fn json_resp(code: u16, v: Value) -> Resp {
    let body: Box<dyn Read + Send> = Box::new(std::io::Cursor::new(v.to_string().into_bytes()));
    with_cors(tiny_http::Response::new(
        tiny_http::StatusCode(code),
        vec![header("Content-Type", "application/json")],
        body,
        None,
        None,
    ))
}

fn error(code: u16, kind: &str, message: &str) -> Resp {
    json_resp(code, json!({ "error": { "message": message, "type": kind, "code": kind } }))
}

/// Same length and same bytes, without stopping at the first difference.
pub fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn key_from(req: &tiny_http::Request) -> Option<String> {
    for h in req.headers() {
        if h.field.equiv("Authorization") {
            let v = h.value.as_str().trim();
            let v = v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")).unwrap_or(v);
            return Some(v.trim().to_string());
        }
        if h.field.equiv("X-Api-Key") {
            return Some(h.value.as_str().trim().to_string());
        }
    }
    None
}

/// The public id of a model, e.g. "legend-ai-plus".
pub fn model_id(internal: &str) -> String {
    match internal {
        "legend" => "legend-ai".into(),
        other => format!("legend-ai-{other}"),
    }
}

/// Answers one API request (path starts with /v1). Responds on `req` itself so that
/// streamed answers (stream: true) are passed on as they are written.
pub fn handle(mut req: tiny_http::Request, ctx: &Ctx) {
    let method = req.method().clone();
    let path = req.url().split('?').next().unwrap_or("").trim_end_matches('/').to_string();

    if method == tiny_http::Method::Options {
        let empty: Box<dyn Read + Send> = Box::new(std::io::empty());
        let _ = req.respond(with_cors(tiny_http::Response::new(tiny_http::StatusCode(204), vec![], empty, Some(0), None)));
        return;
    }
    match key_from(&req) {
        Some(k) if same(&k, &ctx.key.lock().unwrap()) => {}
        Some(_) => {
            let _ = req.respond(error(401, "invalid_api_key", "Incorrect API key. Copy it again from New Horizon → API keys."));
            return;
        }
        None => {
            let _ = req.respond(error(401, "missing_api_key", "Send your New Horizon API key as: Authorization: Bearer <key>"));
            return;
        }
    }
    ctx.requests.fetch_add(1, Ordering::Relaxed);
    // Answers are one at a time anyway (the engine has one slot): past a few waiting, say so instead of
    // tying up every thread (the chat page, pairing and the extension share them).
    static IN_FLIGHT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    struct Slot;
    impl Drop for Slot {
        fn drop(&mut self) {
            IN_FLIGHT.fetch_sub(1, Ordering::SeqCst);
        }
    }
    if IN_FLIGHT.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| (n < 4).then_some(n + 1)).is_err() {
        let _ = req.respond(error(429, "too_many_requests", "New Horizon is answering other requests. Try again in a moment (answers are one at a time)."));
        return;
    }
    let _slot = Slot;

    let current = (ctx.model)().map(|m| model_id(&m));
    let resp = match (method, path.as_str()) {
        (tiny_http::Method::Get, "/v1/models") => {
            let data: Vec<Value> = current
                .iter()
                .map(|id| json!({ "id": id, "object": "model", "created": 0, "owned_by": "legend-ai" }))
                .collect();
            json_resp(200, json!({ "object": "list", "data": data }))
        }
        (tiny_http::Method::Post, "/v1/chat/completions" | "/v1/completions") if !crate::licence::chat_allowed() => {
            error(402, "trial_ended", crate::licence::ENDED_MESSAGE)
        }
        (tiny_http::Method::Post, p @ ("/v1/chat/completions" | "/v1/completions")) => {
            // The model stays loaded until the whole answer is sent (idle.rs).
            let _busy = crate::idle::Busy::new();
            let resp = forward(&mut req, p, ctx, current);
            let _ = req.respond(resp);
            return;
        }
        _ => error(404, "not_found", "Not found. Use /v1/chat/completions, /v1/completions or /v1/models."),
    };
    let _ = req.respond(resp);
}

fn forward(req: &mut tiny_http::Request, path: &str, ctx: &Ctx, model: Option<String>) -> Resp {
    let mut body = String::new();
    if req.as_reader().take(20_000_000).read_to_string(&mut body).is_err() {
        return error(400, "invalid_request_error", "The request body must be UTF-8 JSON.");
    }
    let mut data: Value = match serde_json::from_str(&body) {
        Ok(v @ Value::Object(_)) => v,
        _ => return error(400, "invalid_request_error", "The request body must be a JSON object."),
    };
    // 0.6 (idle.rs): the model loads first if it was unloaded to save memory.
    let Some(port) = crate::idle::port(&*ctx.engine_port, crate::idle::has_pictures(&body)) else {
        return error(503, "engine_unavailable", "The AI is starting, switching models or stopped. Try again in a moment.");
    };
    // Answer with whichever model is active, and say so in the reply.
    if let Some(m) = &model {
        data["model"] = json!(m);
    }
    // Keep what the engine already read of this conversation (the BitNet engine's llama.cpp defaults this
    // to off, so without it every request reads the whole conversation again). A caller can still say no.
    if data.get("cache_prompt").is_none() {
        data["cache_prompt"] = json!(true);
    }
    // The running model's own recommended settings for what the caller didn't set, for the mode the request
    // asks for (thinking or not): the engine's defaults can only be one of the two (sampling.rs).
    if path == "/v1/chat/completions" {
        if let Some(id) = (ctx.model)() {
            crate::sampling::fill_request(&id, &mut data);
        }
    }
    // The engine's private key (enginekey.rs): the caller only ever sees this server's own key.
    // 9. No deadline for the whole answer (a slow computer streams for longer than 15 minutes): the agent waits
    // up to 10 minutes between bytes instead.
    let call = crate::enginekey::with_key(crate::enginekey::local().post(&format!("http://127.0.0.1:{port}{path}")))
        .set("Content-Type", "application/json")
        .send_string(&data.to_string());
    let upstream = match call {
        Ok(r) => r,
        Err(ureq::Error::Status(_, r)) => r,
        Err(_) => return error(503, "engine_unavailable", "The AI engine isn't answering. It may be out of memory."),
    };
    let code = upstream.status();
    let content_type = upstream.header("Content-Type").unwrap_or("application/json").to_string();
    let stream = content_type.starts_with("text/event-stream");
    let mut headers = vec![header("Content-Type", &content_type)];
    if stream {
        headers.push(header("Cache-Control", "no-cache"));
    }
    let reader: Box<dyn Read + Send> = Box::new(upstream.into_reader());
    // No length: sent in chunks, so streamed words arrive as they are written.
    with_cors(tiny_http::Response::new(tiny_http::StatusCode(code), headers, reader, None, None))
}

// ---------------- the browser page ----------------

fn header_value(req: &tiny_http::Request, name: &str) -> Option<String> {
    req.headers().iter().find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name)).map(|h| h.value.as_str().to_string())
}

fn plain(code: u16, v: Value) -> Resp {
    // No CORS headers: other websites can't read these answers.
    let body: Box<dyn Read + Send> = Box::new(std::io::Cursor::new(v.to_string().into_bytes()));
    tiny_http::Response::new(
        tiny_http::StatusCode(code),
        vec![header("Content-Type", "application/json"), header("Cache-Control", "no-store")],
        body,
        None,
        None,
    )
}

/// Everything on the local server that isn't /v1: the chat page, pairing and a short info
/// answer. Only for requests addressed to this computer by name (127.0.0.1 / localhost).
pub fn serve_local(mut req: tiny_http::Request, ctx: &Ctx, pairing: &crate::extension::Pairing, port: u16) {
    if !crate::extension::host_allowed(header_value(&req, "Host").as_deref(), port) {
        let _ = req.respond(plain(403, json!({ "error": format!("Open New Horizon at http://127.0.0.1:{port}/") })));
        return;
    }
    let path = req.url().split(['?', '#']).next().unwrap_or("").to_string();
    let resp = match (req.method().clone(), path.as_str()) {
        (tiny_http::Method::Get, "/" | "/index.html") => {
            let body: Box<dyn Read + Send> = Box::new(std::io::Cursor::new(crate::extension::page().into_bytes()));
            tiny_http::Response::new(
                tiny_http::StatusCode(200),
                vec![
                    header("Content-Type", "text/html; charset=utf-8"),
                    header("Cache-Control", "no-store"),
                    header("X-Frame-Options", "DENY"),
                    header("Referrer-Policy", "no-referrer"),
                    header(
                        "Content-Security-Policy",
                        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; \
                         connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
                    ),
                ],
                body,
                None,
                None,
            )
        }
        (tiny_http::Method::Post, "/pair") => {
            // JSON only: a browser must ask first before sending JSON from another site,
            // and this server never says yes (no CORS headers).
            let json_type = header_value(&req, "Content-Type").is_some_and(|t| t.starts_with("application/json"));
            let origin_ok = header_value(&req, "Origin").is_none_or(|o| {
                ["http://127.0.0.1", "http://localhost", "http://[::1]"].iter().any(|h| o == format!("{h}:{port}"))
            });
            let mut body = String::new();
            let _ = req.as_reader().take(4096).read_to_string(&mut body);
            let code = serde_json::from_str::<Value>(&body).ok().and_then(|v| v["code"].as_str().map(String::from));
            match code {
                Some(c) if json_type && origin_ok && pairing.take(&c) => {
                    plain(200, json!({ "key": ctx.key.lock().unwrap().clone(), "tabs": TABS.lock().unwrap_or_else(|e| e.into_inner()).clone() }))
                }
                _ => plain(403, json!({ "error": "That link has expired or was already used." })),
            }
        }
        (tiny_http::Method::Get, "/nh/info") => match key_from(&req) {
            // What the side panel needs: the model, whether it can use tools, its context size,
            // and the extension build this app carries (so an older extension can reload itself).
            Some(k) if same(&k, &ctx.key.lock().unwrap()) => {
                if header_value(&req, "X-NH-Extension").is_some() && tabs_ok(&req) {
                    pairing.mark_seen();
                }
                plain(200, info(ctx))
            }
            _ => plain(401, json!({ "error": "Connect again from the New Horizon app: Use in browser." })),
        },
        // 0.6 (tabsbridge.rs): the extension asks for steps to do in your browser, and sends back what happened.
        (tiny_http::Method::Get, "/nh/tabs/next") => match key_from(&req) {
            Some(k) if same(&k, &ctx.key.lock().unwrap()) && header_value(&req, "X-NH-Extension").is_some() && tabs_ok(&req) => {
                pairing.mark_seen();
                let b = crate::tabsbridge::bridge();
                match b.next(crate::tabsbridge::POLL) {
                    Some((id, step)) => plain(200, crate::tabsbridge::step_json(id, &step)),
                    None => plain(200, json!({ "id": null })),
                }
            }
            _ => plain(401, json!({ "error": "Connect again from the New Horizon app: Use in browser." })),
        },
        (tiny_http::Method::Post, "/nh/tabs/result") => match key_from(&req) {
            Some(k) if same(&k, &ctx.key.lock().unwrap()) && header_value(&req, "X-NH-Extension").is_some() && tabs_ok(&req) => {
                let mut body = String::new();
                let _ = req.as_reader().take(2_000_000).read_to_string(&mut body);
                let v: Value = serde_json::from_str(&body).unwrap_or_default();
                if crate::tabsbridge::bridge().answer_json(&v) {
                    plain(200, json!({ "ok": true }))
                } else {
                    plain(400, json!({ "error": "No step id." }))
                }
            }
            _ => plain(401, json!({ "error": "Connect again from the New Horizon app: Use in browser." })),
        },
        (tiny_http::Method::Get, "/info") => json_resp(
            200,
            json!({ "name": "New Horizon API", "base_url": "/v1", "help": "OpenAI-compatible. Send Authorization: Bearer <your key>." }),
        ),
        _ => plain(404, json!({ "error": "Not found. The chat is at / and the API at /v1." })),
    };
    let _ = req.respond(resp);
}

/// The running model and the extension build, for the side panel and the chat page.
pub fn info(ctx: &Ctx) -> Value {
    let model = (ctx.model)();
    let spec = model.as_deref().and_then(crate::models::spec);
    json!({
        "model": model.as_deref().map(model_id),
        "name": spec.map(|m| m.name),
        "tools": spec.map(|m| m.tools).unwrap_or(false),
        "context": spec.map(crate::sampling::context),
        "traits": model.as_deref().map(crate::models::traits),
        // Unloaded to save memory still counts as ready: it loads with the next question (idle.rs).
        "ready": (ctx.engine_port)().is_some() || crate::idle::asleep(),
        "version": env!("CARGO_PKG_VERSION"),
        "extension": crate::extension::version_info(),
    })
}

// ---------------- start / stop ----------------

pub fn ctx<R: Runtime>(
    app: &AppHandle<R>,
    engine_port: Arc<dyn Fn() -> Option<u16> + Send + Sync>,
    model: Arc<dyn Fn() -> Option<String> + Send + Sync>,
) -> Ctx {
    let api = app.state::<Api>();
    let s = load_settings(app);
    *api.key.lock().unwrap() = s.key;
    api.online.store(s.enabled && s.online, Ordering::Relaxed);
    Ctx { key: api.key.clone(), engine_port, model, requests: api.requests.clone(), online: api.online.clone() }
}

pub fn start<R: Runtime>(app: &AppHandle<R>, ctx: Ctx) -> Result<(), String> {
    let was_running = app.state::<Api>().server.lock().unwrap().is_some();
    stop(app);
    let api = app.state::<Api>();
    let settings = load_settings(app);
    // Started again: the old server's threads finish their current request (the extension's 20-second poll)
    // before its port is free.
    let bound = bind_retrying(settings.port, if was_running { 25 } else { 0 });
    let server = match bound {
        Ok(s) => Arc::new(s),
        Err(e) => {
            let msg = format!("Port {} is busy ({e}). Choose another port.", settings.port);
            *api.status.lock().unwrap() = Status { error: Some(msg.clone()), ..Default::default() };
            return Err(msg);
        }
    };
    let stop_flag = Arc::new(AtomicBool::new(false));
    *api.stop.lock().unwrap_or_else(|e| e.into_inner()) = stop_flag.clone();
    let ctx = Arc::new(ctx);
    let port = settings.port;
    for _ in 0..8 {
        let (server, stop, ctx, pairing) = (server.clone(), stop_flag.clone(), ctx.clone(), api.pairing.clone());
        std::thread::spawn(move || loop {
            if stop.load(Ordering::Relaxed) {
                break;
            }
            let Ok(Some(req)) = server.recv_timeout(Duration::from_millis(500)) else { continue };
            if req.url().starts_with("/v1") {
                handle(req, &ctx);
            } else {
                serve_local(req, &ctx, &pairing, port);
            }
        });
    }
    *api.server.lock().unwrap() = Some(server);
    *api.status.lock().unwrap() =
        Status { running: true, url: Some(format!("http://127.0.0.1:{}/v1", settings.port)), ..Default::default() };
    Ok(())
}

/// Bind 127.0.0.1:port, trying again for up to `secs` seconds while the port is still taken.
pub fn bind_retrying(port: u16, secs: u64) -> Result<tiny_http::Server, String> {
    let until = std::time::Instant::now() + Duration::from_secs(secs);
    loop {
        match tiny_http::Server::http(("127.0.0.1", port)) {
            Ok(s) => return Ok(s),
            Err(e) if std::time::Instant::now() >= until => return Err(e.to_string()),
            Err(_) => std::thread::sleep(Duration::from_millis(250)),
        }
    }
}

pub fn stop<R: Runtime>(app: &AppHandle<R>) {
    let api = app.state::<Api>();
    api.stop.lock().unwrap_or_else(|e| e.into_inner()).store(true, Ordering::Relaxed);
    if let Some(server) = api.server.lock().unwrap().take() {
        server.unblock();
    }
    *api.status.lock().unwrap() = Status::default();
}

pub fn status<R: Runtime>(app: &AppHandle<R>) -> Status {
    let api = app.state::<Api>();
    let mut st = api.status.lock().unwrap().clone();
    st.requests = api.requests.load(Ordering::Relaxed);
    st
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn key_files_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let d = std::env::temp_dir().join(format!("nh-private-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join("api.json");
        write_private(&f, b"{\"key\":\"a\"}").unwrap();
        assert_eq!(std::fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o600);
        // An older, readable file is narrowed and replaced.
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o644)).unwrap();
        write_private(&f, b"{}").unwrap();
        assert_eq!(std::fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "{}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn keys_are_random_and_compared_exactly() {
        let (a, b) = (new_key(), new_key());
        assert!(a.starts_with("lgd-") && a.len() == 44);
        assert_ne!(a, b);
        assert!(same(&a, &a.clone()));
        assert!(!same(&a, &b));
        assert!(!same(&a, &a[..43]));
        assert_eq!(model_id("legend"), "legend-ai");
        assert_eq!(model_id("plus"), "legend-ai-plus");
    }

    fn local_server(port: u16, engine: u16) -> (Arc<Ctx>, Arc<crate::extension::Pairing>) {
        let server = Arc::new(tiny_http::Server::http(("127.0.0.1", port)).unwrap());
        let ctx = Arc::new(Ctx {
            key: Arc::new(Mutex::new("lgd-testkeytestkeytestkey".into())),
            engine_port: Arc::new(move || Some(engine)),
            model: Arc::new(|| Some("legend".into())),
            requests: Arc::default(),
            online: Arc::default(),
        });
        let pairing = Arc::new(crate::extension::Pairing::default());
        for _ in 0..4 {
            let (server, ctx, pairing) = (server.clone(), ctx.clone(), pairing.clone());
            std::thread::spawn(move || {
                while let Ok(req) = server.recv() {
                    if req.url().starts_with("/v1") {
                        handle(req, &ctx);
                    } else {
                        serve_local(req, &ctx, &pairing, port);
                    }
                }
            });
        }
        (ctx, pairing)
    }

    /// Requests passed on to the engine carry the engine's private key (enginekey.rs), never the caller's.
    #[test]
    fn forwarded_requests_carry_the_engine_key() {
        let engine = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let engine_port = engine.server_addr().to_ip().unwrap().port();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            while let Ok(req) = engine.recv() {
                let auth = req.headers().iter().find(|h| h.field.equiv("Authorization")).map(|h| h.value.to_string());
                let _ = tx.send(auth);
                let _ = req.respond(tiny_http::Response::from_string("{}").with_header(header("Content-Type", "application/json")));
            }
        });
        let server = Arc::new(tiny_http::Server::http("127.0.0.1:0").unwrap());
        let port = server.server_addr().to_ip().unwrap().port();
        let ctx = Arc::new(Ctx {
            key: Arc::new(Mutex::new("lgd-testkeytestkeytestkey".into())),
            engine_port: Arc::new(move || Some(engine_port)),
            model: Arc::new(|| Some("legend".into())),
            requests: Arc::default(),
            online: Arc::default(),
        });
        std::thread::spawn(move || {
            while let Ok(req) = server.recv() {
                handle(req, &ctx);
            }
        });
        let key = crate::enginekey::new_key();
        crate::enginekey::set(Some(key.clone()));
        ureq::post(&format!("http://127.0.0.1:{port}/v1/chat/completions"))
            .set("Authorization", "Bearer lgd-testkeytestkeytestkey")
            .send_json(json!({ "messages": [] }))
            .unwrap();
        let got = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        // Another test may set a key of its own at the same moment; either way it is an engine key.
        assert!(got.as_deref().is_some_and(|a| a.starts_with("Bearer nhe-")), "{got:?}");
        assert_ne!(got.as_deref(), Some("Bearer lgd-testkeytestkeytestkey"));
    }

    /// The API fills in the running model's own settings for what a caller left out (sampling.rs), for
    /// the mode the request asks for, and keeps what the caller set. A fake engine echoes the body it got.
    #[test]
    fn api_fills_the_models_settings() {
        let engine = tiny_http::Server::http("127.0.0.1:18796").unwrap();
        std::thread::spawn(move || {
            while let Ok(mut req) = engine.recv() {
                let mut body = String::new();
                let _ = req.as_reader().read_to_string(&mut body);
                let _ = req.respond(tiny_http::Response::from_string(body).with_header(header("Content-Type", "application/json")));
            }
        });
        let server = Arc::new(tiny_http::Server::http("127.0.0.1:18797").unwrap());
        let ctx = Arc::new(Ctx {
            key: Arc::new(Mutex::new("lgd-testkeytestkeytestkey".into())),
            engine_port: Arc::new(|| Some(18796)),
            model: Arc::new(|| Some("pro".into())),
            requests: Arc::default(),
            online: Arc::default(),
        });
        std::thread::spawn(move || {
            while let Ok(req) = server.recv() {
                handle(req, &ctx);
            }
        });
        let ask = |v: Value| -> Value {
            ureq::post("http://127.0.0.1:18797/v1/chat/completions")
                .set("Authorization", "Bearer lgd-testkeytestkeytestkey")
                .send_json(v)
                .unwrap()
                .into_json()
                .unwrap()
        };
        let got = ask(json!({ "messages": [{ "role": "user", "content": "hi" }] }));
        assert_eq!(got["model"], "legend-ai-pro");
        assert_eq!(got["temperature"], json!(1.0)); // thinking (the default): PrismML's card
        assert_eq!(got["top_p"], json!(0.95));
        assert_eq!(got["top_k"], json!(20));
        assert_eq!(got["min_p"], json!(0.0));
        assert_eq!(got["presence_penalty"], json!(1.0));
        let got = ask(json!({ "messages": [], "temperature": 0.1, "chat_template_kwargs": { "enable_thinking": false } }));
        assert_eq!(got["temperature"], json!(0.1)); // the caller's own
        assert_eq!(got["top_p"], json!(0.8));
        assert_eq!(got["presence_penalty"], json!(1.5));
    }

    #[test]
    fn browser_page_and_pairing() {
        let (_ctx, pairing) = local_server(18791, 1);
        let base = "http://127.0.0.1:18791";
        let page = ureq::get(&format!("{base}/")).call().unwrap();
        assert!(page.header("Content-Type").unwrap().starts_with("text/html"));
        assert!(page.header("Access-Control-Allow-Origin").is_none());
        assert!(page.header("Content-Security-Policy").unwrap().contains("frame-ancestors 'none'"));
        assert!(page.into_string().unwrap().contains("window.NHChat"));
        // A look-alike name pointing at this computer is turned away.
        assert!(matches!(
            ureq::get(&format!("{base}/")).set("Host", "attacker.example:18791").call(),
            Err(ureq::Error::Status(403, _))
        ));
        // Pairing: JSON only, right origin only, once only.
        let code = pairing.new_code();
        assert!(matches!(
            ureq::post(&format!("{base}/pair")).set("Content-Type", "text/plain").send_string(&format!("{{\"code\":\"{code}\"}}")),
            Err(ureq::Error::Status(403, _))
        ));
        assert!(matches!(
            ureq::post(&format!("{base}/pair")).set("Origin", "https://attacker.example").send_json(json!({ "code": code })),
            Err(ureq::Error::Status(403, _))
        ));
        let r = ureq::post(&format!("{base}/pair")).set("Origin", base).send_json(json!({ "code": code })).unwrap();
        assert!(r.header("Access-Control-Allow-Origin").is_none());
        let v: Value = r.into_json().unwrap();
        assert_eq!(v["key"], "lgd-testkeytestkeytestkey");
        assert!(matches!(
            ureq::post(&format!("{base}/pair")).send_json(json!({ "code": code })),
            Err(ureq::Error::Status(403, _))
        ));
        assert!(matches!(ureq::get(&format!("{base}/nothing")).call(), Err(ureq::Error::Status(404, _))));

        // The API's preflight (a website asking to use the API on this computer) says yes to the
        // private-network question; answers still need the key.
        let pre = ureq::request("OPTIONS", &format!("{base}/v1/models"))
            .set("Origin", "https://example.org")
            .set("Access-Control-Request-Method", "GET")
            .set("Access-Control-Request-Private-Network", "true")
            .call()
            .unwrap();
        assert_eq!(pre.status(), 204);
        assert_eq!(pre.header("Access-Control-Allow-Private-Network"), Some("true"));
        assert!(matches!(ureq::get(&format!("{base}/v1/models")).call(), Err(ureq::Error::Status(401, _))));

        // Connection info: key needed; the extension checking in is remembered.
        assert!(matches!(ureq::get(&format!("{base}/nh/info")).call(), Err(ureq::Error::Status(401, _))));
        assert!(pairing.last_seen().is_none());
        // With the API key alone (a program the key was given to), it isn't taken for the extension.
        ureq::get(&format!("{base}/nh/info")).set("Authorization", "Bearer lgd-testkeytestkeytestkey").set("X-NH-Extension", "0.5.4").call().unwrap();
        assert!(pairing.last_seen().is_none());
        assert!(matches!(
            ureq::get(&format!("{base}/nh/tabs/next")).set("Authorization", "Bearer lgd-testkeytestkeytestkey").set("X-NH-Extension", "0.5.4").call(),
            Err(ureq::Error::Status(401, _))
        ));
        *TABS.lock().unwrap() = "tabs-secret-tabs-secret-1".into();
        let i: Value = ureq::get(&format!("{base}/nh/info"))
            .set("Authorization", "Bearer lgd-testkeytestkeytestkey")
            .set("X-NH-Extension", "0.5.4")
            .set("X-NH-Tabs", "tabs-secret-tabs-secret-1")
            .call()
            .unwrap()
            .into_json()
            .unwrap();
        assert_eq!(i["model"], "legend-ai");
        assert_eq!(i["tools"], false);
        assert_eq!(i["context"], 4096);
        assert_eq!(i["extension"]["build"], crate::extension::build_id());
        assert!(pairing.last_seen().is_some());
        assert!(matches!(
            ureq::get(&format!("{base}/nh/info")).set("Host", "attacker.example:18791").set("Authorization", "Bearer lgd-testkeytestkeytestkey").call(),
            Err(ureq::Error::Status(403, _))
        ));
    }

    /// Serves the browser page for a manual or WebDriver test:
    /// NH_SERVE_PORT=<port> NH_ENGINE_PORT=<engine> cargo test serve_for_browser_test -- --ignored
    /// Prints a pairing code and keeps running for NH_SERVE_SECONDS (default 600).
    #[test]
    #[ignore]
    fn serve_for_browser_test() {
        let port: u16 = std::env::var("NH_SERVE_PORT").map(|p| p.parse().unwrap()).unwrap_or(18792);
        let engine: u16 = std::env::var("NH_ENGINE_PORT").unwrap().parse().unwrap();
        let secs: u64 = std::env::var("NH_SERVE_SECONDS").map(|p| p.parse().unwrap()).unwrap_or(600);
        let (_ctx, pairing) = local_server(port, engine);
        let code = pairing.new_code();
        std::fs::write(std::env::temp_dir().join("nh-pair-code"), &code).unwrap();
        println!("http://127.0.0.1:{port}/#pair={code}");
        std::thread::sleep(Duration::from_secs(secs));
    }

    /// Needs a running engine: LEGEND_SHARE_TEST_ENGINE=<port>.
    #[test]
    fn api_checks_key_and_answers() {
        let Ok(port) = std::env::var("LEGEND_SHARE_TEST_ENGINE") else { return };
        let port: u16 = port.parse().unwrap();
        let server = Arc::new(tiny_http::Server::http("127.0.0.1:18788").unwrap());
        let ctx = Arc::new(Ctx {
            key: Arc::new(Mutex::new("lgd-testkeytestkeytestkey".into())),
            engine_port: Arc::new(move || Some(port)),
            model: Arc::new(|| Some("legend".into())),
            requests: Arc::default(),
            online: Arc::default(),
        });
        for _ in 0..2 {
            let (server, ctx) = (server.clone(), ctx.clone());
            std::thread::spawn(move || {
                while let Ok(req) = server.recv() {
                    handle(req, &ctx);
                }
            });
        }
        let base = "http://127.0.0.1:18788/v1";
        assert!(matches!(ureq::get(&format!("{base}/models")).call(), Err(ureq::Error::Status(401, _))));
        assert!(matches!(
            ureq::get(&format!("{base}/models")).set("Authorization", "Bearer lgd-wrong").call(),
            Err(ureq::Error::Status(401, _))
        ));
        let models: Value = ureq::get(&format!("{base}/models"))
            .set("Authorization", "Bearer lgd-testkeytestkeytestkey")
            .call()
            .unwrap()
            .into_json()
            .unwrap();
        assert_eq!(models["data"][0]["id"], "legend-ai");
        let answer: Value = ureq::post(&format!("{base}/chat/completions"))
            .set("Authorization", "Bearer lgd-testkeytestkeytestkey")
            .send_json(json!({ "messages": [{ "role": "user", "content": "What is 2+2? Answer with one number." }], "max_tokens": 20 }))
            .unwrap()
            .into_json()
            .unwrap();
        let text = answer["choices"][0]["message"]["content"].as_str().unwrap();
        println!("answer: {text}");
        assert!(text.contains('4'));
        let streamed = ureq::post(&format!("{base}/chat/completions"))
            .set("X-Api-Key", "lgd-testkeytestkeytestkey")
            .send_json(json!({ "messages": [{ "role": "user", "content": "Say hello." }], "max_tokens": 16, "stream": true }))
            .unwrap();
        assert!(streamed.header("Content-Type").unwrap().starts_with("text/event-stream"));
        let body = streamed.into_string().unwrap();
        assert!(body.contains("data: ") && body.contains("[DONE]"));
        assert_eq!(ctx.requests.load(Ordering::Relaxed), 3);
    }
}
