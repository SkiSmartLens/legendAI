# Security review (n-security)

A defensive review of New Horizon's own code: what a web page, a prompt-injected model or another
program on the computer could make the app do. Each finding has a severity (high, medium, low), the
place in the code, and whether it was fixed on this branch or needs a decision.

Line numbers are for the n-security branch.

## Fixed on this branch

### HIGH: any website could read the web page's key and chats through the preview frame
- `src-tauri/src/browser.rs:213` (`frame_policy`), used at `browser.rs:286`.
- The browser page server (127.0.0.1:8789) served `/frame/frame.html` with no `frame-ancestors`.
  Any website could put that address in its own iframe, become the frame's parent, post HTML to it
  (the frame trusts its parent) and so run script in the `http://127.0.0.1:8789` origin. That
  script could read localStorage (the `nh-web-key` key for the local API, and saved chats) and send
  it back to the website.
- Fix: the frame's HTML now carries `sandbox allow-scripts` (an opaque origin even when opened
  directly) and `frame-ancestors http://127.0.0.1:<port>` (only New Horizon's own page may frame
  it). Rust test in `serves_page_and_frame` checks both.

### MEDIUM: dangerous commands could hide inside `bash -c`, `eval`, `cmd /c`, PowerShell or xargs
- `src-tauri/src/coder.rs:335` (`check_command`), `:341` (`inner_command`), `:365` (`check_command_at`), `:392`.
- The command check looked at the outer program only, so `bash -c 'rm -rf /'`, `eval "rm -rf ~"`,
  `cmd /c rd /s /q C:\`, `powershell -Command Remove-Item -Recurse ~` passed it.
- Fix: the text given to sh/bash/zsh/dash/ksh/fish/ash/busybox `-c`, `cmd /c /k`, PowerShell
  `-Command`, `eval`/`iex` is checked as a command of its own (three levels deep at most).
  Encoded PowerShell commands, `xargs rm/mv`, and `rm/mv` with `` `…` `` or `$(…)` are refused
  because their targets can't be known in advance. Test `hidden_commands_are_checked_too`.

### MEDIUM: "Open" on a file in a folder could run a program or script
- `src-tauri/src/folders.rs:522` (`RUNS_AS_PROGRAM`, `runs_as_program`), `src-tauri/src/agent.rs:629`.
- `folder_open_file` handed any file to the system opener. An AI-written `.hta`, `.js`, `.bat`,
  `.lnk` (Windows), `.command`, `.app` (Mac) or an executable file would run.
- Fix: such files open their folder instead, with a short message. Test `programs_are_not_opened`.

### LOW: `run_tool("run_command")` skipped the command check
- `src-tauri/src/lib.rs:554`.
- The page always runs commands through `terminal_run`, which checks them, but the `run_tool`
  path did not. It now calls `coder::check_command` first (defence in depth).

### LOW: approval cards could hide what is really run or typed
- `src/main.js:1320` (`showHidden`), `main.js:1353`; `src/coder.js:617`, `coder.js:649`.
- Invisible and direction-changing characters (zero-width spaces, RTL overrides, control
  characters) were shown as nothing, so a command could look different from what runs. Plugin tool
  arguments were cut at 160 characters and `browser_type` text at 120.
- Fix: such characters are written out as `⟨U+200B⟩`; long plugin arguments and typed text are
  shown in full (scrolling box) before Allow. jsdom tests: `security/test.mjs`, `coder2/coder-test.mjs`.

### LOW: the browser extension accepted a pairing for another server
- `browser/extension/background.js:90`.
- `nh-connect` took any loopback `base` address from a loopback page, so a page on another local
  port could point the extension at a server of its own. It now needs `base` to be the sending
  page's own origin. jsdom test: `security/ext.mjs`.

### LOW: crash log could keep quoted chat text
- `src-tauri/src/crashlog.rs:47` (`redact`).
- Panic messages can quote values (for example a slice of the message being parsed). Back-quoted
  text and long double-quoted text are now replaced by "(text left out)". Test
  `notes_leave_out_quoted_text`.

### LOW: key files briefly world-readable, tunnel token readable by others
- `src-tauri/src/api.rs:120` (`write_private`), used by `api.rs:110`, `browser.rs:165`, `share.rs:100`.
- `api.json` and `browser.json` were written and then made private, so they were readable for a
  moment; `share.json` (which holds the Cloudflare tunnel token) was never made private. All three
  are now created with mode 600. Test `key_files_are_private` (Unix).

### LOW: tunnel token visible in the process list
- `src-tauri/src/share.rs:273` (`tunnel_command`), `share.rs:402`.
- `cloudflared tunnel run --token …` showed the token to every user of the computer (`ps`). It is
  now passed in the `TUNNEL_TOKEN` environment variable. Test `tunnel_token_stays_off_the_command_line`.

### MEDIUM: the model engine has no key and open CORS (fixed in n-enginekey)
- `src-tauri/src/enginekey.rs`, `lib.rs` (`start_engine`), `api.rs` (`forward`), `share.rs`, `src/enginelink.js`.
- Each engine start now gets a new random key (32 random bytes, memory only), given in the engine's
  `LLAMA_API_KEY` environment variable rather than `--api-key`, so it is not in the process list. Checked in
  the source of both engines (common/arg.cpp: llama.cpp v1.1.1 and the BitNet fork's llama.cpp 1f86f05 read
  that variable): every route except `/health` (and BitNet's `/models`) then answers 401 without
  `Authorization: Bearer <key>`, including `/slots` and `/props`.
- The BitNet fork runs its CORS preflight (OPTIONS) through the key check (401) and sends
  `Access-Control-Allow-Headers: *`, which browsers don't apply to Authorization; so no web page, the app
  window included, can send it the key directly. The app window therefore sends its engine requests through
  the app (`engine_fetch`, streamed back over a Tauri channel), which adds the key; the page never has it.
  api.rs (the API, the browser page's server, the extension, Share's API) and share.rs add it themselves.
- If an engine exits within 30 s with an error about the key, it starts again without one for the session
  and the engine log says so. Tests: `enginekey::tests`, `api::tests::forwarded_requests_carry_the_engine_key`,
  jsdom `enginekey/test.mjs`. Not run against a real engine here (no model runs).

### LOW: the extension's typing approval showed only 200 characters (fixed in n-enginekey)
- `browser/extension/chat.js` (`approve`, the `type` action).
- The card now shows the whole text in a scrolling box (`pre.approve-full`, keyboard-scrollable), with
  hidden characters written out as `⟨U+200B⟩`, like the app's cards. jsdom: `merged-browser/test.mjs`.

## Needs a decision (not changed)

### MEDIUM: one approval covers the rest of the chat, even after reading untrusted text
- `src/coder.js:440-457` ("Allow for this chat", and `coderAuto` per folder), `src/main.js:139`,
  `main.js:1388-1397` ("Always allow this session").
- After one Allow, later commands and changes run without a card, including after the model has
  read a web page or file that tries to steer it (prompt injection). Options: allow per command
  text instead of per kind, or ask again after a web read. Changes how the feature works.

### MEDIUM: the command check is a heuristic
- `src-tauri/src/coder.rs:335`.
- `python3 -c "shutil.rmtree(…)"`, `git clean -fdx`, `cat ~/.ssh/id_rsa` and similar still pass.
  The approval card is the real boundary; this matters together with the finding above.

### LOW / MEDIUM: AI file reads need no approval
- `src-tauri/src/lib.rs:549-550`, `coder.rs:57` (`locate`).
- Reads stay inside the chosen folder (symlinks included), but if the chosen folder is the home
  folder or a drive root, the AI can read `~/.ssh`, `.env` files and browser profiles. Option: warn
  when such a folder is chosen, or refuse a short list of secret paths.

### LOW: web search runs without approval
- `src/main.js:1283` (`NEEDS_APPROVAL` has no `web_search`).
- A steered model can send any text (for example something it read in a file) to the search
  engine. Settings describe searches as "questions you choose". Option: show searches in the card
  before they are sent, or reword the setting.

### LOW / MEDIUM: cloudflared is downloaded without a checksum
- `src-tauri/src/share.rs:306-317`.
- It comes from Cloudflare's GitHub "latest" release over https, with no pinned SHA-256. Option:
  pin a version and its checksums like the other downloads.

### LOW: plugin presets run the newest package
- `src-tauri/src/mcp.rs:61-62` (`uvx mcp-server-fetch`, `npx -y @modelcontextprotocol/server-filesystem`).
- A bad release of those packages would run on the next start. Option: pin versions.

### LOW: preview "Open in browser" runs the AI's page in the default browser
- `src-tauri/src/preview.rs:360`.
- The page is written to a temp file and opened as `file://`, outside the sandbox. It only happens
  when the person presses the button. Option: say so on the button, or serve it through the
  sandboxed frame server.

### LOW: share server keeps a counter per address forever
- `src-tauri/src/share.rs:142`, `:188`.
- The per-address rate-limit map is never trimmed, so many addresses slowly use memory.

## Checked and fine
- Local API (`api.rs`): binds 127.0.0.1; `/v1` needs a 160-bit key compared in constant time;
  `serve_local` checks the Host header (DNS rebinding); `/pair` (`api.rs:335`) answers JSON only,
  with no CORS, checks Origin, and uses a one-time 128-bit code that lasts two minutes.
- Browser page server (`browser.rs`): Host check, 127.0.0.1 only, same key rules.
- Preview (`preview.js:317`, `preview-frame.html:11`): `sandbox="allow-scripts"` without
  same-origin, messages only from the parent, frame CSP allows no network. Tauri's invoke key keeps
  `invoke` out of the frame. Pyodide and vendor files are pinned by SHA-256 (`preview.rs:38-41`).
- Paths (`coder.rs:57`): stays inside the folder through symlinks and dangling links; writes outside
  need the exact path and a separate approval. Store names (`store.rs`) and picture names
  (`imagegen.rs`) are allow-listed.
- Downloads: models, vision, voice, picture and speed files are https from pinned revisions and
  checked by SHA-256 (`models.rs:35`). The updater checks the minisign signature after download and
  at install (`updates.rs:132`).
- Rendering: chat markdown escapes HTML, links are https only and open through `web_open`
  (http/https only); the app CSP blocks inline scripts.
- `coder_open_url` opens localhost only; `chrome.rs` refuses non-http(s) and uses a random
  DevTools port.
- Size limits: documents 20 MB, zip entries 100 MB (the zip crate also refuses an entry larger than
  its declared size), voice input is cut to its maximum length.
- "Allow for this chat" answers are not saved to disk (`slimChat` keeps only chosen fields).

## Not checked
- The CSP `sandbox` and `frame-ancestors` behaviour was checked by tests on the header, not in a
  real WebView or Chrome.
- Tauri's protection of `invoke` from iframes is taken from Tauri 2's design, not tested here.
