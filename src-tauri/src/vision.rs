//! Reading pictures ("vision") with New Horizon Pro and Ultra.
//!
//! Both are ternary versions of Qwen models that can see pictures. The part that turns a picture
//! into something the model reads (the vision projector, an `mmproj` GGUF file from the same
//! Hugging Face repo) is a separate download of about 0.6 GB, fetched the first time someone
//! attaches a picture. When it is on disk, the llama.cpp engine starts with `--mmproj`, and the
//! chat sends pictures as OpenAI-style `image_url` parts.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

pub struct Projector {
    /// The catalog model it belongs to.
    pub model: &'static str,
    pub file: &'static str,
    pub url: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

// Pinned to the same repo revisions as the models; sizes and SHA-256 from Hugging Face's file
// listing (LFS metadata) and PrismML's SHA256SUMS, Dec 2026. Q8_0 projectors: PrismML recommends
// them (nearly the quality of BF16, a third smaller, and BF16 can crash llama-server when several
// pictures arrive at once).
pub const PROJECTORS: &[Projector] = &[
    Projector {
        model: "pro",
        file: "ternary-bonsai-2-9b-mmproj-q8_0.gguf",
        url: "https://huggingface.co/prism-ml/Ternary-Bonsai-2-9B-gguf/resolve/5b2abb02362efbed46bbe204014b02837778b2c2/Ternary-Bonsai-2-9B-mmproj-Q8_0.gguf",
        size: 624_229_664,
        sha256: "e0cb6f6988cea323ef798cd77d019bbb819af75582f034eaab0e7232314953db",
    },
    Projector {
        model: "ultra",
        file: "ternary-bonsai-2.5-27b-mmproj-q8_0.gguf",
        url: "https://huggingface.co/prism-ml/Ternary-Bonsai-2.5-27B-GGUF/resolve/28a7093cc25bc151cc2b284c5570f12ce343fdcf/Ternary-Bonsai-2.5-27B-mmproj-Q8_0.gguf",
        size: 629_246_976,
        sha256: "6807ede61d570bb86ba34b756a0fa109edc33668604de867c6ea6d8f1d631903",
    },
];

/// The model whose engine was last started with its projector.
static ACTIVE: Mutex<Option<String>> = Mutex::new(None);
/// Set when the engine couldn't load a projector: pictures stay off until the app restarts.
static DISABLED: AtomicBool = AtomicBool::new(false);

pub fn projector(model: &str) -> Option<&'static Projector> {
    PROJECTORS.iter().find(|p| p.model == model)
}

fn path<R: Runtime>(app: &AppHandle<R>, p: &Projector) -> Result<PathBuf, String> {
    Ok(crate::models::models_dir(app)?.join(p.file))
}

pub fn installed<R: Runtime>(app: &AppHandle<R>, model: &str) -> bool {
    projector(model).and_then(|p| path(app, p).ok()).is_some_and(|p| p.exists())
}

/// Extra engine arguments for this model (`--mmproj <file>` when its projector is downloaded),
/// and remembers whether the engine being started can see pictures.
pub fn engine_args<R: Runtime>(app: &AppHandle<R>, model: &str) -> Vec<String> {
    let file = projector(model).filter(|_| !DISABLED.load(Ordering::Relaxed)).and_then(|p| path(app, p).ok()).filter(|p| p.exists());
    *ACTIVE.lock().unwrap() = file.as_ref().map(|_| model.to_string());
    match file {
        Some(f) => vec!["--mmproj".into(), f.to_string_lossy().into()],
        None => vec![],
    }
}

/// True if the engine for `model` was started with its projector.
pub fn active(model: Option<&str>) -> bool {
    model.is_some() && ACTIVE.lock().unwrap().as_deref() == model
}

/// Did the engine stop because it couldn't load the projector? (llama-server's own messages.)
pub fn load_failed<'a>(log: impl IntoIterator<Item = &'a String>) -> bool {
    log.into_iter().any(|l| {
        let l = l.to_lowercase();
        l.contains("failed to load multimodal")
            || l.contains("unknown projector type")
            || l.contains("clip_init: failed")
            || (l.contains("mtmd_init") && (l.contains("error") || l.contains("failed")))
    })
}

/// Turn pictures off for this session (the engine is then started without the projector).
pub fn disable() {
    DISABLED.store(true, Ordering::Relaxed);
    *ACTIVE.lock().unwrap() = None;
}

/// Deletes a model's projector and any unfinished download of it.
pub fn remove<R: Runtime>(app: &AppHandle<R>, model: &str) {
    if let Some(p) = projector(model) {
        if let Ok(f) = path(app, p) {
            crate::models::remove_partial(&f, p.size);
            let _ = std::fs::remove_file(f);
        }
    }
}

/// Which models can read pictures, and whether their projector is downloaded.
#[tauri::command]
pub fn vision_info(app: AppHandle) -> Value {
    let list: Vec<Value> = PROJECTORS
        .iter()
        .map(|p| {
            let f = path(&app, p).ok();
            json!({
                "model": p.model,
                "size": p.size,
                "installed": f.as_ref().is_some_and(|f| f.exists()),
                "partial": f.map(|f| crate::models::partial_bytes(&f, p.size)).unwrap_or(0),
            })
        })
        .collect();
    json!({ "projectors": list, "disabled": DISABLED.load(Ordering::Relaxed) })
}

/// Downloads a model's projector (progress as "download-progress" events with id "<model>-vision";
/// cancel with cancel_download and the same id). If that model is running, its engine restarts
/// with the projector so it can see pictures straight away.
#[tauri::command]
pub async fn vision_download(app: AppHandle, state: State<'_, crate::AppState>, model: String) -> Result<(), String> {
    let p = projector(&model).ok_or("This model can't read pictures.")?;
    let event_id = format!("{model}-vision");
    let dest = path(&app, p)?;
    let cancel = Arc::new(AtomicBool::new(false));
    state.downloads.lock().unwrap().insert(event_id.clone(), cancel.clone());
    let result = crate::models::fetch_checked(&app, &event_id, p.url, &dest, p.size, p.sha256, cancel).await;
    state.downloads.lock().unwrap().remove(&event_id);
    let joined = result?;
    tokio::fs::rename(&joined, &dest).await.map_err(|e| e.to_string())?;
    let _ = app.emit("download-progress", json!({ "id": event_id, "received": p.size, "total": p.size, "stage": "done" }));
    let running = app.state::<crate::AppState>().model.lock().unwrap().clone();
    if running.as_deref() == Some(model.as_str()) && !DISABLED.load(Ordering::Relaxed) {
        let h = app.clone();
        tauri::async_runtime::spawn_blocking(move || crate::start_engine(&h, &model)).await.map_err(|e| e.to_string())??;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projectors_belong_to_llama_cpp_models() {
        for p in PROJECTORS {
            let m = crate::models::spec(p.model).expect("projector for a catalog model");
            assert!(matches!(m.engine, crate::models::Engine::Gguf));
            assert!(p.url.starts_with("https://huggingface.co/prism-ml/"));
            assert!(p.url.ends_with("-mmproj-Q8_0.gguf"));
            assert_eq!(p.sha256.len(), 64);
            assert!(p.file.ends_with(".gguf"));
        }
        assert!(projector("legend").is_none());
        assert!(projector("plus").is_none());
    }

    #[test]
    fn spots_a_projector_that_failed_to_load() {
        let ok = ["srv load_model: loaded multimodal model, '/x/mmproj.gguf'".to_string(), "main: server is listening".to_string()];
        assert!(!load_failed(ok.iter()));
        let bad = ["srv load_model: failed to load multimodal model, '/x/mmproj.gguf'".to_string()];
        assert!(load_failed(bad.iter()));
        let bad2 = ["clip_init: failed to load model".to_string()];
        assert!(load_failed(bad2.iter()));
    }
}
