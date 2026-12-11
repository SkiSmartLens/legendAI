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
use tauri::{AppHandle, Emitter, Runtime, State};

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
    // Mini and Lite (0.5.7): PrismML's Q8_0 projectors from the same repo revisions as the models.
    Projector {
        model: "mini",
        file: "ternary-bonsai-2-2b-mmproj-q8_0.gguf",
        url: "https://huggingface.co/prism-ml/Ternary-Bonsai-2-2B-gguf/resolve/a6032a5089ac27e96be3a80c7b42d1ad0bd89887/Ternary-Bonsai-2-2B-mmproj-Q8_0.gguf",
        size: 364_664_352,
        sha256: "ac9934e8d7966d0d62442c202ec8fdad99a045dea79366c1a4a246a46f5c0533",
    },
    Projector {
        model: "lite",
        file: "ternary-bonsai-2-4b-mmproj-q8_0.gguf",
        url: "https://huggingface.co/prism-ml/Ternary-Bonsai-2-4B-gguf/resolve/50ebba61be85e5be07e8083db468ace0fc1bac43/Ternary-Bonsai-2-4B-mmproj-Q8_0.gguf",
        size: 366_894_624,
        sha256: "db939d5f9b7014137810205e91d05e5f54afd72b0b3af9d33bd7d82f7906a55d",
    },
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
    // Coder is Ultra's model file, so it uses Ultra's projector file too (downloaded once).
    Projector {
        model: "coder",
        file: "ternary-bonsai-2.5-27b-mmproj-q8_0.gguf",
        url: "https://huggingface.co/prism-ml/Ternary-Bonsai-2.5-27B-GGUF/resolve/28a7093cc25bc151cc2b284c5570f12ce343fdcf/Ternary-Bonsai-2.5-27B-mmproj-Q8_0.gguf",
        size: 629_246_976,
        sha256: "6807ede61d570bb86ba34b756a0fa109edc33668604de867c6ea6d8f1d631903",
    },
    // Titan (Qwen3.8-27B): Unsloth publishes the projector only at 16 bits (F16, BF16, F32); F16 is
    // the one llama.cpp's own guides use. Size and SHA-256 from the Hugging Face listing at the
    // pinned revision, Dec 2026.
    Projector {
        model: "titan",
        file: "qwen3.8-27b-mmproj-f16.gguf",
        url: "https://huggingface.co/unsloth/Qwen3.8-27B-GGUF/resolve/4af51b3542f775b0a8e4b310bfb3f17e01c306c9/mmproj-F16.gguf",
        size: 927_607_488,
        sha256: "cbb841a9ee0636b2ec172f5bb8df2ea8dfeb01e90fe7c6126581d662a0b4e43e",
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

/// 0.6: the picture reader is loaded only once a picture is sent to `model` (idle.rs): until then the
/// engine starts without it, which saves 0.4 to 0.9 GB of memory. Cleared when the model is unloaded.
static WANTED: Mutex<Option<String>> = Mutex::new(None);
/// Models whose picture reader was seen downloaded, for the API's /nh/info (no app handle there).
static USABLE: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// The next start of `model` loads its picture reader.
pub fn want(model: &str) {
    *WANTED.lock().unwrap() = Some(model.to_string());
}

/// The model was unloaded: its next start is without the picture reader again.
pub fn forget() {
    *WANTED.lock().unwrap() = None;
}

/// Can `model` read pictures on this computer: its picture reader is downloaded whole (the full check
/// runs when it's loaded) and wasn't turned off this session. Loaded or not.
pub fn can_see<R: Runtime>(app: &AppHandle<R>, model: &str) -> bool {
    let ok = projector(model)
        .filter(|_| !DISABLED.load(Ordering::Relaxed))
        .and_then(|p| path(app, p).ok().map(|f| (p, f)))
        .is_some_and(|(p, f)| std::fs::metadata(f).is_ok_and(|m| m.len() == p.size));
    let mut usable = USABLE.lock().unwrap();
    usable.retain(|m| m != model);
    if ok {
        usable.push(model.to_string());
    }
    ok
}

/// `active` or `can_see` as last seen: pictures can be sent (they load the reader if needed).
pub fn ready_for(model: Option<&str>) -> bool {
    active(model)
        || (!DISABLED.load(Ordering::Relaxed) && model.is_some_and(|m| USABLE.lock().unwrap().iter().any(|x| x == m)))
}

/// Extra engine arguments for this model (`--mmproj <file>` when its projector is downloaded and a
/// picture was sent), and remembers whether the engine being started can see pictures.
pub fn engine_args<R: Runtime>(app: &AppHandle<R>, model: &str) -> Vec<String> {
    // n-verify: only a projector that matches its pinned size and SHA-256 (checked once, then remembered);
    // a damaged one is deleted, so pictures ask for it to be downloaded again.
    let wanted = WANTED.lock().unwrap().as_deref() == Some(model);
    let file = projector(model)
        .filter(|_| wanted && !DISABLED.load(Ordering::Relaxed))
        .and_then(|p| path(app, p).ok().map(|f| (p, f)))
        .filter(|(p, f)| f.exists() && crate::verify::usable(f, p.size, p.sha256))
        .map(|(_, f)| f);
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
        // Kept while another installed model uses the same file (Ultra and Coder).
        let still_used = PROJECTORS
            .iter()
            .filter(|o| o.model != model && o.file == p.file)
            .any(|o| crate::models::spec(o.model).is_some_and(|m| crate::models::installed(app, m)));
        if still_used {
            return;
        }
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
/// cancel with cancel_download and the same id). Since 0.6 the engine isn't restarted: the picture
/// reader loads with the first picture sent (idle.rs), so it uses no memory until then.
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
    crate::fsretry::rename_download(&joined, &dest).await.map_err(|e| e.to_string())?;
    crate::verify::remember(&dest, p.sha256); // checked while joining
    let _ = app.emit("download-progress", json!({ "id": event_id, "received": p.size, "total": p.size, "stage": "done" }));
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
            assert!(p.url.starts_with("https://huggingface.co/prism-ml/") || p.url.starts_with("https://huggingface.co/unsloth/"));
            assert!(p.url.contains("mmproj-"));
            // Pinned to a revision (a 40-character commit), never a moving branch.
            let rev = p.url.split("/resolve/").nth(1).and_then(|r| r.split('/').next()).unwrap();
            assert_eq!(rev.len(), 40);
            assert_eq!(p.sha256.len(), 64);
            assert!(p.file.ends_with(".gguf"));
        }
        assert!(projector("legend").is_none());
        assert!(projector("plus").is_none());
        // Coder shares Ultra's file.
        assert_eq!(projector("coder").unwrap().file, projector("ultra").unwrap().file);
        assert!(projector("titan").is_some());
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
