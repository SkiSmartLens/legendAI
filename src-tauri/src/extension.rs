//! Browser side panel extension, and the small page on the local API that connects it.
//!
//! - The local API server (api.rs, 127.0.0.1 only) also serves a chat page at `/`.
//!   The app opens it with a one-time pairing code (`/#pair=<code>`); the page swaps the
//!   code for the API key once (POST /pair). Websites can't do that: the code is random,
//!   used once, expires after two minutes, and /pair sends no CORS headers.
//! - The browser extension (browser/extension, Chrome/Edge/Brave) is written out to the
//!   Downloads folder for "Load unpacked"; the page above hands it the key when the user
//!   presses "Connect the extension" (or by itself right after the app's setup opened it).
//! - The app remembers where it wrote the extension (app data `extension.json`). When a newer app
//!   starts, it writes its files over that folder again; the extension sees the new build in
//!   `/nh/info` and reloads itself (chrome.runtime.reload) to pick them up.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime};

const PAGE: &str = include_str!("../../browser/page.html");
const CHAT_CSS: &str = include_str!("../../browser/extension/chat.css");
const CHAT_JS: &str = include_str!("../../browser/extension/chat.js");

/// The extension's files, built into the app so it can write them out on request.
pub const EXTENSION_FILES: &[(&str, &[u8])] = &[
    ("manifest.json", include_bytes!("../../browser/extension/manifest.json")),
    ("background.js", include_bytes!("../../browser/extension/background.js")),
    ("connect.js", include_bytes!("../../browser/extension/connect.js")),
    ("sidepanel.html", include_bytes!("../../browser/extension/sidepanel.html")),
    ("sidepanel.js", include_bytes!("../../browser/extension/sidepanel.js")),
    ("pagefns.js", include_bytes!("../../browser/extension/pagefns.js")),
    ("chat.js", include_bytes!("../../browser/extension/chat.js")),
    ("chat.css", include_bytes!("../../browser/extension/chat.css")),
    ("icons/16.png", include_bytes!("../../browser/extension/icons/16.png")),
    ("icons/32.png", include_bytes!("../../browser/extension/icons/32.png")),
    ("icons/48.png", include_bytes!("../../browser/extension/icons/48.png")),
    ("icons/128.png", include_bytes!("../../browser/extension/icons/128.png")),
    ("README.txt", include_bytes!("../../browser/extension/README.txt")),
];

pub const EXTENSION_FOLDER: &str = "New Horizon browser extension";
const PAIR_TTL: Duration = Duration::from_secs(120);
/// How recent a check-in must be to count as "Connected". The side panel asks the app every 20 s
/// while it's open (chat.js `checkConnection`), so 60 s allows two missed asks; the background
/// only checks in when the browser starts or the extension is connected, so with the side panel
/// closed the app says when it was last seen instead.
pub const CONNECTED_WINDOW: Duration = Duration::from_secs(60);

/// Connected now = checked in within CONNECTED_WINDOW (not just at some point since the app started).
pub fn connected_now(seen_ago: Option<Duration>) -> bool {
    seen_ago.is_some_and(|d| d <= CONNECTED_WINDOW)
}

/// The chat page with its styles and script put in (one file, no other requests).
pub fn page() -> String {
    PAGE.replacen("/*NH_CSS*/", CHAT_CSS, 1).replacen("/*NH_CHAT_JS*/", CHAT_JS, 1)
}

/// One-time pairing codes for the browser page, and when the extension last checked in.
#[derive(Default)]
pub struct Pairing {
    code: Mutex<Option<(String, Instant)>>,
    seen: Mutex<Option<Instant>>,
}

impl Pairing {
    /// The extension asked for /nh/info with the right key.
    pub fn mark_seen(&self) {
        *self.seen.lock().unwrap() = Some(Instant::now());
    }

    /// When the extension last checked in while the app has been running.
    pub fn last_seen(&self) -> Option<Instant> {
        *self.seen.lock().unwrap()
    }

    /// After a new API key: the extension has to connect again.
    pub fn forget(&self) {
        *self.seen.lock().unwrap() = None;
        *self.code.lock().unwrap() = None;
    }

    /// A new code; any older one stops working.
    pub fn new_code(&self) -> String {
        let mut bytes = [0u8; 16];
        getrandom::getrandom(&mut bytes).expect("random numbers unavailable");
        let code = hex::encode(bytes);
        *self.code.lock().unwrap() = Some((code.clone(), Instant::now()));
        code
    }

    /// True once for the current code, if it hasn't expired (128 random bits: can't be guessed).
    pub fn take(&self, code: &str) -> bool {
        let mut slot = self.code.lock().unwrap();
        match slot.as_ref() {
            Some((c, made)) if made.elapsed() < PAIR_TTL && crate::api::same(c, code.trim()) => {
                *slot = None;
                true
            }
            _ => false,
        }
    }
}

/// Requests from a web page carry the address the browser thinks it is talking to.
/// Only accept this computer's own names, so a website can't reach the page through a
/// look-alike name that points at 127.0.0.1 ("DNS rebinding").
pub fn host_allowed(host: Option<&str>, port: u16) -> bool {
    let Some(h) = host else { return false };
    let h = h.trim().to_ascii_lowercase();
    [format!("127.0.0.1:{port}"), format!("localhost:{port}"), format!("[::1]:{port}")].contains(&h)
}

/// manifest.json with its "version" set to the app's version, so the two always match.
fn manifest() -> Vec<u8> {
    let raw = EXTENSION_FILES.iter().find(|(n, _)| *n == "manifest.json").map(|(_, b)| *b).unwrap_or_default();
    let mut v: Value = serde_json::from_slice(raw).expect("manifest.json is JSON");
    v["version"] = json!(env!("CARGO_PKG_VERSION"));
    let mut out = serde_json::to_vec_pretty(&v).unwrap();
    out.push(b'\n');
    out
}

fn file_bytes(name: &str, bytes: &'static [u8]) -> Vec<u8> {
    if name == "manifest.json" {
        manifest()
    } else {
        bytes.to_vec()
    }
}

/// A short fingerprint of the extension's files: changes whenever any file changes.
pub fn build_id() -> &'static str {
    static ID: OnceLock<String> = OnceLock::new();
    ID.get_or_init(|| {
        use sha2::{Digest, Sha256};
        let mut h = Sha256::new();
        for (name, bytes) in EXTENSION_FILES {
            h.update(name.as_bytes());
            h.update([0]);
            h.update(file_bytes(name, bytes));
            h.update([0]);
        }
        hex::encode(h.finalize())[..12].to_string()
    })
}

/// What the extension compares with its own build.json to know it is out of date.
pub fn version_info() -> Value {
    json!({ "version": env!("CARGO_PKG_VERSION"), "build": build_id() })
}

/// Writes the extension's files into `root` (replacing older files), plus build.json.
fn write_into(root: &Path) -> Result<(), String> {
    std::fs::create_dir_all(root.join("icons")).map_err(|e| format!("Couldn't make the folder {}: {e}", root.display()))?;
    for (name, bytes) in EXTENSION_FILES {
        std::fs::write(root.join(name), file_bytes(name, bytes)).map_err(|e| format!("Couldn't write {name}: {e}"))?;
    }
    std::fs::write(root.join("build.json"), version_info().to_string()).map_err(|e| format!("Couldn't write build.json: {e}"))?;
    Ok(())
}

/// Writes the extension to `dir/New Horizon browser extension` (replacing older files) and
/// returns that folder.
pub fn write_extension(dir: &Path) -> Result<PathBuf, String> {
    let root = dir.join(EXTENSION_FOLDER);
    write_into(&root)?;
    Ok(root)
}

/// The build written in `root`, if any.
fn written_build(root: &Path) -> Option<String> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(root.join("build.json")).ok()?).ok()?;
    v["build"].as_str().map(String::from)
}

/// If `root` holds an older copy of the extension, writes the new files over it.
/// Returns true when it wrote. A folder that is gone stays gone.
pub fn refresh_folder(root: &Path) -> Result<bool, String> {
    if !root.join("manifest.json").is_file() {
        return Ok(false);
    }
    if written_build(root).as_deref() == Some(build_id()) {
        return Ok(false);
    }
    write_into(root)?;
    Ok(true)
}

// ---------------- remembered setup (app data extension.json) ----------------

#[derive(Serialize, Deserialize, Default, Clone)]
pub struct Saved {
    /// The folder the extension was written to (the one the user loads in the browser).
    #[serde(default)]
    pub folder: Option<String>,
    /// The extension has connected at least once with the current key.
    #[serde(default)]
    pub connected_once: bool,
}

fn saved_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join("extension.json"))
}

pub fn load_saved<R: Runtime>(app: &AppHandle<R>) -> Saved {
    saved_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

pub fn store_saved<R: Runtime>(app: &AppHandle<R>, s: &Saved) {
    if let (Some(p), Ok(t)) = (saved_path(app), serde_json::to_string_pretty(s)) {
        let _ = std::fs::write(p, t);
    }
}

/// Writes the extension to the Downloads folder and remembers where.
pub fn save_to_downloads<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().download_dir().or_else(|_| app.path().home_dir()).map_err(|e| e.to_string())?;
    let root = write_extension(&dir)?;
    let mut s = load_saved(app);
    s.folder = Some(root.display().to_string());
    store_saved(app, &s);
    Ok(root)
}

/// On start: a newer app brings its newer extension files to the folder written before.
pub fn refresh_saved<R: Runtime>(app: &AppHandle<R>) {
    if let Some(folder) = load_saved(app).folder {
        let _ = refresh_folder(Path::new(&folder));
    }
}

/// For the app's Use in browser panel.
pub fn status<R: Runtime>(app: &AppHandle<R>, pairing: &Pairing) -> Value {
    let mut saved = load_saved(app);
    let seen = pairing.last_seen();
    if seen.is_some() && !saved.connected_once {
        saved.connected_once = true;
        store_saved(app, &saved);
    }
    let folder_ok = saved.folder.as_deref().is_some_and(|f| Path::new(f).join("manifest.json").is_file());
    json!({
        "folder": saved.folder,
        "folder_exists": folder_ok,
        "connected_now": connected_now(seen.map(|t| t.elapsed())),
        // Seconds since the last check-in while the app has been running (null: not seen since it started).
        "seen_secs_ago": seen.map(|t| t.elapsed().as_secs()),
        "connected_once": saved.connected_once,
        "version": env!("CARGO_PKG_VERSION"),
    })
}

/// After a new API key the extension must connect again.
pub fn forget_connection<R: Runtime>(app: &AppHandle<R>, pairing: &Pairing) {
    pairing.forget();
    let mut s = load_saved(app);
    s.connected_once = false;
    store_saved(app, &s);
}

/// Shows a folder in Finder / File Explorer / the file manager.
pub fn reveal(path: &std::path::Path) -> Result<(), String> {
    let program = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(windows) {
        "explorer"
    } else {
        "xdg-open"
    };
    std::process::Command::new(program).arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_has_everything_inline() {
        let p = page();
        assert!(!p.contains("/*NH_CSS*/") && !p.contains("/*NH_CHAT_JS*/"));
        assert!(p.contains("window.NHChat") && p.contains("--brand"));
        assert!(p.contains("new-horizon-page"));
    }

    #[test]
    fn pairing_codes_work_once() {
        let p = Pairing::default();
        assert!(!p.take("anything"));
        let c = p.new_code();
        assert_eq!(c.len(), 32);
        assert!(p.take(&c));
        assert!(!p.take(&c));
        let c2 = p.new_code();
        assert!(!p.take("wrong"));
        assert!(!p.take(&c));
        assert!(p.take(&c2), "a newer code replaces the older one");
    }

    #[test]
    fn only_local_host_names() {
        assert!(host_allowed(Some("127.0.0.1:8788"), 8788));
        assert!(host_allowed(Some("LOCALHOST:8788"), 8788));
        assert!(!host_allowed(Some("127.0.0.1:9999"), 8788));
        assert!(!host_allowed(Some("evil.example:8788"), 8788));
        assert!(!host_allowed(None, 8788));
    }

    #[test]
    fn extension_is_written_out() {
        let dir = std::env::temp_dir().join(format!("nh-ext-test-{}", std::process::id()));
        let root = write_extension(&dir).unwrap();
        let manifest: serde_json::Value = serde_json::from_slice(&std::fs::read(root.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(manifest["manifest_version"], 3);
        // The extension's version always follows the app's.
        assert_eq!(manifest["version"], env!("CARGO_PKG_VERSION"));
        for (name, _) in EXTENSION_FILES {
            assert!(root.join(name).exists(), "{name}");
        }
        let build: serde_json::Value = serde_json::from_slice(&std::fs::read(root.join("build.json")).unwrap()).unwrap();
        assert_eq!(build["build"], build_id());
        assert_eq!(build_id().len(), 12);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn older_copy_is_refreshed_once() {
        let dir = std::env::temp_dir().join(format!("nh-ext-refresh-{}", std::process::id()));
        let root = write_extension(&dir).unwrap();
        assert!(!refresh_folder(&root).unwrap(), "up to date: nothing to write");
        // Pretend an older app wrote it.
        std::fs::write(root.join("build.json"), r#"{"version":"0.0.1","build":"old"}"#).unwrap();
        std::fs::write(root.join("chat.js"), "old").unwrap();
        assert!(refresh_folder(&root).unwrap());
        assert_eq!(written_build(&root).as_deref(), Some(build_id()));
        assert_ne!(std::fs::read(root.join("chat.js")).unwrap(), b"old");
        // A folder the user deleted is not made again.
        let gone = dir.join("gone");
        assert!(!refresh_folder(&gone).unwrap());
        assert!(!gone.exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn pairing_remembers_the_extension() {
        let p = Pairing::default();
        assert!(p.last_seen().is_none());
        p.mark_seen();
        assert!(p.last_seen().is_some());
        p.forget();
        assert!(p.last_seen().is_none());
    }

    #[test]
    fn connected_only_after_a_recent_check_in() {
        assert!(!connected_now(None), "never seen");
        assert!(connected_now(Some(Duration::ZERO)));
        assert!(connected_now(Some(Duration::from_secs(20))), "one side panel ask ago");
        assert!(connected_now(Some(CONNECTED_WINDOW)));
        assert!(!connected_now(Some(CONNECTED_WINDOW + Duration::from_secs(1))));
        assert!(!connected_now(Some(Duration::from_secs(3 * 3600))), "hours ago is not connected");
        // A check-in right now counts; the window allows two missed 20-second asks.
        let p = Pairing::default();
        p.mark_seen();
        assert!(connected_now(p.last_seen().map(|t| t.elapsed())));
        assert!(CONNECTED_WINDOW >= Duration::from_secs(3 * 20));
    }
}
