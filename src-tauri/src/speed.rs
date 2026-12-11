//! "Faster answers": speculative decoding for the llama.cpp models that have a published draft.
//!
//! A small model with the same tokenizer (or the model's own multi-token-prediction head) guesses the
//! next few words; the big model checks all the guesses in one step and keeps the ones it agrees with.
//! The answer is exactly what the big model would have written alone, only sooner. The draft is an
//! optional extra download per model (models.rs `draft`), off until it is downloaded, with a switch in
//! the Models panel (src/faster.js). Settings: app data `faster.json` {"<model id>": true|false}.
//! If the engine can't start with the draft, lib.rs starts it again without it for the session.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::models::{self, Draft, ModelSpec};

/// The model whose engine was last started with its draft.
static ACTIVE: Mutex<Option<String>> = Mutex::new(None);
/// Set when the engine stopped while using a draft: drafts stay off until the app restarts.
static DISABLED: AtomicBool = AtomicBool::new(false);

fn path<R: Runtime>(app: &AppHandle<R>, d: &Draft) -> Result<PathBuf, String> {
    Ok(models::models_dir(app)?.join(d.file))
}

fn settings_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join("faster.json"))
}

fn settings<R: Runtime>(app: &AppHandle<R>) -> Value {
    settings_file(app)
        .and_then(|p| crate::store::read_file(&p))
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

/// The switch for a model: on by default once its draft is downloaded.
fn switched_on<R: Runtime>(app: &AppHandle<R>, id: &str) -> bool {
    settings(app)[id].as_bool().unwrap_or(true)
}

fn installed<R: Runtime>(app: &AppHandle<R>, d: &Draft) -> bool {
    path(app, d).map(|p| std::fs::metadata(p).map(|m| m.len() == d.size).unwrap_or(false)).unwrap_or(false)
}

/// What the Models panel shows for a model (None: no draft published for it).
pub fn info<R: Runtime>(app: &AppHandle<R>, m: &ModelSpec) -> Option<Value> {
    let d = m.draft?;
    let have = installed(app, d);
    let partial = path(app, d).map(|p| models::partial_bytes(&p, d.size)).unwrap_or(0);
    Some(json!({
        "size": d.size,
        "installed": have,
        "partial": partial,
        "on": have && switched_on(app, m.id),
        "disabled": DISABLED.load(Ordering::Relaxed),
    }))
}

/// Extra engine arguments for this model (its draft, when downloaded and switched on), and remembers
/// whether the engine being started uses one. `kv8`: also keep the draft's conversation memory at 8 bits.
pub fn engine_args<R: Runtime>(app: &AppHandle<R>, id: &str, kv8: bool) -> Vec<String> {
    let draft = models::spec(id)
        .and_then(|m| m.draft)
        .filter(|_| !DISABLED.load(Ordering::Relaxed))
        .filter(|d| installed(app, d) && switched_on(app, id))
        .and_then(|d| path(app, d).ok().map(|p| (d, p)))
        // n-verify: a draft that doesn't match its pinned SHA-256 (checked once, then remembered) is
        // deleted and left out, so the model starts without it.
        .filter(|(d, p)| crate::verify::usable(p, d.size, d.sha256));
    *ACTIVE.lock().unwrap() = draft.as_ref().map(|_| id.to_string());
    let Some((d, file)) = draft else { return vec![] };
    args_for(d, &file.to_string_lossy(), kv8)
}

fn args_for(d: &Draft, file: &str, kv8: bool) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "-md".into(),
        file.into(),
        "--spec-type".into(),
        d.kind.into(),
        // Up to 4 guesses per step; only guesses the draft is at least 50% sure of, so a CPU doesn't
        // spend time on guesses that will be thrown away.
        "--spec-draft-n-max".into(),
        "4".into(),
        "--spec-draft-n-min".into(),
        "0".into(),
        "--spec-draft-p-min".into(),
        "0.5".into(),
    ];
    if kv8 {
        a.extend(["-ctkd", "q8_0", "-ctvd", "q8_0"].map(String::from));
    }
    if cfg!(target_os = "macos") {
        a.extend(["-ngld".into(), "99".into()]);
    }
    a
}

/// Would `id` start with its draft (downloaded, switched on, not turned off this session)? For the
/// window while the model is unloaded to save memory (idle.rs).
pub fn chosen<R: Runtime>(app: &AppHandle<R>, id: &str) -> bool {
    !DISABLED.load(Ordering::Relaxed)
        && models::spec(id).and_then(|m| m.draft).is_some_and(|d| installed(app, d) && switched_on(app, id))
}

/// True if the engine for `model` was started with a draft.
pub fn active(model: Option<&str>) -> bool {
    model.is_some() && ACTIVE.lock().unwrap().as_deref() == model
}

/// Turn drafts off for this session (the engine is then started without one).
pub fn disable() {
    DISABLED.store(true, Ordering::Relaxed);
    *ACTIVE.lock().unwrap() = None;
}

/// Deletes a model's draft (and an unfinished download of it), unless another downloaded model
/// still uses the same draft file.
pub fn remove<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let Some(d) = models::spec(id).and_then(|m| m.draft) else { return };
    // Called after the model file is gone, so a model sharing that file no longer counts as installed.
    let still_used = models::CATALOG
        .iter()
        .filter(|o| o.id != id && o.draft.is_some_and(|x| x.file == d.file))
        .any(|o| models::installed(app, o));
    if still_used {
        return;
    }
    if let Ok(f) = path(app, d) {
        models::remove_partial(&f, d.size);
        let _ = std::fs::remove_file(f);
    }
}

/// Is one of these models running? Its engine then needs a restart to pick up the change. The app
/// restarts it once no answer is being written (src/faster.js), so a chat is never cut off.
fn running_one_of(app: &AppHandle, ids: &[&str]) -> bool {
    let running = app.state::<crate::AppState>().model.lock().unwrap().clone();
    running.is_some_and(|r| ids.contains(&r.as_str()))
}

/// Models that use the same draft file as `id` (Ultra and Coder share theirs).
fn same_draft(id: &str) -> Vec<&'static str> {
    let file = models::spec(id).and_then(|m| m.draft).map(|d| d.file);
    models::CATALOG.iter().filter(|m| file.is_some() && m.draft.map(|d| d.file) == file).map(|m| m.id).collect()
}

/// Turns "Faster answers" on or off for a model. Returns true if that model is running (restart it).
#[tauri::command]
pub fn faster_set(app: AppHandle, model: String, on: bool) -> Result<bool, String> {
    models::spec(&model).and_then(|m| m.draft).ok_or("This model has no faster answers.")?;
    let mut s = settings(&app);
    s[model.as_str()] = json!(on);
    let file = settings_file(&app).ok_or("No settings folder")?;
    crate::store::write_file(&file, s.to_string().as_bytes(), false).map_err(|e| e.to_string())?;
    Ok(running_one_of(&app, &[model.as_str()]))
}

/// Downloads a model's draft (progress as "download-progress" events with id "<model>-draft";
/// cancel with cancel_download and the same id) and switches it on. Returns true if a model using it is
/// running (restart it to use the draft).
#[tauri::command]
pub async fn faster_download(app: AppHandle, state: State<'_, crate::AppState>, model: String) -> Result<bool, String> {
    let d = models::spec(&model).and_then(|m| m.draft).ok_or("This model has no faster answers.")?;
    let event_id = format!("{model}-draft");
    let dest = path(&app, d)?;
    if !installed(&app, d) {
        let cancel = Arc::new(AtomicBool::new(false));
        {
            // Ultra and Coder share their draft: one download of it at a time.
            let mut dl = state.downloads.lock().unwrap();
            if same_draft(&model).iter().any(|o| dl.contains_key(&format!("{o}-draft"))) {
                return Err("Faster answers is already downloading.".into());
            }
            dl.insert(event_id.clone(), cancel.clone());
        }
        let result = models::fetch_checked(&app, &event_id, d.url, &dest, d.size, d.sha256, cancel).await;
        state.downloads.lock().unwrap().remove(&event_id);
        let joined = result?;
        crate::fsretry::rename_download(&joined, &dest).await.map_err(|e| e.to_string())?;
        crate::verify::remember(&dest, d.sha256); // checked while joining
    }
    let _ = app.emit("download-progress", json!({ "id": event_id, "received": d.size, "total": d.size, "stage": "done" }));
    let mut s = settings(&app);
    for id in same_draft(&model) {
        s[id] = json!(true);
    }
    if let Some(file) = settings_file(&app) {
        let _ = crate::store::write_file(&file, s.to_string().as_bytes(), false);
    }
    Ok(running_one_of(&app, &same_draft(&model)))
}

/// Did the engine stop because of the draft? (llama-server's own messages; lib.rs also turns the
/// draft off when an engine using one stops for any other reason.)
pub fn load_failed<'a>(log: impl IntoIterator<Item = &'a String>) -> bool {
    log.into_iter().any(|l| {
        let l = l.to_lowercase();
        l.contains("failed to load draft")
            || l.contains("draft model is not compatible")
            || l.contains("failed to create mtp context")
            || (l.contains("speculative") && (l.contains("error") || l.contains("failed")))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drafts_for_the_big_llama_cpp_models_only() {
        let with: Vec<_> = models::CATALOG.iter().filter(|m| m.draft.is_some()).map(|m| m.id).collect();
        assert_eq!(with, ["ultra", "titan", "coder"]);
        assert_eq!(same_draft("ultra"), ["ultra", "coder"]);
        assert_eq!(same_draft("titan"), ["titan"]);
        assert!(same_draft("legend").is_empty());
    }

    #[test]
    fn engine_flags() {
        let a = args_for(&models::DRAFT_TITAN_MTP, "/m/d.gguf", true);
        assert_eq!(&a[..4], ["-md", "/m/d.gguf", "--spec-type", "draft-mtp"]);
        assert!(a.windows(2).any(|w| w == ["-ctkd", "q8_0"]));
        let b = args_for(&models::DRAFT_BONSAI_2B, "/m/b.gguf", false);
        assert_eq!(b[3], "draft-simple");
        assert!(!b.iter().any(|x| x == "-ctkd"));
    }

    #[test]
    fn spots_a_draft_that_failed_to_load() {
        let bad = ["common_speculative_init_result: failed to load draft model, '/x.gguf'".to_string()];
        assert!(load_failed(bad.iter()));
        let ok = ["main: server is listening on http://127.0.0.1:1234".to_string()];
        assert!(!load_failed(ok.iter()));
    }
}
