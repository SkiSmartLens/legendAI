//! Automatic updates: checks for a new version in the background, downloads it, and
//! installs it when the app closes (or right away if the user presses Restart now).
//!
//! The update list is `latest.json` on the permanent `downloads` release. Each update is
//! signed with the New Horizon update key; the public half is in tauri.conf.json, so the app
//! only installs files signed by the owner.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct Updates {
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    status: Mutex<Value>,
}

fn set_status(app: &AppHandle, v: Value) {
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

/// Checks shortly after start, then every 6 hours while the app stays open.
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(8)).await;
        loop {
            if let Err(e) = check_and_download(&app).await {
                set_status(&app, json!({ "state": "error", "message": e }));
            }
            tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
        }
    });
}

async fn check_and_download(app: &AppHandle) -> Result<(), String> {
    if app.state::<Updates>().ready.lock().unwrap().is_some() {
        return Ok(());
    }
    set_status(app, json!({ "state": "checking" }));
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| format!("Couldn't check for updates: {e}"))?;
    let Some(update) = update else {
        set_status(app, json!({ "state": "current" }));
        return Ok(());
    };
    let version = update.version.clone();
    set_status(app, json!({ "state": "downloading", "version": version, "received": 0, "total": null }));
    let mut received: u64 = 0;
    let mut last = Instant::now();
    let handle = app.clone();
    let v2 = version.clone();
    let bytes = update
        .download(
            move |chunk, total| {
                received += chunk as u64;
                if last.elapsed() > Duration::from_millis(500) {
                    last = Instant::now();
                    let _ = handle.emit(
                        "update-status",
                        json!({ "state": "downloading", "version": v2, "received": received, "total": total }),
                    );
                }
            },
            || {},
        )
        .await
        .map_err(|e| format!("The update download stopped: {e}"))?;
    *app.state::<Updates>().ready.lock().unwrap() = Some((update, bytes));
    set_status(app, json!({ "state": "ready", "version": version }));
    Ok(())
}

/// Installs a downloaded update. Call after the engine and servers are stopped.
/// On Windows this starts the installer and ends the app.
pub fn install_pending(app: &AppHandle) -> Result<bool, String> {
    let pending = app.state::<Updates>().ready.lock().unwrap().take();
    let Some((update, bytes)) = pending else { return Ok(false) };
    update.install(bytes).map_err(|e| format!("Couldn't install the update: {e}"))?;
    Ok(true)
}
