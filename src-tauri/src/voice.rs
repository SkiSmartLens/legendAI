//! Talk to New Horizon: offline speech to text with whisper.cpp (through the whisper-rs crate).
//! The page records the microphone, turns it into 16 kHz mono 16-bit PCM and sends it here.
//! The speech model (whisper base.en, 148 MB) is downloaded on first use into the app's models
//! folder and checked against a pinned SHA-256. It is never bundled with the installer.
//! Built only with the `listen` cargo feature (on by default); without it the page hides the
//! microphone button. Reading answers aloud happens in the page (speechSynthesis), not here.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Emitter, Runtime};
use tokio::io::AsyncWriteExt;

/// whisper.cpp's English-only base model, pinned to a fixed revision of ggerganov/whisper.cpp.
/// Chosen from published numbers: LibriSpeech test-clean WER 4.3% (test-other 12.8%) at 148 MB,
/// against 7.5% for tiny (75 MB) and ~5.0% for the multilingual base. Small and fast enough for
/// low-end PCs (74M parameters). MIT licence (OpenAI Whisper weights, ggml conversion by whisper.cpp).
pub const MODEL_FILE: &str = "ggml-base.en.bin";
const MODEL_URL: &str =
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/98aa99a0a9db05ae2342309f5096248665f7cba3/ggml-base.en.bin";
pub const MODEL_SIZE: u64 = 147_964_211;
const MODEL_SHA256: &str = "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002";
/// Longest recording we accept: 3 minutes of 16 kHz audio.
const MAX_SAMPLES: usize = 16_000 * 180;

static DOWNLOADING: AtomicBool = AtomicBool::new(false);
static RECEIVED: AtomicU64 = AtomicU64::new(0);
static CANCEL: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);
#[cfg(feature = "listen")]
static CONTEXT: Mutex<Option<whisper_rs::WhisperContext>> = Mutex::new(None);

#[derive(Serialize, Clone)]
pub struct VoiceInfo {
    /// This build can turn speech into text.
    available: bool,
    installed: bool,
    downloading: bool,
    received: u64,
    size: u64,
}

#[derive(Serialize, Clone)]
struct Progress {
    received: u64,
    total: u64,
    stage: &'static str, // downloading | checking | done | error
    message: Option<String>,
}

/// Linux: WebKitGTK keeps the microphone (getUserMedia) switched off unless the app turns it on.
/// The permission itself is granted in lib.rs (`on_permission_request`). Windows and macOS need nothing here.
pub fn enable_microphone<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "linux")]
    {
        use tauri::Manager;
        for w in app.webview_windows().values() {
            let _ = w.with_webview(|wv| {
                use webkit2gtk::{SettingsExt, WebViewExt};
                if let Some(settings) = wv.inner().settings() {
                    settings.set_enable_media_stream(true);
                }
            });
        }
    }
    #[cfg(not(target_os = "linux"))]
    let _ = app;
}

fn model_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(crate::models::models_dir(app)?.join(MODEL_FILE))
}

fn part_path(dest: &std::path::Path) -> PathBuf {
    dest.with_extension("bin.part")
}

#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
pub fn voice_info<R: Runtime>(app: AppHandle<R>) -> VoiceInfo {
    let path = model_path(&app).ok();
    let installed = path.as_ref().map(|p| p.exists()).unwrap_or(false);
    let downloading = DOWNLOADING.load(Ordering::Relaxed);
    let received = if downloading {
        RECEIVED.load(Ordering::Relaxed)
    } else {
        path.map(|p| std::fs::metadata(part_path(&p)).map(|m| m.len()).unwrap_or(0)).unwrap_or(0)
    };
    VoiceInfo { available: cfg!(feature = "listen"), installed, downloading, received, size: MODEL_SIZE }
}

/// Downloads the speech model (resumes a stopped download), then checks its SHA-256.
/// Progress arrives as `voice-progress` events.
#[tauri::command]
pub async fn voice_download<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if DOWNLOADING.swap(true, Ordering::SeqCst) {
        return Ok(()); // already on its way
    }
    let cancel = Arc::new(AtomicBool::new(false));
    *CANCEL.lock().unwrap() = Some(cancel.clone());
    let res = download(&app, cancel).await;
    DOWNLOADING.store(false, Ordering::SeqCst);
    let (stage, message) = match &res {
        Ok(()) => ("done", None),
        Err(e) => ("error", Some(e.clone())),
    };
    let _ = app.emit("voice-progress", Progress { received: RECEIVED.load(Ordering::Relaxed), total: MODEL_SIZE, stage, message });
    res
}

#[tauri::command]
pub fn voice_cancel() {
    if let Some(c) = CANCEL.lock().unwrap().as_ref() {
        c.store(true, Ordering::Relaxed);
    }
}

/// Async: it waits for a transcription that holds the model to finish, off the window's own thread.
#[tauri::command(async)]
pub fn voice_delete<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    voice_cancel();
    #[cfg(feature = "listen")]
    {
        *CONTEXT.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
    let path = model_path(&app)?;
    let _ = std::fs::remove_file(part_path(&path));
    match std::fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Couldn't delete the speech model: {e}")),
        _ => Ok(()),
    }
}

/// Downloads and checks the speech model; a copy that doesn't match its size and SHA-256 is deleted and
/// downloaded once more, then the error is `verify::DAMAGED`.
async fn download<R: Runtime>(app: &AppHandle<R>, cancel: Arc<AtomicBool>) -> Result<(), String> {
    let dest = model_path(app)?;
    if dest.exists() {
        return Ok(());
    }
    let mut tries = 0;
    loop {
        match fetch(app, &dest, &cancel).await {
            Err(e) if e == crate::verify::DAMAGED => {
                let _ = tokio::fs::remove_file(part_path(&dest)).await;
                tries += 1;
                if tries >= 2 || cancel.load(Ordering::Relaxed) {
                    return Err(e);
                }
            }
            other => return other,
        }
    }
}

async fn fetch<R: Runtime>(app: &AppHandle<R>, dest: &std::path::Path, cancel: &AtomicBool) -> Result<(), String> {
    let dest = dest.to_path_buf();
    let part = part_path(&dest);
    let mut have = tokio::fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);
    if have > MODEL_SIZE {
        let _ = tokio::fs::remove_file(&part).await;
        have = 0;
    }
    RECEIVED.store(have, Ordering::Relaxed);
    // Hashed as it is saved (n-verify); a resumed download hashes the part already here first.
    let mut sum = if have > 0 {
        let p = part.clone();
        tauri::async_runtime::spawn_blocking(move || crate::verify::Running::resume(&p))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?
    } else {
        crate::verify::Running::default()
    };
    let client = reqwest::Client::builder()
        .user_agent(concat!("LegendAI/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let emit = |stage: &'static str| {
        let _ = app.emit("voice-progress", Progress { received: RECEIVED.load(Ordering::Relaxed), total: MODEL_SIZE, stage, message: None });
    };
    let mut attempts = 0;
    while have < MODEL_SIZE {
        if cancel.load(Ordering::Relaxed) {
            return Err("Download stopped".into());
        }
        let mut req = client.get(MODEL_URL);
        if have > 0 {
            req = req.header("Range", format!("bytes={have}-"));
        }
        let res = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                attempts += 1;
                if attempts > 5 {
                    return Err(crate::models::net_error(&e).replace("press Resume", "try again"));
                }
                tokio::time::sleep(std::time::Duration::from_secs(2 * attempts)).await;
                continue;
            }
        };
        let append = res.status() == reqwest::StatusCode::PARTIAL_CONTENT;
        if !append && !res.status().is_success() {
            return Err(crate::models::http_error(res.status()).replace("press Resume", "try again"));
        }
        if !append {
            have = 0; // the server sent the whole file: start over
            sum = crate::verify::Running::default();
        }
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(append)
            .truncate(!append)
            .open(&part)
            .await
            .map_err(|e| e.to_string())?;
        RECEIVED.store(have, Ordering::Relaxed);
        let mut stream = res.bytes_stream();
        let mut last = std::time::Instant::now();
        let mut broke = false;
        loop {
            // At most 30 seconds without data, then reconnect (a stalled Wi-Fi would hang here for good).
            let chunk = match crate::models::next_chunk(&mut stream, cancel).await {
                Ok(Some(c)) => Ok(c),
                Ok(None) => break,
                Err(true) => {
                    file.flush().await.ok();
                    return Err("Download stopped".into());
                }
                Err(false) => Err(()),
            };
            match chunk {
                Ok(chunk) => {
                    file.write_all(&chunk).await.map_err(|e| crate::models::io_error(&e).replace("press Resume", "try again"))?;
                    sum.update(&chunk);
                    have += chunk.len() as u64;
                    RECEIVED.store(have, Ordering::Relaxed);
                    if last.elapsed().as_millis() > 300 {
                        emit("downloading");
                        last = std::time::Instant::now();
                    }
                }
                Err(_) => {
                    broke = true;
                    break;
                }
            }
        }
        file.flush().await.map_err(|e| e.to_string())?;
        if broke {
            attempts += 1;
            if attempts > 5 {
                return Err("The connection kept dropping. Check your internet connection, then try again.".into());
            }
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        } else if have < MODEL_SIZE {
            return Err("The download ended early. Try again to continue.".into());
        }
    }
    emit("checking");
    if !sum.matches(MODEL_SIZE, MODEL_SHA256) {
        let _ = tokio::fs::remove_file(&part).await;
        return Err(crate::verify::DAMAGED.into());
    }
    crate::fsretry::rename_download(&part, &dest).await.map_err(|e| e.to_string())?;
    crate::verify::remember(&dest, MODEL_SHA256);
    Ok(())
}

/// 16-bit little-endian PCM bytes to samples between -1 and 1.
pub fn pcm16_to_f32(bytes: &[u8]) -> Vec<f32> {
    bytes.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect()
}

/// whisper marks silence and noises in brackets ("[BLANK_AUDIO]", "(wind blowing)"): drop those.
#[cfg_attr(not(feature = "listen"), allow(dead_code))]
pub fn clean_transcript(parts: &[String]) -> String {
    let mut out = String::new();
    for p in parts {
        let t = p.trim();
        let bracketed = (t.starts_with('[') && t.ends_with(']')) || (t.starts_with('(') && t.ends_with(')')) || (t.starts_with('*') && t.ends_with('*'));
        if t.is_empty() || bracketed {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(t);
    }
    out.replace("[BLANK_AUDIO]", "").trim().to_string()
}

/// Turns recorded speech (16 kHz mono 16-bit PCM in the request body) into text.
#[tauri::command]
pub async fn voice_transcribe<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("No recording was received.".into());
    };
    let audio = pcm16_to_f32(bytes);
    if audio.len() < 16_000 / 4 {
        return Ok(String::new()); // under a quarter of a second: nothing said
    }
    let path = model_path(&app)?;
    if !path.exists() {
        return Err("The speech model isn't downloaded yet.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        // n-verify: never load a damaged speech model (hashed the first time, then remembered).
        crate::verify::ensure(&path, MODEL_SIZE, MODEL_SHA256, "The speech model")?;
        // Longer than whisper takes at once: written down in parts, none of it left out.
        let mut out = String::new();
        for part in audio.chunks(MAX_SAMPLES) {
            if part.len() < 16_000 / 4 {
                continue;
            }
            let t = transcribe(&path, part.to_vec())?;
            if !t.is_empty() {
                if !out.is_empty() {
                    out.push(' ');
                }
                out.push_str(&t);
            }
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(feature = "listen")]
fn transcribe(path: &std::path::Path, mut audio: Vec<f32>) -> Result<String, String> {
    use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};
    // whisper.cpp wants at least one second of audio: pad short clips with silence.
    if audio.len() < 17_600 {
        audio.resize(17_600, 0.0);
    }
    // A panic inside whisper during an earlier piece leaves the lock poisoned: start over with a fresh model.
    let mut guard = CONTEXT.lock().unwrap_or_else(|e| {
        let mut g = e.into_inner();
        *g = None;
        g
    });
    if guard.is_none() {
        whisper_rs::install_logging_hooks(); // keep whisper.cpp's own messages out of the log
        // whisper.cpp can't take letters above U+FFFF in a Windows path (winpath.rs).
        let path = crate::winpath::for_library(path)?;
        let ctx = WhisperContext::new_with_params(&path, WhisperContextParameters::default())
            .map_err(|e| format!("Couldn't load the speech model ({e}). Try deleting it in Settings and getting it again."))?;
        *guard = Some(ctx);
    }
    let ctx = guard.as_ref().unwrap();
    let mut state = ctx.create_state().map_err(|e| format!("The speech engine couldn't start: {e}"))?;
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(1, 8);
    params.set_n_threads(threads as i32);
    params.set_language(Some("en"));
    params.set_translate(false);
    params.set_no_timestamps(true);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    params.set_suppress_blank(true);
    state.full(params, &audio).map_err(|e| format!("Couldn't understand the recording: {e}"))?;
    let parts: Vec<String> =
        (0..state.full_n_segments()).filter_map(|i| state.get_segment(i)).filter_map(|s| s.to_str_lossy().ok().map(|t| t.into_owned())).collect();
    Ok(clean_transcript(&parts))
}

#[cfg(not(feature = "listen"))]
fn transcribe(_path: &std::path::Path, _audio: Vec<f32>) -> Result<String, String> {
    Err("Speech to text isn't part of this build of New Horizon.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pcm_conversion() {
        let bytes = [0x00, 0x00, 0xff, 0x7f, 0x00, 0x80];
        let s = pcm16_to_f32(&bytes);
        assert_eq!(s.len(), 3);
        assert_eq!(s[0], 0.0);
        assert!((s[1] - 0.99997).abs() < 1e-4);
        assert_eq!(s[2], -1.0);
    }

    #[test]
    fn transcript_cleanup() {
        let parts = vec![" Hello there.".to_string(), " [BLANK_AUDIO]".to_string(), "(wind blowing)".to_string(), " How are you?".to_string()];
        assert_eq!(clean_transcript(&parts), "Hello there. How are you?");
        assert_eq!(clean_transcript(&[" [BLANK_AUDIO]".to_string()]), "");
    }

    #[test]
    fn pinned_model() {
        assert_eq!(MODEL_SHA256.len(), 64);
        assert!(MODEL_URL.contains("/resolve/98aa99a0a9db05ae2342309f5096248665f7cba3/"));
        assert!(MODEL_URL.ends_with(MODEL_FILE));
    }
}
