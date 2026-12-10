//! The model catalog and download-on-demand for the bigger models.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Engine {
    /// microsoft/BitNet build, for 1.58-bit models.
    Bitnet,
    /// upstream llama.cpp build, for regular GGUF models.
    Gguf,
}

pub struct ModelSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub detail: &'static str,
    pub engine: Engine,
    pub file: &'static str,
    /// None = shipped inside the installer.
    pub url: Option<&'static str>,
    pub size: u64,
    pub sha256: &'static str,
    pub context: u32,
    pub tools: bool,
    pub min_ram_gb: u64,
}

pub const CATALOG: &[ModelSpec] = &[
    ModelSpec {
        id: "legend",
        name: "Legend AI",
        detail: "BitNet 2B · 1.58-bit · fast and light",
        engine: Engine::Bitnet,
        file: "ggml-model-i2_s.gguf",
        url: None,
        size: 1_187_801_280,
        sha256: "4221b252fdd5fd25e15847adfeb5ee88886506ba50b8a34548374492884c2162",
        context: 4096,
        tools: false,
        min_ram_gb: 4,
    },
    ModelSpec {
        id: "plus",
        name: "Legend AI Plus",
        detail: "Falcon3 10B · 1.58-bit · smarter, still light",
        engine: Engine::Bitnet,
        file: "falcon3-10b-instruct-1.58bit-i2_s.gguf",
        url: Some("https://huggingface.co/tiiuae/Falcon3-10B-Instruct-1.58bit-GGUF/resolve/main/ggml-model-i2_s.gguf"),
        size: 3_991_393_696,
        sha256: "e37945ee82693a6541b5fa5484f0e24787c04a9ce95e6e377f68a6b15f139c1f",
        context: 4096,
        tools: false,
        min_ram_gb: 8,
    },
    ModelSpec {
        id: "pro",
        name: "Legend AI Pro",
        detail: "Gemma 4 12B · 4-bit · smarter, works with files and tools",
        engine: Engine::Gguf,
        file: "gemma-4-12B-it-qat-UD-Q4_K_XL.gguf",
        url: Some("https://huggingface.co/unsloth/gemma-4-12B-it-qat-GGUF/resolve/main/gemma-4-12B-it-qat-UD-Q4_K_XL.gguf"),
        size: 6_716_356_800,
        sha256: "90fd44e29e0d7cffeb0fd00dc73cfdab9ed0b0e95306ecf7821ea634c940c370",
        context: 8192,
        tools: true,
        min_ram_gb: 16,
    },
];

pub fn spec(id: &str) -> Option<&'static ModelSpec> {
    CATALOG.iter().find(|m| m.id == id)
}

pub fn models_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Where the model file lives (bundled models in the app, downloads in app data).
pub fn model_path<R: Runtime>(app: &AppHandle<R>, m: &ModelSpec) -> Result<PathBuf, String> {
    if m.url.is_none() {
        app.path()
            .resolve(format!("resources/models/{}", m.file), BaseDirectory::Resource)
            .map_err(|e| e.to_string())
    } else {
        Ok(models_dir(app)?.join(m.file))
    }
}

pub fn installed<R: Runtime>(app: &AppHandle<R>, m: &ModelSpec) -> bool {
    model_path(app, m).map(|p| p.exists()).unwrap_or(false)
}

pub fn total_ram_gb() -> u64 {
    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    // Round to the nearest GB so a "16 GB" machine (15.6 usable) counts as 16.
    (sys.total_memory() as f64 / 1_073_741_824.0).round() as u64
}

#[derive(Serialize)]
pub struct ModelInfo {
    id: &'static str,
    name: &'static str,
    detail: &'static str,
    size: u64,
    installed: bool,
    downloadable: bool,
    tools: bool,
    min_ram_gb: u64,
}

pub fn list<R: Runtime>(app: &AppHandle<R>) -> Vec<ModelInfo> {
    CATALOG
        .iter()
        .map(|m| ModelInfo {
            id: m.id,
            name: m.name,
            detail: m.detail,
            size: m.size,
            installed: installed(app, m),
            downloadable: m.url.is_some(),
            tools: m.tools,
            min_ram_gb: m.min_ram_gb,
        })
        .collect()
}

#[derive(Clone, Serialize)]
struct Progress {
    id: String,
    received: u64,
    total: u64,
    stage: &'static str, // "downloading" | "checking" | "done" | "error"
    message: Option<String>,
}

async fn sha256_file(path: &PathBuf) -> Result<String, String> {
    let mut f = tokio::fs::File::open(path).await.map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

/// Download a model with resume support, then verify its checksum.
pub async fn download<R: Runtime>(app: AppHandle<R>, id: String, cancel: Arc<AtomicBool>) -> Result<(), String> {
    let m = spec(&id).ok_or("Unknown model")?;
    let url = m.url.ok_or("This model is already part of the app")?;
    let dest = models_dir(&app)?.join(m.file);
    let part = dest.with_extension("gguf.part");
    let emit = |received: u64, stage: &'static str, message: Option<String>| {
        let _ = app.emit("download-progress", Progress { id: id.clone(), received, total: m.size, stage, message });
    };

    let mut have = tokio::fs::metadata(&part).await.map(|md| md.len()).unwrap_or(0);
    if have > m.size {
        let _ = tokio::fs::remove_file(&part).await;
        have = 0;
    }
    if have < m.size {
        let client = reqwest::Client::builder()
            .user_agent("LegendAI/0.2")
            .build()
            .map_err(|e| e.to_string())?;
        let mut req = client.get(url);
        if have > 0 {
            req = req.header("Range", format!("bytes={have}-"));
        }
        let res = req.send().await.map_err(|e| format!("Could not connect: {e}"))?;
        if !res.status().is_success() {
            return Err(format!("Download failed (HTTP {})", res.status()));
        }
        if have > 0 && res.status() != reqwest::StatusCode::PARTIAL_CONTENT {
            have = 0; // server ignored the range: start over
        }
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(have > 0)
            .truncate(have == 0)
            .open(&part)
            .await
            .map_err(|e| e.to_string())?;
        let mut stream = res.bytes_stream();
        let mut received = have;
        let mut last_emit = 0u64;
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::Relaxed) {
                file.flush().await.ok();
                emit(received, "error", Some("Download paused".into()));
                return Err("Download paused".into());
            }
            let chunk = chunk.map_err(|e| format!("Connection lost: {e}"))?;
            file.write_all(&chunk).await.map_err(|e| e.to_string())?;
            received += chunk.len() as u64;
            if received - last_emit > 8 * 1024 * 1024 {
                last_emit = received;
                emit(received, "downloading", None);
            }
        }
        file.flush().await.map_err(|e| e.to_string())?;
    }

    emit(m.size, "checking", None);
    let actual = sha256_file(&part).await?;
    if actual != m.sha256 {
        let _ = tokio::fs::remove_file(&part).await;
        let msg = "The download was damaged. Please try again.".to_string();
        emit(0, "error", Some(msg.clone()));
        return Err(msg);
    }
    tokio::fs::rename(&part, &dest).await.map_err(|e| e.to_string())?;
    emit(m.size, "done", None);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Real download of Legend AI Pro (6.7 GB). Runs only when LEGEND_DOWNLOAD_TEST is set.
    /// Pauses part-way, resumes, and checks the SHA-256.
    #[test]
    fn download_pro_with_resume() {
        if std::env::var("LEGEND_DOWNLOAD_TEST").is_err() {
            return;
        }
        let app = tauri::test::mock_app();
        let handle = app.handle().clone();
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let cancel = Arc::new(AtomicBool::new(false));
            let c2 = cancel.clone();
            tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(8)).await;
                c2.store(true, Ordering::Relaxed);
            });
            let first = download(handle.clone(), "pro".into(), cancel).await;
            assert_eq!(first.unwrap_err(), "Download paused");
            let part = models_dir(&handle).unwrap().join("gemma-4-12B-it-qat-UD-Q4_K_XL.gguf.part");
            let partial = std::fs::metadata(&part).unwrap().len();
            println!("paused at {partial} bytes, resuming");
            assert!(partial > 0);
            download(handle.clone(), "pro".into(), Arc::new(AtomicBool::new(false))).await.unwrap();
        });
        assert!(installed(&handle, spec("pro").unwrap()));
        println!("installed at {}", model_path(&handle, spec("pro").unwrap()).unwrap().display());
    }
}
