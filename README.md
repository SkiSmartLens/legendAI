# New Horizon (formerly Legend AI)

A private, offline AI desktop app for Windows, Mac and Linux.

| Model | What it is | Size | Memory | How users get it |
| --- | --- | --- | --- | --- |
| **New Horizon** | Microsoft BitNet b1.58 2B4T, 1.58-bit (MIT) | 1.2 GB | 4 GB | Inside the installer |
| **New Horizon Plus** | TII Falcon3 10B Instruct, 1.58-bit (TII Falcon License) | 4.0 GB | 8 GB | Download in the app |
| **New Horizon Pro** | Google Gemma 4 12B, 4-bit QAT (Apache 2.0) | 6.7 GB | 16 GB | Download in the app |

Switch models from the menu at the top of the app (one click for downloaded models). **Download all**
gets every model in one go, one after another in the background, over 6 parallel connections per
file (~40 MB/s measured), with pause/resume and a SHA-256 check.

**Modes**
- **Chat:** ask anything, attach a text file. Works with both models.
- **Workspace** (New Horizon Pro): pick a folder; the AI lists, reads and searches files, writes files and
  runs commands. It asks before writing or running anything ("Allow / Always allow this session / Deny").
- **Plugins:** local MCP servers (the standard Cline and Claude use) add tools in Workspace mode.
  Set them up in **Plugins** in the sidebar. Many plugins need Node.js installed.

**Model and effort picker** (under the message box, like Claude): switch models in one click and
choose how hard the AI tries: Quick, Balanced or Thorough (New Horizon Pro thinks before answering).
Each model shows the memory it uses, and the real figure measured on this computer.

**API keys** (sidebar): an OpenAI-compatible API for your own programs at
`http://127.0.0.1:8788/v1`, protected by a key. Optionally reachable through Share online.

**Use in browser** (sidebar): chat with the AI from any browser on the same computer.
*Open in my browser* opens New Horizon's chat page (served by the app at `http://127.0.0.1:8788/`).
*Get the extension* saves a Chrome/Edge/Brave extension to Downloads: a side panel that can
summarize or answer questions about the page you're on, plus right-click "Ask New Horizon".
Details: docs/BROWSER.md.

**Updates:** from 0.4.0 the app downloads new versions by itself and installs them when it closes
(or press Restart now). Setup for the owner: docs/UPDATES.md.

**Share online** (sidebar): one button puts the AI on the internet through Cloudflare, with no
terminal. The app runs a small chat page with limits (questions per visitor per hour, answer
length, a waiting line), downloads Cloudflare's connector the first time, and shows the public
address. Two kinds of address: a free random *quick address*, or the owner's own domain using a
tunnel token from the Cloudflare dashboard. Visitors use whichever model is active.

**Built with:** Tauri 2 (app shell), two local engines run as hidden sidecars on `127.0.0.1`:
`bitnet-server` (microsoft/BitNet, pinned) and `gguf-server` (llama.cpp v1.1.1, Metal GPU on Mac).

## Get installers (no building on your computer)

1. Create a GitHub repository and upload this folder.
2. **Actions → Build installers → Run workflow**, or change `version` in package.json (also in
   `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`) and push to main.
3. After roughly 30–60 minutes, **Releases** has a new release (and the permanent `downloads`
   release that the website links to) with:
   `LegendAI-Windows-Setup.exe`, `LegendAI-Mac-AppleSilicon.dmg`, `LegendAI-Linux.AppImage`.
4. The website asks GitHub for the newest release that has each file, so its buttons never point at
   a file that is still uploading.

## Build on your own computer

Needs Python 3.9+, Node 20+, Rust, CMake, git and clang
(Windows: Visual Studio 2022 with **C++ Clang tools**; Mac: Xcode command line tools).

```bash
npm install
python scripts/build_engine.py   # builds both engines (10–30 min)
python scripts/fetch_model.py    # downloads the 1.2 GB bundled model and checks it
npm run dev                      # run the app
npm run build                    # installer in src-tauri/target/release/bundle/
```

## Online sharing

Built into the app (**Share online**). `web-demo/` holds the visitor page it serves, plus a
stand-alone Python version for running without the app (see `web-demo/README.md`).

## Before you sell it

- **Code signing.** Unsigned installers show "unknown publisher" on Windows, and Mac users must
  right-click → Open the first time. Get a Windows code-signing certificate and an Apple Developer
  account ($99/year), then add the secrets listed in `.github/workflows/release.yml`.
- **Processors.** Built for x86-64 with AVX2 (most PCs since about 2013) and Apple Silicon.
  Intel Macs are not built.
- **Licenses.** `resources/THIRD-PARTY-NOTICES.txt` ships in the app. Credit Microsoft BitNet and
  Google Gemma on your website (already in the footer). Falcon (New Horizon Plus) requires the line
  "New Horizon Plus is built using artificial intelligence technology from the Technology Innovation
  Institute" in public statements, and your terms of use must pass on TII's Acceptable Use Policy.
- **Privacy wording.** The app sends nothing anywhere except: downloading models from
  Hugging Face when the user presses Download, a version check with GitHub at startup, and
  whatever plugins, sharing or API access the user turns on.
- **Payments and license keys** are not built in yet. Sell through a merchant of record
  (Paddle, Lemon Squeezy, Gumroad) and gate the download, or add key checks later.

## Project layout

```
src/                         UI (index.html, styles.css, main.js)
src-tauri/src/lib.rs         engines, model switching, commands for the UI
src-tauri/src/models.rs      model catalog, resumable download with SHA-256 check
src-tauri/src/tools.rs       workspace tools, confined to the chosen folder
src-tauri/src/mcp.rs         client for local MCP servers (plugins)
src-tauri/src/share.rs       Share online: visitor chat server with limits + cloudflared control
src-tauri/src/api.rs         API keys: OpenAI-compatible local API (+ the browser page on /)
src-tauri/src/browser.rs     Use in browser: page, one-time pairing codes, extension files
browser/                     the browser page (page.html) and extension (extension/, chat.js shared)
scripts/build_engine.py      builds bitnet-server and gguf-server
scripts/fetch_model.py       downloads the bundled BitNet model
web-demo/                    online demo page + Cloudflare Tunnel guide
.github/workflows/release.yml  Windows, Mac and Linux installers
```

## Tests that can be run

```bash
cd src-tauri
LEGEND_MCP_TEST=/some/folder/with/notes.txt cargo test --lib mcp -- --nocapture   # plugins
LEGEND_DOWNLOAD_TEST=1 cargo test --lib download_pro -- --nocapture             # 6.7 GB download
LEGEND_SHARE_TEST_ENGINE=<engine port> cargo test --lib -- --nocapture          # sharing server + API keys
```

The whole app, clicked through like a person: see `tests/e2e/README.md`.
The browser page and the extension's side panel in a real browser (WebKitGTK): `tests/browser/run.sh`.
