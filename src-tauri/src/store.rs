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
//! `settings.json` is a copy of the page's localStorage (n-quit). Every way of quitting asks the
//! page to write what's waiting first (quit.rs). `write_file`/`read_file` give the app's own small
//! settings files (plugins, API key, web search...) the same crash safety.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime};

/// What the page may save. Anything else is refused (the name becomes a file name).
/// "settings": a copy of the page's localStorage (preferences, memory facts, tool switches, the
/// unsent message and the canvas), so a setting changed just before a crash or a quit isn't lost
/// when the web view hadn't written its localStorage to the disk yet (src/store.js; n-quit).
const NAMES: &[&str] = &["chats", "projects", "settings"];
/// One save or load at a time, so two saves never write the same .tmp file together.
static LOCK: Mutex<()> = Mutex::new(());
/// The same for the app's own settings files (`write_file`). Not `LOCK`: those are written by commands
/// that run on the window's thread (web search, Faster answers, plugins, API...), which must never wait
/// for a big chat save on a slow disk (n-review2).
static FILES: Mutex<()> = Mutex::new(());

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
    crate::fsretry::rename(from, to)
}

/// Saves `bytes` (JSON) as `name`, so that a crash at any moment leaves a readable copy.
pub fn save_file(dir: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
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
pub fn load_file(dir: &Path, name: &str) -> Result<Option<Vec<u8>>, String> {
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

// ---------------- the app's own settings files ----------------

/// Writes one of the app's settings files (mcp.json, api.json, ...) so that a crash or a power cut
/// at any moment leaves a readable copy: a temporary file, flushed to the disk, renamed into place,
/// with the last good copy kept as `<file>.bak`. `private`: only this user may read it (a key).
pub fn write_file(path: &Path, bytes: &[u8], private: bool) -> std::io::Result<()> {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let dir = path.parent().unwrap_or(Path::new("."));
    let tmp = dir.join(format!("{name}.tmp"));
    let bak = dir.join(format!("{name}.bak"));
    let _guard = FILES.lock().unwrap_or_else(|e| e.into_inner());
    {
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        if private {
            use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
            opts.mode(0o600);
            // A .tmp left by a crash may be readable by others: narrow it before writing the key.
            if tmp.exists() {
                let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
            }
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    if path.exists() {
        #[cfg(unix)]
        if private {
            // A file made by an older version may be readable by others; it becomes the .bak.
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
        }
        // Keep the old copy only when it is whole, so a damaged file never replaces a good backup.
        if fs::read(path).map(|b| valid(&b)).unwrap_or(false) {
            rename(path, &bak)?;
        }
    }
    rename(&tmp, path)?;
    #[cfg(unix)]
    if let Ok(d) = fs::File::open(dir) {
        let _ = d.sync_all();
    }
    let _ = private;
    // Saved anew: the note about using the last good copy no longer applies.
    FELL_BACK.lock().unwrap_or_else(|e| e.into_inner()).retain(|f| f.file != path);
    Ok(())
}

/// Removes the last good copy (`<file>.bak`) and a leftover `.tmp` of a settings file: after keys were moved
/// out of it into the password store, the older copy would still hold them in plain text.
pub fn drop_copies(path: &Path) {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let dir = path.parent().unwrap_or(Path::new("."));
    let _guard = FILES.lock().unwrap_or_else(|e| e.into_inner());
    for ext in ["bak", "tmp"] {
        let _ = fs::remove_file(dir.join(format!("{name}.{ext}")));
    }
}

/// A settings file written by `write_file`: the file itself when it is whole JSON, else a complete
/// `.tmp` (a crash between the renames), else the `.bak`, else whatever the file holds (None when
/// there is none: the caller uses its defaults).
///
/// When a copy is used instead of the file (n-quitmac): a file that couldn't be read (hand-edited
/// JSON with a mistake, say) is kept as `<file>.broken-<date>-<time>` (UTC) instead of being written
/// over later, the copy is put back in its place, and `fell_back` says so for the rest of the session,
/// so the app can tell the user in one calm line. A missing file that comes back from its `.bak` is
/// noted too; a `.tmp` put in place of a missing file is a crash's leftover and needs no note.
pub fn read_file(path: &Path) -> Option<String> {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let dir = path.parent().unwrap_or(Path::new("."));
    let main = fs::read(path).ok();
    if let Some(b) = &main {
        if valid(b) {
            return String::from_utf8(b.clone()).ok();
        }
    }
    for (other, crash) in [(dir.join(format!("{name}.tmp")), true), (dir.join(format!("{name}.bak")), false)] {
        if let Some(text) = fs::read(&other).ok().filter(|b| valid(b)).and_then(|b| String::from_utf8(b).ok()) {
            put_back(path, &other, crash, main.is_some());
            return Some(text);
        }
    }
    main.and_then(|b| String::from_utf8(b).ok())
}

/// A settings file that couldn't be read this session, so its last good copy is in use.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FellBack {
    pub file: PathBuf,
    /// The name the user's own (unreadable) file was kept as; None: there was no file.
    pub kept_as: Option<String>,
}
static FELL_BACK: Mutex<Vec<FellBack>> = Mutex::new(Vec::new());

/// Did reading `path` this session have to use its last good copy?
pub fn fell_back(path: &Path) -> Option<FellBack> {
    FELL_BACK.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|f| f.file == path).cloned()
}

/// The one calm line for `fell_back` (the Plugins settings show it for mcp.json).
pub fn fell_back_note(path: &Path) -> Option<String> {
    let f = fell_back(path)?;
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    Some(match f.kept_as {
        Some(k) => format!("Your {name} couldn't be read, so the last good copy is in use. Your file was kept as {k} in the same folder."),
        None => format!("Your {name} was missing, so the last good copy is in use."),
    })
}

/// "20261211-093005" for now, in UTC (a file name: no colons).
pub(crate) fn stamp() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let (days, rest) = ((secs / 86_400) as i64, secs % 86_400);
    // Days since 1970-01-01 to a calendar date (H. Hinnant's civil_from_days).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}{m:02}{d:02}-{:02}{:02}{:02}", rest / 3600, rest / 60 % 60, rest % 60)
}

/// `read_file` used `from` (a `.tmp` or the `.bak`) because `path` was unreadable (`had_file`) or
/// missing: keep the user's file aside, put the good copy in its place, remember it for the note.
fn put_back(path: &Path, from: &Path, crash: bool, had_file: bool) {
    let _guard = FILES.lock().unwrap_or_else(|e| e.into_inner());
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let dir = path.parent().unwrap_or(Path::new("."));
    let mut kept_as = None;
    if had_file {
        // Another read may have done this a moment ago: then the file is whole again.
        if fs::read(path).map(|b| valid(&b)).unwrap_or(false) {
            return;
        }
        let base = format!("{name}.broken-{}", stamp());
        let mut kept = base.clone();
        let mut n = 1;
        while dir.join(&kept).exists() {
            n += 1;
            kept = format!("{base}-{n}");
        }
        if rename(path, &dir.join(&kept)).is_err() {
            return; // left as it is: the copy is used and the user's file isn't touched
        }
        kept_as = Some(kept);
    } else if path.exists() {
        return; // written meanwhile
    }
    // The good copy goes back in place (a .bak through a .tmp, so a crash now leaves both whole;
    // copying keeps a private file private).
    let tmp = dir.join(format!("{name}.tmp"));
    let _ = if crash {
        rename(from, path)
    } else {
        fs::copy(from, &tmp)
            .and_then(|_| fs::OpenOptions::new().write(true).open(&tmp)?.sync_all())
            .and_then(|_| rename(&tmp, path))
    };
    if had_file || !crash {
        let mut list = FELL_BACK.lock().unwrap_or_else(|e| e.into_inner());
        // The user's file was kept aside earlier but the copy couldn't be put back then (n-fixes3): the
        // file is missing now, yet the note must still name the kept file, not say it "was missing".
        let kept_as = kept_as.or_else(|| list.iter().find(|f| f.file == path).and_then(|f| f.kept_as.clone()));
        list.retain(|f| f.file != path);
        list.push(FellBack { file: path.to_path_buf(), kept_as });
    }
}

fn dir_of<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("store"))
}

// ---------------- commands ----------------

/// Chats and projects are rows in the database (db.rs, 0.7.1); the copy of the page's settings stays a file.
pub fn load(dir: &Path, name: &str) -> Result<Option<Vec<u8>>, String> {
    if crate::db::LISTS.contains(&name) { crate::db::load(dir, name) } else { load_file(dir, name) }
}
pub fn save(dir: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    if crate::db::LISTS.contains(&name) { crate::db::save(dir, name, bytes) } else { save_file(dir, name, bytes) }
}

/// The saved list as raw bytes (an empty answer = nothing saved yet).
#[tauri::command]
pub async fn store_load(app: AppHandle, name: String) -> Result<tauri::ipc::Response, String> {
    crate::quit::page_ready(&app);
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

/// Ids of the saved chats whose title or words contain `query` (the sidebar search).
#[tauri::command]
pub async fn store_search(app: AppHandle, query: String) -> Result<Vec<String>, String> {
    let dir = dir_of(&app)?;
    tauri::async_runtime::spawn_blocking(move || crate::db::search(&dir, &query)).await.map_err(|e| e.to_string())?
}

/// A small setting that used to live in localStorage (memory facts, folder links): JSON text, or null.
#[tauri::command]
pub async fn store_kv_get(app: AppHandle, key: String) -> Result<Option<String>, String> {
    let dir = dir_of(&app)?;
    tauri::async_runtime::spawn_blocking(move || crate::db::kv_get(&dir, &key)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn store_kv_set(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let dir = dir_of(&app)?;
    tauri::async_runtime::spawn_blocking(move || crate::db::kv_set(&dir, &key, &value)).await.map_err(|e| e.to_string())?
}

/// Once per session, when the database was damaged at the start: what happened, for the page to say.
#[tauri::command]
pub fn store_note() -> Option<String> {
    crate::db::restored_note()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("nh-store-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn saves_atomically_and_keeps_a_backup() {
        let d = temp_dir("atomic");
        assert_eq!(load_file(&d, "chats").unwrap(), None, "nothing saved yet");
        save_file(&d, "chats", br#"[{"id":"a","title":"One","items":[]}]"#).unwrap();
        assert_eq!(load_file(&d, "chats").unwrap().unwrap(), br#"[{"id":"a","title":"One","items":[]}]"#);
        assert!(!d.join("chats.json.bak").exists(), "no backup before the second save");
        save_file(&d, "chats", br#"[{"id":"b","title":"Two","items":[]}]"#).unwrap();
        assert_eq!(fs::read(d.join("chats.json")).unwrap(), br#"[{"id":"b","title":"Two","items":[]}]"#);
        assert_eq!(fs::read(d.join("chats.json.bak")).unwrap(), br#"[{"id":"a","title":"One","items":[]}]"#);
        assert!(!d.join("chats.json.tmp").exists(), "the temporary file is renamed into place");
        // Lists are separate files; unknown names and broken JSON are refused and change nothing.
        save_file(&d, "projects", b"[]").unwrap();
        assert_eq!(load_file(&d, "projects").unwrap().unwrap(), b"[]");
        assert!(save_file(&d, "../evil", b"[]").is_err() && load_file(&d, "secrets").is_err());
        assert!(save_file(&d, "chats", b"[{\"id\":").is_err());
        assert_eq!(load_file(&d, "chats").unwrap().unwrap(), br#"[{"id":"b","title":"Two","items":[]}]"#);
        // A big save (about 30 MB, far past what localStorage held).
        let big = format!("[{}]", vec![format!("{{\"id\":\"x\",\"text\":\"{}\"}}", "y".repeat(1000)); 30_000].join(","));
        save_file(&d, "chats", big.as_bytes()).unwrap();
        assert_eq!(load_file(&d, "chats").unwrap().unwrap().len(), big.len());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn recovers_from_a_crash_mid_save() {
        let d = temp_dir("crash");
        save_file(&d, "chats", br#"[{"id":"old"}]"#).unwrap();
        save_file(&d, "chats", br#"[{"id":"new"}]"#).unwrap();
        // Crash while writing the .tmp: the file is cut short; the main file is untouched and wins.
        fs::write(d.join("chats.json.tmp"), br#"[{"id":"newe"#).unwrap();
        assert_eq!(load_file(&d, "chats").unwrap().unwrap(), br#"[{"id":"new"}]"#);
        // Crash between the two renames: no main file, a complete .tmp (newest) and the .bak.
        fs::rename(d.join("chats.json"), d.join("chats.json.bak")).unwrap();
        fs::write(d.join("chats.json.tmp"), br#"[{"id":"newest"}]"#).unwrap();
        assert_eq!(load_file(&d, "chats").unwrap().unwrap(), br#"[{"id":"newest"}]"#);
        assert!(d.join("chats.json").exists(), "the .tmp became the main file again");
        // The main file damaged (half written by an older version, or the disk): the .bak is used,
        // the damaged file is kept aside, and the next save doesn't push it into the .bak.
        fs::write(d.join("chats.json"), b"[{\"id\":\"brok").unwrap();
        fs::write(d.join("chats.json.bak"), br#"[{"id":"backup"}]"#).unwrap();
        let _ = fs::remove_file(d.join("chats.json.tmp"));
        assert_eq!(load_file(&d, "chats").unwrap().unwrap(), br#"[{"id":"backup"}]"#);
        assert_eq!(fs::read(d.join("chats.json.damaged")).unwrap(), b"[{\"id\":\"brok");
        save_file(&d, "chats", br#"[{"id":"after"}]"#).unwrap();
        assert_eq!(fs::read(d.join("chats.json.bak")).unwrap(), br#"[{"id":"backup"}]"#);
        assert_eq!(load_file(&d, "chats").unwrap().unwrap(), br#"[{"id":"after"}]"#);
        // Every copy unreadable: an error that says so (the page then starts with no chats and tells the person).
        fs::write(d.join("chats.json"), b"{").unwrap();
        fs::write(d.join("chats.json.bak"), b"").unwrap();
        assert!(load_file(&d, "chats").unwrap_err().starts_with("damaged"));
        let _ = fs::remove_dir_all(&d);
    }

    /// First start of the new version: no file yet (the page then moves its localStorage copy over
    /// with one save, and removes that copy only after the save worked), then a normal start.
    #[test]
    fn migration_from_local_storage() {
        let d = temp_dir("migrate");
        assert_eq!(load_file(&d, "chats").unwrap(), None);
        assert_eq!(load_file(&d, "projects").unwrap(), None);
        let from_local_storage = br#"[{"id":"k1","title":"Old chat","mode":"chat","items":[{"role":"user","text":"hi"}],"project":"p1"}]"#;
        save_file(&d, "chats", from_local_storage).unwrap();
        save_file(&d, "projects", br#"[{"id":"p1","name":"Class","instructions":"","files":[]}]"#).unwrap();
        assert_eq!(load_file(&d, "chats").unwrap().unwrap(), from_local_storage, "saved byte for byte, same format");
        assert!(load_file(&d, "projects").unwrap().unwrap().starts_with(br#"[{"id":"p1""#));
        // A save into a folder that can't be made fails, so the page keeps its localStorage copy.
        let blocked = d.join("file-not-folder");
        fs::write(&blocked, b"x").unwrap();
        assert!(save_file(&blocked.join("store"), "chats", b"[]").is_err());
        let _ = fs::remove_dir_all(&d);
    }

    /// The app's own settings files (plugins, API key, web search...) keep a readable copy through
    /// a crash at any moment, like the chats (n-quit).
    #[test]
    fn settings_files_survive_a_crash() {
        let d = temp_dir("files");
        fs::create_dir_all(&d).unwrap();
        let f = d.join("mcp.json");
        assert_eq!(read_file(&f), None, "nothing saved yet: the caller's defaults");
        write_file(&f, br#"{"servers":{"a":1}}"#, false).unwrap();
        write_file(&f, br#"{"servers":{"b":2}}"#, false).unwrap();
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"b":2}}"#);
        assert_eq!(fs::read(d.join("mcp.json.bak")).unwrap(), br#"{"servers":{"a":1}}"#);
        assert!(!d.join("mcp.json.tmp").exists());
        // Cut short (written in place by an older version when the power went): the .bak is used.
        fs::write(&f, b"{\"servers\":{\"c").unwrap();
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"a":1}}"#);
        // The next save doesn't push the damaged file into the .bak.
        write_file(&f, br#"{"servers":{"d":4}}"#, false).unwrap();
        assert_eq!(fs::read(d.join("mcp.json.bak")).unwrap(), br#"{"servers":{"a":1}}"#);
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"d":4}}"#);
        // A crash between the two renames: no file, a complete .tmp (the newest).
        fs::remove_file(&f).unwrap();
        fs::write(d.join("mcp.json.tmp"), br#"{"servers":{"e":5}}"#).unwrap();
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"e":5}}"#);
        // An empty file and a .tmp cut short: the .bak.
        fs::write(&f, b"").unwrap();
        fs::write(d.join("mcp.json.tmp"), b"{\"ser").unwrap();
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"a":1}}"#);
        // Saving again over a leftover .tmp works.
        write_file(&f, br#"{"ok":true}"#, false).unwrap();
        assert_eq!(read_file(&f).unwrap(), r#"{"ok":true}"#);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let k = d.join("api.json");
            fs::write(&k, br#"{"key":"old"}"#).unwrap();
            fs::set_permissions(&k, fs::Permissions::from_mode(0o644)).unwrap();
            write_file(&k, br#"{"key":"new"}"#, true).unwrap();
            let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&k), 0o600, "the key file is private");
            assert_eq!(mode(&d.join("api.json.bak")), 0o600, "and so is its backup");
            assert_eq!(read_file(&k).unwrap(), r#"{"key":"new"}"#);
        }
        let _ = fs::remove_dir_all(&d);
    }

    /// A hand-edited settings file with a mistake (or deleted): the last good copy is used as before,
    /// but the user's file is kept aside instead of being written over, and the app can say so (n-quitmac).
    #[test]
    fn a_broken_settings_file_is_kept_and_noted() {
        let d = temp_dir("broken");
        fs::create_dir_all(&d).unwrap();
        let f = d.join("mcp.json");
        write_file(&f, br#"{"servers":{"a":1}}"#, false).unwrap();
        write_file(&f, br#"{"servers":{"b":2}}"#, false).unwrap();
        assert_eq!(fell_back(&f), None);
        // A comma too many, by hand.
        fs::write(&f, br#"{"servers":{"b":2,"mine":{"command":"x"},}}"#).unwrap();
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"a":1}}"#, "the last good copy is used");
        let note = fell_back(&f).expect("noted");
        let kept = note.kept_as.clone().expect("the user's file was kept");
        assert!(kept.starts_with("mcp.json.broken-20") && !kept.contains(':'), "{kept}");
        assert_eq!(fs::read(d.join(&kept)).unwrap(), br#"{"servers":{"b":2,"mine":{"command":"x"},}}"#);
        assert_eq!(fs::read(&f).unwrap(), br#"{"servers":{"a":1}}"#, "the good copy is back in place");
        let line = fell_back_note(&f).unwrap();
        assert!(line.contains("mcp.json couldn't be read") && line.contains(&kept) && !line.contains('\u{2014}'), "{line}");
        // Reading again changes nothing more; the note stays for the session.
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"a":1}}"#);
        assert_eq!(fs::read_dir(&d).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().contains("broken")).count(), 1);
        assert_eq!(fell_back(&f).unwrap().kept_as, Some(kept.clone()));
        // A second mistake in the same second gets its own name.
        fs::write(&f, b"{oops").unwrap();
        read_file(&f).unwrap();
        let kept2 = fell_back(&f).unwrap().kept_as.unwrap();
        assert_ne!(kept2, kept);
        assert_eq!(fs::read(d.join(&kept2)).unwrap(), b"{oops");
        // Saving anew ends the note.
        write_file(&f, br#"{"servers":{"c":3}}"#, false).unwrap();
        assert_eq!(fell_back(&f), None);
        // Deleted by hand: the .bak is used and put back, and that is noted too (no file to keep).
        fs::remove_file(&f).unwrap();
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"a":1}}"#);
        assert_eq!(fell_back(&f), Some(FellBack { file: f.clone(), kept_as: None }));
        assert!(fell_back_note(&f).unwrap().contains("was missing"));
        assert!(f.exists());
        // A crash's .tmp put in place of a missing file needs no note.
        let g = d.join("websearch.json");
        fs::write(d.join("websearch.json.tmp"), br#"{"enabled":true}"#).unwrap();
        assert_eq!(read_file(&g).unwrap(), r#"{"enabled":true}"#);
        assert_eq!(fell_back(&g), None);
        let _ = fs::remove_dir_all(&d);
    }

    /// The user's broken file was moved aside but copying the .bak back failed: a later read finds no
    /// file, and the note must still name the kept file (n-fixes3).
    #[test]
    fn a_kept_file_stays_named_when_the_copy_could_not_go_back() {
        let d = temp_dir("keptnamed");
        fs::create_dir_all(&d).unwrap();
        let f = d.join("mcp.json");
        write_file(&f, br#"{"servers":{"a":1}}"#, false).unwrap();
        write_file(&f, br#"{"servers":{"b":2}}"#, false).unwrap();
        fs::write(&f, b"{oops").unwrap();
        // A folder where the .tmp goes: copying the .bak back fails (and it isn't read as a crash's .tmp).
        fs::create_dir_all(d.join("mcp.json.tmp")).unwrap();
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"a":1}}"#);
        let kept = fell_back(&f).and_then(|n| n.kept_as).expect("the user's file was kept");
        assert!(!f.exists(), "moved aside, and the copy couldn't go back");
        // Read again: no file now, the copy still can't go back. The note still names the kept file.
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"a":1}}"#);
        assert_eq!(fell_back(&f).unwrap().kept_as, Some(kept.clone()));
        let line = fell_back_note(&f).unwrap();
        assert!(line.contains(&kept) && !line.contains("was missing"), "{line}");
        // Once the copy can go back, it does, and the note still names the kept file.
        fs::remove_dir(d.join("mcp.json.tmp")).unwrap();
        assert_eq!(read_file(&f).unwrap(), r#"{"servers":{"a":1}}"#);
        assert!(f.exists());
        assert_eq!(fell_back(&f).unwrap().kept_as, Some(kept));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn stamps_are_dates() {
        let s = stamp();
        assert_eq!(s.len(), 15, "{s}");
        assert!(s.starts_with("20") && s.as_bytes()[8] == b'-' && s.bytes().filter(|b| b.is_ascii_digit()).count() == 14, "{s}");
        let month: u32 = s[4..6].parse().unwrap();
        let day: u32 = s[6..8].parse().unwrap();
        assert!((1..=12).contains(&month) && (1..=31).contains(&day));
    }

    /// Settings files are written by commands on the window's thread (web search, Faster answers,
    /// plugins, API key...): they must not wait while a big chat save holds the disk (a slow disk can
    /// take seconds with its fsync), or the window freezes (n-review2).
    #[test]
    fn settings_files_dont_wait_for_a_chat_save() {
        let d = temp_dir("nowait");
        fs::create_dir_all(&d).unwrap();
        let (held, release) = (std::sync::mpsc::channel(), std::sync::mpsc::channel::<()>());
        let saving = std::thread::spawn(move || {
            let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner()); // a chat save in progress
            held.0.send(()).unwrap();
            let _ = release.1.recv_timeout(Duration::from_secs(3));
        });
        held.1.recv().unwrap();
        let start = std::time::Instant::now();
        write_file(&d.join("websearch.json"), br#"{"enabled":true}"#, false).unwrap();
        let took = start.elapsed();
        let _ = release.0.send(());
        saving.join().unwrap();
        assert!(took < Duration::from_millis(1500), "the setting waited for the chat save: {took:?}");
        assert_eq!(read_file(&d.join("websearch.json")).unwrap(), r#"{"enabled":true}"#);
        let _ = fs::remove_dir_all(&d);
    }

    /// The copy of the page's localStorage is one more list name, an object rather than an array.
    #[test]
    fn settings_copy_is_saved_like_the_chats() {
        let d = temp_dir("lscopy");
        let copy = br#"{"rev":3,"items":{"legend-ai-prefs":"Be brief","nh-draft":"half a question"}}"#;
        save_file(&d, "settings", copy).unwrap();
        save_file(&d, "settings", br#"{"rev":4,"items":{}}"#).unwrap();
        assert_eq!(fs::read(d.join("settings.json.bak")).unwrap(), copy);
        // A crash mid-write of the newest copy: the one before is read.
        fs::write(d.join("settings.json"), br#"{"rev":4,"ite"#).unwrap();
        assert_eq!(load_file(&d, "settings").unwrap().unwrap(), copy);
        let _ = fs::remove_dir_all(&d);
    }
}
