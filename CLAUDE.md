# Legend AI: notes for Claude

Private, offline AI desktop app (v0.3). Tauri 2 shell + two engine sidecars +
models. See README.md for features and build steps.

## Facts learned the hard way (don't undo these)
- microsoft/BitNet is pinned to commit 01eb415 (March 2026) in `scripts/build_engine.py`.
  Newer commits (July 2026+) switch the llama.cpp submodule and give garbled answers
  with the published `ggml-model-i2_s.gguf`.
- The BitNet engine must be built with explicit CPU flags (`-mavx2 -mfma -mf16c`,
  `/arch:AVX2`, `-mcpu=apple-m1`). With `GGML_NATIVE=OFF` and no flags, its kernels
  compile without their fast paths and the model answers with nonsense.
- The pinned BitNet needs a one-line `const` patch for current clang (`patch_sources()`).
- The BitNet engine version does not accept `--no-webui`.
- The BitNet model's chat template ignores system messages.
- `gguf-server` is llama.cpp tag v1.1.1. It needs `--jinja` for Gemma 4 tool calling.
- Legend AI Pro file: unsloth/gemma-4-12B-it-qat-GGUF, `gemma-4-12B-it-qat-UD-Q4_K_XL.gguf`,
  6,716,356,800 bytes, SHA-256 90fd44e2…c370 (full value in models.rs).

- Legend AI Plus file: tiiuae/Falcon3-10B-Instruct-1.58bit-GGUF `ggml-model-i2_s.gguf`,
  3,991,393,696 bytes, SHA-256 e37945ee…139c1f. Runs on the pinned BitNet engine.
  Hugging Face throttled a single download stream to ~1–2 MB/s once; 8 parallel ranges were fast.
- Share online: share.rs serves web-demo/index.html on 127.0.0.1:<port> (default 8787) and runs
  cloudflared (PATH, else downloaded from GitHub releases "latest" to app data/bin).
  Quick tunnels from shared cloud IPs can get "429 Tunnelstore request failed"; the app explains it.

## Tested on Linux (2-vCPU cloud VM, 8 GB RAM), 2026-12-10
- BitNet engine: ~7 tokens/s, ~1.5 GB RAM. Correct answers.
- Workspace mode with Gemma 4 (tested with the E2B sibling; 12B too large for the test VM):
  listed folder → read file → asked approval → wrote file → correct answer.
- Plugins: `@modelcontextprotocol/server-filesystem` started, listed 14 tools, read a file.
- Web demo / in-app sharing server: answers, per-visitor limit, engine not exposed.
- Falcon3 10B 1.58-bit: correct answers, ~3.5 tokens/s on 2 vCPUs, ~4.6 GB RAM.
- Gemma 4 12B: real download with pause/resume/checksum passed; inference OOM on the 8 GB VM (expected).
- Not yet run: a live Cloudflare tunnel (test VM was rate-limited by trycloudflare).
- Not yet run: Windows and macOS builds (GitHub Actions).

- Model downloads: 6 parallel ranged connections per file, per-piece resume, joined + SHA-256
  checked at the end (models.rs). Measured 4 GB in 93 s on the test VM.

- Windows signing: release.yml signs with Azure Artifact Signing (trusted-signing-cli via a
  generated `--config src-tauri/tauri.windows-sign.json`) only when the AZURE_* secrets exist;
  setup steps for the owner are in docs/WINDOWS-SIGNING.md. Azure free/trial subscriptions
  can't use Artifact Signing.

## Known gaps
- Intel Macs not built. Installers unsigned. No payments/license keys. No auto-update.

## Related work (outside this repo)
- Website and app screen designs: https://claude.ai/artifact/UgHgQpBqT61BdaJLGNsboV
- Business roadmap doc: https://claude.ai/artifact/VUUjycfyRRp5SLUiEQcZWZ
- Public website: `website/` (static), deployed by Cloudflare (Workers & Pages project "legendai",
  `npx wrangler deploy`, config in wrangler.jsonc) on every push to main. It is a hand export of
  the design canvas: prices say "Free", contact goes to GitHub issues, download buttons use the
  permanent release names uploaded by release.yml (LegendAI-Windows-Setup.exe,
  LegendAI-Mac-AppleSilicon.dmg, LegendAI-Linux.AppImage).
- website/index.html is now edited directly (it is the source of truth; the design canvas is only a
  reference). Its download buttons (`.dl-btn[data-os]`) have static fallback hrefs, and a small
  script asks the GitHub API for the newest release holding each file (preferring the permanent
  `downloads` release that release.yml updates only after an upload finishes). A missing file
  shows "Coming soon" (the Mac button turns on by itself once a .dmg exists).
- Never point the website at `releases/latest/download/...`: a new release becomes "latest" before
  its files finish uploading, and the links 404 (this happened with v0.2.5).
- GitHub's macOS arm64 runners often have no capacity ("job was not acquired by Runner"); the Mac
  job then gets cancelled. Retrying later works; it isn't a build error. To retry only the Mac
  build for the current version, edit `.github/build-mac` and push (runs .github/workflows/mac.yml).
- Installers: changing `version` in package.json on main runs release.yml, which tags vX.Y.Z and
  publishes them (tag pushes from Claude sessions are refused, so releases are triggered this way).
  Keep the version in package.json, src-tauri/Cargo.toml and tauri.conf.json the same.
