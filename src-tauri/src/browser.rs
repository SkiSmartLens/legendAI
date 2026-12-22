//! "Use in your browser": the same New Horizon chat in any web browser on this computer.
//!
//!   browser → http://127.0.0.1:8789 (this module) → engine
//!
//! The server only listens on 127.0.0.1, so nothing outside this computer can reach it.
//! It serves the app's own page (src/) and answers chat requests through the API code
//! (api::handle) with a private key of its own. The key travels in the link's #part,
//! which browsers never send to a server, and the page keeps it in its own storage.
//! The page asks for the key on every request, so another website open in the same
//! browser can't use the AI, and the Host check stops "DNS rebinding" tricks.
//! Workspace mode, models and settings stay in the app; the browser gets chat.

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime};

/// The app's own page files ("/main.js"), read from the frontend bundled into the app (Tauri's asset
/// resolver, which unpacks the compressed copy the app already carries), so this server doesn't need
/// a second, uncompressed copy of every file. The tests read src/ from the disk instead.
pub type PageFiles = Arc<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;

/// The page, with one extra script that tells main.js it runs in a browser.
fn index_html(page: &PageFiles) -> Option<String> {
    let html = String::from_utf8(page("/index.html")?).ok()?;
    Some(html.replace("<script src=\"theme.js\"></script>", "<script src=\"web.js\"></script><script src=\"theme.js\"></script>"))
}

const WEB_JS: &str = "window.NH_WEB = true;\n";

fn kind_of(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "woff2" => "font/woff2",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

/// The files the page loads: index.html's local scripts and style sheets, and the fonts those style
/// sheets name ("/main.js"). Only these are served: a new script in index.html is served without
/// listing it anywhere, and other bundled pages (the preview frame's) never open at the top level.
fn page_files(page: &PageFiles) -> HashSet<String> {
    let mut out = HashSet::new();
    let Some(html) = page("/index.html").and_then(|b| String::from_utf8(b).ok()) else { return out };
    for f in local_files(&html) {
        if f.ends_with(".css") {
            if let Some(css) = page(&format!("/{f}")).and_then(|b| String::from_utf8(b).ok()) {
                for font in css_files(&css) {
                    out.insert(format!("/{}", font.trim_start_matches("./").trim_start_matches('/')));
                }
            }
        }
        out.insert(format!("/{f}"));
    }
    out
}

fn asset(path: &str, page: &PageFiles, allowed: &OnceLock<HashSet<String>>) -> Option<(&'static str, Vec<u8>)> {
    Some(match path {
        "/" | "/index.html" => ("text/html; charset=utf-8", index_html(page)?.into_bytes()),
        "/web.js" => ("text/javascript; charset=utf-8", WEB_JS.as_bytes().to_vec()),
        "/favicon.ico" => ("image/png", include_bytes!("../icons/32x32.png").to_vec()),
        p if !p.contains("..") && allowed.get_or_init(|| page_files(page)).contains(p) => (kind_of(p), page(p)?),
        _ => return None,
    })
}

/// The page's own files: every local `src="…"` and `href="…"` in the HTML.
fn local_files(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    for attr in ["src=\"", "href=\""] {
        let mut rest = html;
        while let Some(i) = rest.find(attr) {
            rest = &rest[i + attr.len()..];
            let Some(end) = rest.find('"') else { break };
            let v = &rest[..end];
            let local = !v.is_empty() && !v.contains(':') && !v.starts_with('#') && !v.starts_with("//") && !v.contains("${");
            if local && !out.iter().any(|x| x == v) {
                out.push(v.trim_start_matches('/').to_string());
            }
        }
    }
    out
}

/// Local files named by `url("…")` in a style sheet (fonts).
fn css_files(css: &str) -> Vec<String> {
    css.split("url(")
        .skip(1)
        .filter_map(|r| r.split(')').next())
        .map(|v| v.trim().trim_matches(|c| c == '"' || c == '\'').to_string())
        .filter(|v| !v.is_empty() && !v.contains(':') && !v.starts_with('#'))
        .collect()
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Settings {
    /// Start with the app.
    pub enabled: bool,
    pub port: u16,
    pub key: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { enabled: false, port: 8789, key: crate::api::new_key() }
    }
}

#[derive(Serialize, Clone, Default)]
pub struct Status {
    pub running: bool,
    /// The private link, key included.
    pub link: Option<String>,
    pub error: Option<String>,
    pub requests: u64,
}

#[derive(Default)]
pub struct Browser {
    server: Mutex<Option<Arc<tiny_http::Server>>>,
    /// The running server's own stop flag (a new one for each start, so old threads see their stop).
    stop: Mutex<Arc<AtomicBool>>,
    requests: Arc<AtomicU64>,
    key: Arc<Mutex<String>>,
    status: Mutex<Status>,
}

// ---------------- settings ----------------

fn settings_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("browser.json"))
}

pub fn load_settings<R: Runtime>(app: &AppHandle<R>) -> Settings {
    let loaded: Option<Settings> = settings_path(app)
        .ok()
        .and_then(|p| crate::store::read_file(&p))
        .and_then(|t| serde_json::from_str(&t).ok());
    match loaded {
        Some(s) if s.key.len() >= 20 => s,
        other => {
            let s = Settings { key: crate::api::new_key(), ..other.unwrap_or_default() };
            let _ = save_settings(app, &s);
            s
        }
    }
}

pub fn save_settings<R: Runtime>(app: &AppHandle<R>, s: &Settings) -> Result<(), String> {
    if !(1024..=65535).contains(&s.port) {
        return Err("Use a port between 1024 and 65535.".into());
    }
    let path = settings_path(app)?;
    crate::api::write_private(&path, serde_json::to_string_pretty(s).map_err(|e| e.to_string())?.as_bytes()).map_err(|e| e.to_string())?;
    if let Some(b) = app.try_state::<Browser>() {
        *b.key.lock().unwrap() = s.key.clone();
    }
    Ok(())
}

pub fn link(port: u16, key: &str) -> String {
    format!("http://127.0.0.1:{port}/#key={key}")
}

// ---------------- the server ----------------

/// Everything the server needs besides the API context.
pub struct Info {
    pub engine_port: Arc<dyn Fn() -> Option<u16> + Send + Sync>,
    pub model: Arc<dyn Fn() -> Option<String> + Send + Sync>,
    pub error: Arc<dyn Fn() -> Option<String> + Send + Sync>,
    /// The preview frame's files (preview::file): the shell, the built-in libraries, Python.
    pub frame: Arc<dyn Fn(&str) -> Option<(&'static str, Vec<u8>)> + Send + Sync>,
    /// The page's own files (index.html, scripts, styles, fonts) from the app's bundled frontend.
    pub page: PageFiles,
}

fn header(name: &str, value: &str) -> tiny_http::Header {
    tiny_http::Header::from_bytes(name, value).unwrap()
}

fn json_resp(code: u16, v: Value) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    tiny_http::Response::from_string(v.to_string())
        .with_status_code(code)
        .with_header(header("Content-Type", "application/json"))
        .with_header(header("Cache-Control", "no-store"))
}

/// Only addresses of this computer, on our port. Stops pages on other sites from
/// reaching the server through a name that points at 127.0.0.1.
fn host_ok(req: &tiny_http::Request, port: u16) -> bool {
    let host = req.headers().iter().find(|h| h.field.equiv("Host")).map(|h| h.value.as_str().to_ascii_lowercase());
    let Some(host) = host else { return false };
    [format!("127.0.0.1:{port}"), format!("localhost:{port}"), format!("[::1]:{port}")].contains(&host)
}

/// The preview frame's policy in the browser version: no network but /frame/ (preview::frame_csp), and
/// always a locked frame of the page on this server. `sandbox` keeps it in a locked box even when it is
/// opened some other way (another website framing it, or opened as a page of its own), so what it shows
/// can never read this server's storage (the key, the chats); `frame-ancestors` lets only the New Horizon
/// page show it (n-security). `host` is one of host_ok's names.
fn frame_policy(host: &str) -> String {
    format!(
        "{}; sandbox allow-scripts; frame-ancestors http://{host}",
        crate::preview::frame_csp(&format!("http://{host}/frame/"))
    )
}

fn key_ok(req: &tiny_http::Request, key: &Mutex<String>) -> bool {
    let want = key.lock().unwrap().clone();
    req.headers().iter().any(|h| {
        h.field.equiv("Authorization") && {
            let v = h.value.as_str().trim();
            let v = v.strip_prefix("Bearer ").unwrap_or(v).trim();
            v.len() == want.len() && v.bytes().zip(want.bytes()).fold(0u8, |a, (x, y)| a | (x ^ y)) == 0
        }
    })
}

fn serve(server: Arc<tiny_http::Server>, port: u16, stop: Arc<AtomicBool>, key: Arc<Mutex<String>>, ctx: Arc<crate::api::Ctx>, info: Arc<Info>) {
    let allowed: Arc<OnceLock<HashSet<String>>> = Arc::default();
    for _ in 0..6 {
        let (server, stop, key, ctx, info, allowed) = (server.clone(), stop.clone(), key.clone(), ctx.clone(), info.clone(), allowed.clone());
        std::thread::spawn(move || loop {
            if stop.load(Ordering::Relaxed) {
                break;
            }
            let Ok(Some(req)) = server.recv_timeout(Duration::from_millis(500)) else { continue };
            if !host_ok(&req, port) {
                let _ = req.respond(json_resp(403, json!({ "error": "Open New Horizon from the link the app gives you." })));
                continue;
            }
            let path = req.url().split(['?', '#']).next().unwrap_or("/").to_string();
            if path.starts_with("/v1") {
                crate::api::handle(req, &ctx);
                continue;
            }
            if path == "/nh/info" {
                let resp = if key_ok(&req, &key) {
                    let model = (info.model)();
                    let spec = model.as_deref().and_then(crate::models::spec);
                    let up = (info.engine_port)().is_some() || crate::idle::asleep();
                    let vision = up && crate::vision::ready_for(model.as_deref());
                    json_resp(200, json!({
                        "model": model,
                        "name": spec.map(|m| m.name),
                        "tools": spec.map(|m| m.tools).unwrap_or(false),
                        "context": spec.map(crate::sampling::context),
                        "traits": model.as_deref().map(crate::models::traits),
                        "vision": vision,
                        "ready": up,
                        "error": (info.error)(),
                        "version": env!("CARGO_PKG_VERSION"),
                    }))
                } else {
                    json_resp(401, json!({ "error": "This link's key is out of date. Open New Horizon → Use in browser and open the link again." }))
                };
                let _ = req.respond(resp);
                continue;
            }
            if *req.method() != tiny_http::Method::Get {
                let _ = req.respond(json_resp(404, json!({ "error": "Not found" })));
                continue;
            }
            // The preview frame (src/preview.js): always shown sandboxed, with its own policy that
            // keeps it to /frame/ on this server (no internet, no API, no other pages).
            if let Some(rest) = path.strip_prefix("/frame/") {
                let host = req.headers().iter().find(|h| h.field.equiv("Host")).map(|h| h.value.as_str().to_string()).unwrap_or_default();
                match (info.frame)(&format!("/{rest}")) {
                    Some((kind, bytes)) => {
                        let mut r = tiny_http::Response::from_data(bytes)
                            .with_header(header("Content-Type", kind))
                            .with_header(header("Cache-Control", "no-cache"))
                            .with_header(header("X-Content-Type-Options", "nosniff"))
                            .with_header(header("Access-Control-Allow-Origin", "*"));
                        if kind.starts_with("text/html") {
                            r = r.with_header(header("Content-Security-Policy", &frame_policy(&host)));
                        }
                        let _ = req.respond(r);
                    }
                    None => {
                        let _ = req.respond(json_resp(404, json!({ "error": "Not found" })));
                    }
                }
                continue;
            }
            match asset(&path, &info.page, &allowed) {
                Some((kind, bytes)) => {
                    let r = tiny_http::Response::from_data(bytes)
                        .with_header(header("Content-Type", kind))
                        .with_header(header("Cache-Control", "no-cache"))
                        .with_header(header("X-Content-Type-Options", "nosniff"))
                        .with_header(header("Referrer-Policy", "no-referrer"))
                        .with_header(header(
                            "Content-Security-Policy",
                            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src blob: 'self'; frame-ancestors 'none'",
                        ));
                    let _ = req.respond(r);
                }
                None => {
                    let _ = req.respond(json_resp(404, json!({ "error": "Not found" })));
                }
            }
        });
    }
}

pub fn start<R: Runtime>(app: &AppHandle<R>, info: Info) -> Result<(), String> {
    stop(app);
    let b = app.state::<Browser>();
    let settings = load_settings(app);
    *b.key.lock().unwrap() = settings.key.clone();
    let server = match tiny_http::Server::http(("127.0.0.1", settings.port)) {
        Ok(s) => Arc::new(s),
        Err(e) => {
            let msg = format!("Port {} is busy ({e}). Choose another port under More settings.", settings.port);
            *b.status.lock().unwrap() = Status { error: Some(msg.clone()), ..Default::default() };
            return Err(msg);
        }
    };
    let stop_flag = Arc::new(AtomicBool::new(false));
    *b.stop.lock().unwrap_or_else(|e| e.into_inner()) = stop_flag.clone();
    let ctx = Arc::new(crate::api::Ctx {
        key: b.key.clone(),
        engine_port: info.engine_port.clone(),
        model: info.model.clone(),
        requests: b.requests.clone(),
        online: Arc::new(AtomicBool::new(false)),
    });
    serve(server.clone(), settings.port, stop_flag, b.key.clone(), ctx, Arc::new(info));
    *b.server.lock().unwrap() = Some(server);
    *b.status.lock().unwrap() = Status { running: true, ..Default::default() };
    Ok(())
}

pub fn stop<R: Runtime>(app: &AppHandle<R>) {
    let b = app.state::<Browser>();
    b.stop.lock().unwrap_or_else(|e| e.into_inner()).store(true, Ordering::Relaxed);
    if let Some(server) = b.server.lock().unwrap().take() {
        server.unblock();
    }
    *b.status.lock().unwrap() = Status::default();
}

pub fn status<R: Runtime>(app: &AppHandle<R>) -> Status {
    let b = app.state::<Browser>();
    let mut st = b.status.lock().unwrap().clone();
    st.requests = b.requests.load(Ordering::Relaxed);
    if st.running {
        let s = load_settings(app);
        st.link = Some(link(s.port, &s.key));
    }
    st
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stand-in engine that answers every chat request with "hello".
    fn fake_engine() -> u16 {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        std::thread::spawn(move || {
            for mut req in server.incoming_requests() {
                let mut body = String::new();
                let _ = req.as_reader().read_to_string(&mut body);
                let r = tiny_http::Response::from_string(
                    json!({ "choices": [{ "message": { "role": "assistant", "content": "hello" } }] }).to_string(),
                )
                .with_header(header("Content-Type", "application/json"));
                let _ = req.respond(r);
            }
        });
        port
    }

    #[test]
    fn serves_page_and_needs_key_for_answers() {
        let engine = fake_engine();
        let port = 18789;
        let key = Arc::new(Mutex::new("lgd-0123456789abcdef0123456789abcdef01234567".to_string()));
        let ctx = Arc::new(crate::api::Ctx {
            key: key.clone(),
            engine_port: Arc::new(move || Some(engine)),
            model: Arc::new(|| Some("legend".into())),
            requests: Arc::default(),
            online: Arc::default(),
        });
        let info = Info {
            engine_port: Arc::new(move || Some(engine)),
            model: Arc::new(|| Some("legend".into())),
            error: Arc::new(|| None),
            frame: Arc::new(|p: &str| if p == "/frame.html" { Some(("text/html; charset=utf-8", b"<p>frame</p>".to_vec())) } else { None }),
            page: disk_page(),
        };
        let stop = Arc::new(AtomicBool::new(false));
        let server = Arc::new(tiny_http::Server::http(("127.0.0.1", port)).unwrap());
        serve(server.clone(), port, stop.clone(), key, ctx, Arc::new(info));
        let base = format!("http://127.0.0.1:{port}");

        let page = ureq::get(&format!("{base}/")).call().unwrap().into_string().unwrap();
        assert!(page.contains("web.js") && page.contains("New Horizon"));
        assert!(ureq::get(&format!("{base}/main.js")).call().unwrap().into_string().unwrap().contains("NH_WEB"));
        // Every script, style sheet and font the page loads is served (read from index.html and the
        // style sheets themselves, so a new file someone forgets to add to `asset` fails here, not in a browser).
        let files = local_files(&page);
        for must in ["main.js", "theme.js", "web.js", "styles.css", "imagine.js"] {
            assert!(files.iter().any(|f| f == must), "{must} not found in the page: {files:?}");
        }
        for file in &files {
            let r = ureq::get(&format!("{base}/{file}")).call();
            assert!(r.is_ok(), "{file} is loaded by the page but not served");
            if file.ends_with(".css") {
                let css = r.unwrap().into_string().unwrap();
                for font in css_files(&css) {
                    assert!(ureq::get(&format!("{base}/{font}")).call().is_ok(), "{font} (from {file}) not served");
                }
            }
        }

        // Only the files the page loads: not other bundled pages (the preview frame's shell would run
        // at the top level), not the bundled libraries, not paths outside src/.
        for not in ["preview-frame.html", "vendor/react.production.min.js", "../Cargo.toml", "nothing.js", "fonts/x.woff2"] {
            assert!(matches!(ureq::get(&format!("{base}/{not}")).call(), Err(ureq::Error::Status(404, _))), "{not} should not be served");
        }
        let r = ureq::get(&format!("{base}/fonts/figtree.woff2")).call().unwrap();
        assert_eq!(r.header("Content-Type"), Some("font/woff2"));
        assert_eq!(ureq::get(&format!("{base}/main.js")).call().unwrap().header("Content-Type"), Some("text/javascript; charset=utf-8"));

        // The preview frame has its own policy, kept to /frame/ on this server.
        let f = ureq::get(&format!("{base}/frame/frame.html")).call().unwrap();
        let csp = f.header("Content-Security-Policy").unwrap().to_string();
        assert!(csp.contains(&format!("connect-src http://127.0.0.1:{port}/frame/ ")) && csp.contains("default-src 'none'"), "{csp}");
        // Always locked (no same origin, so it can't read the page's key or chats) and only inside this page.
        assert!(csp.contains("sandbox allow-scripts;") && !csp.contains("allow-same-origin"), "{csp}");
        assert!(csp.ends_with(&format!("frame-ancestors http://127.0.0.1:{port}")), "{csp}");
        assert!(matches!(ureq::get(&format!("{base}/frame/other.js")).call(), Err(ureq::Error::Status(404, _))));

        // No key: no answers, no model info.
        assert!(matches!(ureq::get(&format!("{base}/nh/info")).call(), Err(ureq::Error::Status(401, _))));
        let ask = |k: &str| {
            ureq::post(&format!("{base}/v1/chat/completions"))
                .set("Authorization", &format!("Bearer {k}"))
                .send_json(json!({ "messages": [{ "role": "user", "content": "hi" }] }))
        };
        assert!(matches!(ask("lgd-wrong"), Err(ureq::Error::Status(401, _))));

        // With the key.
        let k = "lgd-0123456789abcdef0123456789abcdef01234567";
        let r: Value = ask(k).unwrap().into_json().unwrap();
        assert_eq!(r["choices"][0]["message"]["content"], "hello");
        let i: Value = ureq::get(&format!("{base}/nh/info")).set("Authorization", &format!("Bearer {k}")).call().unwrap().into_json().unwrap();
        assert_eq!(i["name"], "New Horizon");
        assert_eq!(i["ready"], true);

        // Another name pointing at this computer is refused.
        assert!(matches!(
            ureq::get(&format!("{base}/")).set("Host", "evil.example:18789").call(),
            Err(ureq::Error::Status(403, _))
        ));
        stop.store(true, Ordering::Relaxed);
        server.unblock();
    }

    /// The page files from src/ on the disk (the app reads them from its bundled frontend).
    fn disk_page() -> PageFiles {
        Arc::new(|p: &str| std::fs::read(format!("{}/../src{p}", env!("CARGO_MANIFEST_DIR"))).ok())
    }

    #[test]
    fn serves_only_what_the_page_loads() {
        let files = page_files(&disk_page());
        for must in ["/main.js", "/theme.js", "/styles.css", "/fonts/figtree.woff2", "/fonts/bricolage.woff2", "/store.js"] {
            assert!(files.contains(must), "{must} missing from {files:?}");
        }
        // KaTeX (answers' math) is the one vendor/ file the page itself loads; the preview frame's stay out.
        assert!(files.contains("/vendor/katex.min.js"), "{files:?}");
        assert!(!files.iter().any(|f| f.ends_with(".html") || (f.contains("vendor") && f != "/vendor/katex.min.js")), "{files:?}");
        // Without the bundled page nothing but the small built-in answers is served.
        let none: PageFiles = Arc::new(|_: &str| None);
        let allowed = OnceLock::new();
        assert!(asset("/", &none, &allowed).is_none() && asset("/main.js", &none, &allowed).is_none());
        assert!(asset("/web.js", &none, &allowed).is_some());
        assert_eq!(kind_of("/a/b.css"), "text/css; charset=utf-8");
    }

    #[test]
    fn finds_the_pages_files() {
        let f = local_files(r##"<link rel="stylesheet" href="a.css"><script src="b.js"></script><a href="https://x.example/">x</a><a href="#top">t</a><img src="data:image/png;base64,AA">"##);
        assert_eq!(f, vec!["b.js".to_string(), "a.css".to_string()]);
        assert_eq!(css_files(r#"@font-face { src: url("fonts/a.woff2") } .x { background: url(data:image/svg+xml,abc) }"#), vec!["fonts/a.woff2"]);
    }

    /// The public website's model cards and "What your computer needs" table say the same as the
    /// catalog (download size, memory, uncompressed memory, computer memory, base model), so the
    /// website can't drift from the app again (it said "3 models" and "Download all: 11 GB" for a while).
    #[test]
    fn website_matches_the_models() {
        let site = include_str!("../../website/index.html");
        let block = |attr: &str, id: &str, end: &str| -> String {
            let tag = format!("{attr}=\"{id}\"");
            let i = site.find(&tag).unwrap_or_else(|| panic!("website/index.html has no {tag}"));
            let rest = &site[i..];
            rest[..rest.find(end).unwrap()].to_string()
        };
        let gb = |bytes: u64| format!("{:.1} GB", bytes as f64 / 1e9);
        let mut seen_files: Vec<&str> = Vec::new();
        let (mut all, mut download_all) = (0u64, 0u64);
        for m in crate::models::CATALOG {
            let row = block("data-model", m.id, "</tr>");
            let shared = seen_files.contains(&m.file);
            assert!(row.contains(&format!("<s>{:.1} GB</s>about {:.1} GB", m.full_gb, m.uses_gb)), "{}: memory in {row}", m.id);
            assert!(row.contains(&format!("<td>{} GB+</td>", m.min_ram_gb)), "{}: computer memory in {row}", m.id);
            let size = crate::models::total_size(m);
            let disk = if shared { "none extra".to_string() } else if m.url.is_none() { format!("{} (included)", gb(size)) } else { gb(size) };
            assert!(row.contains(&format!("<td>{disk}")), "{}: disk {disk} in {row}", m.id);
            if !shared {
                // Optional extras (Qwen 4's sizes) are in neither total: the page says so beside them.
                if !m.optional {
                    all += m.size;
                }
                // Download all gets what's missing; the starter downloads the first time the app opens.
                if m.url.is_some() && m.id != "legend" && !m.optional {
                    download_all += m.size;
                }
                // A card for each model with its own file (Coder is described on Ultra's card, Qwen 4's
                // three sizes on one card).
                let card = block("data-card", if m.optional { m.base.to_lowercase() } else { m.id.to_string() }.as_str(), "</article>");
                assert!(card.contains(m.base) && card.contains(m.params) && card.contains(&gb(size)), "{}: card {card}", m.id);
                assert!(card.contains(&format!("{} GB+", m.min_ram_gb)), "{}: card memory {card}", m.id);
                assert!(card.contains(&format!("<s>{:.1} GB</s>{:.1} GB", m.full_gb, m.uses_gb)), "{}: card memory {card}", m.id);
            }
            seen_files.push(m.file);
        }
        // New Horizon Imagine.
        let row = block("data-model", crate::imagegen::ID, "</tr>");
        assert!(row.contains(&format!("<s>{:.1} GB</s>about {:.1} GB", crate::imagegen::FULL_GB, crate::imagegen::USES_GB)), "imagine: {row}");
        assert!(row.contains(&format!("<td>{} GB+</td>", crate::imagegen::MIN_RAM_GB)) && row.contains(&format!("<td>{}</td>", gb(crate::imagegen::total_size()))), "imagine: {row}");
        let card = block("data-card", crate::imagegen::ID, "</article>");
        assert!(card.contains(crate::imagegen::BASE) && card.contains(crate::imagegen::PARAMS) && card.contains(&gb(crate::imagegen::total_size())), "imagine card: {card}");
        // Totals, rounded to whole GB.
        assert!(site.contains(&format!("data-total=\"download-all\">{} GB<", (download_all as f64 / 1e9).round())), "Download all total ({download_all} bytes)");
        assert!(site.contains(&format!("data-total=\"chat\">{} GB<", (all as f64 / 1e9).round())), "all chat models total ({all} bytes)");
        // Qwen 4's sizes count as one model, and Qwen 4 Uncensored as another.
        let mut bases: Vec<&str> = crate::models::CATALOG.iter().filter(|m| m.optional).map(|m| m.base).collect();
        bases.dedup();
        let count = crate::models::CATALOG.iter().filter(|m| !m.optional).count() + bases.len();
        assert!(site.contains(&format!("data-count=\"{count}\" id=\"chat-model-count\"")), "model count");
    }

    #[test]
    fn link_keeps_key_out_of_the_request() {
        assert_eq!(link(8789, "lgd-x"), "http://127.0.0.1:8789/#key=lgd-x");
    }
}
