//! Automatic updates: checks for a new version in the background, downloads it, and
//! installs it when the app closes (or right away if the user presses Restart now).
//!
//! The update list is `latest.json` on the permanent `downloads` release. Each update is
//! signed with the New Horizon update key; the public half is in tauri.conf.json, so the app
//! only installs files signed by the owner.
//!
//! The update file is saved to the app's cache folder (`update/`) instead of being kept in memory
//! (the installers carry the starter model, so an update is about 1.3 GB). The download resumes
//! where it stopped, also after the app was closed, and a connection that sends nothing for 30
//! seconds is opened again. The signature is checked when the download ends and again at install.
//! A failed check is tried again after 30 minutes (6 hours after a successful one), or at once
//! from Settings → Check now.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::io::AsyncWriteExt;

#[derive(Default)]
pub struct Updates {
    ready: Mutex<Option<(Update, PathBuf)>>,
    status: Mutex<Value>,
    checking: AtomicBool,
    wake: tokio::sync::Notify,
}

const AFTER_SUCCESS: Duration = Duration::from_secs(6 * 3600);
const AFTER_FAILURE: Duration = Duration::from_secs(30 * 60);

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn set_status(app: &AppHandle, mut v: Value) {
    if matches!(v["state"].as_str(), Some("current" | "error" | "ready")) {
        v["checked_at"] = json!(now_secs());
    }
    *app.state::<Updates>().status.lock().unwrap() = v.clone();
    let _ = app.emit("update-status", v);
}

pub fn status(app: &AppHandle) -> Value {
    let st = app.state::<Updates>().status.lock().unwrap().clone();
    if st.is_null() {
        json!({ "state": "idle" })
    } else {
        st
    }
}

/// Checks shortly after start, then every 6 hours while the app stays open (30 minutes after a
/// failure, for example when the computer was offline).
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(8)).await;
        loop {
            let ok = run_check(&app).await;
            let wait = if ok { AFTER_SUCCESS } else { AFTER_FAILURE };
            let _ = tokio::time::timeout(wait, app.state::<Updates>().wake.notified()).await;
        }
    });
}

/// Settings → Check now (also used when the computer comes back online).
pub fn check_now(app: &AppHandle) {
    let u = app.state::<Updates>();
    if !u.checking.load(Ordering::Relaxed) {
        u.wake.notify_one();
    }
}

async fn run_check(app: &AppHandle) -> bool {
    let u = app.state::<Updates>();
    u.checking.store(true, Ordering::Relaxed);
    let res = check_and_download(app).await;
    u.checking.store(false, Ordering::Relaxed);
    match res {
        Ok(()) => true,
        Err(e) => {
            set_status(app, json!({ "state": "error", "message": e }));
            false
        }
    }
}

/// Plain words for a failed check or download.
fn check_error(e: &str) -> String {
    let l = e.to_lowercase();
    if (l.contains("target") && l.contains("not found")) || l.contains("platform") {
        "No automatic update is published for this computer yet.".into()
    } else if l.contains("signature") || l.contains("minisign") {
        "The update didn't pass its safety check, so it wasn't used. New Horizon will try again later.".into()
    } else {
        "Couldn't reach the update server. New Horizon will try again later.".into()
    }
}

async fn check_and_download(app: &AppHandle) -> Result<(), String> {
    if app.state::<Updates>().ready.lock().unwrap().is_some() {
        let v = app.state::<Updates>().status.lock().unwrap().clone();
        set_status(app, v); // still "ready"
        return Ok(());
    }
    set_status(app, json!({ "state": "checking" }));
    let update = app
        .updater()
        .map_err(|e| check_error(&e.to_string()))?
        .check()
        .await
        .map_err(|e| check_error(&e.to_string()))?;
    let Some(update) = update else {
        set_status(app, json!({ "state": "current" }));
        return Ok(());
    };
    let version = update.version.clone();
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("update");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't save the update: {e}"))?;
    let file = dir.join(file_name(&version));
    remove_others(&dir, &file);
    set_status(app, json!({ "state": "downloading", "version": version, "received": 0, "total": null }));
    if !file.exists() {
        download_to(app, &update, &file).await?;
    }
    // Check the signature now, so a damaged file is fetched again instead of failing at install. The check
    // reads the whole file into memory: on a computer with little memory (a model may be loaded now) it is
    // left to the install, when the model is stopped.
    if crate::models::ram_gb() >= 12 {
        let bytes = tokio::fs::read(&file).await.map_err(|e| format!("Couldn't read the update: {e}"))?;
        let verified = update.verify(&bytes);
        drop(bytes);
        if let Err(e) = verified {
            let _ = std::fs::remove_file(&file);
            return Err(check_error(&format!("signature: {e}")));
        }
    }
    *app.state::<Updates>().ready.lock().unwrap() = Some((update, file));
    set_status(app, json!({ "state": "ready", "version": version }));
    Ok(())
}

fn file_name(version: &str) -> String {
    let safe: String = version.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-').collect();
    format!("New-Horizon-{safe}.update")
}

/// Older updates (and their unfinished parts) go once a newer one is on its way.
fn remove_others(dir: &Path, keep: &Path) {
    let part = part_path(keep);
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p != keep && p != part {
                let _ = std::fs::remove_file(p);
            }
        }
    }
}

fn part_path(file: &Path) -> PathBuf {
    file.with_extension("part")
}

/// Downloads the update file to `file`, resuming an earlier part, with the same 30-second stall
/// rule as model downloads and a few tries with growing waits.
async fn download_to(app: &AppHandle, update: &Update, file: &Path) -> Result<(), String> {
    let part = part_path(file);
    let client = reqwest::Client::builder()
        .user_agent(concat!("LegendAI/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let never = AtomicBool::new(false);
    let mut tries = 0u32;
    let mut last = Instant::now();
    loop {
        let mut have = tokio::fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);
        let mut req = client.get(update.download_url.clone()).header("Accept", "application/octet-stream");
        if have > 0 {
            req = req.header("Range", format!("bytes={have}-"));
        }
        let res = match req.send().await {
            Ok(r) if r.status().is_success() => r,
            Ok(r) if r.status().as_u16() == 416 => {
                // The part is already as long as the file (or longer): start again to be safe.
                let _ = tokio::fs::remove_file(&part).await;
                tries += 1;
                if tries > 3 {
                    return Err(check_error("download"));
                }
                continue;
            }
            Ok(r) if r.status().as_u16() == 429 || r.status().is_server_error() => {
                tries += 1;
                if tries > 6 {
                    return Err(check_error("download"));
                }
                tokio::time::sleep(Duration::from_secs(5 * tries as u64)).await;
                continue;
            }
            Ok(_) => return Err(check_error("download")),
            Err(_) => {
                tries += 1;
                if tries > 6 {
                    return Err(check_error("download"));
                }
                tokio::time::sleep(Duration::from_secs(5 * tries as u64)).await;
                continue;
            }
        };
        let mut append = res.status() == reqwest::StatusCode::PARTIAL_CONTENT;
        // A part that doesn't start where ours ends (the file changed on the server): start over.
        if append {
            let start = res.headers().get("content-range").and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("bytes ")).and_then(|v| v.split('-').next()).and_then(|v| v.trim().parse::<u64>().ok());
            if start != Some(have) {
                let _ = tokio::fs::remove_file(&part).await;
                tries += 1;
                if tries > 3 {
                    return Err(check_error("download"));
                }
                continue;
            }
        }
        if !append {
            have = 0; // the server sent the whole file: start over
            append = false;
        }
        let total = res.content_length().map(|n| n + have);
        let mut out = tokio::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(append)
            .truncate(!append)
            .open(&part)
            .await
            .map_err(|e| crate::models::io_error(&e))?;
        let mut stream = res.bytes_stream();
        let mut broke = false;
        loop {
            match crate::models::next_chunk(&mut stream, &never).await {
                Ok(Some(chunk)) => {
                    out.write_all(&chunk).await.map_err(|e| crate::models::io_error(&e))?;
                    have += chunk.len() as u64;
                    tries = 0;
                    if last.elapsed() > Duration::from_millis(500) {
                        last = Instant::now();
                        let _ = app.emit(
                            "update-status",
                            json!({ "state": "downloading", "version": update.version, "received": have, "total": total }),
                        );
                    }
                }
                Ok(None) => break,
                Err(_) => {
                    broke = true;
                    break;
                }
            }
        }
        out.flush().await.map_err(|e| crate::models::io_error(&e))?;
        drop(out);
        let whole = total.is_none_or(|t| have >= t);
        if !broke && whole {
            crate::fsretry::rename_download(&part, file).await.map_err(|e| format!("Couldn't save the update: {e}"))?;
            return Ok(());
        }
        tries += 1;
        if tries > 6 {
            return Err(check_error("download"));
        }
        tokio::time::sleep(Duration::from_secs(5 * tries as u64)).await;
    }
}

/// Plain words for an update that couldn't be installed, with what to do instead. The page then
/// offers the installer download.
fn install_error(e: &str) -> String {
    let exe = std::env::current_exe().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    if cfg!(target_os = "macos") && exe.starts_with("/Volumes/") {
        return "New Horizon is running from its disk image, so it can't update itself. Drag New Horizon to your Applications folder and open it from there, or press Download to get the new version.".into();
    }
    if cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_none() {
        return "Automatic updates work only in the AppImage version of New Horizon. Press Download to get the new version.".into();
    }
    let l = e.to_lowercase();
    if l.contains("permission") || l.contains("denied") || l.contains("read-only") {
        return "New Horizon isn't allowed to replace its own files. Press Download to install the new version by hand.".into();
    }
    format!("Couldn't install the update ({e}). Press Download to install the new version by hand.")
}

/// Installs a downloaded update. Call after the engine and servers are stopped.
/// On Windows this starts the installer and ends the app; `reopen` says whether the installer
/// opens New Horizon again afterwards (yes for Restart now, no when the person quit the app).
pub fn install_pending(app: &AppHandle, reopen: bool) -> Result<bool, String> {
    let pending = app.state::<Updates>().ready.lock().unwrap().take();
    let Some((update, file)) = pending else { return Ok(false) };
    let bytes = std::fs::read(&file).map_err(|e| install_error(&e.to_string()))?;
    let update = update.restart_after_install(reopen);
    match update.install(&bytes) {
        Ok(()) => {
            let _ = std::fs::remove_file(&file);
            Ok(true)
        }
        Err(e) => {
            let msg = e.to_string();
            if msg.to_lowercase().contains("signature") {
                let _ = std::fs::remove_file(&file); // damaged: fetched again next time
            }
            Err(install_error(&msg))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_messages_are_plain() {
        assert!(check_error("error sending request for url").contains("Couldn't reach"));
        assert!(check_error("the platform `darwin-x86_64` was not found on the response `platforms` object").contains("No automatic update"));
        assert!(check_error("signature: bad").contains("safety check"));
        assert_eq!(file_name("0.5.6"), "New-Horizon-0.5.6.update");
        assert_eq!(file_name("../0.5.6"), "New-Horizon-..0.5.6.update");
    }

    #[test]
    fn old_update_files_are_removed() {
        let dir = std::env::temp_dir().join(format!("nh-upd-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let keep = dir.join(file_name("0.5.7"));
        for f in [file_name("0.5.6"), "New-Horizon-0.5.6.part".into(), "New-Horizon-0.5.7.part".into()] {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        remove_others(&dir, &keep);
        let left: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        assert_eq!(left, ["New-Horizon-0.5.7.part"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
