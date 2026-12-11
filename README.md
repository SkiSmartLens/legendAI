# New Horizon (formerly Legend AI)

A private, offline AI desktop app for Windows, Mac and Linux.

| Model | What it is | Size | Memory | How users get it |
| --- | --- | --- | --- | --- |
| **New Horizon** | Microsoft BitNet b1.58 2B4T, 1.58-bit (MIT) | 1.2 GB | 4 GB | Inside the installer |
| **New Horizon Plus** | TII Falcon3 10B Instruct, 1.58-bit (TII Falcon License) | 4.0 GB | 8 GB | Download in the app |
| **New Horizon Pro** | PrismML Ternary Bonsai 2 9B (Qwen3.5 9B), 1.58-bit ternary (Apache 2.0) | 2.6 GB | 8 GB | Download in the app |
| **New Horizon Ultra** | PrismML Ternary Bonsai 2.5 27B (Qwen3.8 27B), 1.58-bit ternary (Apache 2.0) | 7.7 GB | 16 GB | Download in the app |

Switch models from the menu at the top of the app (one click for downloaded models). **Download all**
gets every model in one go, one after another in the background, over 6 parallel connections per
file (~40 MB/s measured), with pause/resume and a SHA-256 check.

**Modes**
- **Chat:** ask anything, attach a text file. Works with both models.
- **Workspace** (New Horizon Pro or Ultra): pick a folder; the AI lists, reads and searches files, writes files and
  runs commands. It asks before writing or running anything ("Allow / Always allow this session / Deny").
- **Plugins:** local MCP servers (an open standard many AI apps share) add tools in Workspace mode,
  and in chats when switched on in the **Tools** menu. Set them up in **Plugins** in the sidebar.
  Many plugins need Node.js installed.
- **Tools in chat (New Horizon Pro or Ultra):** the Tools menu next to the + button lets the AI use its own
  **terminal** (a side panel you can watch and type in; Ctrl/⌘ \` shows it), **Chrome** (a separate
  window without your logins, for reading and using web pages; needs Chrome or Edge and the internet)
  and your plugins. It asks before running a command, opening a page, clicking, typing or using a plugin.

**Model and effort picker** (under the message box, like Claude): switch models in one click and
choose how hard the AI tries, with Claude's effort levels: Low, Medium, High, Extra high or Max
(from High up, New Horizon Pro and Ultra think before answering; Ultra thinks at three depths).
Under each model's name, in lighter gray, is the real model and its size in parameters ("Ternary Bonsai 2 (Qwen3.5) · 9B").
Each model shows the memory it would need uncompressed (every weight at 16 bits), struck through,
next to what it needs compressed, or the real figure once measured on this computer.

**Projects** (sidebar): group chats about one thing. Each project has its own instructions and a few
small reference files (text or code, 6,000 characters in all), and every chat in it follows them.

**Settings → Personal preferences:** a few lines about you and how you like answers, used in every chat.
**Styles** (in the model menu): Normal, Concise, Explanatory, Formal or Learning (a step-by-step tutor).

**Edit and versions:** edit any message you sent and New Horizon answers again. Try again and edits keep
the earlier versions; flip between them with ‹ 1 / 2 ›.

**Side panel:** code blocks get Open, which shows the code in a side panel to copy or save as a file.
HTML, SVG and Markdown show a preview there (scripts never run). Long answers get Open in panel.

**Attachments:** up to 5 text or code files per message (8,000 characters in all), by the + button or by
dropping them on the chat. A long paste becomes an attachment by itself.

**Chat menu (⋯):** export the chat as Markdown, copy the whole chat, move it to a project, delete it.
Answers use only as much of the chat as the model can see, dropping the oldest messages first.

**Keyboard shortcuts** (Ctrl or ⌘ + / shows them): N new chat, K search, B hide the chat list,
Shift C copy the last answer, Shift E export, ↑ in an empty box edits your last message, Esc stops an answer.

**Use in browser** (sidebar): opens New Horizon in Chrome, Safari, Edge or Firefox on the same computer,
using the model active in the app. A local server on `127.0.0.1:8789` serves the same page with a
private key in the link (`#key=…`, never sent in requests' addresses). Only this computer can open it,
and only with the key; other host names are refused. Chat, projects, styles and effort work there;
Workspace, plugins and model downloads stay in the app. Browser chats are kept by that browser.
It can turn on with the app, and **Make a new private link** stops old links working.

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
  PrismML Ternary Bonsai (Qwen) on your website (already in the footer). Falcon (New Horizon Plus) requires the line
  "New Horizon Plus is built using artificial intelligence technology from the Technology Innovation
  Institute" in public statements, and your terms of use must pass on TII's Acceptable Use Policy.
- **Privacy wording.** The app sends nothing anywhere except: downloading models from
  Hugging Face when the user presses Download, a version check with GitHub at startup, and
  whatever plugins, sharing or API access the user turns on.
- **Payments** are not built in. Sell through a merchant of record (Paddle, Lemon Squeezy,
  Gumroad) and email each buyer a licence key (below).
- **Licence keys and the 14-day free trial** are built in but **switched off**: today everyone
  gets the full app ("Licence: Free version" in Settings). Keys are checked offline (Ed25519
  signatures, no network call). With the switch on, a 14-day trial starts the first time the app
  opens; after it, new chats (also the API, Use in browser and Share online) stop with a
  "Your free trial has ended" screen that takes a key. To switch it on:
  1. On your own computer, once: `pip install cryptography` then
     `python scripts/licence_keys.py make-keys`. The private key is saved to
     `~/.newhorizon-licence/private.key` (the script refuses to save it inside the repository).
     Back it up and never share it: losing it means old keys stop working if you make a new pair.
  2. Paste the printed line `pub const PUBLIC_KEY_HEX: &str = "...";` over the placeholder in
     `src-tauri/src/licence.rs`.
  3. Set `BUY_URL` in the same file to your shop page (https). Left empty, the Buy button stays hidden.
  4. Flip `pub const ENFORCE: bool = false;` to `true` in the same file. (The app refuses to build
     with `true` while the public key is still the placeholder.)
  5. Release as usual (change the version in package.json and push to main).
  For each buyer: `python scripts/licence_keys.py issue --name "Jane Smith" --email jane@example.com`
  (optional `--plan`, `--date YYYY-MM-DD`) and email them the key. `check KEY` shows what a key holds.
  The trial date sits in the app data folder (`licence.json`, plus a copy) with a light tamper check:
  it stops casual edits and clock changes, not a determined person.

## Project layout

```
src/                         UI (index.html, styles.css, main.js)
src-tauri/src/lib.rs         engines, model switching, commands for the UI
src-tauri/src/models.rs      model catalog, resumable download with SHA-256 check
src-tauri/src/tools.rs       workspace tools, confined to the chosen folder
src-tauri/src/mcp.rs         client for local MCP servers (plugins)
src-tauri/src/share.rs       Share online: visitor chat server with limits + cloudflared control
src-tauri/src/api.rs         API keys: OpenAI-compatible local API (+ the extension's connect page on /)
src-tauri/src/browser.rs     Use in browser: the app's own page on 127.0.0.1, behind a private key
src-tauri/src/extension.rs   Browser side panel extension: connect page, one-time pairing codes, extension files
src-tauri/src/licence.rs     Licence keys (offline Ed25519 check) and the 14-day trial; ENFORCE switch (off)
scripts/licence_keys.py      owner's tool: make the key pair once, then a key for each buyer
browser/                     the extension's connect page (page.html) and the extension (extension/, chat.js shared)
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
