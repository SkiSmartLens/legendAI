//! Browser side panel extension, and the small page on the local API that connects it.
//!
//! - The local API server (api.rs, 127.0.0.1 only) also serves a chat page at `/`.
//!   The app opens it with a one-time pairing code (`/#pair=<code>`); the page swaps the
//!   code for the API key once (POST /pair). Websites can't do that: the code is random,
//!   used once, expires after two minutes, and /pair sends no CORS headers.
//! - The browser extension (browser/extension, Chrome/Edge/Brave) is written out to the
//!   Downloads folder for "Load unpacked"; the page above hands it the key when the user
//!   presses "Connect the extension".

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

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

/// The chat page with its styles and script put in (one file, no other requests).
pub fn page() -> String {
    PAGE.replacen("/*NH_CSS*/", CHAT_CSS, 1).replacen("/*NH_CHAT_JS*/", CHAT_JS, 1)
}

/// One-time pairing codes for the browser page.
#[derive(Default)]
pub struct Pairing {
    code: Mutex<Option<(String, Instant)>>,
}

impl Pairing {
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

/// Writes the extension to `dir/New Horizon browser extension` (replacing older files) and
/// returns that folder.
pub fn write_extension(dir: &std::path::Path) -> Result<PathBuf, String> {
    let root = dir.join(EXTENSION_FOLDER);
    std::fs::create_dir_all(root.join("icons")).map_err(|e| format!("Couldn't make the folder {}: {e}", root.display()))?;
    for (name, bytes) in EXTENSION_FILES {
        std::fs::write(root.join(name), bytes).map_err(|e| format!("Couldn't write {name}: {e}"))?;
    }
    Ok(root)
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
        for (name, _) in EXTENSION_FILES {
            assert!(root.join(name).exists(), "{name}");
        }
        let _ = std::fs::remove_dir_all(dir);
    }
}
