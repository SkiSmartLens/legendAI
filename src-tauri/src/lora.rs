//! Adapters (LoRA) that change how a model answers without a new model file. One so far: the Heretic
//! publisher's V2 adapter for Qwen 4 Uncensored (models.rs `HERETIC_V2`), downloaded with the model.
//! llama-server applies it with `--lora-scaled FILE:SCALE`. If the engine can't load it, lib.rs starts
//! the model again without it for the rest of the session, so the adapter never keeps the AI from running.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Runtime};

use crate::models;

/// The model whose engine was last started with its adapter.
static ACTIVE: Mutex<Option<String>> = Mutex::new(None);
/// Set when the engine couldn't load an adapter: adapters stay off until the app restarts.
static DISABLED: AtomicBool = AtomicBool::new(false);

/// Extra engine arguments for this model (its adapter, when it is on the drive), and remembers whether
/// the engine being started uses one.
pub fn engine_args<R: Runtime>(app: &AppHandle<R>, id: &str) -> Vec<String> {
    let found = models::spec(id).and_then(|m| Some((models::lora(m)?, models::lora_path(app, m)?)));
    let usable = found.filter(|(l, p)| !DISABLED.load(Ordering::Relaxed) && std::fs::metadata(p).is_ok_and(|f| f.len() == l.size));
    *ACTIVE.lock().unwrap() = usable.as_ref().map(|_| id.to_string());
    match usable {
        Some((_, p)) => vec!["--lora-scaled".into(), format!("{}:{}", p.to_string_lossy(), models::LORA_SCALE)],
        None => vec![],
    }
}

/// True if the engine for `model` was started with its adapter.
pub fn active(model: Option<&str>) -> bool {
    model.is_some() && ACTIVE.lock().unwrap().as_deref() == model
}

/// Did the engine stop because it couldn't load the adapter? (llama-server's own messages.)
pub fn load_failed<'a>(log: impl IntoIterator<Item = &'a String>) -> bool {
    log.into_iter().any(|l| {
        let l = l.to_lowercase();
        l.contains("lora") && (l.contains("failed") || l.contains("error") || l.contains("invalid") || l.contains("mismatch"))
    })
}

/// Turn adapters off for this session (the engine is then started without one).
pub fn disable() {
    DISABLED.store(true, Ordering::Relaxed);
    *ACTIVE.lock().unwrap() = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_qwen4_uncensored_has_an_adapter() {
        let with: Vec<_> = models::CATALOG.iter().filter(|m| models::lora(m).is_some()).map(|m| m.id).collect();
        assert_eq!(with, ["qwen4-heretic"]);
        let l = models::lora(models::spec("qwen4-heretic").unwrap()).unwrap();
        assert!(l.url.starts_with("https://huggingface.co/synthetic0x/Qwen4-35B-A3B-Heretic-GGUF/resolve/92d5a6c6"));
        assert_eq!(l.size, 1_365_504);
        assert_eq!(l.sha256.len(), 64);
    }

    #[test]
    fn reads_the_engines_complaints() {
        let log = |s: &str| vec![s.to_string()];
        assert!(load_failed(&log("llama_adapter_lora_init_impl: failed to load lora adapter file")));
        assert!(load_failed(&log("common_init_from_params: failed to apply lora adapter")));
        assert!(!load_failed(&log("main: server is listening on http://127.0.0.1:8080")));
        assert!(!load_failed(&log("lora adapter loaded")));
    }
}
