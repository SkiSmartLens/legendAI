//! 0.6: on a Mac, offer to move New Horizon into Applications when it runs from somewhere else
//! (the disk image, Downloads). Updates replace the app where it is, so outside Applications they
//! can fail or land in Downloads. Asked once; "Not now" is remembered.
//!
//! The decision (`bundle_of`, `needs_move`) is plain Rust, tested on every system.

use std::path::{Path, PathBuf};

/// The `.app` folder the running program is inside, if any.
pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    exe.ancestors().find(|p| p.extension().map(|e| e == "app").unwrap_or(false)).map(Path::to_path_buf)
}

/// True when the app should offer to move: not in /Applications or ~/Applications, and not a
/// developer build.
pub fn needs_move(bundle: &Path, home: Option<&Path>) -> bool {
    if bundle.starts_with("/Applications") {
        return false;
    }
    if let Some(h) = home {
        if bundle.starts_with(h.join("Applications")) {
            return false;
        }
    }
    let s = bundle.to_string_lossy();
    !(s.contains("/target/debug/") || s.contains("/target/release/"))
}

/// Where the moved copy goes.
pub fn destination(bundle: &Path) -> PathBuf {
    let name = bundle.file_name().map(|n| n.to_os_string()).unwrap_or_else(|| "New Horizon.app".into());
    Path::new("/Applications").join(name)
}

/// The original is put in the Trash after copying only when it sits in the person's own folders
/// (like Downloads), not on the disk image and not in macOS's temporary copy ("App Translocation").
pub fn can_trash_original(bundle: &Path, home: Option<&Path>) -> bool {
    let s = bundle.to_string_lossy();
    match home {
        Some(h) => bundle.starts_with(h) && !s.contains("/AppTranslocation/") && !bundle.starts_with("/Volumes"),
        None => false,
    }
}

#[cfg(target_os = "macos")]
pub fn offer<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

    let Ok(exe) = std::env::current_exe() else { return };
    let Some(bundle) = bundle_of(&exe) else { return };
    let home = std::env::var_os("HOME").map(PathBuf::from);
    if !needs_move(&bundle, home.as_deref()) {
        return;
    }
    let Ok(dir) = app.path().app_config_dir() else { return };
    let marker = dir.join("move-to-applications-asked");
    if marker.exists() {
        return;
    }
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(&marker, b"asked");

    let dest = destination(&bundle);
    let app2 = app.clone();
    app.dialog()
        .message("New Horizon works best from your Applications folder, so it can update itself. Move it there now? It opens again by itself.")
        .title("Move to Applications?")
        .buttons(MessageDialogButtons::OkCancelCustom("Move to Applications".into(), "Not now".into()))
        .show(move |yes| {
            if !yes {
                return;
            }
            match move_now(&bundle, &dest, home.as_deref()) {
                Ok(()) => {
                    let _ = std::process::Command::new("/usr/bin/open").arg("-n").arg(&dest).spawn();
                    app2.exit(0);
                }
                Err(e) => {
                    app2.dialog().message(format!("New Horizon couldn't move itself: {e}. You can drag it into Applications in Finder.")).title("Move to Applications").show(|_| {});
                }
            }
        });
}

#[cfg(target_os = "macos")]
fn move_now(bundle: &Path, dest: &Path, home: Option<&Path>) -> Result<(), String> {
    use std::process::Command;
    let trash = home.map(|h| h.join(".Trash"));
    // An older copy in Applications goes to the Trash first, so nothing is lost by mistake.
    if dest.exists() {
        let t = trash.as_ref().ok_or("no Trash folder")?;
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let old = t.join(format!("New Horizon (older copy {stamp}).app"));
        std::fs::rename(dest, &old).map_err(|e| format!("the older copy in Applications couldn't be moved to the Trash ({e})"))?;
    }
    // ditto keeps the app's signature and extended attributes.
    let ok = Command::new("/usr/bin/ditto").arg(bundle).arg(dest).status().map_err(|e| e.to_string())?.success();
    if !ok {
        return Err("copying into Applications failed".into());
    }
    if can_trash_original(bundle, home) {
        if let Some(t) = trash {
            let name = bundle.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let _ = std::fs::rename(bundle, t.join(format!("{} (moved to Applications)", name.trim_end_matches(".app"))).with_extension("app"));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn offer<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_app_bundle() {
        let exe = Path::new("/Users/a/Downloads/New Horizon.app/Contents/MacOS/new-horizon");
        assert_eq!(bundle_of(exe), Some(PathBuf::from("/Users/a/Downloads/New Horizon.app")));
        assert_eq!(bundle_of(Path::new("/usr/bin/new-horizon")), None);
    }

    #[test]
    fn asks_only_outside_applications() {
        let home = Path::new("/Users/a");
        assert!(!needs_move(Path::new("/Applications/New Horizon.app"), Some(home)));
        assert!(!needs_move(Path::new("/Users/a/Applications/New Horizon.app"), Some(home)));
        assert!(needs_move(Path::new("/Users/a/Downloads/New Horizon.app"), Some(home)));
        assert!(needs_move(Path::new("/Volumes/New Horizon/New Horizon.app"), Some(home)));
        assert!(needs_move(Path::new("/private/var/folders/x/AppTranslocation/1/d/New Horizon.app"), Some(home)));
        assert!(!needs_move(Path::new("/Users/a/legendai/src-tauri/target/release/bundle/macos/New Horizon.app"), Some(home)));
        assert_eq!(destination(Path::new("/Volumes/X/New Horizon.app")), PathBuf::from("/Applications/New Horizon.app"));
    }

    #[test]
    fn trashes_only_a_copy_in_your_folders() {
        let home = Path::new("/Users/a");
        assert!(can_trash_original(Path::new("/Users/a/Downloads/New Horizon.app"), Some(home)));
        assert!(!can_trash_original(Path::new("/Volumes/New Horizon/New Horizon.app"), Some(home)));
        assert!(!can_trash_original(Path::new("/private/var/folders/x/AppTranslocation/1/d/New Horizon.app"), Some(home)));
    }
}
