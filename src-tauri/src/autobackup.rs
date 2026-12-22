//! 0.8: automatic backups. Once a week the page makes the same backup file as Knowledge → "Back up everything"
//! and the app writes it into a folder the person chose (once, with the system's folder picker), keeping the
//! newest five. The page only hands over the text: where it goes is decided here, from the folder that was
//! picked, so nothing else on the disk can be written this way.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::DialogExt;

const PREFIX: &str = "New Horizon auto-backup ";
const SUFFIX: &str = ".nhbackup.json";
const KEEP: usize = 5;
const MAX_BYTES: usize = 500 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
pub struct State {
    /// The folder backups go to (none: automatic backups are off).
    pub dir: Option<String>,
    /// When the last one was written (milliseconds since 1970).
    pub last: u64,
    /// The file it was written to.
    pub file: Option<String>,
    /// This computer's own mark in the file names, so two computers sharing a synced folder (and backups saved
    /// by hand) are never pruned or overwritten by each other.
    #[serde(default)]
    pub id: String,
    /// The last failure (a folder that is gone), so it is said once and not every few hours.
    #[serde(default)]
    pub error: Option<String>,
}

fn state_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("autobackup.json"))
}
/// One change to the state at a time: a backup being written must not put back a folder that was turned off
/// or changed while it wrote.
static STATE: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn load<R: Runtime>(app: &AppHandle<R>) -> State {
    // Written like the app's other settings files (a cut-short file falls back to its last good copy).
    state_path(app).ok().and_then(|p| crate::store::read_file(&p)).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn store<R: Runtime>(app: &AppHandle<R>, s: &State) -> Result<(), String> {
    let p = state_path(app)?;
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    crate::store::write_file(&p, &serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?, false).map_err(|e| e.to_string())
}

/// Reads, changes and stores the state under the lock.
fn change<R: Runtime>(app: &AppHandle<R>, f: impl FnOnce(&mut State)) -> Result<State, String> {
    let _g = STATE.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load(app);
    f(&mut s);
    store(app, &s)?;
    Ok(s)
}

#[tauri::command]
pub fn autobackup_get<R: Runtime>(app: AppHandle<R>) -> State {
    load(&app)
}

/// Asks for the folder (the system's picker) and turns automatic backups on. None when nothing was picked.
#[tauri::command]
pub async fn autobackup_pick<R: Runtime>(app: AppHandle<R>) -> Result<Option<State>, String> {
    let picked = app.dialog().file().set_title("Choose a folder for backups").blocking_pick_folder();
    let Some(f) = picked else { return Ok(None) };
    let p = f.into_path().map_err(|e| e.to_string())?;
    if !p.is_dir() {
        return Err("That isn't a folder.".into());
    }
    let s = change(&app, |s| {
        s.dir = Some(p.to_string_lossy().to_string());
        s.last = 0; // the first backup is made now
        s.error = None;
        if s.id.is_empty() {
            s.id = new_id();
        }
    })?;
    Ok(Some(s))
}

#[tauri::command]
pub fn autobackup_off<R: Runtime>(app: AppHandle<R>) -> Result<State, String> {
    change(&app, |s| s.dir = None)
}

/// Writes one backup (the page's backup JSON) into the chosen folder as "New Horizon backup <date>.nhbackup.json"
/// and keeps the newest five there. `date` is the person's own date (YYYY-MM-DD).
#[tauri::command]
pub async fn autobackup_write<R: Runtime>(app: AppHandle<R>, text: String, date: String, now: u64) -> Result<State, String> {
    let s = change(&app, |s| {
        if s.id.is_empty() {
            s.id = new_id();
        }
    })?;
    let dir = s.dir.clone().ok_or("Automatic backups are off.")?;
    let id = s.id.clone();
    // The write may take a while (a big file, a slow USB stick), so the state isn't locked meanwhile. What is
    // stored after it is the state as it is then: turned off or moved to another folder meanwhile stays so.
    let result = tauri::async_runtime::spawn_blocking(move || write_into(Path::new(&dir), &text, &date, &id)).await.map_err(|e| e.to_string())?;
    let wrote_to = s.dir.clone();
    let after = change(&app, |s| {
        if s.dir != wrote_to {
            return;
        }
        match &result {
            Ok(name) => {
                s.last = now;
                s.file = Some(name.clone());
                s.error = None;
            }
            Err(e) => {
                // Kept, so the page tells it once and tries again the next day rather than every few hours.
                s.error = Some(e.clone());
                s.last = now.saturating_sub(6 * 86_400_000);
            }
        }
    })?;
    result.map(|_| after)
}

/// Six letters and digits from the clock and the process (no randomness crate needed; it only has to differ
/// between computers).
fn new_id() -> String {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0) ^ (u128::from(std::process::id()) << 40);
    let mut x = n as u64 ^ (n >> 64) as u64;
    let mut out = String::new();
    for _ in 0..6 {
        let d = (x % 36) as u32;
        out.push(std::char::from_digit(d, 36).unwrap_or('x'));
        x /= 36;
    }
    out
}

/// The writing itself (tested on its own): checks the text is a backup, writes it next to its final name and
/// moves it there, then removes this computer's oldest automatic backups past five. Returns the file's name.
pub fn write_into(dir: &Path, text: &str, date: &str, id: &str) -> Result<String, String> {
    if id.is_empty() || id.len() > 12 || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err("Bad id.".into());
    }
    if text.len() > MAX_BYTES {
        return Err("The backup is too big to write (500 MB at most).".into());
    }
    let v: serde_json::Value = serde_json::from_str(text).map_err(|_| "That isn't a backup.".to_string())?;
    if v.get("newHorizonBackup").and_then(|x| x.as_u64()).is_none() {
        return Err("That isn't a backup.".into());
    }
    let ok_date = date.len() == 10 && date.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
    if !ok_date {
        return Err("Bad date.".into());
    }
    if !dir.is_dir() {
        return Err("The backup folder isn't there any more. Choose it again in Knowledge.".into());
    }
    let tail = format!(" {id}{SUFFIX}");
    let name = format!("{PREFIX}{date}{tail}");
    let tmp = dir.join(format!("{name}.tmp"));
    // On the disk (not only in its cache) before it takes its name, and read back whole before any older
    // backup is removed: a USB stick pulled or a power cut now must not leave only a broken newest file.
    let written = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut f = fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()
    })();
    if let Err(e) = written {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Couldn't write the backup (is the disk full?): {e}"));
    }
    fs::rename(&tmp, dir.join(&name)).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Couldn't write the backup: {e}")
    })?;
    #[cfg(unix)]
    if let Ok(d) = fs::File::open(dir) {
        let _ = d.sync_all();
    }
    let back = fs::read(dir.join(&name)).map_err(|e| format!("Couldn't read the backup back: {e}"))?;
    if back.len() != text.len() || serde_json::from_slice::<serde_json::Value>(&back).is_err() {
        return Err("The backup didn't read back whole, so the older ones were kept.".into());
    }
    // The newest five stay. Only files this writes are looked at (the name has the date, so they sort by it).
    let mut ours: Vec<String> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.starts_with(PREFIX) && n.ends_with(&tail) && n.len() == PREFIX.len() + 10 + tail.len())
        .collect();
    ours.sort();
    while ours.len() > KEEP {
        let old = ours.remove(0);
        let _ = fs::remove_file(dir.join(old));
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_and_keeps_five() {
        let d = std::env::temp_dir().join(format!("nh-autobackup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("notes.txt"), "mine").unwrap();
        fs::write(d.join("New Horizon backup 2026-01-05.nhbackup.json"), "{}").unwrap(); // saved by hand: left alone
        fs::write(d.join("New Horizon auto-backup 2026-11-01 other1.nhbackup.json"), "{}").unwrap(); // another computer's
        let text = r#"{"newHorizonBackup":1,"chats":[]}"#;
        for day in 1..=7 {
            let n = write_into(&d, text, &format!("2026-12-0{day}"), "me42").unwrap();
            assert_eq!(n, format!("New Horizon auto-backup 2026-12-0{day} me42.nhbackup.json"));
        }
        let mut left: Vec<String> = fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left.len(), 8, "{left:?}"); // five of ours, the note, the one saved by hand, the other computer's
        assert!(left.contains(&"notes.txt".to_string()));
        assert!(left.iter().any(|n| n.contains("other1")) && left.iter().any(|n| n == "New Horizon backup 2026-01-05.nhbackup.json"));
        assert!(!left.iter().any(|n| n.contains("2026-12-01") || n.contains("2026-12-02")));
        assert!(write_into(&d, "{\"x\":1}", "2026-12-08", "me42").is_err());
        assert!(write_into(&d, text, "../../x", "me42").is_err());
        assert!(write_into(&d, text, "2026-12-08", "../x").is_err());
        assert!(write_into(&d.join("gone"), text, "2026-12-09", "me42").is_err());
        assert_eq!(new_id().len(), 6);
        let _ = fs::remove_dir_all(&d);
    }
}
