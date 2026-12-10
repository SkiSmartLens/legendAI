//! The model catalog and download-on-demand for the bigger models.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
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
    /// Bytes already downloaded of an unfinished download.
    partial: u64,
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
            partial: model_path(app, m).map(|p| partial_bytes(&p)).unwrap_or(0),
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

const SEGMENTS: u64 = 6; // parallel connections per download (Hugging Face slows single streams)

fn segment_path(dest: &std::path::Path, i: u64) -> PathBuf {
    dest.with_extension(format!("gguf.part{i}"))
}

/// Bytes already downloaded for a model (for showing "Resume").
pub fn partial_bytes(dest: &std::path::Path) -> u64 {
    (0..SEGMENTS).map(|i| std::fs::metadata(segment_path(dest, i)).map(|m| m.len()).unwrap_or(0)).sum()
}

async fn fetch_segment(
    client: reqwest::Client,
    url: &'static str,
    path: PathBuf,
    start: u64,
    end: u64, // inclusive
    received: Arc<AtomicU64>,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    let want = end - start + 1;
    let mut have = tokio::fs::metadata(&path).await.map(|m| m.len()).unwrap_or(0);
    if have > want {
        let _ = tokio::fs::remove_file(&path).await;
        received.fetch_sub(have, Ordering::Relaxed);
        have = 0;
    }
    let mut attempts = 0;
    while have < want {
        if cancel.load(Ordering::Relaxed) {
            return Err("Download paused".into());
        }
        let res = client
            .get(url)
            .header("Range", format!("bytes={}-{}", start + have, end))
            .send()
            .await;
        let res = match res {
            Ok(r) if r.status() == reqwest::StatusCode::PARTIAL_CONTENT => r,
            Ok(r) => return Err(format!("Download failed (HTTP {})", r.status())),
            Err(e) => {
                attempts += 1;
                if attempts > 5 {
                    return Err(format!("Could not connect: {e}"));
                }
                tokio::time::sleep(std::time::Duration::from_secs(2 * attempts)).await;
                continue;
            }
        };
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .await
            .map_err(|e| e.to_string())?;
        let mut stream = res.bytes_stream();
        let mut broke = false;
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::Relaxed) {
                file.flush().await.ok();
                return Err("Download paused".into());
            }
            match chunk {
                Ok(chunk) => {
                    file.write_all(&chunk).await.map_err(|e| e.to_string())?;
                    have += chunk.len() as u64;
                    received.fetch_add(chunk.len() as u64, Ordering::Relaxed);
                }
                Err(_) => {
                    broke = true; // connection dropped: reconnect and continue from here
                    break;
                }
            }
        }
        file.flush().await.map_err(|e| e.to_string())?;
        if broke {
            attempts += 1;
            if attempts > 5 {
                return Err("The connection kept dropping. Press Resume to continue.".into());
            }
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        }
    }
    Ok(())
}

/// Download a model over several connections at once, with resume, then join the
/// pieces while checking the SHA-256.
pub async fn download<R: Runtime>(app: AppHandle<R>, id: String, cancel: Arc<AtomicBool>) -> Result<(), String> {
    let m = spec(&id).ok_or("Unknown model")?;
    let url = m.url.ok_or("This model is already part of the app")?;
    let dest = models_dir(&app)?.join(m.file);
    let _ = tokio::fs::remove_file(dest.with_extension("gguf.part")).await; // from v0.2's single-stream downloads
    let emit = |received: u64, stage: &'static str, message: Option<String>| {
        let _ = app.emit("download-progress", Progress { id: id.clone(), received, total: m.size, stage, message });
    };

    let received = Arc::new(AtomicU64::new(partial_bytes(&dest)));
    let client = reqwest::Client::builder()
        .user_agent(concat!("LegendAI/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let chunk = m.size.div_ceil(SEGMENTS);
    let mut tasks = Vec::new();
    for i in 0..SEGMENTS {
        let start = i * chunk;
        if start >= m.size {
            break;
        }
        let end = ((i + 1) * chunk).min(m.size) - 1;
        tasks.push(tokio::spawn(fetch_segment(
            client.clone(),
            url,
            segment_path(&dest, i),
            start,
            end,
            received.clone(),
            cancel.clone(),
        )));
    }
    // Report progress twice a second while the pieces download.
    let done = Arc::new(AtomicBool::new(false));
    {
        let (app, id, received, done, total) = (app.clone(), id.clone(), received.clone(), done.clone(), m.size);
        tokio::spawn(async move {
            while !done.load(Ordering::Relaxed) {
                let _ = app.emit(
                    "download-progress",
                    Progress { id: id.clone(), received: received.load(Ordering::Relaxed), total, stage: "downloading", message: None },
                );
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            }
        });
    }
    let mut first_err = None;
    for t in tasks {
        if let Err(e) = t.await.map_err(|e| e.to_string()).and_then(|r| r) {
            cancel.store(true, Ordering::Relaxed); // stop the other pieces too
            first_err.get_or_insert(e);
        }
    }
    done.store(true, Ordering::Relaxed);
    if let Some(e) = first_err {
        emit(received.load(Ordering::Relaxed), "error", Some(e.clone()));
        return Err(e);
    }

    // Join the pieces into the final file, hashing as we go.
    emit(m.size, "checking", None);
    let joined = dest.with_extension("gguf.joining");
    let mut out = tokio::fs::File::create(&joined).await.map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    for i in 0..SEGMENTS {
        let p = segment_path(&dest, i);
        let Ok(mut f) = tokio::fs::File::open(&p).await else { continue };
        loop {
            let n = f.read(&mut buf).await.map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
            out.write_all(&buf[..n]).await.map_err(|e| e.to_string())?;
        }
    }
    out.flush().await.map_err(|e| e.to_string())?;
    drop(out);
    for i in 0..SEGMENTS {
        let _ = tokio::fs::remove_file(segment_path(&dest, i)).await;
    }
    if hex::encode(h.finalize()) != m.sha256 {
        let _ = tokio::fs::remove_file(&joined).await;
        let msg = "The download was damaged. Please download it again.".to_string();
        emit(0, "error", Some(msg.clone()));
        return Err(msg);
    }
    tokio::fs::rename(&joined, &dest).await.map_err(|e| e.to_string())?;
    emit(m.size, "done", None);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Real download of Legend AI Plus (4 GB). Runs only when LEGEND_DOWNLOAD_TEST is set.
    /// Pauses part-way, resumes, and checks the SHA-256.
    #[test]
    fn download_with_pause_and_resume() {
        if std::env::var("LEGEND_DOWNLOAD_TEST").is_err() {
            return;
        }
        let id = std::env::var("LEGEND_DOWNLOAD_TEST").unwrap();
        let id = if id == "1" { "plus".to_string() } else { id };
        let app = tauri::test::mock_app();
        let handle = app.handle().clone();
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let started = std::time::Instant::now();
        rt.block_on(async {
            let cancel = Arc::new(AtomicBool::new(false));
            let c2 = cancel.clone();
            tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(10)).await;
                c2.store(true, Ordering::Relaxed);
            });
            let first = download(handle.clone(), id.clone(), cancel).await;
            assert_eq!(first.unwrap_err(), "Download paused");
            let dest = models_dir(&handle).unwrap().join(spec(&id).unwrap().file);
            let partial = partial_bytes(&dest);
            println!("paused at {partial} bytes after 10 s, resuming");
            assert!(partial > 0);
            download(handle.clone(), id.clone(), Arc::new(AtomicBool::new(false))).await.unwrap();
        });
        let m = spec(&id).unwrap();
        assert!(installed(&handle, m));
        let secs = started.elapsed().as_secs_f64();
        println!("installed {} in {secs:.0} s ({:.0} MB/s)", m.file, m.size as f64 / secs / 1e6);
        std::fs::remove_file(model_path(&handle, m).unwrap()).unwrap();
    }
}
