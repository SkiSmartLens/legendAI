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
    /// A second file the model can't run without, downloaded and removed with it (Qwen 4's per-layer
    /// token table, published as part 2 of a two-part GGUF). Named `<prefix>-00002-of-00002.gguf` beside
    /// `file` (`<prefix>-00001-of-00002.gguf`), so llama.cpp finds it by itself when it loads part 1.
    pub shard: Option<&'static Shard>,
    /// An extra the user picks on purpose: never suggested (`recommended`), left out of "Download all",
    /// and only the size that fits this computer's memory is listed (`list`).
    pub optional: bool,
}

/// Part 2 of a two-part model (see `ModelSpec::shard`).
pub struct Shard {
    pub file: &'static str,
    pub url: &'static str,
    pub size: u64,
    pub sha256: &'static str,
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
    // Smaller models (0.5.7): PrismML's ternary Qwen3.5 2B and 4B, Apache 2.0, the same family as Pro and
    // run the same way (Q2_0 on stock llama.cpp b11556+, thinking by default). Picked from PrismML's
    // published scores, not test runs (Oct 2026 announcement): the 2B has MMLU-Redux 67.6, GSM8K 80.7,
    // IFEval 85.8, HumanEval+ 50.0; the 4B 82.0, 94.5, 88.9, 85.4. Microsoft's card for the starter
    // (BitNet b1.58 2B4T) lists MMLU 53.2, GSM8K 58.4, IFEval 53.5, HumanEval+ 38.4. Both read pictures
    // with their own 0.36 GB projector (vision.rs). `recommended` skips them, so the app's suggestions
    // stay as they were: the starter is still quicker on an old processor.
    ModelSpec {
        id: "mini",
        name: "New Horizon Mini",
        base: "Ternary Bonsai 2 (Qwen3.5)",
        params: "2B",
        detail: "1.58-bit ternary · smallest download, thinks before answering, works with files, tools and pictures",
        engine: Engine::Gguf,
        // Not the Faster-answers file's name, though it is the same bytes (DRAFT_BONSAI_2B): turning
        // Faster answers off deletes that file, and deleting Mini mustn't take Ultra's helper with it.
        file: "ternary-bonsai-2-2b-mini-q2_0.gguf",
        url: Some(MINI_URL),
        size: 546_689_504,
        sha256: "c2893fa6f951daee8b7263d5f49b455e57989ef56417a22125b03566dc560650",
        context: 16384,
        tools: true,
        min_ram_gb: 4,
        uses_gb: MINI_USES_GB,
        full_gb: FULL_MINI,
        coder: false,
        kv4: false,
        draft: None,
        shard: None,
        optional: false,
    },
    ModelSpec {
        id: "legend",
        name: "New Horizon",
        base: "Microsoft BitNet b1.58",
        params: "2.4B",
        detail: "1.58-bit · fast and light",
        engine: Engine::Bitnet,
        file: "ggml-model-i2_s.gguf",
        // Downloaded on first start since 0.5.7 (it made every installer and every update about 1 GB).
        // Revision a1f2f1c7 of Microsoft's repo; size and SHA-256 from Hugging Face's file listing,
        // Dec 11 2026, the same file 0.5.6 and older shipped inside the installer.
        url: Some("https://huggingface.co/microsoft/bitnet-b1.58-2B-4T-gguf/resolve/a1f2f1c765812aa8af3f6eda4a313707064bba15/ggml-model-i2_s.gguf"),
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
        shard: None,
        optional: false,
    },
    ModelSpec {
        id: "lite",
        name: "New Horizon Lite",
        base: "Ternary Bonsai 2 (Qwen3.5)",
        params: "4B",
        detail: "1.58-bit ternary · small and smart, thinks before answering, works with files, tools and pictures",
        engine: Engine::Gguf,
        file: "ternary-bonsai-2-4b-q2_0.gguf",
        url: Some(LITE_URL),
        size: 1_212_103_520,
        sha256: "64a5183b44921bdb5ac4a6f5f92007821d6ebe5c66997d3c147fd214ab9433d4",
        context: 16384,
        tools: true,
        min_ram_gb: 4,
        uses_gb: LITE_USES_GB,
        full_gb: FULL_LITE,
        coder: false,
        kv4: false,
        draft: None,
        shard: None,
        optional: false,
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
        shard: None,
        optional: false,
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
        shard: None,
        optional: false,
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
        shard: None,
        optional: false,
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
        shard: None,
        optional: false,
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
        shard: None,
        optional: false,
    },
    // Qwen4-35B-A3B (Qwen, Apache 2.0, Dec 4 2026), in Unsloth's dynamic quants: an optional extra
    // (`optional`), three sizes of one model, and the picker lists only the one that fits this
    // computer's memory (Unsloth's guide: about 2-bit for 16 GB, 3-bit for 24 GB, 4-bit for 32 GB and up).
    // A mixture of experts: 35B parameters, about 3B used for each word, so it answers faster than its
    // size suggests, but on 16 GB it barely fits and runs slowly. Our engine (llama.cpp v1.1.1 = b12977)
    // already runs it: Qwen 4 support came in b12969 (arch "qwen4exp"). Unsloth's own scores (average of
    // GSM8K, MATH-500, CRUXEval-O and MMLU-Pro, BF16 95.3%): UD-IQ2_XXS 93.6%, UD-IQ3_XXS 94.8%,
    // UD-IQ4_XS 95.2% (UD-Q4_K_XL, 4.2 GB bigger, scores 95.0%). Each comes as two files: the model and
    // its per-layer token table (the same 11.5 GB part 2 for every size), see `shard`. The picture reader
    // (mmproj) isn't offered. Pinned to revision 3260a77d; sizes and SHA-256 from Hugging Face's LFS listing.
    // Qwen 4 at 1 bit (Unsloth's UD-IQ1_M, 0.7.0): the smallest size that still holds up. Unsloth's own
    // scores (same four tests as below) put it at 93.4%, against 93.6% for the 2-bit file and 89.6% for
    // UD-IQ1_S, for about 1 GB less memory. The pick for 16 GB computers; the 2-bit size moved to 20 GB.
    ModelSpec {
        id: "qwen4-iq1",
        name: "New Horizon Qwen 4 (1-bit)",
        base: "Qwen4",
        params: "35B-A3B",
        detail: "1-bit · optional extra, Qwen's newest model at its smallest, thinks before answering, works with files and tools · slow on 16 GB computers. On a Mac, running sudo sysctl iogpu.wired_limit_mb=13312 in Terminal lets it use more memory (until the Mac restarts)",
        engine: Engine::Gguf,
        file: "qwen4-35b-a3b-ud-iq1_m-00001-of-00002.gguf",
        url: Some(QWEN4_IQ1_URL),
        size: 10_825_818_208,
        sha256: "0853d8fb30bf39283ae641ace1a882db3525618c7a3e08c0dd56c9d4655810fe",
        context: 8192,
        tools: true,
        min_ram_gb: 16,
        uses_gb: 11.9,
        full_gb: FULL_QWEN4_8K,
        coder: false,
        kv4: false,
        draft: None,
        shard: Some(&QWEN4_IQ1_PART2),
        optional: true,
    },
    ModelSpec {
        id: "qwen4",
        name: "New Horizon Qwen 4 (2-bit)",
        base: "Qwen4",
        params: "35B-A3B",
        detail: "2-bit · optional extra, Qwen's newest model, for computers with 20 GB, thinks before answering, works with files and tools",
        engine: Engine::Gguf,
        file: "qwen4-35b-a3b-ud-iq2_xxs-00001-of-00002.gguf",
        url: Some(QWEN4_IQ2_URL),
        size: 11_876_524_128,
        sha256: "a3279790ac5ed52479275f9d7877f473f98261620541184d51a46d4414e2cc3b",
        // A shorter window on 16 GB: every token of window takes memory the model needs.
        context: 8192,
        tools: true,
        min_ram_gb: 20,
        uses_gb: 13.0,
        full_gb: FULL_QWEN4_8K,
        coder: false,
        kv4: false,
        draft: None,
        shard: Some(&QWEN4_IQ2_PART2),
        optional: true,
    },
    ModelSpec {
        id: "qwen4-iq3",
        name: "New Horizon Qwen 4 (3-bit)",
        base: "Qwen4",
        params: "35B-A3B",
        detail: "3-bit · optional extra, Qwen's newest model, for computers with 24 GB, thinks before answering, works with files and tools",
        engine: Engine::Gguf,
        file: "qwen4-35b-a3b-ud-iq3_xxs-00001-of-00002.gguf",
        url: Some(QWEN4_IQ3_URL),
        size: 17_214_963_808,
        sha256: "baf836c679dd4613b4a91948a70e9aa7ca7ce4f5195083f9e46b60b6c0cd9f30",
        context: 16384,
        tools: true,
        min_ram_gb: 24,
        uses_gb: 18.4,
        full_gb: FULL_QWEN4_16K,
        coder: false,
        kv4: false,
        draft: None,
        shard: Some(&QWEN4_IQ3_PART2),
        optional: true,
    },
    ModelSpec {
        id: "qwen4-iq4",
        name: "New Horizon Qwen 4 (4-bit)",
        base: "Qwen4",
        params: "35B-A3B",
        detail: "4-bit · optional extra, Qwen's newest model, for computers with 32 GB or more, thinks before answering, works with files and tools",
        engine: Engine::Gguf,
        file: "qwen4-35b-a3b-ud-iq4_xs-00001-of-00002.gguf",
        url: Some(QWEN4_IQ4_URL),
        size: 20_516_282_464,
        sha256: "9ac1d6d207656af457571f7acd06896f0af1a71c40cd14ea1c99d2c1d2bd1832",
        context: 32768,
        tools: true,
        min_ram_gb: 32,
        uses_gb: 21.9,
        full_gb: FULL_QWEN4_32K,
        coder: false,
        kv4: false,
        draft: None,
        shard: Some(&QWEN4_IQ4_PART2),
        optional: true,
    },
    // Qwen 4 Uncensored (0.7.0): synthetic0x's Qwen4-35B-A3B-Heretic (Apache 2.0), Qwen 4 with its refusals
    // taken out by Heretic's abliteration (KL divergence 0.0408 from the original model, 92.4% the same
    // first choice of word), plus the publisher's V2 adapter (`lora`), which in their test of 288 prompts
    // took refusals from 43.8% to 0% (at a cost the publisher states: GPQA-Diamond 4 points lower and more
    // unfinished thinking). One file holds the model and its token table. The size is IQ2_M, the most
    // compressed one whose published quality holds up (publisher's table against the uncompressed model:
    // IQ1_M KLD 1.28, 55.8% same top word; IQ2_XXS 0.75, 66.4%; IQ2_M 0.40, 74.3%; IQ3_M 0.18, 83.0%).
    // Its own family (`base`), so it is listed beside the normal Qwen 4 on every computer.
    // Pinned to revision 92d5a6c6; size and SHA-256 from Hugging Face's LFS listing (Dec 12 2026).
    ModelSpec {
        id: "qwen4-heretic",
        name: "New Horizon Qwen 4 Uncensored (2-bit)",
        base: "Qwen4 Heretic",
        params: "35B-A3B",
        detail: "2-bit · optional extra, Qwen 4 with its refusals removed (Heretic), answers what the normal model turns down, thinks before answering, works with files and tools · slow on 16 GB computers",
        engine: Engine::Gguf,
        file: "qwen4-35b-a3b-heretic-iq2_m.gguf",
        url: Some("https://huggingface.co/synthetic0x/Qwen4-35B-A3B-Heretic-GGUF/resolve/92d5a6c6dd014ae2b13dfb5a29a1e192dcf483f5/Qwen4-35B-A3B-Heretic-IQ2_M.gguf"),
        size: 24_055_844_576,
        sha256: "5e1c617864bac1d6fd6c7c605bc0b29fe6739bdf45875a719353ca7bf46e9528",
        context: 8192,
        tools: true,
        min_ram_gb: 16,
        // 12.54 GB without its token table (24.06 - 11.52, which stays on the drive as for Qwen 4's part 2)
        // + 0.09 + 0.75 + 0.25 (see the Qwen 4 estimates below).
        uses_gb: 13.6,
        full_gb: FULL_QWEN4_8K,
        coder: false,
        kv4: false,
        draft: None,
        shard: None,
        optional: true,
    },
];

// Pinned to the repo revisions whose file facts we read (Hugging Face API, Dec 11 2026): sizes and
// SHA-256 from the LFS listing, checked against a download.
const MINI_URL: &str = "https://huggingface.co/prism-ml/Ternary-Bonsai-2-2B-gguf/resolve/a6032a5089ac27e96be3a80c7b42d1ad0bd89887/Ternary-Bonsai-2-2B-Q2_0.gguf";
const LITE_URL: &str = "https://huggingface.co/prism-ml/Ternary-Bonsai-2-4B-gguf/resolve/50ebba61be85e5be07e8083db468ace0fc1bac43/Ternary-Bonsai-2-4B-Q2_0.gguf";
// Estimates, worked out like Pro's (never measured: no model runs). Conversation memory: only every 4th
// layer keeps one (full_attention_interval 4). Mini: 6 of 24 layers x 2 KV heads of 256 x 2 (K and V) =
// 6,144 numbers a token, 6.5 KB at 8 bits = 0.11 GB for 16K tokens. Lite: 8 of 32 x 4 x 256 x 2 = 16,384,
// 17.4 KB = 0.29 GB, as for Pro. Plus about 0.7 GB of working buffers (mostly the 248K-word output layer,
// the same for every Qwen3.5 size; Pro's estimate has 0.75 GB).
const MINI_USES_GB: f32 = 1.4; // 0.55 + 0.11 + 0.7
const LITE_USES_GB: f32 = 2.3; // 1.21 + 0.29 + 0.75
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
// Ternary Bonsai 2 2B and 4B: 1,881,825,088 and 4,205,751,296 language-model parameters (gguf_info.py,
// Dec 11 2026; the vision tower is a separate file, as for Pro).
const FULL_MINI: f32 = 4.6; // 3.76 + (MINI_USES_GB - 0.55)
const FULL_LITE: f32 = 9.5; // 8.41 + (LITE_USES_GB - 1.21)
const FULL_PLUS: f32 = 21.3; // 20.61 + 0.71
const FULL_PRO: f32 = 18.9; // 8.95B language-model parameters = 17.9 GB + (PRO_USES_GB - 2.56)
const FULL_ULTRA: f32 = 54.8; // 53.79 + (ULTRA_USES_GB - 7.67)
// Titan is the same Qwen3.8-27B as Ultra, so it uses Ultra's measured 26,895,998,464 parameters (Hugging
// Face's metadata for Unsloth's repo says 27,320,697,856; that would make it 54.6 GB of weights, 56.6 in all).
const FULL_TITAN: f32 = 55.7; // 53.79 + (TITAN_USES_GB - 16.56)

// Qwen 4 (see its catalog entries). Pinned to Unsloth's repo revision 3260a77d (Hugging Face API, Dec 12 2026).
const QWEN4_IQ1_URL: &str = "https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ1_M/Qwen4-35B-A3B-UD-IQ1_M-00001-of-00002.gguf";
const QWEN4_IQ2_URL: &str = "https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ2_XXS/Qwen4-35B-A3B-UD-IQ2_XXS-00001-of-00002.gguf";
const QWEN4_IQ3_URL: &str = "https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ3_XXS/Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf";
const QWEN4_IQ4_URL: &str = "https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ4_XS/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf";
// Part 2 is the same bytes for every size, but each size keeps its own copy: llama.cpp finds part 2 by
// part 1's name. Only one size is listed on a computer, so two copies are rare.
const QWEN4_PART2_SIZE: u64 = 11_520_258_240;
const QWEN4_PART2_SHA256: &str = "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4";
pub const QWEN4_IQ1_PART2: Shard = Shard {
    file: "qwen4-35b-a3b-ud-iq1_m-00002-of-00002.gguf",
    url: "https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ1_M/Qwen4-35B-A3B-UD-IQ1_M-00002-of-00002.gguf",
    size: QWEN4_PART2_SIZE,
    sha256: QWEN4_PART2_SHA256,
};
pub const QWEN4_IQ2_PART2: Shard = Shard {
    file: "qwen4-35b-a3b-ud-iq2_xxs-00002-of-00002.gguf",
    url: "https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ2_XXS/Qwen4-35B-A3B-UD-IQ2_XXS-00002-of-00002.gguf",
    size: QWEN4_PART2_SIZE,
    sha256: QWEN4_PART2_SHA256,
};
pub const QWEN4_IQ3_PART2: Shard = Shard {
    file: "qwen4-35b-a3b-ud-iq3_xxs-00002-of-00002.gguf",
    url: "https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ3_XXS/Qwen4-35B-A3B-UD-IQ3_XXS-00002-of-00002.gguf",
    size: QWEN4_PART2_SIZE,
    sha256: QWEN4_PART2_SHA256,
};
pub const QWEN4_IQ4_PART2: Shard = Shard {
    file: "qwen4-35b-a3b-ud-iq4_xs-00002-of-00002.gguf",
    url: "https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ4_XS/Qwen4-35B-A3B-UD-IQ4_XS-00002-of-00002.gguf",
    size: QWEN4_PART2_SIZE,
    sha256: QWEN4_PART2_SHA256,
};
// Estimates, never measured (no model runs). Conversation memory: 10 of 40 layers keep one (full attention
// every 4th layer), 2 KV heads of 256: 10 x 2 x 256 x 2 (K and V) = 10,240 numbers a token, 10.9 KB at
// 8 bits: 0.09 GB for 8K tokens, 0.18 for 16K, 0.36 for 32K. Plus about 0.75 GB of working buffers (the
// 248K-word output layer, as for the other Qwen models) and about 0.25 GB of the part-2 token table read
// while it runs (the rest of its 11.5 GB stays on the drive: llama.cpp reads only the rows it needs).
// 1-bit: 10.83 + 0.09 + 0.75 + 0.25 = 11.9; 2-bit: 11.88 + 0.09 + 0.75 + 0.25 = 13.0; 3-bit: 17.21 + 0.18 + 1.0 = 18.4; 4-bit: 20.52 + 0.36 + 1.0 = 21.9.
// Uncompressed: the BF16 model's own two parts are 71.85 GB (Unsloth's listing; its 41 GB token table
// stays on the drive either way, so it is left out on both sides), plus the same working memory.
const FULL_QWEN4_8K: f32 = 73.0; // 71.85 + 1.1
const FULL_QWEN4_16K: f32 = 73.0; // 71.85 + 1.2
const FULL_QWEN4_32K: f32 = 73.2; // 71.85 + 1.4

/// The Heretic publisher's V2 adapter for Qwen 4 Uncensored: a 1.3 MB LoRA (rank 3, the dense layers 8 to
/// 33 only) that llama.cpp applies on top of the model (`--lora-scaled FILE:1.5`, b12977 and later, the
/// publisher's setting). Downloaded with the model; if the engine can't load it, lib.rs starts the model
/// without it for the session (lora.rs).
pub const HERETIC_V2: Shard = Shard {
    file: "qwen4-35b-a3b-heretic-v2-denseonly.gguf",
    url: "https://huggingface.co/synthetic0x/Qwen4-35B-A3B-Heretic-GGUF/resolve/92d5a6c6dd014ae2b13dfb5a29a1e192dcf483f5/Qwen4-35B-A3B-Heretic-V2-DenseOnly.gguf",
    size: 1_365_504,
    sha256: "1a01640621256ccdf70ebb61504297cf82ec92dd902909888fb40f0efad7fa09",
};
pub const LORA_SCALE: &str = "1.5";

/// A model's adapter (LoRA), if it has one.
pub fn lora(m: &ModelSpec) -> Option<&'static Shard> {
    (m.id == "qwen4-heretic").then_some(&HERETIC_V2)
}

/// Bytes of a model's file that stay on the drive while it runs: the per-layer token table that
/// Heretic's single file holds (Q4_0, as in Unsloth's part 2). Two-part models keep it in part 2.
pub fn table_in_file(m: &ModelSpec) -> u64 {
    if m.base == "Qwen4 Heretic" { QWEN4_PART2_SIZE } else { 0 }
}

pub fn lora_path<R: Runtime>(app: &AppHandle<R>, m: &ModelSpec) -> Option<PathBuf> {
    let l = lora(m)?;
    models_dir(app).ok().map(|d| d.join(l.file))
}

/// Models the person added from Hugging Face (hfimport.rs), after the catalog. Their ids start "hf-".
static CUSTOM: std::sync::RwLock<Vec<&'static ModelSpec>> = std::sync::RwLock::new(Vec::new());

/// Every model: the catalog, then the ones added from Hugging Face.
pub fn all() -> Vec<&'static ModelSpec> {
    let mut v: Vec<&'static ModelSpec> = CATALOG.iter().collect();
    v.extend(CUSTOM.read().unwrap_or_else(|e| e.into_inner()).iter().copied());
    v
}

/// Adds (or replaces) a model from Hugging Face. Its strings live as long as the app (a few bytes each).
pub fn add_custom(m: ModelSpec) -> &'static ModelSpec {
    let m: &'static ModelSpec = Box::leak(Box::new(m));
    let mut c = CUSTOM.write().unwrap_or_else(|e| e.into_inner());
    c.retain(|o| o.id != m.id);
    c.push(m);
    m
}

pub fn remove_custom(id: &str) {
    CUSTOM.write().unwrap_or_else(|e| e.into_inner()).retain(|o| o.id != id);
}

pub fn is_custom(id: &str) -> bool {
    id.starts_with("hf-")
}

pub fn spec(id: &str) -> Option<&'static ModelSpec> {
    CATALOG.iter().find(|m| m.id == id).or_else(|| CUSTOM.read().unwrap_or_else(|e| e.into_inner()).iter().copied().find(|m| m.id == id))
}

/// How the page talks to a model: its chat template's switches and stop words (0.7.1, Stage 0).
/// One list here instead of copies in main.js, sampling.js and coder.js; the page reads it from
/// `engine_info`, `list_models` and the browser page's /nh/info. A model added from Hugging Face
/// gets the plain defaults (no thinking switch, no stop words).
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Traits {
    /// Its template thinks unless asked not to (`enable_thinking`): Ternary Bonsai, Qwen 3.8 and Qwen 4.
    pub qwen: bool,
    /// The thinking-depth scale its template takes (`reasoning_effort`): "titan" (Qwen 3.8's own
    /// words), "qwen4", "bonsai", or none when the template has no depth.
    pub depth: Option<&'static str>,
    /// Words that end its turn, for the BitNet models whose template doesn't stop by itself.
    pub stop: &'static [&'static str],
}

pub fn traits(id: &str) -> Traits {
    let qwen4 = id == "qwen4" || id.starts_with("qwen4-");
    let qwen = qwen4 || matches!(id, "mini" | "lite" | "pro" | "ultra" | "titan" | "coder");
    let depth = match id {
        "titan" => Some("titan"),
        "ultra" | "coder" => Some("bonsai"),
        _ if qwen4 => Some("qwen4"),
        _ => None,
    };
    let stop: &'static [&'static str] = match id {
        "legend" => &["User:", "<|eot_id|>"],
        "plus" => &["<|user|>"],
        _ => &[],
    };
    Traits { qwen, depth, stop }
}

/// Other models that are the same file (Coder is Ultra's file): one download serves them all.
pub fn sharing(m: &ModelSpec) -> impl Iterator<Item = &'static ModelSpec> + '_ {
    all().into_iter().filter(move |o| o.id != m.id && o.file == m.file && o.url == m.url)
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
        && shard_path(app, m).map_or(true, |p| p.exists())
        && lora_path(app, m).map_or(true, |p| p.exists() || adapter_removed(&p))
}

/// An adapter that failed its check is removed and the model runs without it (check_on_disk): it stays installed.
fn adapter_removed(p: &std::path::Path) -> bool {
    p.with_extension("removed").exists()
}

/// Where a two-part model's part 2 lives (beside part 1), if it has one.
pub fn shard_path<R: Runtime>(app: &AppHandle<R>, m: &ModelSpec) -> Option<PathBuf> {
    let s = m.shard?;
    models_dir(app).ok().map(|d| d.join(s.file))
}

/// The whole download: the model file and its part 2, if it has one.
pub fn total_size(m: &ModelSpec) -> u64 {
    m.size + m.shard.map_or(0, |s| s.size) + lora(m).map_or(0, |l| l.size)
}

/// Whether the picker lists model `m` on a computer with `ram_gb` of memory. Every model is listed,
/// except the sizes of an optional model (Qwen 4) other than the one that fits this memory: the biggest
/// whose `min_ram_gb` fits, or the smallest when none does. One already on the computer is always listed.
pub fn listed(m: &ModelSpec, ram_gb: u64, installed: bool) -> bool {
    // Models added from Hugging Face are each their own pick, whatever their size.
    if !m.optional || installed || is_custom(m.id) {
        return true;
    }
    let family: Vec<&ModelSpec> = all().into_iter().filter(|o| o.optional && o.base == m.base).collect();
    let fits = family.iter().filter(|o| ram_gb >= o.min_ram_gb).max_by_key(|o| o.min_ram_gb);
    let pick = fits.or_else(|| family.iter().min_by_key(|o| o.min_ram_gb));
    pick.is_some_and(|o| o.id == m.id)
}

/// No model is on this computer yet: a new install since 0.5.7, where the starter model is downloaded
/// on first start instead of coming inside the installer.
pub fn none_installed<R: Runtime>(app: &AppHandle<R>) -> bool {
    !all().into_iter().any(|m| installed(app, m))
}

/// 0.5.6 and older shipped the starter model inside the app (resources/models/). If an update left
/// that copy behind, move it to the models folder (or copy it, if it can't be moved), so nobody
/// downloads 1.2 GB again. It is checked against the pinned SHA-256 before it is first loaded, like any
/// download (check_on_disk). Not on Macs: an update replaces the whole app there, and the Mac copy was
/// rearranged for the Mac engine (armpack), so it isn't the published file.
pub fn adopt_old_starter<R: Runtime>(app: &AppHandle<R>) {
    if cfg!(target_os = "macos") {
        return;
    }
    let Some(m) = spec("legend") else { return };
    let Ok(old) = app.path().resolve(format!("resources/models/{}", m.file), BaseDirectory::Resource) else { return };
    let Ok(dest) = models_dir(app).map(|d| d.join(m.file)) else { return };
    adopt_file(&old, &dest, m.size);
}

/// Moves `old` to `dest` when `old` has the right size and `dest` is missing (copies when a move across
/// drives or a read-only install folder refuses). Returns true when `dest` is now in place.
fn adopt_file(old: &std::path::Path, dest: &std::path::Path, size: u64) -> bool {
    if dest.exists() || std::fs::metadata(old).map(|f| f.len() != size).unwrap_or(true) {
        return false;
    }
    if std::fs::rename(old, dest).is_ok() {
        return true;
    }
    let tmp = dest.with_extension("adopting");
    let copied = std::fs::copy(old, &tmp).map(|n| n == size).unwrap_or(false) && std::fs::rename(&tmp, dest).is_ok();
    if !copied {
        let _ = std::fs::remove_file(&tmp);
    }
    copied
}

/// Before the engine loads a model: a downloaded file must match its pinned size and SHA-256. Checked
/// once (a file from an earlier version is hashed the first time it is loaded) and remembered by size
/// and modified time, so later starts are instant (verify.rs). A file that fails is deleted, and the
/// message says to download it again. Models inside the installer are covered by its signature.
pub fn check_on_disk(path: &std::path::Path, m: &ModelSpec) -> Result<(), String> {
    if m.url.is_none() {
        return Ok(());
    }
    if crate::armpack::needed(m) && crate::armpack::marker(path).exists() {
        // Rearranged for the Mac engine, so no longer the published bytes: armpack checked the SHA-256
        // before rearranging it. Here only the size can be checked.
        let len = std::fs::metadata(path).map(|f| f.len()).map_err(|e| e.to_string())?;
        if len != m.size {
            let _ = std::fs::remove_file(path);
            let _ = std::fs::remove_file(crate::armpack::marker(path));
            crate::verify::forget(path);
            return Err(format!("{} didn't pass its safety check (the file on this computer was damaged), so it was removed. Download it again to use it.", m.name));
        }
        return Ok(());
    }
    crate::verify::ensure(path, m.size, m.sha256, m.name)?;
    if let Some(s) = m.shard {
        // Part 2 sits beside part 1 (see `ModelSpec::shard`).
        let p = path.with_file_name(s.file);
        crate::verify::ensure(&p, s.size, s.sha256, m.name)?;
    }
    // Its adapter too (applied to every answer): a changed or damaged one is removed, and the model runs without it.
    if let Some(l) = lora(m) {
        let p = path.with_file_name(l.file);
        if p.exists() && !crate::verify::usable(&p, l.size, l.sha256) && !p.exists() {
            let _ = std::fs::write(p.with_extension("removed"), b"The adapter failed its check and was removed.");
        }
    }
    Ok(())
}

/// `total_ram_gb`, read once.
pub fn ram_gb() -> u64 {
    static RAM: std::sync::OnceLock<u64> = std::sync::OnceLock::new();
    *RAM.get_or_init(total_ram_gb)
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
/// spare. Apart from Mini and Lite (skipped), the catalog is ordered weakest to strongest. With unknown memory it plays safe. The Coder is
/// a specialist, never the general recommendation.
pub fn recommended(ram_gb: u64, free_bytes: u64, installed: impl Fn(&ModelSpec) -> bool) -> &'static str {
    // A computer with little memory: Mini, the lightest model, leaves room for Windows and the browser.
    if ram_gb > 0 && ram_gb < crate::cpu::LOW_RAM_GB {
        return "mini";
    }
    CATALOG
        .iter()
        .filter(|m| !m.coder && !m.optional)
        // Mini and Lite are there for people who want a small download; the suggestions stay as before.
        .filter(|m| !matches!(m.id, "mini" | "lite"))
        // A PC without AVX2 can't run the BitNet models (cpu.rs).
        .filter(|m| m.engine != Engine::Bitnet || crate::cpu::avx2())
        .filter(|m| {
            let memory = ram_gb >= m.min_ram_gb && f64::from(m.uses_gb) <= ram_gb as f64 * 0.6;
            let disk = installed(m) || total_size(m) + 2_000_000_000 <= free_bytes;
            memory && disk
        })
        .last()
        .map(|m| m.id)
        .unwrap_or(crate::cpu::starter())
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
    /// Set when this computer's processor can't run the model (cpu.rs): why, in plain words.
    cpu_note: Option<&'static str>,
    /// An extra picked on purpose (Qwen 4): left out of "Download all" and of the Coder's picks.
    optional: bool,
    /// Added by the person from Hugging Face (hfimport.rs): "Remove" takes it off the list too.
    custom: bool,
    /// Its template's switches and stop words (`traits`).
    traits: Traits,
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
    let ram = ram_gb();
    all()
        .into_iter()
        .filter(|m| listed(m, ram, installed(app, m)))
        .map(|m| ModelInfo {
            id: m.id,
            name: m.name,
            base: m.base,
            params: m.params,
            detail: m.detail,
            size: total_size(m),
            installed: installed(app, m),
            downloadable: m.url.is_some(),
            tools: m.tools,
            min_ram_gb: m.min_ram_gb,
            uses_gb: m.uses_gb,
            full_gb: m.full_gb,
            partial: partial_of(app, m),
            engine: match m.engine {
                Engine::Bitnet => "bitnet",
                Engine::Gguf => "gguf",
            },
            context: crate::sampling::context(m),
            coder: m.coder,
            shares: sharing(m).map(|o| o.id).collect(),
            faster: crate::speed::info(app, m),
            cpu_note: (m.engine == Engine::Bitnet && !crate::cpu::avx2()).then_some(crate::cpu::BITNET_NEEDS_AVX2),
            optional: m.optional,
            custom: is_custom(m.id),
            traits: traits(m.id),
        })
        .collect()
}

/// Bytes already downloaded of model `m` (both parts of a two-part model; a finished part counts whole).
fn partial_of<R: Runtime>(app: &AppHandle<R>, m: &ModelSpec) -> u64 {
    let main = model_path(app, m).map(|p| partial_bytes(&p, m.size)).unwrap_or(0);
    let part2 = match (m.shard, shard_path(app, m)) {
        (Some(s), Some(p)) if p.exists() => s.size,
        (Some(s), Some(p)) => partial_bytes(&p, s.size),
        _ => 0,
    };
    let adapter = match (lora(m), lora_path(app, m)) {
        (Some(l), Some(p)) if p.exists() => l.size,
        _ => 0,
    };
    main + part2 + adapter
}

/// Removes a two-part model's part 2 and its unfinished download pieces.
pub fn remove_shard<R: Runtime>(app: &AppHandle<R>, m: &ModelSpec) {
    if let (Some(s), Some(p)) = (m.shard, shard_path(app, m)) {
        remove_partial(&p, s.size);
        let _ = std::fs::remove_file(&p);
        crate::verify::forget(&p);
    }
    // And its adapter (Qwen 4 Uncensored).
    if let (Some(l), Some(p)) = (lora(m), lora_path(app, m)) {
        remove_partial(&p, l.size);
        let _ = std::fs::remove_file(&p);
        crate::verify::forget(&p);
    }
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
/// A connection that sends nothing for this long counts as dropped and is opened again
/// (Wi-Fi that stalls without disconnecting would otherwise hang the download for good).
pub const STALL: std::time::Duration = std::time::Duration::from_secs(30);
/// Tries in a row without any data before a piece gives up (the count starts again whenever data
/// arrives). With the waits of `backoff` that is about two and a half minutes of no connection.
const MAX_TRIES: u32 = 8;
/// Said when the download was paused (the page looks for "paused").
pub const PAUSED: &str = "Download paused";

/// Wait before try `n` (1-based): 2, 4, 8, 16, then 30 seconds.
fn backoff(n: u32) -> std::time::Duration {
    std::time::Duration::from_secs((1u64 << n.min(5)).min(30))
}

/// Sleeps, but wakes early (with Err) when the download is paused.
async fn wait_or_pause(d: std::time::Duration, cancel: &AtomicBool) -> Result<(), String> {
    let end = std::time::Instant::now() + d;
    while std::time::Instant::now() < end {
        if cancel.load(Ordering::Relaxed) {
            return Err(PAUSED.into());
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    Ok(())
}

/// Plain words for a connection that failed. Every message about the connection says
/// "internet connection" (the page resumes those downloads by itself when the computer is back online).
pub fn net_error(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "The download server stopped answering. Check your internet connection, then press Resume.".into()
    } else {
        "Can't reach the download server. Check your internet connection, then press Resume.".into()
    }
}

/// Plain words for an HTTP error from the download server.
pub fn http_error(status: reqwest::StatusCode) -> String {
    let code = status.as_u16();
    if code == 429 || code == 408 || status.is_server_error() {
        format!("The download server is busy right now (error {code}). Please press Resume in a few minutes.")
    } else {
        format!("The download link isn't working right now (error {code}). Please try again later, or update New Horizon.")
    }
}

/// Server answers worth trying again (busy, overloaded, timed out).
fn retryable(status: reqwest::StatusCode) -> bool {
    status.as_u16() == 429 || status.as_u16() == 408 || status.is_server_error()
}

/// Plain words for a file error while saving a download.
pub fn io_error(e: &std::io::Error) -> String {
    // ENOSPC (Linux 28, macOS 28), ERROR_DISK_FULL (112) and ERROR_HANDLE_DISK_FULL (39) on Windows.
    let full = e.kind() == std::io::ErrorKind::StorageFull
        || matches!(e.raw_os_error(), Some(28) if !cfg!(windows))
        || matches!(e.raw_os_error(), Some(112) | Some(39) if cfg!(windows));
    if full {
        "The drive is full. Free up some space, then press Resume.".into()
    } else if e.kind() == std::io::ErrorKind::PermissionDenied {
        "New Horizon isn't allowed to save files in its models folder. Check that the drive isn't read-only, then press Resume.".into()
    } else {
        format!("Couldn't save the download ({e}). Press Resume to try again.")
    }
}

/// Free space on the drive that holds `dir` (None when the app can't tell).
pub fn free_space(dir: &std::path::Path) -> Option<u64> {
    // dunce: on Windows plain canonicalize gives "\\?\C:\...", which never starts with the disk's "C:\".
    let dir = dunce::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let disks = sysinfo::Disks::new_with_refreshed_list();
    disks
        .list()
        .iter()
        .filter(|d| dir.starts_with(d.mount_point()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .map(|d| d.available_space())
}

/// The message when a download doesn't fit on the drive.
pub fn space_error(need: u64, free: u64) -> String {
    let gb = |b: u64| format!("{:.1} GB", b as f64 / 1e9);
    format!(
        "Not enough free space: this download needs {} and the drive has {} free. Free up {} (for example by removing a model you don't use), then try again.",
        gb(need),
        gb(free),
        gb(need.saturating_sub(free).max(100_000_000))
    )
}

/// Bytes the rest of a download still needs on the drive: what isn't downloaded yet, plus one piece
/// while the pieces are joined (each piece is deleted once it's in the final file), plus a margin.
pub fn space_needed(size: u64, have: u64) -> u64 {
    size.saturating_sub(have) + PIECE.min(size) + 200_000_000
}

fn piece_count(size: u64) -> u64 {
    size.div_ceil(PIECE)
}

fn piece_path(dest: &std::path::Path, i: u64) -> PathBuf {
    dest.with_extension(format!("gguf.p{i}"))
}

fn joining_path(dest: &std::path::Path) -> PathBuf {
    dest.with_extension("gguf.joining")
}

/// How many whole pieces are already in the half-joined file (left by a join that was cut off).
fn joined_pieces(dest: &std::path::Path, size: u64) -> u64 {
    let len = std::fs::metadata(joining_path(dest)).map(|m| m.len()).unwrap_or(0);
    if len >= size {
        piece_count(size)
    } else {
        len / PIECE
    }
}

/// Bytes already downloaded for a model (for showing "Resume").
pub fn partial_bytes(dest: &std::path::Path, size: u64) -> u64 {
    let k = joined_pieces(dest, size);
    let pieces: u64 = (k..piece_count(size)).map(|i| std::fs::metadata(piece_path(dest, i)).map(|m| m.len()).unwrap_or(0)).sum();
    (k * PIECE).min(size) + pieces
}

/// Removes unfinished download pieces, a half-joined file, and the older .part files of v0.2 and v0.3.
pub fn remove_partial(dest: &std::path::Path, size: u64) {
    for i in 0..piece_count(size) {
        let _ = std::fs::remove_file(piece_path(dest, i));
    }
    let _ = std::fs::remove_file(joining_path(dest));
    let _ = std::fs::remove_file(dest.with_extension("gguf.part"));
    for i in 0..8 {
        let _ = std::fs::remove_file(dest.with_extension(format!("gguf.part{i}")));
    }
}

/// The next piece of a response, waiting at most `STALL` with no data (checks for Pause every second).
/// Ok(None) = the response ended; Err(true) = paused; Err(false) = the connection dropped or stalled.
pub async fn next_chunk<S, B>(stream: &mut S, cancel: &AtomicBool) -> Result<Option<B>, bool>
where
    S: futures_util::Stream<Item = reqwest::Result<B>> + Unpin,
{
    let started = std::time::Instant::now();
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(true);
        }
        match tokio::time::timeout(std::time::Duration::from_secs(1), stream.next()).await {
            Ok(Some(Ok(chunk))) => return Ok(Some(chunk)),
            Ok(Some(Err(_))) => return Err(false),
            Ok(None) => return Ok(None),
            Err(_) if started.elapsed() >= STALL => return Err(false),
            Err(_) => {}
        }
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
    let mut tries = 0;
    while have < want {
        if cancel.load(Ordering::Relaxed) {
            return Err(PAUSED.into());
        }
        let res = client
            .get(url)
            .header("Range", format!("bytes={}-{}", start + have, end))
            .send()
            .await;
        let res = match res {
            Ok(r) if r.status() == reqwest::StatusCode::PARTIAL_CONTENT => r,
            // The whole file instead of the part (a proxy or a server that ignored Range this time).
            Ok(r) if r.status() == reqwest::StatusCode::OK => {
                tries += 1;
                if tries > MAX_TRIES {
                    return Err("The download server stopped sending parts of the file. Press Resume to try again, or try another network.".into());
                }
                wait_or_pause(backoff(tries), &cancel).await?;
                continue;
            }
            Ok(r) if retryable(r.status()) => {
                tries += 1;
                if tries > MAX_TRIES {
                    return Err(http_error(r.status()));
                }
                wait_or_pause(backoff(tries), &cancel).await?;
                continue;
            }
            Ok(r) => return Err(http_error(r.status())),
            Err(e) => {
                tries += 1;
                if tries > MAX_TRIES {
                    return Err(net_error(&e));
                }
                wait_or_pause(backoff(tries), &cancel).await?;
                continue;
            }
        };
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .await
            .map_err(|e| io_error(&e))?;
        let mut stream = res.bytes_stream();
        let mut broke = false;
        loop {
            match next_chunk(&mut stream, &cancel).await {
                Ok(Some(chunk)) => {
                    // Never write past this piece's end (a server that sends too much).
                    let n = (chunk.len() as u64).min(want - have) as usize;
                    file.write_all(&chunk[..n]).await.map_err(|e| io_error(&e))?;
                    have += n as u64;
                    received.fetch_add(n as u64, Ordering::Relaxed);
                    if n > 0 {
                        tries = 0; // data is flowing again
                    }
                    if have >= want {
                        break;
                    }
                }
                Ok(None) => break,
                Err(true) => {
                    file.flush().await.ok();
                    return Err(PAUSED.into());
                }
                Err(false) => {
                    broke = true; // dropped or stalled: reconnect and continue from here
                    break;
                }
            }
        }
        file.flush().await.map_err(|e| io_error(&e))?;
        if broke || have < want {
            tries += 1;
            if tries > MAX_TRIES {
                return Err("The connection kept dropping. Check your internet connection, then press Resume.".into());
            }
            wait_or_pause(backoff(tries), &cancel).await?;
        }
    }
    Ok(())
}

/// Does the server send parts of the file (HTTP 206 for a Range request)? Hugging Face does; a
/// connection error counts as yes, so the normal path (with its own retries) reports it.
async fn supports_ranges(client: &reqwest::Client, url: &str) -> bool {
    match client.get(url).header("Range", "bytes=0-0").send().await {
        Ok(r) => r.status() == reqwest::StatusCode::PARTIAL_CONTENT || retryable(r.status()),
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
    let _ = tokio::fs::remove_file(joining_path(dest)).await;
    received.store(0, Ordering::Relaxed);
    let res = client.get(url).send().await.map_err(|e| net_error(&e))?;
    if !res.status().is_success() {
        return Err(http_error(res.status()));
    }
    let mut stream = res.bytes_stream();
    let (mut piece, mut file, mut offset) = (u64::MAX, None::<tokio::fs::File>, 0u64);
    loop {
        let chunk = match next_chunk(&mut stream, &cancel).await {
            Ok(Some(c)) => c,
            Ok(None) => break,
            Err(true) => return Err(PAUSED.into()),
            Err(false) => return Err("The connection dropped. Check your internet connection, then press Resume to start again.".into()),
        };
        let mut rest = &chunk[..];
        while !rest.is_empty() {
            if offset >= size {
                return Err(crate::verify::DAMAGED.into()); // more bytes than the pinned size: not the right file
            }
            let i = offset / PIECE;
            if i != piece {
                if let Some(mut f) = file.take() {
                    f.flush().await.map_err(|e| io_error(&e))?;
                }
                file = Some(tokio::fs::File::create(piece_path(dest, i)).await.map_err(|e| io_error(&e))?);
                piece = i;
            }
            let room = ((i + 1) * PIECE).min(size) - offset;
            let n = (room as usize).min(rest.len());
            file.as_mut().unwrap().write_all(&rest[..n]).await.map_err(|e| io_error(&e))?;
            offset += n as u64;
            received.fetch_add(n as u64, Ordering::Relaxed);
            rest = &rest[n..];
        }
    }
    if let Some(mut f) = file {
        f.flush().await.map_err(|e| io_error(&e))?;
    }
    if offset != size {
        return Err("The download stopped early. Press Resume to start again.".into());
    }
    Ok(())
}

/// Download a model over several connections at once, with resume, then join the
/// pieces while checking the SHA-256.
pub async fn download<R: Runtime>(app: AppHandle<R>, id: String, cancel: Arc<AtomicBool>) -> Result<(), String> {
    let m = spec(&id).ok_or("Unknown model")?;
    let url = m.url.ok_or("This model is already part of the app")?;
    let dir = models_dir(&app)?;
    let dest = dir.join(m.file);
    let total = total_size(m);
    let emit = |received: u64, stage: &'static str, message: Option<String>| {
        let _ = app.emit("download-progress", Progress { id: id.clone(), received, total, stage, message });
    };
    let have = |p: &std::path::Path, size: u64| std::fs::metadata(p).map(|f| f.len() == size).unwrap_or(false);
    let have_main = have(&dest, m.size);
    // A two-part model: part 2 first (see `ModelSpec::shard`), then the model itself. Room for both is
    // checked up front, so a full drive shows before the first part, not after it.
    if let Some(s) = m.shard {
        let part2 = dir.join(s.file);
        if !have(&part2, s.size) {
            let mut need = space_needed(s.size, partial_bytes(&part2, s.size));
            if !have_main {
                need += m.size.saturating_sub(partial_bytes(&dest, m.size));
            }
            if let Some(free) = free_space(&dir) {
                if free < need {
                    let e = space_error(need, free);
                    emit(0, "error", Some(e.clone()));
                    return Err(e);
                }
            }
            let joined = fetch_checked_in(&app, &id, s.url, &part2, s.size, s.sha256, cancel.clone(), Span { before: 0, total }).await?;
            crate::fsretry::rename_download(&joined, &part2).await.map_err(|e| io_error(&e))?;
            crate::verify::remember(&part2, s.sha256);
        }
    }
    // The model's adapter (Qwen 4 Uncensored): 1.3 MB, fetched before the big file.
    if let Some(l) = lora(m) {
        let p = dir.join(l.file);
        if !have(&p, l.size) {
            let before = m.shard.map_or(0, |s| s.size);
            let joined = fetch_checked_in(&app, &id, l.url, &p, l.size, l.sha256, cancel.clone(), Span { before, total }).await?;
            crate::fsretry::rename_download(&joined, &p).await.map_err(|e| io_error(&e))?;
            crate::verify::remember(&p, l.sha256);
        }
    }
    // Already here (Coder and Ultra are one file): nothing to fetch.
    if have_main {
        emit(total, "done", None);
        return Ok(());
    }
    let before = total - m.size;
    let joined = fetch_checked_in(&app, &id, url, &dest, m.size, m.sha256, cancel, Span { before, total }).await?;
    // Apple Silicon: rearrange the weights for the Mac engine (see armpack.rs) before the file
    // gets its final name, so a half-done rearrangement is never used.
    if crate::armpack::needed(m) {
        let j = joined.clone();
        let res = tauri::async_runtime::spawn_blocking(move || crate::armpack::repack_file(&j)).await.map_err(|e| e.to_string());
        if let Err(e) = res.and_then(|r| r) {
            let _ = tokio::fs::remove_file(&joined).await;
            emit(before, "error", Some(e.clone()));
            return Err(e);
        }
    }
    // The marker first: a file under the final name is always rearranged, and without the marker it would
    // be checked against the published bytes at the next start and removed as damaged.
    if crate::armpack::needed(m) {
        if let Err(e) = tokio::fs::write(crate::armpack::marker(&dest), b"arm64 I2_S layout\n").await {
            let _ = tokio::fs::remove_file(&joined).await;
            emit(before, "error", Some(io_error(&e)));
            return Err(io_error(&e));
        }
    }
    crate::fsretry::rename_download(&joined, &dest).await.map_err(|e| io_error(&e))?;
    // Checked while joining: remembered, so loading it doesn't read it all again (verify.rs).
    crate::verify::remember(&dest, m.sha256);
    emit(total, "done", None);
    Ok(())
}

/// Downloads `url` in pieces (8 connections, resume), joins them while checking the size and SHA-256
/// and returns the joined file (`<dest>.joining`), which the caller moves to `dest` (then
/// `verify::remember`s it). Progress goes out as "download-progress" events under `event_id` (while
/// joining, stage "checking" counts the bytes checked so far). A file that doesn't match is deleted and
/// downloaded once more; if that copy is damaged too, the error is `verify::DAMAGED`.
pub async fn fetch_checked<R: Runtime>(
    app: &AppHandle<R>,
    event_id: &str,
    url: &'static str,
    dest: &std::path::Path,
    size: u64,
    sha256: &str,
    cancel: Arc<AtomicBool>,
) -> Result<PathBuf, String> {
    fetch_checked_in(app, event_id, url, dest, size, sha256, cancel, Span { before: 0, total: size }).await
}

/// Where one file's progress sits in a download of several (a two-part model): `before` bytes come
/// ahead of it, out of `total`. The page sees one bar for the whole download.
#[derive(Clone, Copy)]
pub struct Span {
    pub before: u64,
    pub total: u64,
}

/// `fetch_checked` for one file of a bigger download: progress is reported within `span`.
#[allow(clippy::too_many_arguments)]
pub async fn fetch_checked_in<R: Runtime>(
    app: &AppHandle<R>,
    event_id: &str,
    url: &'static str,
    dest: &std::path::Path,
    size: u64,
    sha256: &str,
    cancel: Arc<AtomicBool>,
    span: Span,
) -> Result<PathBuf, String> {
    let mut tries = 0;
    loop {
        match fetch_once(app, event_id, url, dest, size, sha256, cancel.clone(), span).await {
            Err(e) if e == crate::verify::DAMAGED => {
                // Nothing of the bad copy is kept: the next try starts from nothing.
                remove_partial(dest, size);
                tries += 1;
                if tries >= 2 || cancel.load(Ordering::Relaxed) {
                    let _ = app.emit("download-progress", Progress { id: event_id.to_string(), received: span.before, total: span.total, stage: "error", message: Some(e.clone()) });
                    return Err(e);
                }
            }
            other => return other,
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn fetch_once<R: Runtime>(
    app: &AppHandle<R>,
    event_id: &str,
    url: &'static str,
    dest: &std::path::Path,
    size: u64,
    sha256: &str,
    cancel: Arc<AtomicBool>,
    span: Span,
) -> Result<PathBuf, String> {
    let dest = dest.to_path_buf();
    // Pieces from older versions used a different layout: start those over.
    let _ = tokio::fs::remove_file(dest.with_extension("gguf.part")).await;
    for i in 0..8 {
        let _ = tokio::fs::remove_file(dest.with_extension(format!("gguf.part{i}"))).await;
    }
    let id = event_id.to_string();
    let emit = |received: u64, stage: &'static str, message: Option<String>| {
        let _ = app.emit("download-progress", Progress { id: id.clone(), received: span.before + received, total: span.total, stage, message });
    };
    let fail = |msg: String| {
        emit(0, "error", Some(msg.clone()));
        Err::<PathBuf, String>(msg)
    };

    // A join that was cut off (app closed or crashed): keep its whole pieces, drop the rest.
    let pieces = piece_count(size);
    let joined_path = joining_path(&dest);
    let mut done = joined_pieces(&dest, size);
    if done > 0 {
        let keep = (done * PIECE).min(size);
        if let Ok(f) = std::fs::OpenOptions::new().write(true).open(&joined_path) {
            let _ = f.set_len(keep);
        }
        for i in 0..done {
            let _ = tokio::fs::remove_file(piece_path(&dest, i)).await;
        }
    } else {
        let _ = tokio::fs::remove_file(&joined_path).await;
    }

    // Enough room on the drive for the rest of it?
    let have = partial_bytes(&dest, size);
    if let Some(free) = dest.parent().and_then(free_space) {
        let need = space_needed(size, have);
        if free < need {
            return fail(space_error(need, free));
        }
    }

    let received = Arc::new(AtomicU64::new(have));
    let client = reqwest::Client::builder()
        .user_agent(concat!("LegendAI/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(20))
        // A request that gets no answer (Wi-Fi gone quiet after it was sent) ends and is tried again: without
        // it, a download could wait for good and Pause would do nothing.
        .read_timeout(STALL)
        .build()
        .map_err(|e| e.to_string())?;
    // Servers that can't send parts of a file (no HTTP Range support) get one plain connection instead.
    let ranges = done >= pieces || supports_ranges(&client, url).await;
    if !ranges {
        done = 0; // one plain connection starts from the beginning (fetch_whole clears the old parts)
    }
    let next = Arc::new(AtomicU64::new(done));
    // The first real error (not the pause the other pieces see once one piece fails).
    let first_err: Arc<std::sync::Mutex<Option<String>>> = Arc::default();
    let mut tasks = Vec::new();
    if !ranges {
        let (client, dest, received, cancel, first_err) = (client.clone(), dest.clone(), received.clone(), cancel.clone(), first_err.clone());
        tasks.push(tokio::spawn(async move {
            if let Err(e) = fetch_whole(client, url, &dest, size, received, cancel.clone()).await {
                if e != PAUSED {
                    first_err.lock().unwrap().get_or_insert(e);
                }
                cancel.store(true, Ordering::Relaxed);
            }
        }));
    }
    let workers = if ranges { WORKERS.min(pieces - done.min(pieces)) } else { 0 };
    for _ in 0..workers {
        let (client, dest, received, cancel, next, first_err) =
            (client.clone(), dest.clone(), received.clone(), cancel.clone(), next.clone(), first_err.clone());
        tasks.push(tokio::spawn(async move {
            loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                if i >= pieces || cancel.load(Ordering::Relaxed) {
                    return;
                }
                let start = i * PIECE;
                let end = ((i + 1) * PIECE).min(size) - 1;
                if let Err(e) = fetch_segment(client.clone(), url, piece_path(&dest, i), start, end, received.clone(), cancel.clone()).await {
                    if e != PAUSED {
                        first_err.lock().unwrap().get_or_insert(e);
                    }
                    cancel.store(true, Ordering::Relaxed); // stop the other pieces too
                    return;
                }
            }
        }));
    }
    // Report progress twice a second while the pieces download.
    let finished = Arc::new(AtomicBool::new(false));
    {
        let (app, id, received, finished) = (app.clone(), id.clone(), received.clone(), finished.clone());
        tokio::spawn(async move {
            while !finished.load(Ordering::Relaxed) {
                let _ = app.emit(
                    "download-progress",
                    Progress { id: id.clone(), received: span.before + received.load(Ordering::Relaxed), total: span.total, stage: "downloading", message: None },
                );
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            }
        });
    }
    for t in tasks {
        let _ = t.await;
    }
    finished.store(true, Ordering::Relaxed);
    let err = first_err.lock().unwrap().take();
    if let Some(e) = err {
        if e != crate::verify::DAMAGED {
            emit(received.load(Ordering::Relaxed), "error", Some(e.clone()));
        }
        return Err(e);
    }
    if cancel.load(Ordering::Relaxed) {
        emit(received.load(Ordering::Relaxed), "error", Some(PAUSED.into()));
        return Err(PAUSED.into());
    }

    // Join the pieces into the final file, hashing as we go. Each piece is deleted as soon as it is
    // in the final file, so joining needs only one piece of extra space, and a join that is cut off
    // carries on from where it stopped next time.
    emit(0, "checking", None);
    let mut out = tokio::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&joined_path)
        .await
        .map_err(|e| io_error(&e))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut checked: u64 = 0;
    let mut last = std::time::Instant::now();
    let mut tick = |checked: u64| {
        if last.elapsed() > std::time::Duration::from_millis(400) {
            last = std::time::Instant::now();
            emit(checked, "checking", None);
        }
    };
    // The part joined before (if any).
    let keep = (done * PIECE).min(size);
    while checked < keep {
        if cancel.load(Ordering::Relaxed) {
            return fail(PAUSED.into()); // the join carries on from here next time
        }
        let n = out.read(&mut buf[..((keep - checked) as usize).min(1 << 20)]).await.map_err(|e| io_error(&e))?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        checked += n as u64;
        tick(checked);
    }
    for i in done..pieces {
        let p = piece_path(&dest, i);
        let expect = ((i + 1) * PIECE).min(size) - i * PIECE;
        let ok = tokio::fs::metadata(&p).await.map(|m| m.len() == expect).unwrap_or(false);
        let Ok(mut f) = tokio::fs::File::open(&p).await else {
            return fail("A piece of the download is missing. Press Resume to continue.".into());
        };
        if !ok {
            return fail("A piece of the download is missing. Press Resume to continue.".into());
        }
        loop {
            if cancel.load(Ordering::Relaxed) {
                let _ = out.flush().await;
                return fail(PAUSED.into()); // this piece stays and is joined again from its start
            }
            let n = f.read(&mut buf).await.map_err(|e| io_error(&e))?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
            if let Err(e) = out.write_all(&buf[..n]).await {
                return fail(io_error(&e));
            }
            checked += n as u64;
            tick(checked);
        }
        drop(f);
        out.flush().await.map_err(|e| io_error(&e))?;
        let _ = out.sync_data().await; // on the drive before its piece goes
        let _ = tokio::fs::remove_file(&p).await;
    }
    out.flush().await.map_err(|e| io_error(&e))?;
    drop(out);
    if checked != size || hex::encode(h.finalize()) != sha256 {
        let _ = tokio::fs::remove_file(&joined_path).await;
        return Err(crate::verify::DAMAGED.into()); // fetch_checked deletes the rest and tries once more
    }
    Ok(joined_path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_catalog_model_has_the_right_template_traits() {
        // The lists main.js and sampling.js used to keep (0.7.0), now kept here only.
        let qwen = ["mini", "lite", "pro", "ultra", "titan", "coder", "qwen4-iq1", "qwen4", "qwen4-iq3", "qwen4-iq4", "qwen4-heretic"];
        let depth = ["ultra", "titan", "coder", "qwen4-iq1", "qwen4", "qwen4-iq3", "qwen4-iq4", "qwen4-heretic"];
        for m in CATALOG.iter() {
            let t = traits(m.id);
            assert_eq!(t.qwen, qwen.contains(&m.id), "{}", m.id);
            assert_eq!(t.depth.is_some(), depth.contains(&m.id), "{}", m.id);
        }
        assert_eq!(traits("titan").depth, Some("titan"));
        assert_eq!(traits("qwen4-heretic").depth, Some("qwen4"));
        assert_eq!(traits("coder").depth, Some("bonsai"));
        assert_eq!(traits("legend").stop, &["User:", "<|eot_id|>"]);
        assert_eq!(traits("plus").stop, &["<|user|>"]);
        assert_eq!(traits("hf-someone-model"), Traits { qwen: false, depth: None, stop: &[] });
    }

    #[test]
    fn recommends_the_strongest_model_that_fits() {
        let none = |_: &ModelSpec| false;
        let all = |_: &ModelSpec| true;
        let big_disk = 500_000_000_000;
        assert_eq!(recommended(0, big_disk, none), "legend"); // memory unknown
        assert_eq!(recommended(4, big_disk, none), "mini"); // little memory: the lightest model
        assert_eq!(recommended(2, big_disk, none), "mini");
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
            assert!(m.uses_gb > (m.size - table_in_file(m)) as f32 / 1e9, "{}: memory includes the file", m.id);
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
        assert_eq!(ids, ["mini", "legend", "lite", "plus", "pro", "ultra", "titan", "coder", "qwen4-iq1", "qwen4", "qwen4-iq3", "qwen4-iq4", "qwen4-heretic"]);
        for m in CATALOG.iter().filter(|m| m.shard.is_some()) {
            let s = m.shard.unwrap();
            assert_eq!(s.sha256.len(), 64);
            assert!(s.url.split("/resolve/").nth(1).unwrap().split('/').next().unwrap().len() == 40, "{}", m.id);
            // llama.cpp finds part 2 by part 1's name.
            let prefix = m.file.strip_suffix("-00001-of-00002.gguf").expect("part 1 name");
            assert_eq!(s.file, format!("{prefix}-00002-of-00002.gguf"), "{}", m.id);
            // Both parts come from the same folder of the same revision.
            let folder = |u: &str| u.rsplit_once('/').unwrap().0.to_string();
            assert_eq!(folder(s.url), folder(m.url.unwrap()), "{}", m.id);
        }
    }

    #[test]
    fn qwen4_is_an_optional_extra_sized_for_the_computer() {
        let q: Vec<&ModelSpec> = CATALOG.iter().filter(|m| m.optional && m.base == "Qwen4").collect();
        assert_eq!(q.iter().map(|m| m.id).collect::<Vec<_>>(), ["qwen4-iq1", "qwen4", "qwen4-iq3", "qwen4-iq4"]);
        assert!(q.iter().all(|m| m.shard.is_some() && m.tools && !m.coder));
        let optional: Vec<_> = CATALOG.iter().filter(|m| m.optional).map(|m| m.id).collect();
        assert_eq!(optional, ["qwen4-iq1", "qwen4", "qwen4-iq3", "qwen4-iq4", "qwen4-heretic"]);
        // Never suggested, whatever the computer.
        for ram in [16, 24, 32, 64, 128] {
            assert!(!spec(recommended(ram, 500_000_000_000, |_| false)).unwrap().optional);
        }
        // The picker lists the one size that fits; the others only once they're on the computer.
        let shown = |ram: u64| q.iter().filter(|m| listed(m, ram, false)).map(|m| m.id).collect::<Vec<_>>();
        assert_eq!(shown(8), ["qwen4-iq1"]);
        assert_eq!(shown(16), ["qwen4-iq1"]);
        assert_eq!(shown(20), ["qwen4"]);
        assert_eq!(shown(24), ["qwen4-iq3"]);
        assert_eq!(shown(32), ["qwen4-iq4"]);
        assert_eq!(shown(128), ["qwen4-iq4"]);
        assert!(listed(spec("qwen4").unwrap(), 16, true));
        assert!(CATALOG.iter().filter(|m| !m.optional).all(|m| listed(m, 4, false)));
        // The whole download is both parts: 22.3 GB for the 16 GB size, 23.4 GB for the 2-bit one.
        assert_eq!(total_size(spec("qwen4-iq1").unwrap()), 22_346_076_448);
        assert_eq!(total_size(spec("qwen4").unwrap()), 23_396_782_368);
        assert_eq!(total_size(spec("titan").unwrap()), spec("titan").unwrap().size);
        // Shorter window on smaller computers.
        assert_eq!(q.iter().map(|m| m.context).collect::<Vec<_>>(), [8192, 8192, 16384, 32768]);
    }

    #[test]
    fn qwen4_uncensored_is_listed_beside_qwen4() {
        let h = spec("qwen4-heretic").unwrap();
        assert!(h.optional && h.tools && h.shard.is_none());
        for ram in [8, 16, 24, 64] {
            assert!(listed(h, ram, false), "{ram}");
        }
        // One file plus its 1.3 MB adapter.
        assert_eq!(total_size(h), 24_055_844_576 + 1_365_504);
        // Its token table stays on the drive, so it counts like Qwen 4's part 2.
        assert_eq!(table_in_file(h), QWEN4_PART2_SIZE);
        assert_eq!(table_in_file(spec("qwen4").unwrap()), 0);
        assert!(h.url.unwrap().split("/resolve/").nth(1).unwrap().split('/').next().unwrap().len() == 40);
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
        std::fs::rename(&joined, &dest).unwrap(); // as download() does
        assert_eq!(partial_bytes(&dest, body.len() as u64), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A server without Range support whose first copy is damaged (one byte changed): the copy is thrown
    /// away and the file downloaded once more. One that always sends a damaged copy ends with
    /// verify::DAMAGED after two tries, and nothing of it is left on the drive.
    fn serve_damaged(body: Vec<u8>, damaged_copies: usize) -> (&'static str, Arc<AtomicU64>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let whole = Arc::new(AtomicU64::new(0));
        let count = whole.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().take(12) {
                let Ok(mut s) = stream else { continue };
                let mut buf = [0u8; 4096];
                let len = s.read(&mut buf).unwrap_or(0);
                let probe = String::from_utf8_lossy(&buf[..len]).to_lowercase().contains("range: bytes=0-0");
                let mut out = body.clone();
                if !probe {
                    // A real download (not the Range probe): damage the first copies.
                    if (count.fetch_add(1, Ordering::SeqCst) as usize) < damaged_copies {
                        out[1234] ^= 0xff;
                    }
                }
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", out.len());
                let _ = s.write_all(head.as_bytes());
                let _ = s.write_all(&out);
            }
        });
        (Box::leak(format!("http://127.0.0.1:{port}/file.gguf").into_boxed_str()), whole)
    }

    #[test]
    fn a_damaged_download_is_fetched_once_more() {
        let body: Vec<u8> = (0..2_000_000u32).map(|i| (i % 249) as u8).collect();
        let sha = hex::encode(Sha256::digest(&body));
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let app = tauri::test::mock_app();
        let dir = std::env::temp_dir().join(format!("nh-damaged-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dest = dir.join("file.gguf");
        let size = body.len() as u64;

        let (url, copies) = serve_damaged(body.clone(), 1);
        let joined = rt.block_on(fetch_checked(app.handle(), "t", url, &dest, size, &sha, Arc::new(AtomicBool::new(false)))).unwrap();
        assert_eq!(std::fs::read(&joined).unwrap(), body);
        assert_eq!(copies.load(Ordering::SeqCst), 2, "one damaged copy, then a good one");
        std::fs::rename(&joined, &dest).unwrap();
        crate::verify::remember(&dest, &sha);
        assert!(crate::verify::remembered(&dest, size, &sha));
        std::fs::remove_file(&dest).unwrap();

        let (url, copies) = serve_damaged(body.clone(), usize::MAX);
        let err = rt.block_on(fetch_checked(app.handle(), "t", url, &dest, size, &sha, Arc::new(AtomicBool::new(false)))).unwrap_err();
        assert_eq!(err, crate::verify::DAMAGED);
        assert_eq!(copies.load(Ordering::SeqCst), 2, "tried once more, then gave up");
        assert_eq!(partial_bytes(&dest, size), 0, "nothing of the damaged copy is kept");
        assert!(!joining_path(&dest).exists() && !dest.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Before loading: a downloaded model that matches is fine (and remembered); one that doesn't is
    /// removed with a plain message. Bundled models are not read.
    #[test]
    fn a_damaged_model_on_disk_is_never_loaded() {
        let dir = std::env::temp_dir().join(format!("nh-ondisk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let body = b"pretend model".to_vec();
        let sha: &'static str = Box::leak(hex::encode(Sha256::digest(&body)).into_boxed_str());
        let base = spec("plus").unwrap();
        let m = ModelSpec { size: body.len() as u64, sha256: sha, draft: None, ..*base };
        let f = dir.join(m.file);
        std::fs::write(&f, &body).unwrap();
        if !crate::armpack::needed(&m) {
            assert_eq!(check_on_disk(&f, &m), Ok(()));
            assert!(crate::verify::remembered(&f, m.size, sha));
            std::fs::write(&f, b"pretend modeL").unwrap(); // same size, new contents and time
            let later = std::time::SystemTime::now() + std::time::Duration::from_secs(10);
            std::fs::File::options().write(true).open(&f).unwrap().set_modified(later).unwrap();
            let e = check_on_disk(&f, &m).unwrap_err();
            assert!(e.starts_with("New Horizon Plus didn't pass its safety check"), "{e}");
            assert!(!f.exists());
        }
        let bundled = ModelSpec { url: None, draft: None, ..*spec("legend").unwrap() };
        assert_eq!(check_on_disk(&dir.join("not-there.gguf"), &bundled), Ok(()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The starter model an older installer left beside the app is moved into the models folder once.
    #[test]
    fn an_old_bundled_starter_is_adopted_once() {
        let dir = std::env::temp_dir().join(format!("nh-adopt-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("res")).unwrap();
        std::fs::create_dir_all(dir.join("models")).unwrap();
        let old = dir.join("res").join("m.gguf");
        let dest = dir.join("models").join("m.gguf");
        std::fs::write(&old, b"0123456789").unwrap();
        assert!(!adopt_file(&old, &dest, 11), "wrong size: left alone");
        assert!(old.exists() && !dest.exists());
        assert!(adopt_file(&old, &dest, 10));
        assert_eq!(std::fs::read(&dest).unwrap(), b"0123456789");
        assert!(!old.exists(), "moved, not copied");
        std::fs::write(&old, b"9876543210").unwrap();
        assert!(!adopt_file(&old, &dest, 10), "a model already in place is never replaced");
        assert_eq!(std::fs::read(&dest).unwrap(), b"0123456789");
        assert!(!adopt_file(&dir.join("missing"), &dir.join("models").join("x"), 10));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn download_messages_are_plain() {
        use reqwest::StatusCode;
        assert!(http_error(StatusCode::SERVICE_UNAVAILABLE).contains("busy"));
        assert!(http_error(StatusCode::TOO_MANY_REQUESTS).contains("busy"));
        assert!(http_error(StatusCode::NOT_FOUND).contains("isn't working"));
        assert!(retryable(StatusCode::BAD_GATEWAY) && !retryable(StatusCode::FORBIDDEN));
        let full = std::io::Error::from_raw_os_error(if cfg!(windows) { 112 } else { 28 });
        assert!(io_error(&full).contains("drive is full"), "{}", io_error(&full));
        let m = space_error(8_000_000_000, 3_000_000_000);
        assert!(m.contains("8.0 GB") && m.contains("3.0 GB free") && m.contains("Free up 5.0 GB"), "{m}");
        // Joining needs one extra piece, not a second copy of the whole file.
        assert_eq!(space_needed(16_000_000_000, 0), 16_000_000_000 + PIECE + 200_000_000);
        assert_eq!(space_needed(16_000_000_000, 16_000_000_000), PIECE + 200_000_000);
        assert_eq!([1, 2, 3, 4, 5, 9].map(|n| backoff(n).as_secs()), [2, 4, 8, 16, 30, 30]);
    }

    /// A join that was cut off (app closed while "Checking the download") carries on: the whole pieces
    /// already in the half-joined file are kept, the rest are joined, and the SHA-256 still checks out.
    #[test]
    fn a_cut_off_join_carries_on() {
        let dir = std::env::temp_dir().join(format!("nh-join-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dest = dir.join("file.gguf");
        let size = 2 * PIECE + 1000;
        // All zeros (sparse files, so the test needs little disk until the join).
        let set = |p: PathBuf, len: u64| std::fs::File::create(p).unwrap().set_len(len).unwrap();
        set(joining_path(&dest), PIECE + 5); // one whole piece joined, a few bytes of the next
        set(piece_path(&dest, 0), PIECE); // already in the joined file: removed
        set(piece_path(&dest, 1), PIECE);
        set(piece_path(&dest, 2), 1000);
        assert_eq!(joined_pieces(&dest, size), 1);
        assert_eq!(partial_bytes(&dest, size), size);
        let mut h = Sha256::new();
        let zeros = vec![0u8; 1 << 20];
        let mut left = size;
        while left > 0 {
            let n = left.min(zeros.len() as u64) as usize;
            h.update(&zeros[..n]);
            left -= n as u64;
        }
        let sha = hex::encode(h.finalize());
        let app = tauri::test::mock_app();
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        // Nothing is left to download, so the address is never used (nothing listens there).
        let joined = rt
            .block_on(fetch_checked(app.handle(), "t", "http://127.0.0.1:9/x.gguf", &dest, size, &sha, Arc::new(AtomicBool::new(false))))
            .unwrap();
        assert_eq!(std::fs::metadata(&joined).unwrap().len(), size);
        assert!((0..3).all(|i| !piece_path(&dest, i).exists()), "pieces are gone");
        remove_partial(&dest, size);
        assert!(!joining_path(&dest).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A server that stops sending in the middle of a piece: after STALL the piece reconnects and finishes.
    #[test]
    fn a_stalled_connection_reconnects() {
        use std::io::{Read, Write};
        let body: Vec<u8> = (0..200_000u32).map(|i| (i % 253) as u8).collect();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let served = body.clone();
        std::thread::spawn(move || {
            for (n, stream) in listener.incoming().enumerate().take(4) {
                let Ok(mut s) = stream else { continue };
                let mut buf = [0u8; 4096];
                let len = s.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..len]).to_string();
                let range = req.lines().find_map(|l| l.to_lowercase().strip_prefix("range: bytes=").map(String::from)).unwrap_or_default();
                let (a, b) = range.trim().split_once('-').unwrap_or(("0", ""));
                let a: usize = a.parse().unwrap_or(0);
                let b: usize = b.parse().unwrap_or(served.len() - 1);
                let part = &served[a..=b];
                let head = format!("HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {a}-{b}/{}\r\n\r\n", part.len(), served.len());
                let _ = s.write_all(head.as_bytes());
                if n == 0 {
                    // First connection: half the piece, then silence (connection kept open).
                    let _ = s.write_all(&part[..part.len() / 2]);
                    let _ = s.flush();
                    std::thread::sleep(STALL + std::time::Duration::from_secs(5));
                } else {
                    let _ = s.write_all(part);
                }
            }
        });
        let url: &'static str = Box::leak(format!("http://127.0.0.1:{port}/file.gguf").into_boxed_str());
        let dir = std::env::temp_dir().join(format!("nh-stall-{port}"));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("piece");
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let got = Arc::new(AtomicU64::new(0));
        rt.block_on(fetch_segment(client, url, path.clone(), 0, body.len() as u64 - 1, got.clone(), Arc::new(AtomicBool::new(false))))
            .unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), body);
        assert_eq!(got.load(Ordering::Relaxed), body.len() as u64);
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
