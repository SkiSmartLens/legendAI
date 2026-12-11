//! Chats and projects, saved as files in the app's data folder (since the update after 0.5.5).
//! Before, they lived in the web view's localStorage, which holds only about 5 MB, so people with
//! many or long chats lost the oldest ones. src/store.js moves the old copy over once.
//!
//! Files: `<app data>/store/chats.json` and `projects.json`, in the same JSON as before.
//! A save writes `<name>.json.tmp`, flushes it to the disk, moves the last good file to
//! `<name>.json.bak`, then renames the new file into place. A crash at any point leaves a
//! readable copy: loading takes the main file, else a complete `.tmp` (a crash between the two
//! renames), else the `.bak`. A damaged main file is kept aside as `<name>.json.damaged`.
//! Saving runs on a worker thread (async command + spawn_blocking), never the window's thread.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, Runtime};

/// The lists the page may save. Anything else is refused (the name becomes a file name).
const NAMES: &[&str] = &["chats", "projects"];
/// One save or load at a time, so two saves never write the same .tmp file together.
static LOCK: Mutex<()> = Mutex::new(());

fn check_name(name: &str) -> Result<(), String> {
    if NAMES.contains(&name) {
        Ok(())
    } else {
        Err(format!("Unknown list `{name}`."))
    }
}

fn paths(dir: &Path, name: &str) -> (PathBuf, PathBuf, PathBuf) {
    (dir.join(format!("{name}.json")), dir.join(format!("{name}.json.tmp")), dir.join(format!("{name}.json.bak")))
}

/// Whole, readable JSON (a file cut short by a crash is not).
fn valid(bytes: &[u8]) -> bool {
    !bytes.is_empty() && serde_json::from_slice::<serde::de::IgnoredAny>(bytes).is_ok()
}

/// Windows: a virus scanner or the search indexer can hold a file for a moment; try a few times.
fn rename(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut tries = 0;
    loop {
        match fs::rename(from, to) {
            Err(_) if tries < 5 && cfg!(windows) => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(40));
            }
            r => return r,
        }
    }
}

/// Saves `bytes` (JSON) as `name`, so that a crash at any moment leaves a readable copy.
pub fn save(dir: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    check_name(name)?;
    if !valid(bytes) {
        return Err("That isn't valid JSON, so it wasn't saved.".into());
    }
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    fs::create_dir_all(dir).map_err(|e| format!("Couldn't make the folder for saved chats: {e}"))?;
    let (main, tmp, bak) = paths(dir, name);
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("Couldn't save: {e}"))?;
        f.write_all(bytes).map_err(|e| format!("Couldn't save (is the disk full?): {e}"))?;
        f.sync_all().map_err(|e| format!("Couldn't save: {e}"))?;
    }
    // Keep the last good copy. (The main file is always one this module wrote: `load` moved a
    // damaged one aside at the start.)
    if main.exists() {
        rename(&main, &bak).map_err(|e| format!("Couldn't save: {e}"))?;
    }
    rename(&tmp, &main).map_err(|e| format!("Couldn't save: {e}"))?;
    // The renames themselves reach the disk once the folder is flushed (Unix; Windows has no such call).
    #[cfg(unix)]
    if let Ok(d) = fs::File::open(dir) {
        let _ = d.sync_all();
    }
    Ok(())
}

/// What was saved as `name`: Ok(None) when nothing was saved yet, Err("damaged…") when every copy
/// is unreadable (the damaged main file is kept as .damaged).
pub fn load(dir: &Path, name: &str) -> Result<Option<Vec<u8>>, String> {
    check_name(name)?;
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let (main, tmp, bak) = paths(dir, name);
    let read = |p: &Path| fs::read(p).ok();
    let main_bytes = read(&main);
    if let Some(b) = &main_bytes {
        if valid(b) {
            return Ok(main_bytes);
        }
    }
    let mut found_any = main_bytes.is_some();
    if main_bytes.is_some() {
        let _ = rename(&main, &dir.join(format!("{name}.json.damaged")));
    }
    // A crash between "old file → .bak" and ".tmp → file": the .tmp is the newest complete save.
    if let Some(b) = read(&tmp) {
        found_any = true;
        if valid(&b) {
            let _ = rename(&tmp, &main);
            return Ok(Some(b));
        }
    }
    if let Some(b) = read(&bak) {
        found_any = true;
        if valid(&b) {
            return Ok(Some(b));
        }
    }
    if found_any {
        Err("damaged: the saved file couldn't be read, and neither could its backup.".into())
    } else {
        Ok(None)
    }
}

fn dir_of<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("store"))
}

// ---------------- saving before the window closes ----------------

/// The page saves a moment after each change (debounced, src/store.js). When the window is closed
/// in that moment, the close waits (at most 2 s) for the page to write what's left.
#[derive(Default)]
pub struct Closing {
    /// The page uses file storage (it asked for its chats).
    page: AtomicBool,
    /// Waiting for the page to say it has saved.
    waiting: AtomicBool,
    saved: AtomicBool,
    /// The next close request goes through (the one this module makes after saving).
    pass: AtomicBool,
}

const CLOSE_WAIT: Duration = Duration::from_secs(2);

pub fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    let tauri::WindowEvent::CloseRequested { api, .. } = event else { return };
    if window.label() != "main" {
        return;
    }
    let st = window.state::<Closing>();
    if !st.page.load(Ordering::SeqCst) || st.pass.swap(false, Ordering::SeqCst) {
        return;
    }
    api.prevent_close();
    if st.waiting.swap(true, Ordering::SeqCst) {
        return; // already asked the page
    }
    st.saved.store(false, Ordering::SeqCst);
    if window.emit("nh-store-flush", ()).is_err() {
        st.saved.store(true, Ordering::SeqCst);
    }
    let w = window.clone();
    std::thread::spawn(move || {
        let st = w.state::<Closing>();
        let start = Instant::now();
        while !st.saved.load(Ordering::SeqCst) && start.elapsed() < CLOSE_WAIT {
            std::thread::sleep(Duration::from_millis(20));
        }
        st.waiting.store(false, Ordering::SeqCst);
        st.pass.store(true, Ordering::SeqCst);
        let _ = w.close();
    });
}

// ---------------- commands ----------------

/// The saved list as raw bytes (an empty answer = nothing saved yet).
#[tauri::command]
pub async fn store_load(app: AppHandle, name: String) -> Result<tauri::ipc::Response, String> {
    app.state::<Closing>().page.store(true, Ordering::SeqCst);
    let dir = dir_of(&app)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || load(&dir, &name)).await.map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes.unwrap_or_default()))
}

/// The page sends the JSON as the raw body, with the list's name in the `x-name` header.
#[tauri::command]
pub async fn store_save(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Nothing to save was received.".into());
    };
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let bytes = bytes.clone();
    let dir = dir_of(&app)?;
    tauri::async_runtime::spawn_blocking(move || save(&dir, &name, &bytes)).await.map_err(|e| e.to_string())?
}

/// The page wrote everything after "nh-store-flush"; the window may close.
#[tauri::command]
pub fn store_flushed(app: AppHandle) {
    app.state::<Closing>().saved.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("nh-store-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn saves_atomically_and_keeps_a_backup() {
        let d = temp_dir("atomic");
        assert_eq!(load(&d, "chats").unwrap(), None, "nothing saved yet");
        save(&d, "chats", br#"[{"id":"a","title":"One","items":[]}]"#).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"a","title":"One","items":[]}]"#);
        assert!(!d.join("chats.json.bak").exists(), "no backup before the second save");
        save(&d, "chats", br#"[{"id":"b","title":"Two","items":[]}]"#).unwrap();
        assert_eq!(fs::read(d.join("chats.json")).unwrap(), br#"[{"id":"b","title":"Two","items":[]}]"#);
        assert_eq!(fs::read(d.join("chats.json.bak")).unwrap(), br#"[{"id":"a","title":"One","items":[]}]"#);
        assert!(!d.join("chats.json.tmp").exists(), "the temporary file is renamed into place");
        // Lists are separate files; unknown names and broken JSON are refused and change nothing.
        save(&d, "projects", b"[]").unwrap();
        assert_eq!(load(&d, "projects").unwrap().unwrap(), b"[]");
        assert!(save(&d, "../evil", b"[]").is_err() && load(&d, "settings").is_err());
        assert!(save(&d, "chats", b"[{\"id\":").is_err());
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"b","title":"Two","items":[]}]"#);
        // A big save (about 30 MB, far past what localStorage held).
        let big = format!("[{}]", vec![format!("{{\"id\":\"x\",\"text\":\"{}\"}}", "y".repeat(1000)); 30_000].join(","));
        save(&d, "chats", big.as_bytes()).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap().len(), big.len());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn recovers_from_a_crash_mid_save() {
        let d = temp_dir("crash");
        save(&d, "chats", br#"[{"id":"old"}]"#).unwrap();
        save(&d, "chats", br#"[{"id":"new"}]"#).unwrap();
        // Crash while writing the .tmp: the file is cut short; the main file is untouched and wins.
        fs::write(d.join("chats.json.tmp"), br#"[{"id":"newe"#).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"new"}]"#);
        // Crash between the two renames: no main file, a complete .tmp (newest) and the .bak.
        fs::rename(d.join("chats.json"), d.join("chats.json.bak")).unwrap();
        fs::write(d.join("chats.json.tmp"), br#"[{"id":"newest"}]"#).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"newest"}]"#);
        assert!(d.join("chats.json").exists(), "the .tmp became the main file again");
        // The main file damaged (half written by an older version, or the disk): the .bak is used,
        // the damaged file is kept aside, and the next save doesn't push it into the .bak.
        fs::write(d.join("chats.json"), b"[{\"id\":\"brok").unwrap();
        fs::write(d.join("chats.json.bak"), br#"[{"id":"backup"}]"#).unwrap();
        let _ = fs::remove_file(d.join("chats.json.tmp"));
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"backup"}]"#);
        assert_eq!(fs::read(d.join("chats.json.damaged")).unwrap(), b"[{\"id\":\"brok");
        save(&d, "chats", br#"[{"id":"after"}]"#).unwrap();
        assert_eq!(fs::read(d.join("chats.json.bak")).unwrap(), br#"[{"id":"backup"}]"#);
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"after"}]"#);
        // Every copy unreadable: an error that says so (the page then starts with no chats and tells the person).
        fs::write(d.join("chats.json"), b"{").unwrap();
        fs::write(d.join("chats.json.bak"), b"").unwrap();
        assert!(load(&d, "chats").unwrap_err().starts_with("damaged"));
        let _ = fs::remove_dir_all(&d);
    }

    /// First start of the new version: no file yet (the page then moves its localStorage copy over
    /// with one save, and removes that copy only after the save worked), then a normal start.
    #[test]
    fn migration_from_local_storage() {
        let d = temp_dir("migrate");
        assert_eq!(load(&d, "chats").unwrap(), None);
        assert_eq!(load(&d, "projects").unwrap(), None);
        let from_local_storage = br#"[{"id":"k1","title":"Old chat","mode":"chat","items":[{"role":"user","text":"hi"}],"project":"p1"}]"#;
        save(&d, "chats", from_local_storage).unwrap();
        save(&d, "projects", br#"[{"id":"p1","name":"Class","instructions":"","files":[]}]"#).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap(), from_local_storage, "saved byte for byte, same format");
        assert!(load(&d, "projects").unwrap().unwrap().starts_with(br#"[{"id":"p1""#));
        // A save into a folder that can't be made fails, so the page keeps its localStorage copy.
        let blocked = d.join("file-not-folder");
        fs::write(&blocked, b"x").unwrap();
        assert!(save(&blocked.join("store"), "chats", b"[]").is_err());
        let _ = fs::remove_dir_all(&d);
    }
}
