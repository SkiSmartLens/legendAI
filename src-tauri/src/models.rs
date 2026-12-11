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
    /// The real model behind the tier, shown in gray under its name (e.g. "Gemma 4").
    pub base: &'static str,
    /// Its parameter count as people write it (e.g. "12B").
    pub params: &'static str,
    pub detail: &'static str,
    pub engine: Engine,
    pub file: &'static str,
    /// None = shipped inside the installer.
    pub url: Option<&'static str>,
    pub size: u64,
    pub sha256: &'static str,
    pub context: u32,
    pub tools: bool,
    /// Memory the computer should have in total.
    pub min_ram_gb: u64,
    /// Memory the model itself uses while running (measured on a test PC).
    pub uses_gb: f32,
    /// Memory the same model would need uncompressed: every weight at 16 bits (2 bytes per
    /// parameter, counted from the GGUF file's tensors by scripts/gguf_info.py) plus the same
    /// working memory as the compressed model. Shown struck through next to `uses_gb`.
    pub full_gb: f32,
    /// Made for writing and fixing code (the Coder agent looks for it; see `coder` in ModelInfo).
    pub coder: bool,
    /// Conversation memory (KV cache) at 4 bits instead of 8 (llama.cpp models only). Falls back to
    /// 8 bits, then 16, if the engine refuses it (lib.rs start_engine).
    pub kv4: bool,
    /// Optional small extra download that makes answers come faster (speculative decoding, speed.rs).
    pub draft: Option<&'static Draft>,
}

/// A small model (or a model's own prediction head) that guesses the next few words for the big
/// one, which checks them all at once. The answer is exactly what the big model would write alone;
/// only the speed changes. llama-server: `-md <file> --spec-type <kind>`.
pub struct Draft {
    pub file: &'static str,
    pub url: &'static str,
    pub size: u64,
    pub sha256: &'static str,
    /// llama.cpp `--spec-type`: "draft-simple" (a separate small model with the same tokenizer) or
    /// "draft-mtp" (the model's own multi-token-prediction head, shipped as its own GGUF).
    pub kind: &'static str,
}

/// Ternary Bonsai 2 2B (PrismML, Apache 2.0): ternary Qwen3.5-2B, the same tokenizer as the Qwen3.5 and
/// Qwen3.8 models behind Pro, Ultra and Coder (all list a 248,320-token vocabulary, padded; llama.cpp also
/// checks the two vocabularies match when it loads a draft). About a fourteenth of Ultra's size, so a
/// guess costs little next to one step of the 27B model. Pinned to revision 683f7be2; size and SHA-256 from
/// Hugging Face's file listing (LFS metadata), Dec 2026. Never downloaded or run by Claude.
pub const DRAFT_BONSAI_2B: Draft = Draft {
    file: "ternary-bonsai-2-2b-q2_0.gguf",
    url: "https://huggingface.co/prism-ml/Ternary-Bonsai-2-2B-gguf/resolve/683f7be2629342a50987627b40881e54761a2430/Ternary-Bonsai-2-2B-Q2_0.gguf",
    size: 546_689_504,
    sha256: "c2893fa6f951daee8b7263d5f49b455e57989ef56417a22125b03566dc560650",
    kind: "draft-simple",
};

/// Qwen3.8-27B's own multi-token-prediction head, published by Unsloth beside the Titan file in the same
/// repo revision (4af51b35, folder MTP/). llama.cpp loads it as the draft and drives it as `draft-mtp`
/// (its qwen35 model code reads the nextn/MTP block). Size and SHA-256 from Hugging Face's listing.
pub const DRAFT_TITAN_MTP: Draft = Draft {
    file: "qwen3.8-27b-mtp-q4_0.gguf",
    url: "https://huggingface.co/unsloth/Qwen3.8-27B-GGUF/resolve/4af51b3542f775b0a8e4b310bfb3f17e01c306c9/MTP/mtp-Qwen3.8-27B-Q4_0.gguf",
    size: 1_369_590_656,
    sha256: "50d9ce5a6da381bbcfb31061cf73df94a90e6faf8efeddee379a9cb8f1501c6e",
    kind: "draft-mtp",
};

pub const CATALOG: &[ModelSpec] = &[
    ModelSpec {
        id: "legend",
        name: "New Horizon",
        base: "Microsoft BitNet b1.58",
        params: "2.4B",
        detail: "1.58-bit · fast and light",
        engine: Engine::Bitnet,
        file: "ggml-model-i2_s.gguf",
        url: None,
        size: 1_187_801_280,
        sha256: "4221b252fdd5fd25e15847adfeb5ee88886506ba50b8a34548374492884c2162",
        context: 4096,
        tools: false,
        min_ram_gb: 4,
        uses_gb: 1.5,
        full_gb: FULL_LEGEND,
        coder: false,
        kv4: false,
        draft: None,
    },
    ModelSpec {
        id: "plus",
        name: "New Horizon Plus",
        base: "Falcon3 Instruct",
        params: "10B",
        detail: "1.58-bit · smarter, still light",
        engine: Engine::Bitnet,
        file: "falcon3-10b-instruct-1.58bit-i2_s.gguf",
        url: Some("https://huggingface.co/tiiuae/Falcon3-10B-Instruct-1.58bit-GGUF/resolve/737ed9a1bde20a3a352481ebb94ac4e23172b225/ggml-model-i2_s.gguf"),
        // Pinned (0.5.5) to the revision whose size and SHA-256 match the ones below (Hugging Face API, Dec 2026).
        size: 3_991_393_696,
        sha256: "e37945ee82693a6541b5fa5484f0e24787c04a9ce95e6e377f68a6b15f139c1f",
        context: 4096,
        tools: false,
        min_ram_gb: 8,
        uses_gb: 4.7,
        full_gb: FULL_PLUS,
        coder: false,
        kv4: false,
        draft: None,
    },
    ModelSpec {
        id: "pro",
        name: "New Horizon Pro",
        base: "Ternary Bonsai 2 (Qwen3.5)",
        params: "9B",
        detail: "1.58-bit ternary · smarter, thinks before answering, works with files, tools and pictures",
        engine: Engine::Gguf,
        file: "ternary-bonsai-2-9b-q2_0.gguf",
        // PrismML's ternary conversion of Qwen3.5-9B, Apache 2.0 (replaced the 4-bit Gemma 4 12B in
        // 0.5.4: about as smart on published benchmarks, a third of the download). Q2_0 is the file
        // stock llama.cpp b11556+ runs; PQ2_0/PTQ1_0 need PrismML's fork.
        url: Some(PRO_URL),
        size: 2_556_640_128,
        sha256: "1f884aa56aacd2bbbb2e4b7abaead2b1102b74a9c75a23fc33dab916813a384d",
        context: 16384,
        tools: true,
        min_ram_gb: 8,
        uses_gb: PRO_USES_GB,
        full_gb: FULL_PRO,
        coder: false,
        kv4: false,
        // No "Faster answers" for Pro: the only compatible drafts are PrismML's own (an MTP head inside
        // their PQ2_0 file and a DFlash2 drafter), which their model card says need PrismML's llama.cpp
        // fork, and a separate 2B draft would be a fifth of Pro's size: on a CPU that leaves little to gain.
        draft: None,
    },
    ModelSpec {
        id: "ultra",
        name: "New Horizon Ultra",
        base: "Ternary Bonsai 2.5 (Qwen3.8)",
        params: "27B",
        detail: "1.58-bit ternary · smartest, thinks before answering, works with files, tools and pictures",
        engine: Engine::Gguf,
        file: "ternary-bonsai-2.5-27b-q2_0.gguf",
        // PrismML's ternary conversion of Qwen3.8-27B, Apache 2.0. Q2_0 (group 64) is the upstream
        // llama.cpp packing; it needs llama.cpp b11556+ for the Hadamard-rotated weights (we pin
        // v1.1.1 = b12977). The PQ2_0/PTQ1_0 files need PrismML's fork and would not load.
        url: Some(ULTRA_URL),
        size: ULTRA_SIZE,
        sha256: ULTRA_SHA256,
        context: 16384,
        tools: true,
        min_ram_gb: 16,
        uses_gb: ULTRA_USES_GB,
        full_gb: FULL_ULTRA,
        coder: false,
        kv4: true,
        draft: Some(&DRAFT_BONSAI_2B),
    },
    ModelSpec {
        id: "titan",
        name: "New Horizon Titan",
        base: "Qwen3.8",
        params: "27B",
        detail: "4-bit · most capable, for computers with 32 GB, thinks before answering, works with files, tools and pictures",
        engine: Engine::Gguf,
        file: "qwen3.8-27b-ud-q4_k_m.gguf",
        // Qwen3.8-27B (Apache 2.0) itself, not a ternary conversion, in Unsloth's 4-bit dynamic quant
        // (UD-Q4_K_M, standard llama.cpp types, arch qwen35). Ultra is the ternary version of the same
        // model; PrismML's own card puts the ternary at 82.1 vs 84.3 (16-bit) on general skills and 54.2 vs
        // 60.5 on agentic coding, so 32 GB computers get back most of what ternary gives up. Nothing larger
        // fits a 32 GB computer comfortably: Qwen3.8-Flash-Next (125B + 51B) is 66 GB even at 1-bit.
        url: Some(TITAN_URL),
        size: 16_564_259_744,
        sha256: "1bce504dfecd84153666928a41d8a66706f0158d3a317bc5196b72819d7dc529",
        context: 32768,
        tools: true,
        min_ram_gb: 32,
        uses_gb: TITAN_USES_GB,
        full_gb: FULL_TITAN,
        coder: false,
        kv4: false,
        draft: Some(&DRAFT_TITAN_MTP),
    },
    ModelSpec {
        id: "coder",
        name: "New Horizon Coder",
        base: "Ternary Bonsai 2.5 (Qwen3.8)",
        params: "27B",
        detail: "1.58-bit ternary · for writing and fixing code, works with files and tools · same download as Ultra",
        engine: Engine::Gguf,
        // The best published coding scores we found that still fit an ordinary 16 GB computer: PrismML's
        // card for this ternary 27B lists SWE-bench Verified 75.6 and Terminal-Bench 2.1 60.1 at 7.7 GB,
        // and its base Qwen3.8-27B LiveCodeBench v6 90.3. The 16 GB alternatives score lower and are
        // bigger: gpt-oss-20b SWE-bench Verified 60.7 (12-14 GB), Devstral Small 2 24B 68.0 (14 GB at 4-bit),
        // Qwen3.6-35B-A3B 73.4 (16.6 GB at 3-bit). It is Ultra's own file: one download serves both, and
        // removing one removes the other (`shares`). The Coder agent finds it by id "coder".
        file: "ternary-bonsai-2.5-27b-q2_0.gguf",
        url: Some(ULTRA_URL),
        size: ULTRA_SIZE,
        sha256: ULTRA_SHA256,
        context: 16384,
        tools: true,
        min_ram_gb: 16,
        uses_gb: ULTRA_USES_GB,
        full_gb: FULL_ULTRA,
        coder: true,
        kv4: true,
        draft: Some(&DRAFT_BONSAI_2B),
    },
];

// Pinned to the repo revision whose file facts we read (Hugging Face, Dec 2026).
const PRO_URL: &str = "https://huggingface.co/prism-ml/Ternary-Bonsai-2-9B-gguf/resolve/5b2abb02362efbed46bbe204014b02837778b2c2/Ternary-Bonsai-2-9B-Q2_0.gguf";
// Estimate: 2.56 GB file + 8-bit conversation memory for 16K tokens + working buffers.
const PRO_USES_GB: f32 = 3.6;
/// Model files the app no longer offers; deleted from the models folder to give the space back.
const RETIRED_FILES: &[&str] = &["gemma-4-12B-it-qat-UD-Q4_K_XL.gguf"];

// Pinned to the repo revision we tested (PrismML has renamed files in earlier repos).
const ULTRA_URL: &str = "https://huggingface.co/prism-ml/Ternary-Bonsai-2.5-27B-GGUF/resolve/28a7093cc25bc151cc2b284c5570f12ce343fdcf/Ternary-Bonsai-2.5-27B-Q2_0.gguf";
const ULTRA_SIZE: u64 = 7_673_194_848;
const ULTRA_SHA256: &str = "84496171ca79d4d33fb45612a2afd8303ec494baf916281023b7dc9cb3b3b9fa";
// Estimate: 7.67 GB file + 4-bit conversation memory for 16K tokens + working buffers. Only 16 of the
// 64 layers keep a conversation memory (the rest are Gated DeltaNet layers with a fixed-size state), each
// with 4 KV heads of 256: 16 x 4 x 256 x 2 (K and V) = 32,768 numbers per token. At 8 bits (q8_0, 34 bytes
// per 32 numbers) that is 34.8 KB per token = 0.57 GB for 16,384 tokens; at 4 bits (q4_0, 18 bytes per 32)
// 18.4 KB per token = 0.30 GB. The 8-bit estimate was 9.0 GB, so 9.0 - 0.57 + 0.30 = 8.7 GB.
// Tighter packing was checked and skipped: the only smaller Bonsai 2.5 27B files (PTQ1_0 5.99 GB,
// PQ2_0 7.25 GB) are PrismML formats that our llama.cpp (v1.1.1) doesn't have (its ggml types stop at
// TQ1_0, TQ2_0, Q1_0, Q2_0), and nobody publishes a TQ1_0 of the unmodified model. Q2_0 can't be
// repacked to TQ1_0 without loss either (TQ1_0 keeps one scale per 256 weights, Q2_0 one per 64).
const ULTRA_USES_GB: f32 = 8.7;

// Pinned to the Unsloth repo revision whose file facts we read (Hugging Face API, Dec 2026).
const TITAN_URL: &str = "https://huggingface.co/unsloth/Qwen3.8-27B-GGUF/resolve/4af51b3542f775b0a8e4b310bfb3f17e01c306c9/Qwen3.8-27B-UD-Q4_K_M.gguf";
// Estimate: 16.56 GB file + 8-bit conversation memory for 32K tokens (34.8 KB per token, see Ultra:
// 1.14 GB) + the DeltaNet state and working buffers (about 0.8 GB, as for Ultra) = 18.5 GB. That keeps it
// under 60% of a 32 GB computer (19.2 GB), the rule `recommended` uses.
const TITAN_USES_GB: f32 = 18.5;

// Uncompressed memory (see `full_gb`): parameters x 2 bytes + the compressed model's working
// memory (uses_gb minus its file size). Parameter counts from scripts/gguf_info.py, Dec 2026:
// BitNet 2,412,820,480 · Falcon3 10,305,653,760 · Bonsai 2.5 26,895,998,464 (Bonsai 2 9B: ~8.95B,
// from PrismML's model card; the 4-bit Gemma 4 12B it replaced had 11,907,350,576).
const FULL_LEGEND: f32 = 5.1; // 4.83 GB of weights + 0.31
const FULL_PLUS: f32 = 21.3; // 20.61 + 0.71
const FULL_PRO: f32 = 18.9; // 8.95B language-model parameters = 17.9 GB + (PRO_USES_GB - 2.56)
const FULL_ULTRA: f32 = 54.8; // 53.79 + (ULTRA_USES_GB - 7.67)
// Titan is the same Qwen3.8-27B as Ultra, so it uses Ultra's measured 26,895,998,464 parameters (Hugging
// Face's metadata for Unsloth's repo says 27,320,697,856; that would make it 54.6 GB of weights, 56.6 in all).
const FULL_TITAN: f32 = 55.7; // 53.79 + (TITAN_USES_GB - 16.56)

pub fn spec(id: &str) -> Option<&'static ModelSpec> {
    CATALOG.iter().find(|m| m.id == id)
}

/// Other catalog models that are the same file (Coder is Ultra's file): one download serves them all.
pub fn sharing(m: &ModelSpec) -> impl Iterator<Item = &'static ModelSpec> + '_ {
    CATALOG.iter().filter(move |o| o.id != m.id && o.file == m.file && o.url == m.url)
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

/// The strongest model that runs comfortably on this computer: it needs no more memory than the
/// computer has (`min_ram_gb`), uses at most 60% of it while running (`uses_gb`, leaving room for
/// the system and other apps), and, if it still has to be downloaded, fits on the drive with 2 GB to
/// spare. The catalog is ordered weakest to strongest. With unknown memory it plays safe. The Coder is
/// a specialist, never the general recommendation.
pub fn recommended(ram_gb: u64, free_bytes: u64, installed: impl Fn(&ModelSpec) -> bool) -> &'static str {
    CATALOG
        .iter()
        .filter(|m| !m.coder)
        .filter(|m| {
            let memory = ram_gb >= m.min_ram_gb && f64::from(m.uses_gb) <= ram_gb as f64 * 0.6;
            let disk = installed(m) || m.size + 2_000_000_000 <= free_bytes;
            memory && disk
        })
        .last()
        .map(|m| m.id)
        .unwrap_or("legend")
}

#[derive(Serialize)]
pub struct ModelInfo {
    id: &'static str,
    name: &'static str,
    base: &'static str,
    params: &'static str,
    detail: &'static str,
    size: u64,
    installed: bool,
    downloadable: bool,
    tools: bool,
    min_ram_gb: u64,
    uses_gb: f32,
    full_gb: f32,
    /// Bytes already downloaded of an unfinished download.
    partial: u64,
    /// "bitnet" or "gguf": which engine runs it (the page picks request settings by it).
    engine: &'static str,
    context: u32,
    /// Made for code (the Coder agent picks the model with id "coder").
    coder: bool,
    /// Ids of other models that are the same file (downloading or removing one does the other too).
    shares: Vec<&'static str>,
    /// "Faster answers" (speed.rs): its extra download and switch, if the model has one.
    faster: Option<serde_json::Value>,
}

/// Deletes retired model files (and their unfinished download pieces) from the models folder.
fn remove_retired<R: Runtime>(app: &AppHandle<R>) {
    let Ok(dir) = models_dir(app) else { return };
    let Ok(entries) = std::fs::read_dir(&dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if RETIRED_FILES.iter().any(|f| name.starts_with(f)) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

pub fn list<R: Runtime>(app: &AppHandle<R>) -> Vec<ModelInfo> {
    remove_retired(app);
    CATALOG
        .iter()
        .map(|m| ModelInfo {
            id: m.id,
            name: m.name,
            base: m.base,
            params: m.params,
            detail: m.detail,
            size: m.size,
            installed: installed(app, m),
            downloadable: m.url.is_some(),
            tools: m.tools,
            min_ram_gb: m.min_ram_gb,
            uses_gb: m.uses_gb,
            full_gb: m.full_gb,
            partial: model_path(app, m).map(|p| partial_bytes(&p, m.size)).unwrap_or(0),
            engine: match m.engine {
                Engine::Bitnet => "bitnet",
                Engine::Gguf => "gguf",
            },
            context: m.context,
            coder: m.coder,
            shares: sharing(m).map(|o| o.id).collect(),
            faster: crate::speed::info(app, m),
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

/// Downloads are split into 64 MB pieces fetched by 8 connections at once (HTTP Range requests, each
/// piece resumable; one plain connection if the server can't do ranges). Small pieces
/// mean one slow connection (Hugging Face sometimes slows a single stream) can't hold up
/// the end of the download, and a paused download resumes piece by piece.
const PIECE: u64 = 64 * 1024 * 1024;
const WORKERS: u64 = 8;

fn piece_count(size: u64) -> u64 {
    size.div_ceil(PIECE)
}

fn piece_path(dest: &std::path::Path, i: u64) -> PathBuf {
    dest.with_extension(format!("gguf.p{i}"))
}

/// Bytes already downloaded for a model (for showing "Resume").
pub fn partial_bytes(dest: &std::path::Path, size: u64) -> u64 {
    (0..piece_count(size)).map(|i| std::fs::metadata(piece_path(dest, i)).map(|m| m.len()).unwrap_or(0)).sum()
}

/// Removes unfinished download pieces (also the older .part files of v0.2 and v0.3).
pub fn remove_partial(dest: &std::path::Path, size: u64) {
    for i in 0..piece_count(size) {
        let _ = std::fs::remove_file(piece_path(dest, i));
    }
    let _ = std::fs::remove_file(dest.with_extension("gguf.part"));
    for i in 0..8 {
        let _ = std::fs::remove_file(dest.with_extension(format!("gguf.part{i}")));
    }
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
            .map_err(|e| io_msg(&e))?;
        let mut stream = res.bytes_stream();
        let mut broke = false;
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::Relaxed) {
                file.flush().await.ok();
                return Err("Download paused".into());
            }
            match chunk {
                Ok(chunk) => {
                    file.write_all(&chunk).await.map_err(|e| io_msg(&e))?;
                    have += chunk.len() as u64;
                    received.fetch_add(chunk.len() as u64, Ordering::Relaxed);
                }
                Err(_) => {
                    broke = true; // connection dropped: reconnect and continue from here
                    break;
                }
            }
        }
        file.flush().await.map_err(|e| io_msg(&e))?;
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

/// Does the server send parts of the file (HTTP 206 for a Range request)? Hugging Face does; a
/// connection error counts as yes, so the normal path (with its own retries) reports it.
async fn supports_ranges(client: &reqwest::Client, url: &str) -> bool {
    match client.get(url).header("Range", "bytes=0-0").send().await {
        Ok(r) => r.status() == reqwest::StatusCode::PARTIAL_CONTENT,
        Err(_) => true,
    }
}

/// One connection, start to end, for servers without Range support. The bytes go into the same
/// pieces as a ranged download, so joining and checking stay the same. Such a server can't resume,
/// so a paused or broken download starts again from the beginning.
async fn fetch_whole(
    client: reqwest::Client,
    url: &'static str,
    dest: &std::path::Path,
    size: u64,
    received: Arc<AtomicU64>,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    for i in 0..piece_count(size) {
        let _ = tokio::fs::remove_file(piece_path(dest, i)).await;
    }
    received.store(0, Ordering::Relaxed);
    let res = client.get(url).send().await.map_err(|e| format!("Could not connect: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Download failed (HTTP {})", res.status()));
    }
    let mut stream = res.bytes_stream();
    let (mut piece, mut file, mut offset) = (u64::MAX, None::<tokio::fs::File>, 0u64);
    while let Some(chunk) = stream.next().await {
        if cancel.load(Ordering::Relaxed) {
            return Err("Download paused".into());
        }
        let chunk = chunk.map_err(|_| "The connection dropped. Press Resume to start again.".to_string())?;
        let mut rest = &chunk[..];
        while !rest.is_empty() {
            if offset >= size {
                return Err("The download was damaged. Please download it again.".into());
            }
            let i = offset / PIECE;
            if i != piece {
                if let Some(mut f) = file.take() {
                    f.flush().await.map_err(|e| io_msg(&e))?;
                }
                file = Some(tokio::fs::File::create(piece_path(dest, i)).await.map_err(|e| io_msg(&e))?);
                piece = i;
            }
            let room = ((i + 1) * PIECE).min(size) - offset;
            let n = (room as usize).min(rest.len());
            file.as_mut().unwrap().write_all(&rest[..n]).await.map_err(|e| io_msg(&e))?;
            offset += n as u64;
            received.fetch_add(n as u64, Ordering::Relaxed);
            rest = &rest[n..];
        }
    }
    if let Some(mut f) = file {
        f.flush().await.map_err(|e| io_msg(&e))?;
    }
    if offset != size {
        return Err("The download stopped early. Press Resume to start again.".into());
    }
    Ok(())
}

/// Room kept free on the drive besides the download itself.
const SPARE: u64 = 200 * 1024 * 1024;

/// Free space on the drive that holds `dir` (None if it can't be told).
pub fn free_space(dir: &std::path::Path) -> Option<u64> {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    disks
        .list()
        .iter()
        .filter(|d| dir.starts_with(d.mount_point()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .map(|d| d.available_space())
        .filter(|&free| free > 0) // 0 usually means the system didn't say: don't block on it
}

fn not_enough_space(more: u64) -> String {
    let gb = (more as f64 / 1e9 * 10.0).ceil() / 10.0;
    format!("There isn't enough free space on this drive: about {gb:.1} GB more is needed. Free up some space, then press Download to continue.")
}

/// True for "the disk is full" on every system.
fn disk_full(e: &std::io::Error) -> bool {
    if e.kind() == std::io::ErrorKind::StorageFull {
        return true;
    }
    // ENOSPC on Linux and macOS; ERROR_DISK_FULL and ERROR_HANDLE_DISK_FULL on Windows.
    matches!(e.raw_os_error(), Some(28) if cfg!(unix)) || matches!(e.raw_os_error(), Some(112) | Some(39) if cfg!(windows))
}

/// A file error in plain words (a full disk is the one people can fix themselves).
pub fn io_msg(e: &std::io::Error) -> String {
    if disk_full(e) {
        "Your disk is full. Free up some space, then press Download to continue.".into()
    } else if e.kind() == std::io::ErrorKind::PermissionDenied {
        format!("New Horizon isn't allowed to write to its models folder ({e}).")
    } else {
        e.to_string()
    }
}

/// Appends every piece to `joined`, deleting each piece once it is in; returns the SHA-256 (hex).
async fn join_pieces(dest: &std::path::Path, joined: &std::path::Path, pieces: u64) -> Result<String, String> {
    let mut out = tokio::fs::File::create(joined).await.map_err(|e| io_msg(&e))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    for i in 0..pieces {
        let p = piece_path(dest, i);
        let Ok(mut f) = tokio::fs::File::open(&p).await else {
            return Err("A piece of the download is missing. Press Download to continue.".into());
        };
        loop {
            let n = f.read(&mut buf).await.map_err(|e| io_msg(&e))?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
            out.write_all(&buf[..n]).await.map_err(|e| io_msg(&e))?;
        }
        drop(f);
        let _ = tokio::fs::remove_file(&p).await;
    }
    out.flush().await.map_err(|e| io_msg(&e))?;
    Ok(hex::encode(h.finalize()))
}

/// Download a model over several connections at once, with resume, then join the
/// pieces while checking the SHA-256.
pub async fn download<R: Runtime>(app: AppHandle<R>, id: String, cancel: Arc<AtomicBool>) -> Result<(), String> {
    let m = spec(&id).ok_or("Unknown model")?;
    let url = m.url.ok_or("This model is already part of the app")?;
    let dest = models_dir(&app)?.join(m.file);
    // Already here (Coder and Ultra are one file): nothing to fetch.
    if tokio::fs::metadata(&dest).await.map(|f| f.len() == m.size).unwrap_or(false) {
        let _ = app.emit("download-progress", Progress { id: id.clone(), received: m.size, total: m.size, stage: "done", message: None });
        return Ok(());
    }
    let joined = fetch_checked(&app, &id, url, &dest, m.size, m.sha256, cancel).await?;
    let emit = |received: u64, stage: &'static str, message: Option<String>| {
        let _ = app.emit("download-progress", Progress { id: id.clone(), received, total: m.size, stage, message });
    };
    // Apple Silicon: rearrange the weights for the Mac engine (see armpack.rs) before the file
    // gets its final name, so a half-done rearrangement is never used.
    if crate::armpack::needed(m) {
        let j = joined.clone();
        let res = tauri::async_runtime::spawn_blocking(move || crate::armpack::repack_file(&j)).await.map_err(|e| e.to_string());
        if let Err(e) = res.and_then(|r| r) {
            let _ = tokio::fs::remove_file(&joined).await;
            emit(0, "error", Some(e.clone()));
            return Err(e);
        }
    }
    tokio::fs::rename(&joined, &dest).await.map_err(|e| io_msg(&e))?;
    if crate::armpack::needed(m) {
        let _ = tokio::fs::write(crate::armpack::marker(&dest), b"arm64 I2_S layout\n").await;
    }
    emit(m.size, "done", None);
    Ok(())
}

/// Downloads `url` in pieces (8 connections, resume), joins them while checking the SHA-256 and
/// returns the joined file (`<dest>.joining`), which the caller moves to `dest`. Progress goes out
/// as "download-progress" events under `event_id`.
pub async fn fetch_checked<R: Runtime>(
    app: &AppHandle<R>,
    event_id: &str,
    url: &'static str,
    dest: &std::path::Path,
    size: u64,
    sha256: &str,
    cancel: Arc<AtomicBool>,
) -> Result<PathBuf, String> {
    let dest = dest.to_path_buf();
    // Pieces from older versions used a different layout: start those over.
    let _ = tokio::fs::remove_file(dest.with_extension("gguf.part")).await;
    for i in 0..8 {
        let _ = tokio::fs::remove_file(dest.with_extension(format!("gguf.part{i}"))).await;
    }
    let id = event_id.to_string();
    let emit = |received: u64, stage: &'static str, message: Option<String>| {
        let _ = app.emit("download-progress", Progress { id: id.clone(), received, total: size, stage, message });
    };

    // A join cut off earlier (the app closed, the disk filled) leaves a half file: it only takes space.
    let _ = tokio::fs::remove_file(dest.with_extension("gguf.joining")).await;
    let have = partial_bytes(&dest, size);
    // Enough free space for the rest of the download, plus a piece while joining and a little to spare.
    if let Some(free) = dest.parent().and_then(free_space) {
        let need = size.saturating_sub(have) + PIECE + SPARE;
        if free < need {
            let msg = not_enough_space(need - free);
            emit(have, "error", Some(msg.clone()));
            return Err(msg);
        }
    }
    let received = Arc::new(AtomicU64::new(have));
    let client = reqwest::Client::builder()
        .user_agent(concat!("LegendAI/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let pieces = piece_count(size);
    // Servers that can't send parts of a file (no HTTP Range support) get one plain connection instead.
    let ranges = supports_ranges(&client, url).await;
    let next = Arc::new(AtomicU64::new(0));
    let mut tasks = Vec::new();
    if !ranges {
        let (client, dest, received, cancel) = (client.clone(), dest.clone(), received.clone(), cancel.clone());
        tasks.push(tokio::spawn(async move { fetch_whole(client, url, &dest, size, received, cancel).await }));
    }
    let workers = if ranges { WORKERS.min(pieces) } else { 0 };
    for _ in 0..workers {
        let (client, dest, received, cancel, next) = (client.clone(), dest.clone(), received.clone(), cancel.clone(), next.clone());
        tasks.push(tokio::spawn(async move {
            loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                if i >= pieces || cancel.load(Ordering::Relaxed) {
                    return Ok::<(), String>(());
                }
                let start = i * PIECE;
                let end = ((i + 1) * PIECE).min(size) - 1;
                fetch_segment(client.clone(), url, piece_path(&dest, i), start, end, received.clone(), cancel.clone()).await?;
            }
        }));
    }
    // Report progress twice a second while the pieces download.
    let done = Arc::new(AtomicBool::new(false));
    {
        let (app, id, received, done) = (app.clone(), id.clone(), received.clone(), done.clone());
        tokio::spawn(async move {
            while !done.load(Ordering::Relaxed) {
                let _ = app.emit(
                    "download-progress",
                    Progress { id: id.clone(), received: received.load(Ordering::Relaxed), total: size, stage: "downloading", message: None },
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

    // Join the pieces into the final file, hashing as we go. Each piece is deleted as soon as it is
    // in, so joining needs only one piece of extra space, not a second copy of the whole model. If
    // joining fails, the half-joined file goes and the pieces already deleted download again next time.
    emit(size, "checking", None);
    let joined = dest.with_extension("gguf.joining");
    let h = match join_pieces(&dest, &joined, pieces).await {
        Ok(h) => h,
        Err(e) => {
            let _ = tokio::fs::remove_file(&joined).await;
            emit(partial_bytes(&dest, size), "error", Some(e.clone()));
            return Err(e);
        }
    };
    if h != sha256 {
        let _ = tokio::fs::remove_file(&joined).await;
        let msg = "The download was damaged. Please download it again.".to_string();
        emit(0, "error", Some(msg.clone()));
        return Err(msg);
    }
    Ok(joined)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_disk_is_said_plainly() {
        let e = std::io::Error::from(std::io::ErrorKind::StorageFull);
        assert!(io_msg(&e).starts_with("Your disk is full"));
        #[cfg(unix)]
        assert!(io_msg(&std::io::Error::from_raw_os_error(28)).starts_with("Your disk is full"));
        assert_eq!(io_msg(&std::io::Error::other("odd")), "odd");
        assert!(not_enough_space(1_234_000_000).contains("about 1.3 GB more"));
    }

    #[test]
    fn joining_deletes_each_piece_and_hashes() {
        let dir = std::env::temp_dir().join(format!("nh-join-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dest = dir.join("m.gguf");
        std::fs::write(piece_path(&dest, 0), b"abc").unwrap();
        std::fs::write(piece_path(&dest, 1), b"def").unwrap();
        let joined = dest.with_extension("gguf.joining");
        let h = tauri::async_runtime::block_on(join_pieces(&dest, &joined, 2)).unwrap();
        assert_eq!(std::fs::read(&joined).unwrap(), b"abcdef");
        assert_eq!(h, hex::encode(Sha256::digest(b"abcdef")));
        assert!(!piece_path(&dest, 0).exists() && !piece_path(&dest, 1).exists(), "pieces deleted once joined");
        // A missing piece: a plain message, and the caller removes the half file.
        std::fs::write(piece_path(&dest, 0), b"abc").unwrap();
        let err = tauri::async_runtime::block_on(join_pieces(&dest, &joined, 2)).unwrap_err();
        assert!(err.contains("missing"), "{err}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn recommends_the_strongest_model_that_fits() {
        let none = |_: &ModelSpec| false;
        let all = |_: &ModelSpec| true;
        let big_disk = 500_000_000_000;
        assert_eq!(recommended(0, big_disk, none), "legend"); // memory unknown
        assert_eq!(recommended(4, big_disk, none), "legend");
        assert_eq!(recommended(6, big_disk, none), "legend");
        assert_eq!(recommended(8, big_disk, none), "pro");
        assert_eq!(recommended(12, big_disk, none), "pro");
        assert_eq!(recommended(16, big_disk, none), "ultra");
        assert_eq!(recommended(24, big_disk, none), "ultra");
        assert_eq!(recommended(32, big_disk, none), "titan");
        assert_eq!(recommended(64, big_disk, none), "titan");
        // Not enough free space for Titan (16.6 GB): Ultra.
        assert_eq!(recommended(32, 12_000_000_000, none), "ultra");
        // Not enough free space for Ultra: the next one that fits.
        assert_eq!(recommended(16, 5_000_000_000, none), "pro");
        assert_eq!(recommended(16, 1_000_000_000, none), "legend");
        // Already downloaded models need no space.
        assert_eq!(recommended(16, 0, all), "ultra");
        assert_eq!(recommended(32, 0, all), "titan");
    }

    #[test]
    fn catalog_is_honest_and_pinned() {
        for m in CATALOG {
            assert!(!m.base.is_empty() && !m.params.is_empty(), "{} needs base and params", m.id);
            assert!(m.full_gb > m.uses_gb, "{}: uncompressed must be bigger", m.id);
            assert!(m.uses_gb > m.size as f32 / 1e9, "{}: memory includes the file", m.id);
            assert_eq!(m.sha256.len(), 64);
            if let Some(url) = m.url {
                // Pinned to a repo revision (40 hex), never a moving branch.
                let pinned = url.split("/resolve/").nth(1).and_then(|r| r.split('/').next()).is_some_and(|r| r.len() == 40);
                assert!(pinned, "{} is not pinned", m.id);
            }
            if let Some(d) = m.draft {
                assert!(matches!(m.engine, Engine::Gguf));
                assert!(d.kind == "draft-simple" || d.kind == "draft-mtp");
                assert_eq!(d.sha256.len(), 64);
                assert!(d.url.split("/resolve/").nth(1).unwrap().split('/').next().unwrap().len() == 40);
            }
            assert!(!(m.kv4 && matches!(m.engine, Engine::Bitnet)));
        }
        let ids: Vec<_> = CATALOG.iter().map(|m| m.id).collect();
        assert_eq!(ids, ["legend", "plus", "pro", "ultra", "titan", "coder"]);
    }

    #[test]
    fn coder_is_ultras_file() {
        let coder = spec("coder").unwrap();
        assert!(coder.coder && coder.tools);
        assert_eq!(sharing(coder).map(|m| m.id).collect::<Vec<_>>(), ["ultra"]);
        assert_eq!(sharing(spec("ultra").unwrap()).map(|m| m.id).collect::<Vec<_>>(), ["coder"]);
        assert_eq!(sharing(spec("pro").unwrap()).count(), 0);
        assert!(CATALOG.iter().filter(|m| m.coder).count() == 1);
    }

    /// A server that ignores Range and always sends the whole file: the download falls back to one
    /// connection and still checks the SHA-256.
    #[test]
    fn downloads_from_a_server_without_ranges() {
        use std::io::{Read, Write};
        let body: Vec<u8> = (0..3_000_000u32).map(|i| (i % 251) as u8).collect();
        let sha = hex::encode(Sha256::digest(&body));
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let served = body.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().take(4) {
                let Ok(mut s) = stream else { continue };
                let mut buf = [0u8; 4096];
                let _ = s.read(&mut buf);
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", served.len());
                let _ = s.write_all(head.as_bytes());
                let _ = s.write_all(&served);
            }
        });
        let url: &'static str = Box::leak(format!("http://127.0.0.1:{port}/file.gguf").into_boxed_str());
        let app = tauri::test::mock_app();
        let handle = app.handle().clone();
        let dir = std::env::temp_dir().join(format!("nh-norange-{port}"));
        std::fs::create_dir_all(&dir).unwrap();
        let dest = dir.join("file.gguf");
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let joined = rt
            .block_on(fetch_checked(&handle, "t", url, &dest, body.len() as u64, &sha, Arc::new(AtomicBool::new(false))))
            .unwrap();
        assert_eq!(std::fs::read(&joined).unwrap(), body);
        assert_eq!(partial_bytes(&dest, body.len() as u64), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Real download of New Horizon Plus (4 GB). Runs only when LEGEND_DOWNLOAD_TEST is set.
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
            let partial = partial_bytes(&dest, spec(&id).unwrap().size);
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
