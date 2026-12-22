//! Live preview and running code (src/preview.js, src/preview-frame.html).
//!
//! The page shows web pages, pictures (SVG), React, Mermaid diagrams and Python output in a
//! locked frame: `<iframe sandbox="allow-scripts">` (no allow-same-origin, so it can't reach the
//! app, its storage or the engine) loaded from our own `nhframe://` address. The frame needs its
//! own address because a `srcdoc` frame inherits the app's strict Content-Security-Policy (no inline
//! scripts), so nothing the AI wrote could run in it. Everything under `nhframe://` comes from here:
//!
//!   /frame.html        a tiny shell; the page sends it the document to show (postMessage)
//!   /vendor/<file>     React, ReactDOM, Babel standalone and Mermaid, built into the app (src/vendor)
//!   /py/<file>         Python (Pyodide), downloaded once into the app data folder
//!
//! The shell's own policy (FRAME_CSP) allows inline scripts but no network: scripts, data and
//! workers only from this address, blob: and data:. The app's policy (tauri.conf.json frame-src)
//! keeps the frame on this address, so a link in a preview can't open a web page inside it.
//!
//! Python is never bundled: Pyodide 314.0.8 and the numpy and matplotlib packages are downloaded on
//! first use (about 28 MB), each file checked against the SHA-256 pinned below.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub const SCHEME: &str = "nhframe";
const FRAME_HTML: &str = include_str!("../../src/preview-frame.html");

/// Built-in libraries the frame may load (all in src/vendor, licences in src/vendor/LICENSES.txt).
const VENDOR: &[&str] = &["react.production.min.js", "react-dom.production.min.js", "babel.min.js", "mermaid.min.js"];

// ---------------- Python (Pyodide) ----------------

pub const PYODIDE_VERSION: &str = "314.0.8";
/// The core files come from the npm package (their SHA-256 below was taken from the npm tarball
/// pyodide-314.0.8.tgz, integrity sha512-74Wq1kXO…arLQ==); jsDelivr serves that package unchanged.
const NPM_BASE: &str = "https://cdn.jsdelivr.net/npm/pyodide@314.0.8/";
/// The packages come from Pyodide's own full distribution; their SHA-256 is the one in the pinned
/// pyodide-lock.json (numpy, matplotlib and everything matplotlib needs).
const FULL_BASE: &str = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
/// (file, from the npm package?, SHA-256)
const PY_FILES: &[(&str, bool, &str)] = &[
    ("pyodide.js", true, "d4e1e0f06c29162eadf0c3f323c746884242b257d1faa94760442a4ac929e9a1"),
    ("pyodide.asm.mjs", true, "22514b8be6980e28a02c8b1d6387ce8dfe666fc4edf8d547cff5dce29ff4d972"),
    ("pyodide.asm.wasm", true, "e14d49ceca9b4a0e274ea918f3a898de2d3880b6e5573a6cfe1a2267ecc70329"),
    ("python_stdlib.zip", true, "2bd3394a145bfbbe5bbc9d9d6ab9136abbb986c6fef6c142b3a2962227aa5c28"),
    ("pyodide-lock.json", true, "5dc2fc119108bc148c7457dc86e7675b5c87e1cafd420b9c34c1eaef7b36c010"),
    ("numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl", false, "a292c1f5d7d8a2208cd5e94fc467604c131cabcd2fc14fed6eefde121e7fabdf"),
    ("matplotlib-3.10.8-cp314-cp314-pyemscripten_2026_0_wasm32.whl", false, "722857932f8f62eac64f8439af15c94d427f9fb945f9590cd242805c983d2d54"),
    ("contourpy-1.3.3-cp314-cp314-pyemscripten_2026_0_wasm32.whl", false, "0ac15ebf9f820d2d1c3526388aa2818b631cb6c4aae1682efd6b4cc12c1f302c"),
    ("cycler-0.12.1-py3-none-any.whl", false, "8ee450085f15b47f78b034d60059af6a3649e98fa5dde073363437742cc0b4ea"),
    ("fonttools-4.62.1-py3-none-any.whl", false, "0d1516e073fd0a8d8e6d9af46417b6a26209a42518024a18f7085e72d2599605"),
    ("kiwisolver-1.5.0-cp314-cp314-pyemscripten_2026_0_wasm32.whl", false, "47781998156721147c128a3c74547d5703e0e3cc454d8203e629339368308a93"),
    ("packaging-26.1-py3-none-any.whl", false, "565acbbea54da30348b6d68b6a54373e6f777987db9f1db6966b4b3a5060d303"),
    ("pillow-12.2.0-cp314-cp314-pyemscripten_2026_0_wasm32.whl", false, "e29838b7a756e4ee0f27a9cfa9a387ee0dfa2e9dd44be2dd595130b9f9d93ac3"),
    ("pyparsing-3.3.2-py3-none-any.whl", false, "f0dd8225b5f8e945980b400bd465b4b90cb0498a2eede0d9dbea98372f6110c5"),
    ("python_dateutil-2.9.0.post0-py2.py3-none-any.whl", false, "9b13365edf9c188f570baf9c540bbb3029ada2a2dacb9694b3659941693ee9e5"),
    ("pytz-2026.1.post1-py2.py3-none-any.whl", false, "b8249d6450146e0b61e6d710dc02ebb35a904796c4c2f97fe87d4ac5872db36a"),
    ("six-1.17.0-py2.py3-none-any.whl", false, "228c50f73aa7addf2c2ccf2979c256802a59ab69cad8152b31b9443cc8140f42"),
];
/// About how much the download is: core 13.5 MB (exact) plus the packages (estimated).
pub const PY_APPROX_BYTES: u64 = 28_000_000;

static DOWNLOADING: AtomicBool = AtomicBool::new(false);
static RECEIVED: AtomicU64 = AtomicU64::new(0);
static CANCEL: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

#[derive(Serialize, Clone)]
pub struct PyInfo {
    installed: bool,
    downloading: bool,
    received: u64,
    size: u64,
    version: &'static str,
}

#[derive(Serialize, Clone)]
struct Progress {
    received: u64,
    total: u64,
    stage: &'static str, // downloading | done | error
    message: Option<String>,
}

fn py_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("python").join(PYODIDE_VERSION))
}

pub fn py_installed<R: Runtime>(app: &AppHandle<R>) -> bool {
    py_dir(app).map(|d| PY_FILES.iter().all(|(f, _, _)| d.join(f).is_file())).unwrap_or(false)
}

#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
pub fn pyodide_info<R: Runtime>(app: AppHandle<R>) -> PyInfo {
    PyInfo {
        installed: py_installed(&app),
        downloading: DOWNLOADING.load(Ordering::Relaxed),
        received: RECEIVED.load(Ordering::Relaxed),
        size: PY_APPROX_BYTES,
        version: PYODIDE_VERSION,
    }
}

/// Downloads Python file by file (files already there and checked are kept), checking each
/// SHA-256 before it gets its final name. Progress arrives as `pyodide-progress` events.
#[tauri::command]
pub async fn pyodide_download<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if DOWNLOADING.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    *CANCEL.lock().unwrap() = Some(cancel.clone());
    let res = download(&app, cancel).await;
    DOWNLOADING.store(false, Ordering::SeqCst);
    let (stage, message) = match &res {
        Ok(()) => ("done", None),
        Err(e) => ("error", Some(e.clone())),
    };
    let received = RECEIVED.load(Ordering::Relaxed);
    let _ = app.emit("pyodide-progress", Progress { received, total: PY_APPROX_BYTES.max(received), stage, message });
    res
}

#[tauri::command]
pub fn pyodide_cancel() {
    if let Some(c) = CANCEL.lock().unwrap().as_ref() {
        c.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn pyodide_delete<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    pyodide_cancel();
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("python");
    match std::fs::remove_dir_all(&dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Couldn't delete Python: {e}")),
        _ => Ok(()),
    }
}

async fn download<R: Runtime>(app: &AppHandle<R>, cancel: Arc<AtomicBool>) -> Result<(), String> {
    let dir = py_dir(app)?;
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .user_agent(concat!("LegendAI/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    // Files already downloaded count toward the progress.
    let mut have: u64 = 0;
    for (f, _, _) in PY_FILES {
        have += std::fs::metadata(dir.join(f)).map(|m| m.len()).unwrap_or(0);
    }
    RECEIVED.store(have, Ordering::Relaxed);
    let emit = |stage: &'static str| {
        let r = RECEIVED.load(Ordering::Relaxed);
        let _ = app.emit("pyodide-progress", Progress { received: r, total: PY_APPROX_BYTES.max(r), stage, message: None });
    };
    emit("downloading");
    for (name, npm, sha) in PY_FILES {
        let dest = dir.join(name);
        if dest.is_file() {
            continue;
        }
        let url = format!("{}{}", if *npm { NPM_BASE } else { FULL_BASE }, name);
        let mut attempt = 0;
        let bytes = loop {
            if cancel.load(Ordering::Relaxed) {
                return Err("Download stopped".into());
            }
            match fetch(&client, &url, &cancel, &emit).await {
                Ok(b) => break b,
                Err(e) if e == "Download stopped" => return Err(e),
                Err(e) => {
                    attempt += 1;
                    if attempt >= 3 {
                        return Err(e);
                    }
                    tokio::time::sleep(std::time::Duration::from_secs(2 * attempt)).await;
                }
            }
        };
        if hex::encode(Sha256::digest(&bytes)) != *sha {
            return Err("A Python file was damaged on the way. Please try again.".into());
        }
        let part = dir.join(format!("{name}.part"));
        tokio::fs::write(&part, &bytes).await.map_err(|e| e.to_string())?;
        tokio::fs::rename(&part, &dest).await.map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// One file into memory (the biggest is under 10 MB), counting bytes as they arrive.
async fn fetch(client: &reqwest::Client, url: &str, cancel: &AtomicBool, emit: &impl Fn(&'static str)) -> Result<Vec<u8>, String> {
    let res = client.get(url).send().await.map_err(|_| "Couldn't reach the download server. Check the internet connection and try again.".to_string())?;
    if !res.status().is_success() {
        return Err(format!("The download server answered with an error ({}).", res.status().as_u16()));
    }
    let start = RECEIVED.load(Ordering::Relaxed);
    let mut out = Vec::new();
    let mut stream = res.bytes_stream();
    let mut last = std::time::Instant::now();
    while let Some(chunk) = stream.next().await {
        if cancel.load(Ordering::Relaxed) {
            RECEIVED.store(start, Ordering::Relaxed);
            return Err("Download stopped".into());
        }
        let chunk = chunk.map_err(|_| {
            RECEIVED.store(start, Ordering::Relaxed);
            "The connection dropped. Try again to continue.".to_string()
        })?;
        out.extend_from_slice(&chunk);
        if out.len() > 64 << 20 {
            return Err("A Python file was far bigger than expected.".into());
        }
        RECEIVED.store(start + out.len() as u64, Ordering::Relaxed);
        if last.elapsed().as_millis() > 250 {
            emit("downloading");
            last = std::time::Instant::now();
        }
    }
    Ok(out)
}

// ---------------- the nhframe:// address ----------------

/// The frame's own policy: inline scripts and eval (the AI's code needs them, Pyodide needs
/// WebAssembly), but every load and request only from `sources` (this address), blob: or data:.
pub fn frame_csp(sources: &str) -> String {
    format!(
        "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: {sources}; \
         style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; media-src data: blob:; \
         connect-src {sources} data: blob:; worker-src blob:; child-src blob:; frame-src 'none'; \
         form-action 'none'; base-uri 'none'"
    )
}
const APP_SOURCES: &str = "nhframe: http://nhframe.localhost https://nhframe.localhost";

/// A file under the frame address: (content type, bytes). `path` starts with "/".
pub fn file<R: Runtime>(app: &AppHandle<R>, path: &str) -> Option<(&'static str, Vec<u8>)> {
    let path = percent_decode(path);
    if path == "/frame.html" {
        return Some(("text/html; charset=utf-8", FRAME_HTML.as_bytes().to_vec()));
    }
    if let Some(name) = path.strip_prefix("/vendor/") {
        if !VENDOR.contains(&name) {
            return None;
        }
        let asset = app.asset_resolver().get(format!("vendor/{name}"))?;
        return Some(("text/javascript; charset=utf-8", asset.bytes));
    }
    if let Some(name) = path.strip_prefix("/py/") {
        // Only the pinned files, by exact name: nothing else in the data folder can be read.
        PY_FILES.iter().find(|(f, _, _)| *f == name)?;
        let bytes = std::fs::read(py_dir(app).ok()?.join(name)).ok()?;
        return Some((content_type(name), bytes));
    }
    None
}

fn content_type(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("") {
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "wasm" => "application/wasm",
        "json" => "application/json",
        _ => "application/zip",
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Answers a request for nhframe://localhost/... (http://nhframe.localhost/... on Windows).
pub fn protocol<R: Runtime>(app: &AppHandle<R>, req: tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let path = req.uri().path().to_string();
    let b = tauri::http::Response::builder()
        .header("Access-Control-Allow-Origin", "*")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-cache");
    match file(app, &path) {
        Some((kind, bytes)) => {
            let b = b.header("Content-Type", kind);
            let b = if kind.starts_with("text/html") { b.header("Content-Security-Policy", frame_csp(APP_SOURCES)) } else { b };
            b.status(200).body(bytes).unwrap()
        }
        None => b.status(404).header("Content-Type", "text/plain").body(b"Not found".to_vec()).unwrap(),
    }
}

/// Linux: WebKitGTK refuses requests from the (sandboxed) frame's scripts to a custom address
/// unless that address is marked as allowing them. macOS and Windows use the CORS headers above.
pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "linux")]
    {
        for w in app.webview_windows().values() {
            let _ = w.with_webview(|wv| {
                use webkit2gtk::{SecurityManagerExt, WebContextExt, WebViewExt};
                if let Some(sm) = wv.inner().context().and_then(|c| c.security_manager()) {
                    sm.register_uri_scheme_as_cors_enabled(SCHEME);
                }
            });
        }
    }
    #[cfg(not(target_os = "linux"))]
    let _ = app;
}

// ---------------- commands ----------------

/// A built-in library's text, for "Open in browser" and downloaded web pages (put inline, so the
/// saved page works without the app and without the internet).
#[tauri::command]
pub fn preview_vendor<R: Runtime>(app: AppHandle<R>, name: String) -> Result<String, String> {
    if !VENDOR.contains(&name.as_str()) {
        return Err("Unknown library".into());
    }
    let asset = app.asset_resolver().get(format!("vendor/{name}")).ok_or("Library missing from this build")?;
    String::from_utf8(asset.bytes).map_err(|e| e.to_string())
}

fn safe_name(name: &str, ext: &str) -> String {
    let base: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .chars()
        .take(50)
        .collect();
    format!("{}.{ext}", if base.is_empty() { "preview" } else { &base })
}

/// "Open in browser": writes the page to a temporary folder and opens it with the computer's
/// default browser. The page runs there like any downloaded web page.
#[tauri::command]
pub fn preview_open<R: Runtime>(app: AppHandle<R>, name: String, html: String) -> Result<(), String> {
    if html.len() > 40 << 20 {
        return Err("This page is too big to open.".into());
    }
    // The app's own folder for this user, not the shared temporary folder (where another account could put a
    // link in the page's place, or swap the page before the browser opens it).
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("previews");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(safe_name(&name, "html"));
    if std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
        let _ = std::fs::remove_file(&path);
    }
    std::fs::write(&path, html).map_err(|e| format!("Couldn't write the page: {e}"))?;
    use tauri_plugin_shell::ShellExt;
    #[allow(deprecated)]
    app.shell().open(path.to_string_lossy().to_string(), None).map_err(|e| e.to_string())
}

/// Save a picture shown in the panel (sent as base64) where the person picks.
#[tauri::command]
pub async fn preview_save_image<R: Runtime>(app: AppHandle<R>, name: String, data: String) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let bytes = data_encoding::BASE64.decode(data.trim().as_bytes()).map_err(|_| "That picture couldn't be read.".to_string())?;
    let ext = match bytes.get(..4) {
        Some([0x89, b'P', b'N', b'G']) => "png",
        Some([0xFF, 0xD8, ..]) => "jpg",
        Some([b'R', b'I', b'F', b'F']) => "webp",
        Some([b'G', b'I', b'F', _]) => "gif",
        _ => "png",
    };
    let picked = app.dialog().file().set_file_name(safe_name(&name, ext)).blocking_save_file();
    let Some(path) = picked else { return Ok(false) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| format!("Couldn't save the picture: {e}"))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_policy_has_no_network() {
        let csp = frame_csp(APP_SOURCES);
        assert!(csp.contains("default-src 'none'"));
        assert!(!csp.contains("*"));
        for directive in csp.split(';') {
            let d = directive.trim();
            if d.starts_with("connect-src") || d.starts_with("script-src") {
                for src in d.split_whitespace().skip(1) {
                    assert!(
                        src.starts_with('\'') || src == "blob:" || src == "data:" || src.starts_with("nhframe") || src.contains("nhframe.localhost"),
                        "{src} in {d}"
                    );
                }
            }
        }
    }

    #[test]
    fn frame_shell_only_writes_what_the_app_sends() {
        assert!(FRAME_HTML.contains("e.source !== parent"));
        assert!(FRAME_HTML.contains("document.write"));
        assert!(!FRAME_HTML.contains("http"));
    }

    #[test]
    fn pinned_python_files() {
        assert_eq!(PY_FILES.len(), 17);
        for (name, _, sha) in PY_FILES {
            assert_eq!(sha.len(), 64, "{name}");
            assert!(sha.chars().all(|c| c.is_ascii_hexdigit()));
            assert!(!name.contains('/') && !name.contains(".."));
        }
        assert_eq!(content_type("pyodide.asm.wasm"), "application/wasm");
        assert_eq!(content_type("pyodide.asm.mjs"), "text/javascript; charset=utf-8");
    }

    #[test]
    fn names_and_paths() {
        assert_eq!(percent_decode("/vendor%2Fbabel.min.js"), "/vendor/babel.min.js");
        assert_eq!(percent_decode("/a%2"), "/a%2");
        assert_eq!(safe_name("My horse page!", "html"), "My-horse-page.html");
        assert_eq!(safe_name("../../etc", "html"), "etc.html");
        assert_eq!(safe_name("", "png"), "preview.png");
    }
}
