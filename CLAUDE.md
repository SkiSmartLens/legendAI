# New Horizon: notes for Claude

Private AI workspace for the desktop (v0.8.0), offline by default, formerly called Legend AI. Tauri 2 shell + two engine sidecars +
models. See README.md for features and build steps.

## 0.8.0: the workspace (branch nh-08, roadmap Stages 1-5)
- Cloud providers with your own key (src-tauri/src/providers.rs): providers.json (no keys) in app data; keys in
  the password store as `provider/<id>`, sent only to `key_for` (the address the key was saved for; a new
  address forgets the key). Adapters: OpenAI and compatible (pass-through, llama.cpp fields dropped,
  max_completion_tokens/reasoning_effort for kind openai), Anthropic Messages and Gemini streamGenerateContent
  (both directions: tools, pictures, thinking; Gemini thought signatures ride in tool call ids `nhsig:<sig>|n`).
  Answers always stream from the provider and come back to the page as OpenAI chunks (`Translator`), or
  whole (`Whole`) for stream:false. One retry without optional settings when a provider refuses one
  (`refused_setting`). Refusals the page understands start with LOCAL_ONLY, CONSENT or LIMIT.
- Privacy enforced in Rust: app-wide Local only; a project's `localOnly`; a project with files or approved
  memory needs its `cloudOk` list to name the provider (ask.js asks once, saves, flushes, retries).
  Share online, the API and Use in browser never reach providers.rs.
- Usage log: db.rs `usage` table (tokens, cost from the person's prices, purpose); monthly limit per provider.
- Page: cloudlink.js (cloud_fetch channel), ask.js `post(body, signal, {route, purpose, project, quiet})`,
  router.js (NHRoute: modes manual/local/best/budget/auto as rules; `overlay(engine)` makes `engine` show the
  answering cloud model so main.js's tools/vision/context checks fit it; `forQuestion`/`endQuestion` in
  main.js send(); `stamp`/`decorate` put "Provider · cloud" and a Why? under answers). The model menu lists
  cloud models, the modes and Compare.
- Sections (shell.js NHShell.register/go): Chat, Projects (projectspage.js), Knowledge (knowledge.js),
  Workflows (workflows.js), Models (modelspage.js: On this computer, Cloud providers, Routing, Usage),
  Extensions. Pages draw into #page-host; `.app.page-open` hides the chat. Old Projects/Models links are
  hidden and redirected. Badge at the top right says where answers run; greeting by time of day.
- Projects: `memory` [{kind, text, status proposed|approved}], `tasks`, `activity`, `localOnly`, `cloudOk`.
  Approved memory goes with chats (`nhProjectMemoryNote`, 1,400 characters, relevance first). "Suggest from
  chats" asks the answering model for `kind: text` lines.
- Working memory: NHWorking.prepare (before sendChat and sendToolChat) summarizes the start of a chat that
  no longer fits (all but the last 4 messages) into `chat.summary {count, text}`; chatMessages skips those
  items and puts the summary in the system message; a note shows it at the top of the chat.
- Workflows: db lists "workflows" and "runs"; steps ask/web/files/tool/approve/coder/save with {{input}},
  {{previous}}, {{step N}}; plugin steps use mcp_grant + mcp_call like chats; approvals drawn by runPage
  (survive leaving the page); retry from the failed step; export/import `.nhworkflow.json`; 3 templates.
- Compare (compare.js): two models side by side (cloud, or local + cloud), review, keep an answer.
- Coder uses a picked cloud model with tools instead of switching to a local one.
- Offline fallback: cloud_fetch tags a connection failure `OFFLINE:`; ask.js `offline()` sends the request,
  cut down by `fitLocal` (no tools if the model has none, newest turns that fit), to the model here when the
  chat's own model was a cloud one (not a model picked for one request). Answers say so (`route.fellBack`).
  Models → Routing has the switch (NHRoute.setFallback).
- Private chats: `chat.private` (chat menu) makes router.js `localOnly` answer for it; ask.js refuses a cloud
  request for a private chat (`opts.chat`, else `current`); memory suggestions and chat-made workflows skip
  or keep them local. A lock in the chat list.
- Go anywhere (jump.js, Ctrl/⌘ K; Ctrl/⌘ Shift F is the old chat search); saved prompts (prompts.js,
  `/` at the start of the message box, Knowledge → Prompts, localStorage `nh-prompts`).
- Workflows also: `check` steps (contains words / a model's yes / any text; a miss ends the run as done and
  skips the rest; {{previous}} skips checks), `watch {folder, seen, done}` (agent.rs folder_new_files: only
  folders added under Ask a folder; arrival = max(mtime, created, ctime); a cursor of time + names at that
  time), files source `new`, a workflow from a chat (chat menu), 4 templates.
- Long project files (retrieve.js): over ~35% of the model's context they go as the BM25-best pieces for the
  newest questions, on the last user message (not the system message, so the prompt's start stays cached).
- Money: a monthly budget for all cloud models (providers.json `monthly_budget`, providers_budget; cloud_fetch
  refuses past it except servers on this computer), Usage tab chart (usage_summary `by_day`).
- providers_detect finds Ollama/LM Studio at their usual addresses for one-click adding.
- Routing learns from Compare: kept answers are `state.picks` {won, lost}; a model 3+ picks ahead becomes
  "best"; within a tier, preference breaks ties. Models → Routing shows and resets them.
- Backup (backup.js): one `.nhbackup.json` with chats, projects (without cloudOk), memory facts, workflows,
  own prompts; never keys. Restore only adds what isn't there (workflows after they're read; no watched
  folders; schedules count from now). Knowledge page buttons and Go anywhere.
- Start screen: "Pick up where you left off" (shell.js, on the `nh:rendered` event main.js render() fires). Also
  "Get started" (startlist.js, hideable; localStorage `nh-start-hidden`).
- Privacy also: a project's reference folder (kv "project-folders") counts like files for `cloudOk`
  (providers.rs `project_allows_with`); Knowledge picks one route before gathering (knowledge.js `routeNow`) and
  leaves out, for a cloud route, private chats, projects it may not read and their folders and private chats'
  folders; ask.js checks the answered chat's project (`opts.chat.project`), not the open chat's.
- Memory has three levels: about you (memory.js), a project's (projectspage.js), a chat's own notes
  (chatnotes.js: `chat.notes`, shown above the messages, in guidance(), Knowledge "Chat notes", More menu,
  chat menu; "Continue in a new chat" summarizes into the new chat's notes).
- Knowledge Ask (knowledge.js gather/answerFrom with sources), a project's Ask (its chats, memory, files and
  reference folder), workflow "knowledge" step. "Ask another model" (NHRoute.answerNextWith), price hint
  beside the model name, model menu find box (more than 8 cloud models), Compare "Combine the best of both".
- Routing rules (router.js `state.rules` {kind code|math|writing|translate|pictures|words, words, key}): in the
  automatic modes the first fitting rule picks the model; a "this computer" rule always keeps it here.
- Projects: due dates on tasks (dueWords/dueSoon; start screen), archive (`p.archived`: out of due lists,
  {{tasks}} and the start screen), starting points (Study/Writing/Research/Coding), cloud cost line.
- Workflows: {{tasks}} (open tasks, Local only projects only for their own workflows), {{today}}, save to the
  project's tasks (list lines, "(due YYYY-MM-DD)"), templates Plan my day, Study guide, Notes to tasks; an
  answer's More menu: Use in a workflow, Remember in project, Add to this chat's notes.
- Chat: Find in this chat (findchat.js, Ctrl/⌘ F on the Chat page, CSS highlights), list grouped by last use
  (`chat.ts`, chatTime/ageBucket), Ctrl 1-6 sections.
- Extensions: plugins running now and what plugins did lately (activity.js, localStorage
  `nh-plugin-activity`: plugin, tool, outcome, chat id only; logged in runToolCall and workflow tool steps).
- Ask my knowledge in a chat (kchat.js: Tools menu mode `knowledge`; knowledge.js `gather(question, room, only,
  route, skip)` parts carry `ref` {chat|project|folder+rel|memory|run|saved}; sources only when the answer cites
  [n]). Knowledge also searches finished workflow results (last step's output; local-only runs never for a cloud
  route) and saved answers (saved.js, localStorage `nh-saved`, Knowledge → Saved, More → Save to Knowledge, in
  backups).
- Message box: `/workflow-name input` runs a workflow (prompts.js workflowItems + capture-phase submit).
- Projects: Bring in earlier chats (`p.recall`; projectspage.js `NHWorking.recall` sets `chat._recall`, never
  saved; chatMessages adds it to the last user message only in the room left); Save a report (Markdown);
  sort/find; files dropped on a project's page join it (NHProjects.dropFiles). sendChat builds messages from the
  chat being answered (swaps `current` around chatMessages).
- Chat export as a web page (main.js chatAsHtml; answers through markdown(), so escaped). Workflows: Duplicate,
  starter templates offered one by one.
- Chat: `chat.model` (chat menu "Model for this chat"; router.js decide, before the project's model; privacy
  wins), message times (`ts` set where items are pushed; main.js msgTime; rowKey has the day), Ask about this
  (quote.js: picked words in an answer go to the message box as a quote).
- Knowledge: earlier questions (localStorage `nh-knowledge-asks`, showAnswer/openRef), Knowledge → Chats bulk
  move / keep here / delete (manageChats). Saved answers live in db kv "saved".
- Workflows: `eachLine` ask steps ({{item}}, list lines of the step before, 30 at most), {{week}} (this week's
  chats; private chats, other Local only projects and other projects that ask first are left out), Weekly review.
- Projects: once-a-day toast for tasks due today or late (localStorage `nh-due-told`).
- Models: Routing "Try a question" (decide for the open chat, nothing sent), Cloud providers "Test all".
- Recently deleted (trash.js; db list "trash"; app only): deleteChat, Knowledge bulk delete and deleteProject
  put entries {id, deletedAt, chat} or {id "p:<id>", project, chatIds}; 30 days, 1000 entries; Put back.
- Cloud before the model here starts: main.js cloudCanAnswer (NHRoute.decide preview with the chat's length),
  router localOk needs baseUrl, send() throws a plain error when the route is local and baseUrl is null, ask.js
  offline() needs baseUrl; firstrun.js useModel(id, {first}) waits for an answer and keeps the cloud pick.
- Check this answer (check.js; item.check {by, text, ts}; makeRow draws it; picker = models that may read the
  chat, the one that wrote it last). Let me know when it's done (attend.js; NHAttend.done after send() and a
  workflow run; window requestUserAttention + setTitle, capabilities allow them; localStorage nh-attend).
- Web pages: websearch.rs `web_page` (web search must be on; safe_url: public https only). links.js reads up to 2
  links of a question into item.files ({name "Page: …", url, text}) after sendChat's live row exists; workflows
  `page` step (pageStep; `onlyChanged` ends the run early when run.pageSeen matches wf.pageSeen, saved only on
  done; Watch a page template); project files with `url` (Read again).
- Word export: docx.js (NHDocx.doc(title).markdown()/text()/heading(); parts() = the .docx's XML parts), the app's
  `save_office_file` packs them (docs.rs office_zip allows only Word and Excel part names, sheet1..sheet50). Used by
  the answer More menu, chat menu #cm-export-docx, canvas #canvas-docx and workflow save steps named *.docx. Excel:
  NHDocx.xlsx([{name, rows}]) (inline strings; numbers, %, $/€/£ formats; 12+ digit codes stay text), tablesIn(md),
  csvRows(text); "Save the table as Excel" in the More menu, workflow saves named *.xlsx (CSV in the browser). No lookbehind regexes in
  page code (older Mac web views can't parse them).
- Canvas: NHCanvas.blank()/openFile() (Go anywhere actions), #canvas-quick buttons (writing only), canvasCount
  (#canvas-count), canvasChange drafts from an empty canvas (`fresh`).
- Math: chat.js texHtml (window.katex from src/vendor/katex.min.js, MathML output, trust off; <menclose> rewritten
  to <mrow class> by notation; readable-text mathHtml when KaTeX fails or a $$ block is still streaming). docx.js
  texToOmml/omml turn KaTeX's MathML into Word OMML (eqArr for aligned rows, m:m for matrices). Inline $…$ and $$…$$
  need TeX in them so money and "($$)" stay text.
- Graphs: graph.js NHGraph (its own parser: no eval; "*i" implicit multiplication, "|(" "|)" absolute values,
  autoX/autoY ranges, at most 60 grid lines); chat.js codeBlock draws ```graph/```plot only for a closed fence.
- Review cards: review.js NHReview (kv "cards" in db.rs KV_KEYS; boxes DAYS [0,1,3,7,16,35,90]; backups carry
  cards, weekly ones without private chats' cards); studyKeep "Add to my review cards"; start screen resume row.
- adjust.js (NHAdjust: "Change this answer", last answer checked when picked; sends a visible follow-up and puts
  the draft back), rate.js (wraps nhAnswerActions; item.rating; NHRoute.recordRating -> picks[key].up/down, liked()
  adds half of up-down), main.js pluginOn(sv) (project.pluginsOff), main.js dispatches "nh:answered" {failed,
  chat} after every send; voice.js talk mode (energy VAD in onaudioprocess, talkChat, listenAgain, speakThen).
- chart.js (NHChart: fromRows/read/svg/block, Chart this table overlay, ```chart in chat.js codeBlock), check.js
  runWeb ("Against the web", web_search + askOnce) and "Fix the answer with this note" (NHAdjust.ask), gpu.rs
  gpu_info (Windows PowerShell Win32_VideoController, macOS sysctl brand, Linux /proc/driver/nvidia or
  /sys/class/drm vendor; cached), docs.rs [Page n] markers for multi-page PDFs (is_page_marker: not counted).
- record.js (NHRecord: own capture like voice.js, cutPiece every PIECE_SECONDS=170 into a serial voice_transcribe
  queue, .rec-bar), canvas.js canvasGrade (Flesch-Kincaid, English, 100+ words), main.js keepDraft/restoreDraft
  (localStorage nh-drafts by chat id + "box"; not private chats; restored after loadStored).
- Practice: practice.js (NHPractice.ROLES: chat notes = the role, a first message with a [part] selected; shown
  with #ideas).
- Weekly backups: autobackup.rs (autobackup.json in app data {dir, last, file}; autobackup_pick uses the folder
  picker; autobackup_write checks the text is a backup and the date, writes .tmp then renames, keeps 5 dated files);
  backup.js autoRun (a minute after start, then every 3 h; skipped while chats load; make({auto}) leaves private chats and Local only projects out) and autoRow in Knowledge. Files: "New Horizon auto-backup DATE ID.nhbackup.json" (ID per install), only those pruned; a failure waits a day.
- Canvas What changed: diffview.js (word LCS with common start/end trimmed, Uint16 table capped at 6M cells,
  then lines; #canvas-diff/#canvas-diffview; canvasButtons calls nhCanvasDiff). Attachment quick actions:
  renderAttachments .attach-actions (hidden while the box has text).
- Calendar: NHProjects.ics(p, tasks) (all-day VEVENTs, RFC 5545 escaping and 75-octet folding, VALARM -6h, 6 PM the evening before);
  checked with the icalendar library.
- Recordings: transcribe.js (NHTranscribe.isAudio/read; AudioContext decodes, NHVoice.toPcm16k, voice_transcribe in
  170 s pieces, "[m:ss] text" lines); readTextFiles sends audio there first.
- Reading .xlsx (docs.rs read_xlsx: shared strings, inline strings, cells placed by reference, "Sheet: name" then
  tab-separated rows) and .pptx (read_pptx: "Slide N:" text plus notes). folders.rs DOC_EXT has them (no longer
  in BINARY_EXT; codeindex still skips them). `doc_check` (ignored test) reads real files named in NH_DOC_CHECK.
- Slides: pptx.js (NHPptx.slidesFrom(md, title) -> [{title, points}], deck(title, slides).parts(); # and ## start a
  slide, 8 points a slide; blank layout with explicit text boxes; office_zip allows ppt parts and slide1..100).
  Checked with python-pptx and LibreOffice (/tmp/pptxcheck.py, /tmp/nh-pptx-parts.json from the page test).
- main.js: copyRich (text/html + text/plain), per-chat unsent text (drafts Map, swapDraft in openChat/newChat),
  #cm-outline Go to a question, chatCost/#cm-cost. prompts.js fills {{today}}/{{time}}.
- Chat menu "Name it from the chat" (#cm-title; askOnce on the first 12 items; local when the chat or its project
  keeps to this computer).
- Usage: by project (usage_summary `by_project`); cloud streams decoded per whole line (`take_line`); tool
  call index capped (MAX_TOOL_CALLS); input estimated from the request when a provider sends no counts.
- Tests: providers:: and db:: Rust tests; tests/smoke/page.cjs loads the whole page in jsdom with a fake app
  and walks every new feature (CI: checks.yml page job). No real provider was called: keys aren't available here.

### Deep reviews before 0.8.0 (Dec 22-23): rules the fixes rely on
- Pages are read only from public addresses: websearch.rs `public_ip` + `public_agent` (the resolver checks every
  address a name gives, on every redirect); builtin read_web_page and chrome.rs `public_address` use the same.
- Nothing is written over a list that couldn't be read: workflows (`readFailed`), trash.js and saved.js (`read`/
  `readOk`), memory.js (merge after adopt). store.js retries a failed write and stays dirty until it lands.
- Weekly backups only from a complete, undamaged start (chatStore/projectStore "file", not NH_STORE_DAMAGED, not
  app-wide Local only); autobackup.rs writes under STATE, syncs and reads back before pruning.
- db.rs moves the database aside only for real damage (`is_damage`), and an empty start never replaces its .bak.
- Tools: runToolCall runs only tools offered for that answer; Stop races every tool step. Plugins: Always allow ends
  on switch off/remove/settings change (page `forgetAllowed`, Rust `permissions::forget`); a plugin gets only
  `plugin/<server>/…` keys; registry keys are secret unless marked otherwise.
- Coder: check_command follows links before `..` (`follow_like_shell`), checks tools' output options
  (`option_targets`), stops judging relative paths after an unfollowable cd, blocks piping into a shell; writes need
  the preview's `before_mark`; non-UTF-8 files are refused.
- Extension: /nh/tabs/* need the pairing secret (api.rs Settings.tabs, header X-NH-Tabs); the API key alone isn't
  enough. Chrome gets its port from DevToolsActivePort (port 0).
- Voice: one microphone start at a time (`starting`, startGen); recordings cut by samples, kept in localStorage
  "nh-recording" until thrown away; voice.rs writes long audio in 180 s parts.
- Engine: one download per model id; no delete while downloading or starting (ENGINE_START); idle unload re-checks
  under WAKE; the Qwen 4 adapter is hash-checked.
- CI also runs `cargo check --lib` with speech (listen) on Linux; the tests leave that feature out.
- Citations: src/cite.js (NHCite) formats MLA 9 / APA 7 / Chicago from `web_meta` (websearch.rs, public pages only);
  sources live in project.sources, or localStorage "nh-cite-sources" with no project; the canvas Cite button
  (`canvasMenu`) inserts with execCommand("insertText") so Ctrl+Z works. Word export uses docx.js `hanging`.

## 0.7.1: groundwork from the audit (branch nh-071)
- One way to ask a model: src/ask.js `NHAsk.post/read` (SSE parsing, stop, raw JSON fallback) used by main.js
  sendChat and toolLoop, assist.js nhAsk, coder.js, sampling.js. Per-model template facts come from the catalog
  (`models::Traits`: qwen, depth scale, stop words; sent in `models`, engine info, /nh/info), read with
  `nhTraits()`; QWEN_MODELS/DEPTH_MODELS/isQwen4 are gone. The extension's chat.js still has its own copy.
- Checks: .github/workflows/checks.yml (node --check, tests/js/*.test.mjs, and `cargo test --lib
  --no-default-features` on Windows, Mac and Linux with stand-in engines from scripts/stub_engines.py); release.yml
  runs it first (`needs: checks`). Run JS tests with `node --test tests/js/*.test.mjs`. In Claude's sandbox the
  4 tests that call 127.0.0.1 need the proxy variables unset.
- Keys: secrets.rs puts plugin keys and the tunnel token in the computer's password store (keyring 3.6:
  Keychain, Credential Manager, Secret Service; a private secrets.json where Linux has none). mcp.json keeps
  `{keychain:plugin/<server>/<NAME>}` markers, resolved only when a plugin starts. Mac: ad-hoc signing means a
  keychain prompt after updates until Developer ID signing.
- Data store: db.rs, `<app data>/store/newhorizon.db` (rusqlite 0.44 bundled, WAL, synchronous=FULL). Chats and
  projects are rows (`store_load/store_save` unchanged for the page; only changed rows rewritten), `chat_text`
  FTS5 trigram index for the sidebar search (`store_search`, main.js `findIds`), `kv` for memory facts and folder
  links (store.js `NHStore.kv.adopt` moves the localStorage copy in once). chats.json/projects.json are moved in
  on first use and kept as `.pre-071`. Backup `newhorizon.db.bak` every 6 hours; a damaged database is kept as
  `.damaged-<time>` and the backup used (`store_note` tells the page). settings.json stays a file.
- Memory: up to 300 facts; when they don't fit the 900-character budget, memory.js `memoryPick` sends the ones
  sharing words with the question (then newest).
- Plugin permissions in Rust (permissions.rs): `mcp_call` runs a tool only if it is a built-in look-up tool
  (`SAFE`, kept equal to plugins.js PL_SAFE by tests/js/permissions.test.mjs), allowed for the session, or has a
  one-time grant from `mcp_grant` (exact arguments, 10 minutes). Plugin Maker's card says Allow runs the code.
- terminal.rs `kill`: libc::kill on the process group. The `kill -TERM -<pid>` program form made procps-ng 4
  signal every process of the user (it ended the CI runner and Claude's container).

## 0.7.0: one-click plugins, any Hugging Face model, Qwen 4 smallest and uncensored (branch nh-070)
- Plugins need nothing installed: runtimes.rs fetches the app's own Node.js v26.15.0 and uv 0.13.15 into app
  data `runtimes/` (pinned SHA-256) the first time a plugin's command is npx/node/uvx; `env_for` points npm and
  uv caches there, `UV_PYTHON_PREFERENCE=only-managed`, `UV_PYTHON=3.13` (3.15 broke markitdown's onnxruntime).
- builtin.rs: 10 plugins run inside the app (command "nh-builtin"), read-only ones skip the approval card
  (plugins.js `nhPluginSafe`). catalog.rs: 27 shown entries (+2 hidden from 0.6), `Entry::with` pins helper
  packages for uvx (`--with mcp==1.30.0` for YouTube: mcp 2 moved FastMCP); Registry search reads
  registry.modelcontextprotocol.io. mcp.json keeps `plugins` (catalog id, name, icon, source) beside `servers`.
- Plugins page: src/plugins.js + plugins.css (Discover / Yours tabs, search, categories, switches, key form).
  The AI is told which plugins are on (`nhPluginNote`) so "do you have plugins?" gets a true answer.
- hfimport.rs: Models -> Search Hugging Face (pasted link or search, GGUF only, public, LFS SHA-256 required,
  pinned to the repo's revision); saved in `custom-models.json`, ids "hf-...", `models::all()` = catalog + those.
  Two-part GGUFs work; 3+ parts are listed but not offered.
- Qwen 4: `qwen4-iq1` (UD-IQ1_M, 16 GB pick, 93.4% on Unsloth's tests vs 93.6% for 2-bit); `qwen4` (2-bit) now
  20 GB. `qwen4-heretic` (synthetic0x Heretic IQ2_M, own base "Qwen4 Heretic" so it is always listed): one file
  with the token table inside (`table_in_file`, left out of the Mac `-cmoe` check), plus the V2 LoRA
  (`models::lora`, `--lora-scaled FILE:1.5`, lora.rs drops it for the session if the engine refuses it; winpath
  keeps the `:1.5`). IQ1_M was skipped on the publisher's own numbers (KLD 1.28, 55.8% same top word).
  Sampling: publisher's 0.7 / 0.85 / 20 / min_p 0.05, no presence penalty.
- Branch check (.github/workflows/check-nh-070.yml) is temporary: remove it before merging to main.

## 0.6.1: Qwen 4 as an optional extra (branch nh-061)
- Catalog: `qwen4` (UD-IQ2_XXS, 16 GB, 8K), `qwen4-iq3` (UD-IQ3_XXS, 24 GB, 16K), `qwen4-iq4` (UD-IQ4_XS,
  32 GB, 32K) from unsloth/Qwen4-35B-A3B-GGUF rev 3260a77d. `optional: true`: never `recommended`, not in
  Download all (main.js `missing`), last in coder.js `coderPick`, and `models::listed` shows only the size
  for this computer's memory (plus any installed one). Website: one card `data-card="qwen4"`, three rows.
- Two files each (`ModelSpec::shard`): part 1 = model, part 2 = the 11.5 GB per-layer token table (same bytes
  for every size, kept per size because llama.cpp finds part 2 by part 1's name; files keep HF's
  `-0000N-of-00002.gguf` ending). `download` fetches part 2 then part 1 with one progress bar (`Span`,
  `fetch_checked_in`); `installed`, `check_on_disk`, `partial_of`, `total_size`, `remove_shard` (delete_model)
  cover both. The table is TENSOR_READ_LAZY and stays on the CPU (qwen4exp.cpp), so no -ot is needed.
- Engine: v1.1.1 (b12977) already has qwen4exp (b12969), so no engine change. Mac only (lib.rs `moe_args`):
  when the model + 1.2 GB doesn't fit the graphics chip's limit (`gpu_budget`: `iogpu.wired_limit_mb` if set,
  else 2/3 of memory up to 36 GB, 3/4 above), `-cmoe --moe-cache-mib <ram GB x 128, 1024-8192>`; restart
  without the cache if the log says "MoE cache" (`no_moe_cache`). The cache needs a GPU backend, so PCs get
  nothing. Mac speed is untested (Unsloth's 2x is on NVIDIA). The app never runs the sysctl itself; the
  16 GB size's detail mentions `sudo sysctl iogpu.wired_limit_mb=13312`.
- Sampling (sampling.rs/js, repeat.js, extension): Unsloth's Qwen 4 numbers; the 2-bit size gets min_p 0.01
  and presence 1.5 in both modes. Depth (template: off, low, high, xhigh): High=low, Extra high=high,
  Max=xhigh, sent only while thinking (the template throws on a depth with enable_thinking false).
- Never downloaded or run by Claude; sizes and SHA-256 from HF's LFS listing.

## 0.6: memory, tabs and your own browser (branch nh-060)
- Memory (idle.rs): the app opens with the model asleep (`idle::asleep`); typing calls engine_wake (main.js
  `wakeEngine`, throttled), and any engine request (enginekey::engine_fetch, api.rs forward, share.rs) loads it
  through `idle::port` -> the waker (lib.rs `ensure_engine`, under `WAKE`). /health and "ready" never wake it.
  `start_idle_watch` unloads after `idle::minutes()` (memory.json `idle_minutes`, 5/15/30/60/0 = never; 0
  loads at launch). `idle::Busy` holds it loaded during an answer. Settings rows: src/memuse.js (Free memory now).
- Picture reader: vision.rs `want()` adds --mmproj only when a picture is sent (`idle::has_pictures`). Faster
  answers: speed.rs `chosen()`.
- Browser bridge (tabsbridge.rs): the extension long-polls GET /nh/tabs/next (key + X-NH-Extension) and posts
  POST /nh/tabs/result. chrome.rs `call()` sends Workspace's browser_* steps there while it's connected
  (`chrome_available` = "your browser"), else the separate Chrome window. Coder gets browser_* tools only then
  (coder.js `coderBrowser`). Approvals stay in the app; background.js refuses password/card fields.
- Extension: pagefns.js (page helpers, shared by background.js and the side panel), manifest has tabs,
  tabGroups, alarms and all-sites host access (needed for the app's steps without a click). Side panel:
  "Use open tabs" picker (up to 8, read together), tab tools list/switch/new/close/group, each approved.
- Setup: extension_setup opens the connect page and the extensions page in the person's Chrome/Edge/Brave
  (chrome.rs `open_in_your_browser`, `browser_kind`); browserpanel.js copies the folder path.
- Mac: movemac.rs offers Move to Applications once (ditto, older copy to Trash, relaunch).
- Not checked on a real machine: Windows user names with accented letters (n-winpath fix), Move to Applications.
- Tests: jsd-063/ext06 (work loop, tab picker, asleep/memory), branch CI ran cargo tests on all three.

## Small installers: the starter model downloads on first start (0.5.7, branch nh-057)
- The starter model (legend, BitNet b1.58 2B4T i2_s, 1,187,801,280 bytes, SHA-256 4221b252...) is no longer
  inside the installer: it made every installer and every update about 1 GB. Its catalog entry now has a pinned
  Hugging Face URL (revision a1f2f1c7, checked by CI on Dec 11 2026: same size and SHA-256 as the old bundled
  file). release.yml and mac.yml no longer run fetch_model.py or repack_i2s_arm.py; on a Mac the app repacks the
  download itself (armpack.rs, like Plus). tauri.conf.json ships only resources/models/MODEL-LICENSE.txt.
- Start: lib.rs first_model() picks the saved model, else legend, else any installed model. None installed:
  engine_info.error = NEEDS_MODEL and needs_model = true; src/firstrun.js (after setup.js) queues the legend
  download, shows progress in the status line and the start screen, Continue/Try again buttons, and calls
  useModel when a model is installed.
- Updating from 0.5.6 or older: models::adopt_old_starter moves a copy an update left in resources/models/
  into the models folder (Windows/Linux; not Mac, whose bundle is replaced whole and whose copy was repacked).
  If the update removed it, the app downloads it once.
- delete_model refuses to remove the only installed model.
- Website: sizes under 1 GB show in MB (site.js bytes()); copy says the model downloads the first time.

## Engines for older PC processors (0.5.8)
- A user's 16 GB Windows PC stopped the engine with code -1073741795 = 0xC000001D (STATUS_ILLEGAL_INSTRUCTION)
  on New Horizon Mini, and the app blamed memory. Ollama ran there: it ships several CPU builds.
- scripts/build_engine.py now builds gguf-server three ways on x86-64 Windows/Linux (X86_LEVELS: full = AVX2+FMA+
  F16C+BMI2, avx, x64), each with every ggml instruction option set explicitly (GGML_NATIVE=OFF turns them on).
- tauri.windows.conf.json / tauri.linux.conf.json list the extra sidecars; the Mac keeps tauri.conf.json's three.
- cpu.rs: `detected()` (is_x86_feature_detected), `gguf_sidecar()`, `step_down()` after an illegal-instruction exit
  (lib.rs Terminated handler restarts with the next build), `starter()` = Mini without AVX2.
- BitNet models and Imagine need AVX2: start_engine / imagegen refuse with a plain message; ModelInfo.cpu_note marks
  them in Models; first_model and recommended() pass over them; firstrun.js takes engine_info.starter.
- engine_stopped() names the processor, not memory, for 0xC000001D and signal 4.

- Low memory (0.5.8): under 6 GB (`cpu::LOW_RAM_GB`, rounded GB, 0 = unknown) the starter and the
  recommendation are Mini (`cpu::starter_for`, `models::recommended`); under 8 GB the llama.cpp models
  run with an 8K context (`sampling::context_for`, LOW_RAM_CONTEXT). Memory messages name Mini
  (`SMALLEST` in lib.rs). PCs never use a graphics card: the Windows/Linux engines are CPU-only builds;
  only Macs pass -ngl 99 (Metal). `models::ram_gb()` reads memory once.

## Easier API key setup (0.5.7)
- The user asked for setting up the API key to be easier. The API keys panel (main.js `openApi`) had a
  separate Save button that turning the API on needed.
- Now the switches and the port save as soon as they change (`saveApi`), and there's no Save button.
- **Copy setup** turns the API on if it's off and copies "Base URL / API key / Model" in one block.
  The model name is the active model's API id (`apiModelId`); the API answers with the active model anyway.
- Two short steps in the panel say where to paste it. Test: jsd-063/apikey.

## Send says why it's off (0.5.7)
- A user typed into Workspace mode with New Horizon Coder and Send stayed dimmed with no reason given
  (no folder chosen yet, or the model still starting).
- `sendBlocker()` in main.js gives the reason in plain words; `updateSend()` shows it in the line under
  the box (`#hint`, a live region, set only when it changes) and as the Send button's title.
- Workspace mode with no folder no longer dims Send: pressing it opens the folder picker, then sends.
  Closing the picker keeps the message in the box and shows a toast.
- Test: jsd-063/sendwhy.

## Smaller models: Mini and Lite (0.5.7)
- `mini` (New Horizon Mini, Ternary Bonsai 2 2B Q2_0, 0.55 GB) and `lite` (New Horizon Lite, Ternary Bonsai 2 4B
  Q2_0, 1.21 GB): PrismML, Apache 2.0, the same family and settings as Pro (llama.cpp engine, thinks by default,
  tools, 16K context, 32K with 8 GB spare, Q8_0 picture readers of 0.36 GB in vision.rs). Picked from PrismML's
  published scores (they beat the BitNet starter on MMLU, GSM8K, IFEval and HumanEval+); never run.
- Catalog order: mini, legend, lite, plus, pro, ultra, titan, coder. `recommended` skips mini and lite, so the
  suggestions are as before. Mini's file name differs from the Faster-answers draft (same bytes) so deleting one
  never deletes the other. Memory numbers (1.4 and 2.3 GB) are estimates worked out in models.rs.
- Lists of model ids live in: sampling.rs (thinks_by_default, for_model, context_for, the settings test),
  src/sampling.js THINKERS, src/main.js QWEN_MODELS, src/repeat.js (presence when thinking),
  browser/extension/chat.js (CONTEXT, NAMES, QWEN, TOOLS, presence), vision.rs PROJECTORS, the website table,
  cards and totals (browser.rs website_matches_the_models), README, THIRD-PARTY-NOTICES.txt, privacy.html.

## Theme (since 0.5.3)
The app opens in dark mode (deep dark blues). The theme button cycles Dark → Light → Match computer and the choice is saved in localStorage key `nh-theme-v2` (src/theme.js, main.js). The old `nh-theme` key from 0.5.0/0.5.1 is ignored on purpose, so everyone starts in dark once.

## Features added on branch nh-features (built on nh-dark-default)
- Storage (all localStorage, keep the names): `legend-ai-projects` ([{id,name,instructions,files:[{name,text}]}]),
  `legend-ai-prefs` (string), `legend-ai-style` (normal|concise|explanatory|formal|learning). Chats gained
  optional `project`, user items gained `files:[{name,text}]` (old `file`+`fileText` still read), and a
  question can hold `alts` + `alt` (earlier versions of the chat from that question on; the shown one
  is `null` in `alts` because it lives in `items`). Chats saved by 0.5.1 open unchanged.
- Instructions (preferences, project, style) go in the system message for Pro; BitNet ignores system
  messages, so for New Horizon and Plus they are put in front of the last question. `fitContext`
  trims the oldest turns to fit `engine.context` (about 3.2 characters per token).
- Use in browser: src-tauri/src/browser.rs serves src/index.html, main.js, styles.css (since n-data: read from
  the app's bundled frontend, see "Saved chats in files" below)
  plus `/web.js` (sets `window.NH_WEB`), `/nh/info` and `/v1/*` (api::handle with the browser key) on
  127.0.0.1:8789. Settings in app data `browser.json` (chmod 600). main.js reads the key from `#key=`,
  keeps it in localStorage `nh-web-key`, and clears the address bar. The page checks the Host header.
- Markdown previews use `iframe srcdoc` with `sandbox=""` (no scripts). Live previews: see "Live preview" below.
- Tests: `node` + jsdom harness (not in the repo) drove the UI in app and browser modes;
  `cargo test --lib browser`. In a sandbox with HTTPS_PROXY set, ureq goes through the proxy and
  local tests get 405: run them with `env -u HTTPS_PROXY -u https_proxy`.
- Tools in chat (Pro only): a Tools menu by the + button switches on Terminal, Chrome and each running
  plugin server (localStorage `legend-ai-tools` {terminal, chrome, plugins:{server:bool}}, all off by
  default). With any on, `send()` uses `sendToolChat` → `toolLoop` (non-streaming, results cut to 3000
  chars and not kept for later turns). Workspace mode uses the same loop; it adds Chrome when switched on.
  Approval needed: write_file, run_command, browser_open/click/type, every plugin tool.
- Terminal (terminal.rs): each command is a fresh `sh -c` / `cmd /D /S /C` started in the tracked folder;
  a `__NH_CWD__` marker line + `pwd`/`cd` carries `cd` over. Lines stream as `terminal-line` events
  {id,text,err}; Stop kills the process group (Unix) or `taskkill /T` (Windows); AI commands time out
  at 120 s, the person's at 600 s. Starts in Documents/New Horizon, or the Workspace folder once chosen.
  `run_command` (Workspace and chat) now runs here; tools::run_command is unused. Error lines can arrive
  after the marker (separate pipe), so they are kept.
- Chrome (chrome.rs): finds Chrome, Edge, Chromium or Brave (or `NH_CHROME`), starts it visible with
  `--remote-debugging-port` and its own profile in app data `chrome-profile`, and talks DevTools over
  `tungstenite`. Pages are read as text (2500-char parts) plus numbered clickable/typeable items marked
  with `data-nh-id`. It refuses non-http(s) addresses and won't type into password boxes. Only tested
  against a fake DevTools server (no Chrome in the test VM).

## PDF/Word attachments and voice (branch f-files-voice)
- docs.rs `read_document`: the page sends the file bytes as a raw IPC body (`invoke(cmd, Uint8Array,
  {headers: {"x-kind": ext}})`) and gets {text, pages, words, kind, scanned}. PDF via pdf-extract/lopdf,
  page by page inside catch_unwind (they panic on odd files); docx/odt via zip + quick-xml 0.42 (str API);
  RTF by a small parser. Pages only for PDF (Word's stored page count is often stale), words otherwise.
  "Scanned" = PDF with fewer than 5 letters per page. 20 MB limit; text cut to the 8,000-character room.
  main.js `readTextFiles` hands such files to src/files.js (`window.NHDocs`); chips show `info`.
- voice.rs: whisper-rs 0.16 (builds whisper.cpp 1.8.3 with CMake, bindgen needs libclang) behind cargo
  feature `listen` (default on; `--no-default-features` hides the microphone). Repo-root
  `.cargo/config.toml` sets GGML_NATIVE=OFF (+AVX2/FMA/F16C) so builds don't use the CI machine's
  AVX-512. Model ggml-base.en.bin from ggerganov/whisper.cpp revision 98aa99a0, 147,964,211 bytes,
  SHA-256 a03779c8…d002, saved in the models folder (never bundled). Chosen from published WER
  (base.en 4.3% LibriSpeech clean vs tiny 7.5%); never run by Claude.
- Microphone: lib.rs `on_permission_request` allows Microphone (WebKitGTK denies unhandled requests),
  voice::enable_microphone switches on WebKitGTK's media stream setting. Mac: src-tauri/Info.plist
  (NSMicrophoneUsageDescription, merged by Tauri) and Entitlements.plist (audio-input, for the hardened runtime).
- src/voice.js: mic button added to `.box-bar` (app only), status line under the attachments, 16 kHz
  16-bit PCM from a ScriptProcessor, 2-minute cap, Esc cancels. Read aloud = speechSynthesis in short
  pieces, added to `.msg-actions` by a MutationObserver (only set text when it changes, or it loops).
  Settings → Voice is injected into the settings panel. localStorage `legend-ai-voice` = voiceURI.

## Pictures and the recommended model (branch f-vision)
- Pictures: vision.rs + src/vision.js. Pro and Ultra get PrismML's Q8_0 vision projectors from the same pinned
  repo revisions (Pro 5b2abb02 `Ternary-Bonsai-2-9B-mmproj-Q8_0.gguf` 624,229,664 bytes SHA-256 e0cb6f69…53db;
  Ultra 28a7093c `Ternary-Bonsai-2.5-27B-mmproj-Q8_0.gguf` 629,246,976 bytes SHA-256 6807ede6…1903; facts from
  HF's LFS listing and PrismML's SHA256SUMS, never downloaded by Claude). Downloaded only when someone attaches a
  picture (`vision_download`, events id `<model>-vision`, cancel_download with that id), deleted with the model.
  start_engine adds `--mmproj` when the file is there; if llama-server can't load it, the engine restarts
  without it for the session. engine_info/nh-info `vision` = running with a projector. Chosen from published
  benchmarks only (PrismML's Bonsai 2 post, 9B vs Qwen3.5-9B: MMMU Pro 68.73/72.43, OCR Bench v2 55.04/58.31,
  RealWorldQA 75.2/80.0, CharXiv 76.2/80.1; Bonsai 2.5 27B card: MMMU-Pro 77.6, RealWorldQA 81.7, OmniDocBench
  90.1). Qwen3.5 vision runs in llama-server since about b8189; we pin b12977. Never run by Claude.
  Chats save only 160 px thumbnails (`items[].images [{id,name,thumb}]`); full pictures stay in memory.
  Pictures go as image_url parts on the last 2 questions that have them; older ones become a text note.
- Recommended model: models.rs `recommended(ram_gb, free_bytes, installed)` (strongest with
  min_ram_gb <= RAM, uses_gb <= 60% of RAM, and download + 2 GB <= free disk), sent by list_models as
  `recommended`. src/recommend.js: one first-run card (localStorage `legend-ai-recommend-seen`) and badges.
- jsdom harness: main.js, vision.js and recommend.js must be eval'd as ONE script (page scripts share
  top-level let/const; separate window.eval calls don't).
- Left out on purpose: images (small models can't see them; Pro needs an untested vision file),
  voice typing (no offline speech engine). Web search and memory were added later (branch f-assist, below).

## Making pictures: New Horizon Imagine (branch f-imagegen)
- Engine: stable-diffusion.cpp `sd-cli` sidecar (MIT), pinned tag master-1218-1f84309 (commit 1f843098) in
  build_engine.py `--engine image` (only the ggml submodule; no web UI, OpenSSL, WebP/WebM; Metal embedded on
  Mac, AVX2 baseline on x86). release.yml and mac.yml have one extra step for it; CI checks need
  `touch binaries/sd-cli-$T` (check-nh-055.yml doesn't have it yet).
- Model (imagegen.rs FILES, pinned HF revisions, sizes and SHA-256 from HF's LFS API, never downloaded or run
  by Claude): leejet/Z-Image-Turbo-GGUF c61c0e42 `z_image_turbo-Q4_K.gguf` 3,864,250,304 (14b375ab…6fbd);
  unsloth/Qwen3-4B-Instruct-2507-GGUF a06e946b `Q4_K_M` 2,497,281,120 (3605803b…e597); Comfy-Org/z_image_turbo
  6fc90a3b `split_files/vae/ae.safetensors` 335,304,388 (afc8e282…9e38). Total 6.7 GB. Picked from published
  results only: Artificial Analysis open-weights text-to-image Elo 935 (FLUX.2 klein 4B 836, FLUX.1 schnell 743),
  Z-Image paper (arXiv 2511.22699) GenEval 0.82, DPG 84.86, CVTG-2K 0.86. uses_gb 7.3 and CPU times from
  ai-suka.pages.dev (sd.cpp, Ryzen 5 4650U: 512x512 ~6 min, 1024x576 ~12 min, 3 steps); full_gb 21.3 = BF16
  files + working memory. Better-ranked open models were too big or not permissive (FLUX 3 Klein licence).
- Runs: 8 steps, cfg 1.0, `--mmap --max-ram <free GiB - 1.5>`, 1024 px on macOS, 512 px elsewhere; progress
  from sd-cli's `| 3/8 - …s/it` lines (raw output, they end in \r) as `image-progress` events. Output PNG
  in app_data/pictures (newest 300 kept); the chat saves {file,prompt,seed,width,height,thumb} and reads
  the file back with image_read. Download events use ids imagine-dit/te/vae; cancel_download id `imagine`.
- Frontend src/imagine.js: keyword rules (`imgRequest`, refuses questions like "how do I draw…?"),
  Tools menu "Make an image", model card after the chat models (never switch_model), make_image tool for
  Pro/Ultra behind a switch that is off by default (tool chats don't stream), NHPreview.showImage when present.

## Study, Memory, Canvas, Web search (branch f-assist)
- Own files, loaded after main.js as plain scripts (they share main.js's globals): src/assist.js (shared:
  `nhAsk` streaming helper with optional `response_format` JSON schema and a retry without it on a 4xx,
  the "for your next message" chip `#next-mode`, the Study/Search entries at the top of the Tools menu
  `#assist-items`), study.js, memory.js, canvas.js, search.js, assist.css. All listed in browser.rs `asset`.
  main.js only calls `window.nh*` hooks: nhMemoryNote (guidance), nhDecorate (render), nhAnswerActions
  (answer buttons), nhPickSender / nhAfterSend / nhCanSendEmpty (send), nhExtraTools / nhToolHandlers /
  nhToolsMenu (Pro tools), closeCanvas (side panels take turns). The Pro tools part of the Tools menu is
  `#tools-pro` (hidden in the browser version; Study shows there too).
- Study: one user message with the notes (prompt text, attachments, or a short topic), strict JSON asked
  (quiz {questions:[{q,choices[4],answer 0-3,why}]}, cards {cards:[{front,back}]}), thinking off, temp 0.3,
  ~110 tokens per question. `studyParseJSON` repairs fences, curly quotes, trailing commas, unquoted keys,
  raw line breaks and cut-off endings; `studyQuiz` accepts letter/text/1-based answers. One retry with a
  "only JSON" nudge. Stored on the answer item as `study {kind, items, pos, picks, known, done}`; the
  question item has `study {kind, n}` so Try again remakes it. Never run against a real model (owner's rule).
- Memory: localStorage `legend-ai-remember` {on, facts[]} (NOT `legend-ai-memory`, which is model RAM use).
  Off by default; facts go into guidance() only when on (900 characters max). "remember that ..." only offers a
  chip (memoryFind); saving needs a press.
- Canvas: `#canvas-panel` (a .doc-panel); a one-code-block answer opens as code. Changes stream into the
  textarea; Undo keeps 30 versions; refused when the text is too long for the model's context.
- Web search: websearch.rs, switch in app data `websearch.json` (checked by every `web_search` call, so nothing
  is searched while off). GET html.duckduckgo.com/html/?q=, parses `result__a`/`result__snippet`, skips ads
  (y.js), decodes `uddg`. Page text: https only, public hosts only, redirects followed by hand (max 4, each
  checked), text/html only, 1.5 MB / 8 s cap, scripts/nav/footer dropped, <article>/<main> preferred.
  Sources open with `web_open` (default browser). Pro/Ultra get a `web_search` tool when the switch is on
  (localStorage `legend-ai-websearch-tool`, on by default; note that any Pro tool makes chats non-streaming).
  Not tried against the live DuckDuckGo page from the build VM (host blocked there); parser tested on a fixture.
- Tests: jsdom harness (outside the repo) drives Study, Memory, Canvas and the sources list;
  `cargo test --lib websearch` for the parser, page text and address checks.

## Models, repeats, Faster answers, downloads (branch f-models, 0.5.5)
- Repeat protection (an 0.5.4 answer repeated one line ~200 times). Two layers. Engine defaults in lib.rs
  `repeat_guard`: gguf-server (llama.cpp v1.1.1) `--dry-multiplier 0.8 --dry-base 1.75 --dry-allowed-length 12
  --dry-penalty-last-n 1024 -n 12288`; bitnet-server has NO DRY (checked in its source), so
  `--repeat-penalty 1.1 --repeat-last-n 64 -n 4096`. These cover the API, extension and shared links.
  Per request, src/repeat.js `NHRepeat.options()` (merged into main.js effortOptions and assist.js nhAsk):
  DRY for llama.cpp models (dry_multiplier 0 for Canvas, `copy: true`), presence_penalty 1.5 when not
  thinking / 0 when thinking or JSON (Qwen cards), repeat_penalty 1.1 for BitNet. Plus a stream watch
  (`NHRepeat.watcher`): same line (20+ chars) or same piece (20+ chars, 6+ different characters) more than
  4 times in a row, or a shorter piece filling 300+ characters, stops the request (reader.cancel), keeps the
  first copy and stores `looped: true`; a decorator shows "Stopped because it started repeating itself." with
  Try again. Also in sendChat's tool loop (trim only), Canvas (note), Search, and a copy in
  browser/extension/chat.js. Tested in jsdom with a fake stream (never against a real model).
- `--parallel 1` for gguf-server (one conversation at a time; it used to make 4 slots).
- Ultra: 4-bit conversation memory (`kv4`: `-ctk/-ctv q4_0`), stepping to q8_0 (AppState.kv8) and then
  16-bit (plain_kv) if the engine refuses. uses_gb 9.0 -> 8.7 (arithmetic in models.rs). A smaller Ultra
  file was NOT possible: PrismML's 1.6-bit file is PTQ1_0 (their fork only), no stock TQ1_0 published.
- New Horizon Titan (`titan`, 32 GB computers): Qwen3.8-27B, unsloth/Qwen3.8-27B-GGUF `UD-Q4_K_M`
  pinned to 4af51b35, 16,564,259,744 bytes, SHA-256 1bce504d…c529; context 32K, 8-bit memory; picture
  reader `mmproj-F16.gguf` (927,607,488, cbb841a9…3e3e). Chosen from published benchmarks (GPQA 89.2,
  LiveCodeBench v6 90.3, SWE-bench Pro 61.7 on the Qwen card).
- New Horizon Coder (`coder`, `coder: true` in list_models and engine_info): Ultra's own file (Ternary
  Bonsai 2.5 27B, SWE-bench Verified 75.6 / Terminal-Bench 2.1 60.1 on PrismML's card) set up for code:
  `models::sharing` makes Ultra and Coder one download, one picture reader, one draft; delete refuses while
  either runs; `recommended()` never picks Coder. Its own system prompt belongs to the f-agent work.
- Faster answers (speed.rs, src/faster.js): speculative decoding, optional download per model, a line on
  the model's card in the Models panel (download, then a switch; settings in app data `faster.json`).
  Ultra/Coder: Ternary Bonsai 2 2B Q2_0 (546,689,504 bytes, same Qwen3.5/3.8 tokenizer) with
  `--spec-type draft-simple`; Titan: Unsloth's MTP head (1,369,590,656 bytes) with `draft-mtp`. Args:
  `-md <file> --spec-draft-n-max 4 --spec-draft-n-min 0 --spec-draft-p-min 0.5` (+ q8_0 draft memory, -ngld 99
  on Mac). If an engine using a draft stops, lib.rs restarts it without the draft for the session. Not for
  Pro (PrismML's drafters need their fork), not for BitNet models. Speed-up never measured (no model runs).
  Commands return "restart needed"; faster.js restarts the engine only when no answer is being written.
- Downloads: 8 ranged connections as before; a server without Range support (probe: GET bytes=0-0 not 206)
  falls back to one connection (no resume). The download line (#dl-box) shows MB/s and time left (faster.js).
## New Horizon Coder, Ask a folder, tools out of the box (branch f-agent)
- Rust: coder.rs (pure, unit tested): `locate` resolves a path against the project root following symlinks on
  the existing part (dangling symlinks refused) and says Inside/Outside; `check_command` splits a shell line
  (; && || | & newlines $( ) backticks), tracks cd, and blocks deleting/moving/overwriting outside the root,
  the root itself, drives, sudo, format/mkfs/dd/diskpart, curl|sh. `change` previews (apply=false) or writes a
  whole-file write or search/replace edits (exact, then trailing-space, then re-indented match; CRLF kept;
  "rest of code here" placeholders refused); outside the root only when `allow_outside` equals the full path.
  `overview` = tree + README + package files + scored symbol map within a character budget; `check_plan` =
  the check to run after changes (npm test/build, cargo, go, pytest, else a syntax check or running a small
  script). folders.rs: walk (skips coder::SKIP_DIRS, hidden, binaries, >2 MB text, >20 MB documents), text
  via docs::read for PDF/Word, ~1000-char chunks with line numbers, BM25 (k1 1.2, b 0.75, camelCase split,
  light stemming, filename boost, max 3 hits per file), stored as JSON in app data `folders/<sha256 prefix>.json`,
  re-reads only files whose mtime/size changed; registry `folders/list.json`. agent.rs: the Tauri commands
  (coder_*, folder_*, mcp_presets/mcp_add_preset/mcp_set_enabled), one dev server at a time (killed on exit).
  `terminal_run` takes `ai: true` from main.js's termRun for AI commands, which runs `check_command` first.
  mcp.rs: `disabled` flag per server (skipped by mcp_start), PRESETS (npx/uvx), PATH widened for GUI apps.
- Front end: coder.js (Coder mode = Workspace mode + `coder.on`; menu entry `#coder-items` after
  `#menu-items`; its own non-streaming tool loop with plan step, context trimming, tool calls written as text
  parsed too, approval cards, self-check rounds), folders.js (panel `#folders-panel`, chip `#folder-chip`,
  sender in nhSenders, `search_folder` tool, project folder map `legend-ai-project-folders`, chat map
  `legend-ai-folder-chats`), plugins.js (one-time defaults `legend-ai-tools-defaults`, Files tool
  `legend-ai-tools-files`, new plugin servers switched on in chats, plugins panel sections). Hooks added to
  main.js: nhWorkSender (send in work mode), nhAfterMode (end of updateMode), nhToolCard (addToolCard).
  Auto-approve per folder: `legend-ai-coder-auto`. Window.NHPreview has no "open a URL" call yet, so dev
  server pages open in the default browser (`coder_open_url`, localhost only) unless NHPreview.openUrl exists.
- Never run against a real model (owner's rule). Tests: `cargo test --lib coder folders mcp`; jsdom harness
  (outside the repo) drives Coder mode with a scripted engine (approval cards, blocked command, outside path,
  three failed fix rounds, server), Ask a folder and the plugins panel.

## Coder shortcuts (branch f-coder2)
- codeindex.rs (pure, unit tested): `text_files` walk (coder::SKIP_DIRS, hidden but .github, symlinks,
  folders::BINARY_EXT/SKIP_FILES, .min., >2 MB, 20k files); `Glob`; `search` (regex crate, smart case, 8 s and
  14,000-character caps, grouped per file); regex definition tables per language (JS/TS, Python, Rust, Go,
  Java/C#/C/C++, Ruby, Lua, HTML ids incl. inline script/style, CSS selectors) with body ends by braces,
  indentation or `end`; `SymIndex` cached per project in app data `coder-index/<folders::store_name>`,
  refreshed only for files whose mtime/size changed (INDEX_VERSION); `find_symbol`, `read_symbol`,
  `replace_symbol` (reindents, keeps decorators, CRLF), `insert_code`, `rename_plan` (word boundaries, caps).
- coder.rs: `change_with(How::{Content, Edits, Op})`, `Op::{Symbol, Insert}`; edit search text with "12| "
  line numbers still matches; `UndoFile`/`undo` (refuses if the file changed since); `quick_check` (JSON,
  CSS braces, node --check incl. inline HTML scripts, python compile without .pyc, bash -n; skipped when
  missing); `check_plan` adds tsc/eslint/prettier(soft)/ruff/mypy/black(soft)/cargo fmt(soft)/go vet, never
  installs (`skip` says why, e.g. "pytest isn't installed"). read_lines numbers lines and returns an outline
  for files over 220 lines when no range is given.
- agent.rs: coder_change gains `op`, `undo` id and `check`; coder_undo, coder_search, coder_find_symbol,
  coder_read_symbol, coder_rename (preview, then apply with `expect` = previewed count), coder_starter (refuses
  existing files; React starter copies vendor/ React, ReactDOM, Babel and LICENSES.txt from the app assets),
  coder_docs, coder_starters. Undo list is per session (80 changes).
- coder.js: 15 tools (+ run_code from preview.js), aliases for names small models invent, compact system
  prompt (find, read one definition, change one definition, check), quick-check result fed back (after 3
  fails on one file it tells the model to stop and explain), formatting-only checks reported not fed back,
  check output trimmed to the first errors, read-only steps folded under "Show", Undo on change cards (kept
  on the saved item for this session; main.js passes the item to `nhToolCard`), `coderCompact` marks reads
  of files changed since and shortens results older than the last 8 messages. Below the Coder model's
  memory need the folder bar says so and links to the models instead of offering the download.

## Coder against made-up code and loops (branch n-coder3)
- webapi.js (pure, no DOM; `NHWebApi.scan(text, { html, canvas2d })`): hand-written lists of real member names
  (2D canvas incl. legacy backingStorePixelRatio reads, gradients, document, window, Math, Array statics and
  array methods, JSON, console, Object, Number, Web Audio context/nodes/AudioParam, WebGL 1/2). A tokenizer
  skips strings, comments, regexes and templates; a variable's kind comes from what it was assigned
  (`getContext('2d')`, `createGain()`, `[]`...); names the page defines itself (functions, `ctx.x = function`,
  prototype additions) are never reported; a Node `ctx` (Koa) is left alone. Each finding has near names
  (edit distance + camel-case words) and, for the usual mix-ups (HINTS: blending, setColor, drawCircle,
  Math.clamp, getElementByClassName, osc.play...), the right way. `say`/`message` word it for the model.
- coderfix.js (`window.NHCoderFix`, all optional for coder.js): `changed()` after each written HTML/JS/CSS
  change reads the whole file (`coder_text`, coder.rs `read_text`, 2 MB cap, no binaries), scans it and adds
  the findings to the tool result (never blocks). Guard per turn (`turn.guard`): `strike()` counts a mistake
  (key `api:kind.member`, `edit:<normalized request>`, a flagged or error line written again); a made-up API
  seen in an earlier turn of the same chat (WeakMap by chat) starts at 1. 2nd time: firmer note with the fix;
  3rd: `stop` is set, the remaining tool calls of that step answer "Not run: stopped." and coder.js
  `coderStopped` replaces the Working row with the calm line ("I kept making the same mistake with X, so I
  stopped. Here's what I tried:" + tries + what should work), saved with the chat, not an error.
  `repeated()` runs before a change: the identical request (lines trimmed) for the same file, while that file
  hasn't been changed since in this turn (`g.ver`), is not run (an Undo clears the list).
- coder.js now streams Coder's tool requests (`coderRequest`) so repeat.js's watcher can cut a reply, its
  thinking or a tool call's arguments that loops; the model is told, a thinking loop runs the next step with
  enable_thinking false, and these count as strikes too. Engines that send nothing streamed get one plain
  request.
- Run and fix: after an unflagged change to a web project, `checkPage` finds the page (the HTML itself, one
  that loads the script, or a search), `buildPage` inlines local CSS and loads each local script from a
  blob: URL (one per file, so errors name file:line; modules, JSX and pages that need the internet are
  skipped), adds the GUARD (errors, console.error, storage/cookie/dialog stand-ins, rAF as timers, endless-
  loop guard `__nhLoop` put at the start of each braced loop body with lines kept, a click and a few keys
  after load) and runs it in preview.js's hidden locked frame (`pvFrame(..., hidden)`) for 2.5 s. The first
  real error (frame noise like SecurityError or autoplay left out) goes back once with file:line and the
  line of code; the same error again is one short line; a clean run after an error says so; an error still
  there at the end of the turn becomes a plain verdict. The visible preview's error line now names the line
  and its code for HTML (`pvErrorLine`).
- jsdom harness coder3 (outside the repo) covers all three with a scripted streaming engine, and runs the
  GUARD for real in a jsdom page (errors with file:line, an endless loop stopped).

## Name (since 0.5.0)
- Shown name is New Horizon (white and blue design taken from the user's New Horizon web app).
  Internal names stay Legend so nobody loses data or updates: identifier `ai.legend.desktop`
  (chats, models, settings live under it), localStorage keys `legend-ai-*`, Cargo/npm name
  `legend-ai`, API model ids `legend-ai[-plus|-pro]`, release files `LegendAI-*`, updater URL.
- Windows: the installer folder follows productName, so 0.5.0 installs beside an old "Legend AI"
  install. Uninstalling the old one is fine, but NOT with "delete app data" (same identifier).

## Facts learned the hard way (don't undo these)
- microsoft/BitNet is pinned to commit 01eb415 (March 2026) in `scripts/build_engine.py`.
  Newer commits (July 2026+) switch the llama.cpp submodule and give garbled answers
  with the published `ggml-model-i2_s.gguf`.
- The BitNet engine must be built with explicit CPU flags (`-mavx2 -mfma -mf16c`,
  `/arch:AVX2`, `-mcpu=apple-m1`). With `GGML_NATIVE=OFF` and no flags, its kernels
  compile without their fast paths and the model answers with nonsense.
- The pinned BitNet needs a one-line `const` patch for current clang (`patch_sources()`).
- The pinned BitNet's I2_S matmul kept a scratch array on the stack sized rows x prompt tokens;
  prompts over ~150-400 tokens crashed the engine (segfault = stack overflow; far sooner on
  macOS/Windows threads). `patch_sources()` moves those buffers to the heap. Keep it.
- The published `ggml-model-i2_s.gguf` is packed for x86 (128-weight blocks). The pinned engine's ARM
  kernels read 64-weight blocks (QK_I2_S = 64), so on Apple Silicon it answered random words. CI runs
  `scripts/repack_i2s_arm.py` on the bundled model for Mac builds (not token_embd). Models downloaded in
  the app (New Horizon Plus) are repacked by the app itself since 0.5.4 (src-tauri/src/armpack.rs, the Rust twin of
  the script): after the download's SHA-256 check, before the file gets its final name; marker `<file>.gguf.arm`.
  Older Mac downloads are hash-checked and repacked once before the engine starts. mac-plus-test.yml (edit
  `.github/test-mac-plus`) checks script and Rust give the same bytes and asks Plus 21 questions on the owner's Mac.
- The BitNet engine version does not accept `--no-webui`.
- Apple Silicon crash (signal 11, 0.4.2-0.5.0): the pinned ARM I2_S batch kernel (gemm, 8 tokens per block,
  PARALLEL_SIZE 8) sends a leftover block of 4 prompt tokens to the 1x1 kernel, which reads them as weight
  rows (out of bounds, half the result unwritten). `patch_sources()` sets the ARM dotprod PARALLEL_SIZE to 4.
  tests/engine_prompts.py + mac-engine-test.yml ask 17 prompt lengths with the app's system message, -t 7.
- The real Mac crash (0.4.x-0.5.1, found on the owner's M5, macOS 26.6.2): BitNet built with Apple's Accelerate
  BLAS backend sends prompts of 32+ tokens (any question with the system message) to dequantize_row_i2_s
  row by row -> SIGSEGV. The Mac build uses -DGGML_BLAS=OFF (0.5.2). `.github/workflows/mac-diagnose.yml`
  (edit `.github/diagnose-mac`) runs on the owner's Mac: reads the installed app's crash reports, then builds
  the engine from main and asks it 21 questions. It passed before 0.5.2 was released.
- The BitNet model's chat template ignores system messages.
- `gguf-server` is llama.cpp tag v1.1.1. It needs `--jinja` for Gemma 4 tool calling.
- New Horizon Pro file (0.5.4+): prism-ml/Ternary-Bonsai-2-9B-gguf `Ternary-Bonsai-2-9B-Q2_0.gguf` pinned to
  revision 5b2abb02, 2,556,640,128 bytes, SHA-256 1f884aa5…384d. Ternary conversion of Qwen3.5-9B.
  Chosen over the 4-bit Gemma 4 12B (6.7 GB) from published benchmarks only (owner asked for no test
  runs): AIME26 82.5 vs 77.5, Tau2 73.0 vs 69.0, MMMU Pro 68.7 vs 69.1, GPQA Diamond 69.9 vs 78.8.
  Never loaded by Claude. The old Gemma file is deleted from the models folder (models.rs RETIRED_FILES).
- Conversation memory: gguf-server runs with `-ctk q8_0 -ctv q8_0` (V needs flash attention, auto). If the
  engine refuses ("requires Flash Attention" / "Unsupported cache type") lib.rs restarts it with 16-bit
  memory (AppState.plain_kv). BitNet engine left at 16-bit (old fork, crash history on Mac).

- New Horizon Plus file: tiiuae/Falcon3-10B-Instruct-1.58bit-GGUF `ggml-model-i2_s.gguf`,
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
- 2026-12-10 full UI run (tests/e2e): chat, Plus download from the menu, switching x3, 3 MCP plugins,
  Workspace + plugin tool call, API keys, API via share server. Tunnel got an address but the VM's
  network closed it, so a live public tunnel is still untested.
- Windows and macOS installers are built by GitHub Actions; not yet launched on real Windows/Mac machines by Claude.

- Model downloads: 64 MB pieces (`<file>.gguf.p<i>`) fetched by 8 connections, per-piece resume,
  joined + SHA-256 checked at the end (models.rs). With 6 big pieces one throttled stream held up
  the end; now 4 GB takes ~45 s on the test VM. Old `.part<i>` files are deleted, not reused.
- API keys (api.rs): OpenAI-compatible API on 127.0.0.1:8788/v1, key in app data api.json
  (`lgd-` + 40 hex), streaming passed through, also served by the share server on /v1 when
  "Also allow it online" is on. Engines start with `--alias legend-ai[-plus|-pro]`.
- Effort (Low/Medium/High/Extra high/Max, like Claude; default Medium; old saved quick/balanced/thorough map to
  low/medium/high) in main.js EFFORTS: max_tokens 512/1500/3000/6000/8192 (capped by model context);
  High and up turn on thinking for Gemma via `chat_template_kwargs.enable_thinking`
  (reasoning streams as `reasoning_content`, shown folded); BitNet models get a note on the last
  user message (their template ignores system messages). New Horizon uses stop ["User:", "<|eot_id|>"].
- Model memory: catalog `uses_gb` (measured: 1.5 / 4.7 / ~8.5 GB; Ultra 8.7 and Titan 18.5 are estimates) and `full_gb`
  (uncompressed: parameters x 2 bytes + the same working memory; params counted by scripts/gguf_info.py).
  Picker shows "Memory: ~~full_gb~~ uses_gb compressed", or the real RSS (`engine_memory`) once measured.
  Under each name, in lighter gray: `base · params` ("Ternary Bonsai 2 (Qwen3.5) · 9B").
- New Horizon Ultra: prism-ml/Ternary-Bonsai-2.5-27B-GGUF `Ternary-Bonsai-2.5-27B-Q2_0.gguf` pinned to
  revision 28a7093c, 7,673,194,848 bytes, SHA-256 84496171…b9fa. PrismML's ternary conversion of
  Qwen3.8-27B (arch qwen35, Hadamard-rotated, needs llama.cpp b11556+; we pin b12977). Only Q2_0 works
  on stock llama.cpp (PQ2_0/PTQ1_0 need PrismML's fork). Template takes enable_thinking and
  reasoning_effort (low/medium/xhigh); main.js ULTRA maps High/Extra high/Max to those with more tokens.
  Tested 2026-12-10 on a 16 GB GitHub Linux runner (3 threads): loads, 1.4 tok/s, 9/11 quick questions
  and both thinking puzzles right (Gemma Pro: 10/11, 2.9 tok/s). Not run on a Mac (owner asked to stop testing).
- Automatic updates (updates.rs, tauri-plugin-updater): check 8 s after start + every 6 h, download,
  install on app exit or "Restart now". Endpoint: downloads release `latest.json`, written by
  scripts/updater_json.py from the version's `.sig` assets (needs secret TAURI_SIGNING_PRIVATE_KEY,
  empty password; public key in tauri.conf.json). Tested on Linux: 0.4.0 AppImage → 0.4.1 via
  Restart now (file replaced, relaunched). Not tested on Windows/macOS. docs/UPDATES.md.
- Mac update files: bundle targets need "app" (with only dmg, Tauri made no .app.tar.gz, so latest.json
  had no darwin-aarch64 through 0.5.1). mac-update-file.yml adds one to an already-released version from
  its dmg; mac-update-test.yml tests old → new on GitHub's Mac with a throwaway key.
- Fallback notice: `check_update` reads the `downloads` release asset label "(vX.Y.Z)" for this OS.
- This session can't set GitHub secrets or use GraphQL (`gh release view --json`); use `gh api`.
- 0.4.1: engine output kept (last 80 lines, `engine_log`), `restart_engine`, failed answers show
  "Restart the AI" + "Copy engine log"; app version shown under the status. 0.3.0 and older Mac builds
  lacked the heap patch, a likely cause of "Load failed" on Mac. `.github/workflows/mac-engine-test.yml`
  asks the Mac engine a question in CI (edit `.github/test-mac-engine` to rerun).
- UI test: tests/e2e (tauri-driver + WebKitWebDriver + Xvfb + xdotool for the GTK folder dialog).

- Windows signing: release.yml signs with Azure Artifact Signing (trusted-signing-cli via a
  generated `--config src-tauri/tauri.windows-sign.json`) only when the AZURE_* secrets exist;
  setup steps for the owner are in docs/WINDOWS-SIGNING.md. Azure free/trial subscriptions
  can't use Artifact Signing.

## Browser side panel extension (extension.rs, browser/)
- Two browser features since the combined update: browser.rs = the whole app on 127.0.0.1:8789
  (see above); extension.rs = the side panel extension and its connect page on the API port.
  Commands: extension_save (write to Downloads), extension_page_open (open the connect page).
- The local API server (127.0.0.1:<api port>, default 8788) also serves the chat page on `/`
  (browser/page.html with browser/extension/chat.js + chat.css put inline). The app opens
  `/#pair=<code>`: one-time code (128 bits, 2 minutes), swapped for the API key by POST /pair
  (JSON only, no CORS headers, Origin must be this server). Non-/v1 requests need Host
  127.0.0.1/localhost/[::1] (DNS rebinding). "Connect the extension" also turns the API on.
- Extension (browser/extension, Manifest V3, Chromium only): side panel, "Use this page",
  right-click selection / summarize. Gets the key from the page's "Connect the extension"
  button (connect.js on loopback pages only, background.js checks the sender). The app writes it
  to Downloads/"New Horizon browser extension" for Load unpacked; files are built into the app
  (extension.rs EXTENSION_FILES: add new files there). No Chrome Web Store listing (owner's choice).
- The written manifest.json gets the app's version (CARGO_PKG_VERSION) when the app writes the folder, plus
  a build.json {version, build} (build = 12 hex of SHA-256 over the files). The repo's manifest "version"
  doesn't matter any more.
- One-step setup (since f-browser): src/browserpanel.js (the Use in browser panel; opened from the
  sidebar or Tools menu → Use in browser). Commands extension_setup (API on + write to Downloads +
  open `/#pair=`), extension_status (one status line), extension_show. Where it was written is kept in
  app data `extension.json` {folder, connected_once}; on start `extension::refresh_saved` rewrites that
  folder if its build.json differs. The private-link chat (browser.rs) sits under "More".
- `/nh/info` on the API port (key required, no CORS): model, name, tools, context, ready, version and
  `extension` {version, build}. A request with header `X-NH-Extension` marks the extension as seen
  (Pairing::mark_seen → "Connected"). A new API key forgets it.
- The extension: background.js injects connect.js into already open 127.0.0.1 tabs on install (so the
  setup page connects it without a reload), checks in on start/after pairing, and reloads itself once
  per app build when its build.json differs (chrome.storage "nh-reloaded-for" stops loops; then the
  panel shows "Update the extension"). page.html auto-connects when it paired in this page load.
- Side panel acting on the page (chat.js `agent`, sidepanel.js `pageTools`): nhSnapshot is chrome.rs
  PAGE_JS ported (TEXT_PART 2500, MAX_ITEMS 60, `data-nh-id`). Click/type/open need an approval card;
  read/scroll don't. nhInspect + nhType refuse password and card fields. Models with tools (info.tools:
  Pro, Ultra) get OpenAI tools (read_page, click, type_text, scroll, open_address); others get a
  ```json {"action": ...}``` prompt in the user message (BitNet ignores system messages). 15 steps max.
- Long pages: when a page is longer than its share of the context, chat.js splits it (piecePlan:
  ~2.6 chars/token), asks for notes on each part (max 8 parts, "Reading page part N of M"), and the
  final question uses the notes.
- Reconnect: checkConnection tries the saved base then the default 8788, backoff 2 s → 30 s.
- An answer is pushed into the chat it was asked in (`const chat = current` in answer/agent), even if
  another chat is opened meanwhile. Empty answers become notes (`note: true`: "Stopped.", "It used all
  its room thinking…") that buildMessages leaves out. Markdown tables render (escaped cells).
- Web mode (main.js WEB block): `webCheck` re-reads /nh/info every 30 s and when the tab is shown, so a
  model switch or a closed app shows up. The API's CORS answers carry Access-Control-Allow-Private-Network.
- Page text sent to the model fits its context: ~5,600 characters for the 4K-context models; longer pages are read in parts.
- Fully in-browser models (WebGPU) were ruled out: no browser runtime runs BitNet i2_s, and each
  browser would download 1.5-6.7 GB.
- Tests: `cargo test --lib` (pairing, host check, page, /nh/info, refresh) and tests/browser/run.sh (WebKitGTK +
  WebKitWebDriver, fake engine, side panel with a stand-in chrome API, long page in parts, an approved click). Run cargo tests with
  the HTTP(S)_PROXY variables unset in proxied sandboxes, or ureq sends 127.0.0.1 to the proxy.
  Not yet tried in real Chrome (no Chrome in the test VM).

## Licence keys and trial (licence.rs, licence.js, scripts/licence_keys.py): SWITCHED OFF
- `ENFORCE = false` in src-tauri/src/licence.rs: no trial file written, Settings shows "Licence: Free version",
  `licence_enter` refuses. PUBLIC_KEY_HEX is a placeholder; a const assert stops a build with ENFORCE on and
  no real key. BUY_URL empty = Buy hidden. Owner's steps: README "Before you sell it". Never commit a real
  private key; the script refuses to write one inside a git folder.
- Key = base32 (no padding, groups of 5 with dashes) of payload [ver 1][issue day u16 BE][plan][name][email]
  (each length-prefixed) + Ed25519 signature of "NewHorizonLicence1" + payload. Python and Rust must match
  (test `key_made_by_the_python_script_verifies` holds a throwaway key pair's public key and one key).
- When on: trial in app data `licence.json` + app local data `.nh-trial` (sha256 check, last_seen stops clock
  rollback; an edited file counts as ended). Gates: main.js send/submit/edit hooks call `nhLicence.blocked()`,
  api.rs and share.rs answer 402 via `licence::chat_allowed()`. The engine port itself is not gated.

## Setup, downloads, updates, memory (branch f-aud-setup)
- Audit list: /home/claude/audit/setup.md (outside the repo). Frontend in src/setup.js (`window.NHSetup`, loaded
  last, listed in browser.rs `asset`); main.js only calls its hooks (fits, getMore, stoppedBox, stopped, discard,
  removeText, allText, loadingText, installFailed).
- models.rs downloads: 30 s with no data = dropped (`next_chunk`, also used by voice.rs and updates.rs), 8 tries
  with 2-30 s waits (count resets when data flows), 429/408/5xx retried, plain messages (`net_error`,
  `http_error`, `io_error`; connection messages contain "internet connection", which setup.js uses to resume on
  the `online` event). Free space checked first (`space_needed` = rest + one piece + 200 MB). Joining deletes each
  piece once it's in `<file>.gguf.joining` (fsync first); a cut-off join keeps its whole pieces and carries on
  (`joined_pieces`, counted in `partial_bytes`, removed by `remove_partial`). "checking" events now count the
  bytes checked (0..size). The first real error wins over the pauses it causes in the other pieces.
- `free_space` returns None when unknown; list_models sends null and `recommended` treats unknown as enough.
- lib.rs: engine threads = real cores (`threads_for`); gguf-server gets `--cache-ram` (64 MB per GB of RAM,
  512-2048) and `--sleep-idle-seconds 900` (llama.cpp server unloads the model after 15 idle minutes, reloads
  on the next request; /health doesn't wake it; flags checked in the v1.1.1 server README, never run). One
  engine start at a time (`ENGINE_START`); the start at launch and the extension refresh run on threads so the
  window doesn't wait. Plain engine messages (`engine_stopped`, `engine_missing`).
- updates.rs: the update goes to app cache `update/New-Horizon-<v>.update` (`.part` while downloading, Range
  resume, stall rule), signature checked after download and at install; retry 30 min after a failure, 6 h after
  success, `update_check_now` (Settings → Updates → Check now, and on `online`). On quit, Windows installs
  without reopening (`restart_after_install(false)`). Install errors in plain words (Mac disk image, non-AppImage
  Linux, permissions); the page then switches the box to Download (manual installer).
- Tests: `cargo test --lib models updates setup_tests`; jsdom setup-test.mjs (outside the repo).

## Known gaps
- Intel Macs not built. Installers unsigned. No payments; licence keys built but switched off. A live Cloudflare tunnel is still untested (test VM).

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
- Website checks (f-aud-web): `browser::tests::website_matches_the_models` compares the model cards
  (`data-card="<id>"`) and the requirements rows (`data-model="<id>"`: `<s>full_gb</s>about uses_gb`,
  `min_ram_gb GB+`, download size) and the totals (`data-total`) with models.rs/imagegen.rs: change the
  site when the catalog changes. Fonts are served from website/fonts (the app's copies, OFL), not Google.
  site.js asks for the `downloads` release by tag first (it is the oldest release), detects phones,
  Intel Macs (UA-CH architecture, else the WebGL renderer name) and Arm PCs and only shows a note.
- Download box (n-site): the detected system's button goes first with "For this computer" and an
  "Other systems" label (`#dl-others`) before the rest; `.install-help details[data-help=windows|mac|linux]`
  hold the first-time warning steps (unsigned installers) and the visitor's one opens by itself. The
  `.dl-ram li[data-ram]` memory list must match the requirements table (jsdom website test; don't use
  `data-model`/`data-card` outside the models/requirements sections, browser.rs finds the first match).
  Head has og:type/site_name/image size and twitter:card; og:image is relative because the repo doesn't
  record the site's public address. Bump `?v=` on site.css/site.js (both pages) when they change.
- Never point the website at `releases/latest/download/...`: a new release becomes "latest" before
  its files finish uploading, and the links 404 (this happened with v0.2.5).
- GitHub's macOS arm64 runners often have no capacity ("job was not acquired by Runner"); the Mac
  job then gets cancelled. Retrying later works; it isn't a build error. To retry only the Mac
  build for the current version, edit `.github/build-mac` and push (runs .github/workflows/mac.yml).
- Mac builds can run on the owner's own Apple Silicon Mac (self-hosted runner, labels
  self-hosted/macOS/ARM64/legendai-mac). `.github/mac-runner` = `mine` uses it, `github` uses macos-15;
  only owner pushes/manual runs may use it. Engine test stays on GitHub's Mac. Owner setup: docs/MAC-RUNNER.md.
  On that Mac: setup-python fails (/Users/runner), so a venv from /usr/bin/python3 is used; curl can't verify
  sh.rustup.rs there, so rustup-init comes from static.rust-lang.org (SHA-256 checked); the model is cached in
  $RUNNER_TOOL_CACHE/legendai-models. 0.5.1 for Mac was built there on 2026-12-10 (run 48660098098).
- Installers: changing `version` in package.json on main runs release.yml, which tags vX.Y.Z and
  publishes them (tag pushes from Claude sessions are refused, so releases are triggered this way).
  Keep the version in package.json, src-tauri/Cargo.toml and tauri.conf.json the same
  (and browser/extension/manifest.json).

## Live preview, Python and run_code (branch f-preview)
- src/preview.js + preview.css (loaded last), src/preview-frame.html, src/vendor/ (React 18.3.1 + ReactDOM UMD,
  Babel standalone 7.29.18, Mermaid 11.17.2; MIT, LICENSES.txt; 6.9 MB raw), src-tauri/src/preview.rs.
  One side panel: the canvas (`#canvas-panel`) gained tabs Preview/Code (`#canvas-tabs`), `#pv-bar`, `#pv-view`.
  canvas.js calls `NHPreview.opened/closed/changed/download/blocks/open`; main.js calls `nhOpenPanel` (openDoc)
  and `nhPreviewNote` (guidance). `window.NHPreview.showImage(src, name)` is for image builders.
- Why not srcdoc: a srcdoc frame inherits the app's CSP (no inline scripts, Tauri adds nonces), so previews
  load `frame.html` from the custom scheme `nhframe://localhost/` (Windows `http://nhframe.localhost/`), which
  has its own CSP (`preview::frame_csp`: inline/eval/wasm allowed, no network, only nhframe sources). The
  shell gets the document by postMessage and document.write()s it. iframe `sandbox="allow-scripts"`, never
  allow-same-origin (opaque origin). App CSP `frame-src` allows only nhframe. Web mode: browser.rs `/frame/`.
- Code (Python, and JS that doesn't touch the page) runs in a blob Worker in the frame so a time limit can
  terminate it: preview 10 s JS / 30 s Python, run_code the same, output cap 50,000 / 4,000 chars. Page-type
  previews (HTML, React) run on the frame's main thread: an endless loop there can still hang the view.
- Python: Pyodide 314.0.8 core from jsDelivr's npm copy, wheels (numpy, matplotlib + deps, no pandas) from
  cdn.jsdelivr.net/pyodide/v314.0.8/full/, each pinned by SHA-256 in `PY_FILES`, into app data
  `python/314.0.8/`, about 28 MB. Commands pyodide_info/download/cancel/delete, event `pyodide-progress`.
  Served at nhframe `/py/<pinned name>` only. Linux registers the scheme as CORS-enabled (module import).
- run_code tool (tools models, Tools menu "Run code", localStorage `legend-ai-preview` {auto, runTool}): offered
  only for questions that look like math/data (`pvWantsCode`), because any extra tool makes chats non-streaming.
- Auto-open: chat mode, windows wider than 860px, the last html/svg/react/mermaid/python block, once per answer.
- Tests: jsdom harness asserts detection, tabs, sandbox attributes, no http(s) in built pages, the setting;
  `cargo test --lib preview`. Never tried in a real webview from the build VM.

## Robustness and accessibility (branch f-aud-robust)
- Audit list with what was done: /home/claude/audit/robust.md (not in the repo).
- One copy only: tauri-plugin-single-instance (first plugin in lib.rs `run`); a second launch focuses the "main"
  window. Before, a second copy ran kill_stale_engine and stopped the first copy's engine.
- Windows folders: canonicalize gives `\\?\C:\...`, which `cmd`'s `cd /d` and a cmd started there refuse.
  terminal::script, agent's dev server and tools.rs use `dunce::simplified`; the strings shown to the page too.
  Stored paths stay canonical (coder.rs compares canonical paths).
- Downloads (models::fetch_checked, used by every download): free space checked first (rest of the download +
  one 64 MB piece + 200 MB); `join_pieces` deletes each piece once joined (peak = model + one piece, was 2x),
  removes the half-joined file on failure; `io_msg` says "Your disk is full..." for ENOSPC / ERROR_DISK_FULL.
- crashlog.rs: panic hook (set first thing in setup) appends time, version, OS/arch, thread and place to app data
  `crash-log.txt` (32 KB max). Nothing from chats.
- main.js: `send()` always finishes (try/catch; error as a toast), so Stop can't stay stuck. `whenIdle(fn)`:
  newChat/openChat/useModel/setMode during an answer abort it and run after it was saved to its own chat.
  `engineError(res)`: a 400 about context size becomes plain words (`err.friendly`). Damaged `legend-ai-chats` /
  `legend-ai-projects` are repaired or dropped instead of stopping the page. Storage full: one 9 s toast.
  `setToast(text, ms)`.
- src/a11y.js (loaded last, in browser.rs `asset`): `#attach-label` focusable (Enter/Space), role=menu menus focus
  their (checked or first) item, arrows/Home/End, focus back to the opener, Tab out closes (main.js close
  functions by menu id); `.overlay` panels focus the dialog, trap Tab, give focus back. `#messages` is no
  longer aria-live; `NHA11y.answering()/answered()` (called by send) speak through `#nh-announce`.
- Colors (styles.css): light --faint #5E6E93, --ok #15803D, new --focus (#1D4ED8 light, #60A5FA dark) for the
  focus ring (sky on the sidebar and code); dark --faint #7D90C4; dark white-on-blue fills use --brand-2.
  Zoom: tauri.conf `zoomHotkeysEnabled` + capability `core:webview:allow-set-webview-zoom`; listed in Shortcuts.
- Tests: jsdom harness /home/claude/jsd-f-aud-robust-a11y (switching mid-answer, stuck Stop, too long, storage
  full, damaged saves, menus, panels, announcer); `cargo test --lib crashlog models`.

## Answer quality, speed and the chat (branch f-aud-chat)
- Audit list: /home/claude/audit/chat.md (outside the repo). Settings from the model cards only (never run):
  Pro thinking presence_penalty 1.0 (PrismML's Ternary Bonsai 2 9B card; Qwen3.5 says 1.5), not thinking 1.5;
  Ultra/Titan thinking 0 (Qwen3.8 + Bonsai 2.5 cards); Coder 0 always and temp 0.6 when thinking (n-sampling: now 1.0, see below) (Qwen's coding
  settings). Bonsai 2.5 (Ultra, Coder) has no reasoning_effort "low" (its card: it then acts like xhigh), so
  `BONSAI_DEPTH` maps High to "medium"; Titan keeps low/medium/xhigh. QWEN max tokens: High 8192 (PrismML: allow
  8,192+ when thinking), Extra high 10240, Max 12288. Plus (Falcon3) stops at "<|user|>".
- Speed: every request sends `cache_prompt: true`: the BitNet engine's llama.cpp (Eddie-Wang1120 merge-dev)
  defaults it to false, so it re-read the whole chat before every answer. The 13-message cap is gone;
  `fitContext` drops old turns down to 2/3 of the room in one step and remembers it per chat (`current.dropped`,
  not saved), so the conversation's start stays the same and the engine can reuse its cache (one toast per chat).
  `fitMaxTokens` keeps max_tokens within what the context has left. lib.rs: `-t` = physical cores (Mac:
  hw.perflevel0.physicalcpu), max 8, `-tb` max 16 (`engine_threads`, unit tested); gguf-server `--cache-ram`
  512/1024/2048/4096 MiB by RAM (default 8 GiB). Checked in llama.cpp v1.1.1's arg.cpp: -tb, --cache-ram exist;
  --cache-reuse can't work for the hybrid Qwen3.5/3.8 models; flash attention is already auto; context
  checkpoints (default 32) make the hybrid models' prompt cache work. BitNet: -tb exists in its arg.cpp.
- Chat: src/chat.js + chat.css (after repeat.js): `NHChat.markdown` (main.js `markdown()` delegates; its old
  renderer stays as the fallback), `window.nhCodeTools` (colours, Wrap), links `a.md-link` open with
  `web_open` (or a new tab in the browser version) and show their host when the words differ, LaTeX as text
  (`mathHtml`, no library; table alignment uses classes because the CSP may block style attributes).
  sendChat: redraws through `NHChat.painter` (once per frame), `return_progress` for llama.cpp ("Reading your
  message… 40%"), finish_reason "length" -> item `cut` ("answer"/"thinking", note by a decorator), `thinkSecs`,
  `failed: true` on errors (left out of what the model reads, consecutive questions merged, Restart kept
  after a redraw), engine 400 "context" -> "too long" message. The answer goes into its own chat (`live`);
  other senders block switching chats with a toast. scrollDown follows only while at the bottom.
  saveChats: on a full storage, drops old attachments' text, then keeps fewer chats (pinned first), one toast.
- Tests: jsdom harness /home/claude/jsd-f-aud-chat-chat (outside the repo); `cargo test --lib engine_tuning`.

## Bugs where features meet (branch n-bugs)
- A fresh-eyes hunt of the merged 0.5.5 tree; each fix has a jsdom test that failed first
  (/home/claude/jsd-n-bugs/nbugs/test.mjs, outside the repo, fake engine, no model runs).
- Rules this left in the code: send() only touches the open chat (announcer, cursor, nhAfterSend) when the
  answer was for it (`asked === current`), and doesn't take the cursor from another text box. Anything that
  sets `busy` itself (canvas.js) runs the waiting `afterStop` when it ends. Senders that call startTurn do it
  before clearAttachment (which also clears the pictures, vision.js) and change the question's words through
  `nhWithText` (the words may sit in a text part next to pictures). Engine errors are saved with
  `failed: true` in every sender (Search, folders, Study, Coder). Restart the AI asks again with
  `{ reuse: true }` in chats, so the question keeps its pictures, files, Study, web search or picture making.
  Pictures from the make_image tool go into the chat that asked as soon as they are made (n-fixes: `imgLand`).
  coderEnter waits for whenIdle like setMode. renderList leaves the list alone while a chat is being renamed;
  startTurn lists a new chat at once so it can be opened again while it answers. askApproval (main.js) answers
  "stop" when the answer is stopped, and run_command in the chat/Workspace tool loop stops the terminal on
  Stop (as coder.js does). updateMode drops the assist.js chip (Study, Search, Make an image) in Workspace.
## Saved chats in files, extension status, plugins on demand (branch n-data)
- Chats and projects: store.rs + src/store.js (loaded before main.js). Files `<app data>/store/chats.json` and
  `projects.json`, same JSON as the old localStorage keys `legend-ai-chats` / `legend-ai-projects`. Save =
  write `.tmp`, fsync, old file -> `.bak`, `.tmp` -> file (fsync the folder on Unix); load = file, else a whole
  `.tmp` (crash between the renames), else `.bak`; a damaged file is kept as `.damaged`, all copies damaged ->
  error "damaged…" (page starts with what it has, toast). Commands store_load (raw bytes back), store_save (raw
  JSON body, header `x-name`), store_flushed; only the names chats/projects. main.js: `chatStore` "loading" ->
  "file" (or "local" in web mode / older app); `loadStored()` runs right after the first `newChat()`; saves
  during loading wait. `NHStore.save(name, makeJson)` debounces 300 ms (2 s at most while changes keep coming)
  and writes off the main thread. No 50-chat limit and no dropped attachment text with files (localStorage
  path unchanged for web mode). First start: the localStorage copy is merged in by id, written, then removed
  (kept if the write failed; tried again next start). Close: store.rs `on_window_event` holds the main
  window's close (max 2 s) and emits `nh-store-flush`; store.js writes what's waiting and calls store_flushed.
  (n-quit moved the close handling to quit.rs and covers every way of quitting; see below.)
- Extension status: extension.rs `connected_now` = checked in within `CONNECTED_WINDOW` (60 s; the side panel
  asks every 20 s while open; the background only at browser start/pairing). browserpanel.js says "Checked in
  just now" / "Last seen 5 minutes ago" / "Not seen since New Horizon started" (`NHBrowserPanel.seenAgo`).
- Plugins: mcp.rs `mcp_status` (list, start none), `mcp_start {servers?}` (start the named, or all switched-on,
  that aren't running, side by side), `mcp_stop {servers}`, `mcp_call` (starts its server on first use). Each
  call stops servers removed, switched off (`disabled`) or changed in mcp.json. main.js: `pluginList` (all
  switched on in Manage plugins) vs `pluginTools` (running); `ensurePlugins()` at the start of `send()` starts
  the ones a message may use (Workspace: all; chats: switched on in Tools), waiting at most 20 s; a failed one
  isn't retried until switched on again (`pluginFailed`). Tools menu on/off starts/stops; leaving Workspace
  mode stops those not switched on (plugins.js). Startup no longer starts any.
- browser.rs page files: from `app.asset_resolver()` (lib.rs `browser_info().page`; it checks the name exists,
  because the resolver answers index.html for unknown names), no more include_bytes copies. Served: index.html,
  the local scripts/styles it names and the fonts those styles name (`page_files`), nothing else (not
  preview-frame.html or vendor/, except vendor/katex.min.js, which index.html loads for math in answers).
  A new `<script>` in index.html is served without listing it anywhere.
  Tests read src/ from the disk.
- Tests: jsdom harness /home/claude/jsd-n-data/n-data (outside the repo); `cargo test --lib store mcp extension browser`.
## Tidy window (branch n-polish, after 0.5.5)
- src/polish.js + polish.css, loaded after setup.js (perf.js comes after it; both in browser.rs `asset`). Adds no feature; arranges.
- Sidebar: Projects, Models, Settings, then "More" (`#side-more-btn` / `#side-more`: Plugins, Use in browser, Share
  online, API keys; open state in localStorage `nh-side-more`; `#more-dot` shows when a status dot inside shows;
  hidden when all its links are hidden, as in the browser version). The theme button is the small icon in `.brand`
  (ids `theme-btn`/`theme-label` kept; label is sr-only; CSS shows a moon, sun or half circle by data-theme).
- Settings: static groups `#set-general|models|speed|voice|tools|updates|more|about` (`.set-group`, title
  `.set-group-title`). polish.js moves every other direct child of the settings `.panel` into a group (now and via a
  MutationObserver): by `data-group`, known ids/classes (voice-settings, coder-box, pv-settings, updates-box,
  licence-line, memory-box, websearch-box), or words in its heading; else "More". New settings sections can set
  `data-group`. A section title equal to its group title gets `.same-as-group` (hidden). Groups with nothing shown
  hide. Rows: `.set-row` > `.set-row-text` (strong + span) + one button/select. Theme select `#set-theme` calls
  main.js `applyTheme`. MutationObservers here must only write values that differ (same value = endless loop).
- Tests: /home/claude/jsd-n-polish/polish/test.mjs (every way in still opens its page, groups, web mode, no em
  dashes); all harnesses there load polish.js too. Audit: /home/claude/audit/polish.md.
## Leftovers after the polish pass (branch n-rest)
- src/tidy.js + tidy.css, loaded after polish.js (served by browser.rs without listing). Chat options (…) gets
  "Rename" (`#cm-rename`, first item): the top bar's title is swapped for main.js `startRename(box, chat, after)`
  (same box as the chat list; `after` puts the title back; focus returns to Chat options after Enter/Escape only).
  Models panel: tidy.js wraps `.all-row`, `#model-list` and the "More models" card in `#models-chat.set-group`
  ("Chat models") and adds `.models-grouped` to the panel; rows, the active row and imagine.js's "For pictures"
  label (role heading) are styled in tidy.css. faster.js `cardLine`: a `.m-faster.set-row` (strong + one line + one
  button) or, once downloaded, a `label.m-faster.switch-row` checkbox; handlers unchanged.
- a11y.js: Down/Up on a menu's button (`aria-haspopup="menu"`, menu = aria-controls or the role=menu next to it)
  opens it on its first/last item; Chat options starts on its first item (`FIRST_ITEM`), not the checked project;
  Escape closes a role=menu that main.js doesn't know; the sidebar More: Down/Up/Home/End over the button and its
  links, Escape closes it (and doesn't close the drawer). The "+" is still a file picker, not a menu.
- Plugins: the panel says "Plugins"; "MCP" only in the Advanced editor. mcp.rs errors in plain words ("The plugin
  stopped", "The plugin didn't answer within 60 seconds"). share.rs sends `cache_prompt: true` (chat audit 19).
- Tests: /home/claude/jsd-n-rest/polish/test.mjs (n-rest block; lib.mjs loads tidy.js).
## Speed with big chats (branch n-perf, after 0.5.5)
- src/perf.js (loaded after polish.js, last): wraps `NHChat.markdown` with a memo by text (about 6M chars, oldest go),
  so opening a chat again or the end-of-turn `render()` parses no finished answer again. `NHPerf.live(bubble, text)`
  draws a streaming answer as finished blocks (added once, never touched again) + the last block (redrawn): it cuts
  only after a blank line, outside fences/$$ math, at a line that isn't indented or a list item (so Markdown(a)+
  Markdown(b) === Markdown(a+b)); a `|` line that looks like a fence stops cutting. main.js `sendChat` draw() uses
  it (falls back to `setAnswer`); `codeTools(pre)` is now its own function in main.js. Thinking text is appended
  to its one text node. chat.js `painter` runs at most once per animation frame (setTimeout when a draw is slow,
  4x its cost); `highlight` memoizes code over 200 chars. assist.js `nhAsk` calls onText/onThink once per frame.
- Chat list: draws the first 100 rows (+ the open chat) and "Show more (N more chats)" (`.list-more`, adds 200);
  the batch resets when the search changes. Search waits 150 ms after typing (Esc/empty: at once) and matches with
  one case-insensitive RegExp. Row icons are cloned from a `<template>`.
- Saving: `NHStore.save(name, make)` accepts `make()` answering `{ list, each }`: JSON built a few entries at a time
  (8 ms slices, setTimeout between), byte-identical to JSON.stringify; `flush()` (window closing) builds it at once.
  Streaming never saved per token (saveChats runs once at the end of `send()`).
- Startup: every command the page calls on load is `#[tauri::command(async)]` (or an async fn) so it runs off the
  window's thread (api_get, update_status, list_models, browser_get, voice_info, web_search_get, licence_status,
  pyodide_info, folder_list, chrome_available, image_model_info). engine_info stays sync (reads memory).
  voice.js's MutationObserver ignores changes inside answers/thinking (no Read aloud rescans while words arrive).
- Tests: /home/claude/jsd-n-perf/perf/test.mjs (fake 2,000 chats, a 200-message chat, a 4,000-word answer in 2,000
  pieces; `SRC=/path/src node test.mjs --measure` gives the same numbers for another branch).
## Each model's published settings (branch n-sampling, after 0.5.5)
- docs/model-settings.md: the table (sampling per model and mode, thinking, template quirks, stops, context) with the
  source page for every number, and what couldn't be confirmed. Picked from the cards only, never run.
- src-tauri/src/sampling.rs: `for_model(id, thinking)` (legend 0.6/top_p 0.9 from BitNet's generation_config; plus
  nothing, TII publishes none; pro think 1.0/0.95/20/0/presence 1.0, not 0.7/0.8/20/0/1.5; ultra/titan/coder think
  presence 0; coder keeps presence 0 when not thinking). `engine_args(id)`: `--temp --top-p --top-k --min-p
  --presence-penalty` for the model's default mode (thinking for the Qwen family), added in start_engine after
  repeat_guard; both engines take these as every request's defaults (llama.cpp v1.1.1 server-schema.cpp; BitNet's
  server.cpp `default_sparams`), flags checked in both arg.cpp. api.rs `forward` calls `fill_request` (fills only what
  the caller left out, by `chat_template_kwargs.enable_thinking`). share.rs uses `share_body` (no thinking, the model's
  non-thinking settings, stop tokens, latest messages that fit the context).
- Context: `sampling::context(m)` (RAM read once) replaces `m.context` everywhere it is sent or used (`-c`,
  engine_info, list_models, /nh/info, browser info). `context_for`: the catalog context at the model's minimum RAM
  (what `uses_gb` assumes); Pro, Ultra, Coder get 32,768 with 8 GB more than their minimum (+0.29/+0.30 GB).
- src/sampling.js (`NHSampling.request(model, think)`, loaded before repeat.js): main.js `effortOptions`, assist.js
  `nhAsk` (keeps the job's own temperature), coder.js (a no-thinking retry switches to the non-thinking settings).
  repeat.js still owns presence_penalty; copying now sends 0 (the engine's default for Pro is now 1.0). Coder thinks at
  temperature 1.0 (was 0.6 from Qwen3.5's coding line; the Qwen3.8/Bonsai 2.5 cards have no coding setting). The
  extension's chat.js: Pro thinking presence 1.0, legend 0.6/0.9, Plus stop `<|user|>`, Bonsai 2.5 High = "medium".
- Tests: `cargo test --lib sampling api_fills`; jsdom /home/claude/jsd-n-sampling/sampling/test.mjs (outside the repo).
## Redraws keep what didn't change (branch n-render, after 0.5.5)
- main.js `render()` keeps message rows: `shownRows` (item -> row on screen) and `row._nhKey` = `rowKey(it, i, n)`
  (JSON of the item with alts as their count and files as name + length, its index, the chat's mode, and "last"
  for a cut/looped newest answer, whose note has Try again). A row is made again (`makeRow`, the old loop body)
  when the key differs, it left #messages, its own parts changed (`rowShape`: children of the row and its
  .bot-col, so Edit's box or memory.js's "Save to memory" offer go on the next redraw as before), or its look
  depends on outside state (imagine offers, coder's "Start server" card). Rows are put in order moving only those
  out of place; other nodes (#empty) stay above. The newest answer's extras (.last, Try again, or Restart + Copy
  engine log; `addRestart` returns its buttons) sit in `row._nhExtras` and move/come back as busy and the newest
  row change. Rows made outside render (startTurn, the live answer, tool loops) are always replaced. Anything a
  module draws into a row must come from the item (or the row's shape), or it is kept as it is: a Thinking box
  or code block the person opened/wrapped stays so. Testing hook: `shownRows = new Map(); render()` = full redraw.
- `renderList()` keeps chat rows the same way (`listNodes`: chat -> row, `listKey` = title, pinned, mode, open;
  heads, Show more and the empty note by their text); a row whose first child isn't its .open button (rename box)
  is made again. Deleting another chat calls renderList() (not render()); leaveProject/deleteProject draw once.
- `update_status` is asked once on load: main.js keeps the promise in `window.nhUpdateStatus`, setup.js uses it.
- voice.js `addReadButtons` looks only at #messages' own .msg.ai rows, does nothing while there are no answers or a
  .msg.live row is shown (the redraw when it ends runs it once), and its observer ignores its own buttons.
- Tests: /home/claude/jsd-n-render/perf/test.mjs ("n-render:" checks: rows kept across an answer, edit, busy,
  versions, pin, rename, delete, chat switch; each compared with a full redraw).

## Security review (branch n-security)
- Findings, severities and file:line notes: `docs/security-review.md` (fixed ones and ones that need a decision).
- browser.rs `frame_policy`: /frame/ HTML gets `sandbox allow-scripts` and `frame-ancestors` (only our page may
  frame it). Without it any website could frame the preview, run script in 127.0.0.1:8789 and read the key and chats.
- coder.rs `check_command` -> `check_command_at` + `inner_command`: text inside `sh/bash -c`, `eval`, `cmd /c`,
  PowerShell `-Command` is checked too; encoded PowerShell, `xargs rm/mv` and rm/mv with `$(…)`/backticks are refused.
  lib.rs `run_tool("run_command")` also checks. Still a heuristic: the approval card is the real boundary.
- folders.rs `runs_as_program`: agent.rs `folder_open_file` opens the folder instead of running scripts/programs.
- api.rs `write_private` (mode 600 from creation) for api.json, browser.json, share.json; share.rs passes the
  tunnel token as TUNNEL_TOKEN, not on the command line; crashlog.rs `redact` leaves quoted text out of notes.
- main.js `showHidden` writes invisible/bidi characters as ⟨U+XXXX⟩ in approval cards (coder.js too); long plugin
  arguments and browser_type text are shown in full before Allow. background.js nh-connect needs base == sender origin.
- Tests: /home/claude/jsd-n-security/security/test.mjs and ext.mjs, coder2/coder-test.mjs (hidden-character card).
## Going back to a chat is quick (branch n-chatcache, after 0.5.5)
- src/chatcache.js (loaded after perf.js, last): `NHChatCache.leave(chat, rows)` / `take(chat)` / `drop(chat)`.
  main.js `render()` tracks `shownChat`; when `current` is another chat it hands the old chat's `shownRows` to
  leave() and starts from take(current). Kept: the last 2 chats left, at most 600 rows in all (a bigger chat is
  not kept); kept rows carry `_nhCached` so render accepts them although they are off the page, and each is still
  checked by `rowKey`/`rowShape` like any kept row (no chat-level stamp needed: the per-message key is exact).
  A row the person clicked, toggled or typed in (`_nhTouched`, capture listeners on #messages) is not kept, so it
  comes back fresh as before (Thinking closed, no Wrap). deleteChat calls drop(); chats no longer in `chats`
  (project deleted, file read again) lose theirs. `shownRows = new Map(); render()` is still a full redraw.
- a11y.js: the Tab-out-of-a-menu focusin handler looks up only the menus it can close (CLOSERS, by id) instead of
  `querySelectorAll('[role="menu"]')` on every focus; `answered()` finds the newest answer from the last row back.
- main.js `fitContext` keeps a running total while it drops old turns (was adding up every message per drop).
- Tests: /home/claude/jsd-n-chatcache/perf/test.mjs ("n-chatcache:" block: reuse, change while away, touched rows,
  2-chat / 600-row limits, delete, replaced chats, answer finished while away, Workspace mode, menu close on focus,
  announcer, fitContext same as before in 60 random chats; each compared with a full redraw).
## Download checks (branch n-verify, after 0.5.5)
- verify.rs: `DAMAGED` ("The download came through damaged. Try again, or check your internet connection."),
  `check(path, size, sha)` (size, then the record, else hash once and remember), `ensure` (before loading: a file
  that fails is deleted, plain message), `usable` (extras: delete and leave out), `remember`/`forget`, and
  `Running` (SHA-256 as bytes arrive; `resume(part)` hashes a partial file first). The record is `verified.json`
  next to the files (file name -> size, modified time in ns, SHA-256), so later starts only stat the file.
- models.rs `fetch_checked` = `fetch_once` + one retry: a size or SHA-256 mismatch at the join (still hashed while
  joining) deletes the copy and pieces and downloads again, then errors with DAMAGED. Every caller (download,
  vision_download, faster_download, imagegen download_all) `verify::remember`s the file after its rename.
- Before loading: lib.rs start_engine calls `models::check_on_disk` after armpack::ensure (bundled models skipped;
  Mac-rearranged BitNet files only size-checked, armpack checked them before rearranging and now remembers them);
  vision/speed `engine_args` use `verify::usable`; imagegen `image_generate` and voice `voice_transcribe` use
  `verify::ensure`. Files from older versions are hashed once on their first load (the window says Starting the AI).
- voice.rs hashes while downloading (resume hashes the .part first), one retry, then DAMAGED.
- share.rs: cloudflared pinned to 2026.12.0 (`CLOUDFLARED_VERSION`, per-platform `Connector` with the release
  file's and the program's size + SHA-256; Windows on ARM uses the x64 file, the release has no ARM one). The
  download is capped at the pinned size + 1, checked, unpacked, the program checked, one retry. A cloudflared in
  app data that isn't the pinned one (earlier versions took "latest") is replaced once. One on PATH is used as is.
- mcp.rs PRESETS pinned: server-filesystem@2.4.2, server-memory@2.2.3, server-sequential-thinking@2.2.1 (npm),
  mcp-server-fetch/time/git@2026.12.5 (PyPI), the latest on Dec 11, 2026. Already-added plugins keep their settings.
- Tests: verify::tests (hash, remembered check with set_modified, removal, resumed hash), models::tests
  a_damaged_download_is_fetched_once_more / a_damaged_model_on_disk_is_never_loaded, share::tests connector_*,
  mcp::tests presets_are_pinned.

## Engine key (n-enginekey)
- Every engine start gets a new random key (src-tauri/src/enginekey.rs, memory only), given in the engine's
  `LLAMA_API_KEY` environment variable (not `--api-key`: the command line shows in the process list). Both
  engines read it (common/arg.cpp `set_env`, llama.cpp v1.1.1 and the BitNet fork's llama.cpp 1f86f05); without
  `Authorization: Bearer <key>` they answer 401, except `/health` (and BitNet's `/models`).
- The BitNet fork sends CORS preflights (OPTIONS) through the key check (401) and allows headers with `*`, which
  browsers don't apply to Authorization, so no page can send it the key. The app window's engine requests use
  `engineFetch` (main.js) → `NHEngine.fetch` (src/enginelink.js, loaded in <head> before main.js) → the
  `engine_fetch` command: Rust adds the key, sends `{status,type}`, `{data}` pieces (whole UTF-8 characters) and
  `{end}`/`{error}` over a Tauri channel; JS turns that into a streaming `Response`. Stop: `engine_fetch_cancel`
  shuts the connection, so the engine stops writing. Other URLs (and web mode) use plain fetch.
- api.rs `forward` (API, browser.rs page, extension, Share's API) and share.rs add the key (`enginekey::with_key`).
  The browser page and the extension never see it. New engine callers: use `engineFetch` in JS, `with_key` in Rust.
- Fallback: an engine started with a key that stops within 30 s with an error naming the key is started again
  without one for the session (`enginekey::refused`), and the engine log says so.
- Extension typing approval shows the whole text in `pre.approve-full` (scrolling), hidden characters written out.
- Tests: `cargo test --lib enginekey`, `api::tests::forwarded_requests_carry_the_engine_key`; jsdom
  `enginekey/test.mjs` (every engine request through engine_fetch; web mode carries the page key).

## Streaming through the app (branch n-stream, after 0.5.5)
- `enginekey::relay` reads the engine's body on its own thread and passes it on in `pass_on`: the first piece
  at once, then at most one piece per `FLUSH_EVERY` (8 ms) with everything that came in meanwhile, whole
  characters, at most `PIECE_MAX` (6 KiB, so Tauri's channel runs it directly, under its 8 KB JSON limit).
  Each channel message is one script run in the window, so 4,000 tiny events became ~110-270 messages. A word
  after a pause (normal speed) still goes on its own at once. Bad bytes become U+FFFD like TextDecoder;
  a character split across chunks waits for its end, even after a bad byte (`take_text`).
- Stops: `REQUESTS` keeps running requests and the last 64 finished ids; a stop for a finished request is
  ignored (it used to leave a "stop early" mark that could stop a later request with the same id, as after
  a reload); an early stop is kept 30 s. enginelink.js starts ids at a random number and errors the body
  with AbortError before it tells the app.
- Tests: `cargo test --lib enginekey` (streaming_costs_little_through_the_app prints numbers with
  `-- --nocapture`: 4,000 events through a stand-in engine, direct vs relayed; restart mid-answer, two at
  once, stop after the end, 1.2 MB line, split/bad UTF-8, window gone, no engine). jsdom `stream/test.mjs`
  (enginelink.js with main.js's reading loop: errors, Stop, two at once, long line, cost per message).

## Accessibility pass (branch n-axe)

- Checked with axe-core 4.14.1 in jsdom in 32 states (app, menus, panels, side panels, licence, web mode, website)
  plus a manual pass; results and every contrast pair in docs/accessibility.md. axe is not a dependency: the
  script is outside the repo (jsd-n-axe/axe/run.mjs, contrast.mjs).
- `#attach-label` is a `<button class="icon-btn attach-btn">` now (was a label); `#file` sits next to it.
  a11y.js opens the picker on click and on Enter/Space.
- a11y.js: `menuRoles(menu)` gives plain buttons in a `role="menu"` `menuitem` and checkboxes `menuitemcheckbox`
  (on load, on open, on redraw); Tools button name "Tools, N on"; `#dl-bar`'s track is a progressbar; error lines
  in panels get `role="status"` (not the lines redrawn by polling); Settings h3s inside a group get aria-level 4;
  side panels (`aside.doc-panel`) give focus back to their opener when they close with focus inside.
- `#status` is `role="status"` and setStatus() writes only a changed text. `#chat-title` is role=heading level 1.
- canvas.js: Esc then Tab leaves the code box (Tab types a tab there); listed in SHORTCUTS.
- imagine.js: a picture that opens in the side panel is a focusable button (Enter/Space).
- src/a11y.css (last stylesheet): light `--faint/--ok/--warn/--bad/--brand` a touch darker, dark `--brand` (text)
  lighter, `--field-line` for text box/select/message box edges (3:1), dark New chat gradient and recording red
  deeper, file name in your own bubble white, sidebar search hint not faded. website/site.css: Download button
  gradient top `#2D6FEC`.

## Review of the overnight merges (branch n-review)
- main.js toolLoop: when the model asks for several tools at once and Stop is pressed while one runs, the
  rest are not run (checked before each call, as coder.js does). Before, the next one that needs approval
  showed Allow/Deny that Stop could no longer end (the answer stayed busy), and one already allowed for the
  session (Always allow) ran after Stop. Tested in jsdom (jsd-n-review/review, outside the repo).
## Leftover bugs from the review (branch n-fixes)
- imagine.js: a picture from the make_image tool goes into the chat that asked (captured before it's made) as
  soon as it is made, and is saved (`imgLand`, one timer tick later so it sits under the "Made a picture"
  step, above the answer). It used to wait in `IMG.pending` for nhAfterSend, which send() skips after an
  answer stopped by opening another chat, so the picture was lost.
- main.js loadStored: chats and projects load on their own (`chatStore`, `projectStore`). A projects file that
  can't be read (an error that isn't "damaged") no longer sends chats back to localStorage, which store.js
  had already emptied when it moved them into the file (empty chat list for that session).
- main.js `nhCloseTurn(context, why)` (toolLoop's and coder.js coderLoop's catch): after Stop or a failed answer,
  tool calls without a result get "Stopped by you." (or "Not finished: something went wrong.") and the turn
  ends with a short assistant message, so the next request never has a call without a result or two
  questions in a row. toolLoop's "stopped after N steps" answer goes into the context too.
- main.js streaming loop: only the new piece is searched for line ends (the unfinished line waits in `buffer`);
  a 1.1 MB answer without line breaks went from ~90 MB searched to ~3 MB.
- Restart the AI: render() keeps the button while it restarts (`_nhBusy`), instead of putting a fresh
  "Restart the AI" next to the running one.
- mcp.rs: each plugin's process sits behind its own lock (`Server.conn`); `call()` locks the plugin list only
  to find the plugin, so a slow tool doesn't hold up other plugins or listing/starting/stopping them. A plugin
  removed while its tool runs stops when that call ends. Test: `cargo test --lib a_slow_plugin`.
- folders.rs runs_as_program: dots and spaces at the end of a name are dropped first (Windows opens "a.exe."
  and "a.exe " as a.exe), on every system.
- Tests: jsdom /home/claude/jsd-n-fixes/fixes/test.mjs and store.mjs (outside the repo; each check failed on
  nh-056 first, run with NH_SRC=<old src/> to see), `cargo test --lib mcp`, `cargo test --lib folders`.

## Leftovers from the second review (branch n-quitmac)
- macOS quit / log out / shut down (quit.rs): `applicationShouldTerminate:` answers NSTerminateLater (2) while
  changes wait, never NSTerminateCancel; once the page has written (or after `WAIT`) `[NSApp
  replyToApplicationShouldTerminate:YES]` runs on the main thread (GCD main queue, `dispatch_async_f`: AppKit
  runs the main run loop in its modal panel mode meanwhile, which serves that queue), and macOS then quits as
  usual (tao's `RunEvent::Exit`). The decision is `quit::mac_answer` (plain Rust, `hold_with(.., join)`: a Mac
  quit that comes while a close is already waiting gets its yes when that wait ends, or macOS would wait
  forever). Tests: `cargo test --lib quit::tests::mac_` (run on Linux); the macOS job only compiles it.
- Engine slot after a reload (enginekey.rs, src/enginelink.js): each page has an id (`Date.now()` at load).
  It calls `engine_page_started {page}` at load and sends `page` with every `engine_fetch`. The app keeps the
  newest page per window (`Page`); a new page (that call, or a newer page's first request) shuts the old
  page's relays (their channel still took messages, so they ran on and kept the engine's one slot busy), and a
  late request from the old page doesn't start. Tests: `a_reload_stops_the_old_pages_answer`,
  `the_newest_page_of_a_window_wins`; jsdom enginekey/test.mjs (page id sent).
- store.rs `read_file`: when a settings file can't be read (hand-edited mcp.json with a mistake) the last good
  copy is still used, but the user's file is renamed to `<name>.broken-<YYYYMMDD-HHMMSS>` (UTC, `-2`... if
  taken), the good copy is put back in place, and `store::fell_back(path)` / `fell_back_note(path)` remember
  it for the session (cleared by the next `write_file`). A deleted file restored from its .bak is noted too; a
  crash's `.tmp` isn't. `mcp_get_config` returns `note`, which the Plugins panel shows in `#mcp-msg`.
  agent.rs `mcp_presets` / `mcp_add_preset` / `mcp_set_enabled` now read and write mcp.json through
  store.rs too (they used raw fs, so they saw the broken file while the plugins ran from the .bak). Test:
  `store::tests::a_broken_settings_file_is_kept_and_noted`; jsdom polish/test.mjs (the line shows).

## Second review: n-verify, n-enginekey, n-axe, n-stream, n-quit (branch n-review2)
- store.rs `write_file` has its own lock (`FILES`), not the chats' `LOCK`: the settings commands (web search,
  Faster answers, plugins, API, Share, browser page) are sync commands on the window's thread and froze the
  window while a big chat save fsynced on a slow disk. Test `store::tests::settings_files_dont_wait_for_a_chat_save`.
- store.js: a save written in slices doesn't give the page back while a flush waits for it (`hurry`) or while
  the window is hidden (hidden windows run setTimeout about once a second, later once a minute), so an answer
  that finished while the app was minimised is saved at once and a quit (2 s at most) doesn't lose it.
- store.js tells the app `store_dirty(false)` when a page starts, so a page that went away mid-write (a reload)
  doesn't leave quit.rs's "changes waiting" mark on (every later Mac quit / log out held).
- jsdom: n-quit/test.mjs (hidden window slices, start-clean mark) in /home/claude/jsd-n-review2 (outside the repo).
- Windows (first run of the enginekey tests there): `shutdown` doesn't wake a read that waits on the engine, so
  a Stop ends the relay when the engine closes its side, as llama-server does once it sees the app hang up (the
  page has stopped already). A refused connection takes about 2 s there. The two tests allow for both.

## Nothing lost on quit, close, crash or sleep (branch n-quit)

- Every way of quitting asks the page first (quit.rs): emit `nh-store-flush` to "main", wait for
  `store_flushed` (max `WAIT` 2 s), then go on. `hold(app, only_if_dirty, then)` is the one gate; after the page
  answered, `pass` lets the following close/exit straight through (reset by `store_dirty(true)` when no quit is
  waiting). Paths: `CloseRequested` (close button, Alt+F4, Cmd+W, taskbar Close window) -> `on_window_event`;
  `RunEvent::ExitRequested` (last window, `app.exit`) -> `on_exit_requested` (a restart code can't be held);
  macOS Cmd+Q / Dock Quit / log out: tao never sends ExitRequested for `terminate:` (only `RunEvent::Exit`, too
  late), so `quit::mac::install` (setup) adds `applicationShouldTerminate:` to tao's delegate class (objc2
  `class_addMethod`, then `setDelegate:` again so AppKit notices). It holds the terminate only while the page
  said it has unwritten changes (`store_dirty`): answers TerminateLater, lets the page write, then says yes
  (since n-quitmac; before, it cancelled, which also cancelled a log out or shut down); with nothing waiting it
  answers TerminateNow, so log out is never held up.
  Update: the Restart now button awaits `NHStore.flush()` before `update_install_now` (`restart()` on the main
  thread skips the exit events). Not covered: Windows log off/shutdown (WM_ENDSESSION isn't passed on by tao),
  SIGTERM on Linux, a crash: there the page's own flushes (below) and the .bak copies are what's left.
- store.js: `store_dirty {dirty}` once per burst (first change waiting / all written). `flush()` runs
  `NHStore.beforeFlush` hooks first (keep.js), then writes every slot at once. Also flushes on pagehide,
  beforeunload, window blur, visibilitychange hidden and freeze (minimised, sleep, another app in front).
- localStorage copy: store.js wraps `Storage.prototype.setItem/removeItem/clear` (only for `localStorage`) and
  saves `settings` = `{rev, items, big}` (store.rs name "settings", same atomic write and .bak). `nh-saved-rev`
  in localStorage counts changes. At start `loadCopy()`: file rev > localStorage's rev at load = the web view lost
  writes (it writes its localStorage to disk late), so the file's values are put back (and keys it doesn't have
  removed, except `big` and KEEP_OUT) and the page reloads once (`sessionStorage nh-put-back`; tests stub
  `window.nhReload`). localStorage newer or no file: a fresh copy is written. KEEP_OUT: legend-ai-chats,
  legend-ai-projects, nh-saved-rev, nh-web-key; values over 1 MB aren't copied. `NHStore.copied` is the promise.
- keep.js (after chatcache.js): the unsent message (`nh-draft`, 400 ms after typing, at once on flush, cleared on
  send) and the open canvas (`nh-canvas` {text, code, lang}; cleared when the canvas closes) come back at the
  next start (canvas note "Your canvas from last time is back."). Its flush hook also calls saveChats() while
  an answer is being written (`busy`), so a question survives a quit mid-answer; n-perf's "no saves while
  the answer streams" still holds otherwise. A crash mid-answer: the sent question is also kept as
  `nh-sending` (set on submit, removed 3 s after #stop hides, or when the leaving hook saved the chat), so the
  next start puts it back in the box with a toast. store.js `flush()` writes the "settings" slot last.
- Settings files written by Rust use `store::write_file(path, bytes, private)` / `store::read_file(path)`
  (.tmp + fsync + rename, last whole copy as .bak; read = file if whole JSON, else whole .tmp, else .bak).
  `api::write_private` now calls it (api.json, browser.json, share settings keep 0600, .bak too).
- Data map (what, where, when written):
  | What | Where | Written |
  |---|---|---|
  | Chats | app data `store/chats.json` (+.bak) | 300 ms after a change (2 s max), at once on quit/hide |
  | Projects | `store/projects.json` | same |
  | Preferences, style, effort, tool switches, theme, voice, folders, Coder "don't ask" folders, preview prefs, study size, measured memory, plugins seen | localStorage, copied to `store/settings.json` | localStorage at once; copy 300 ms later / on quit |
  | Memory facts (`legend-ai-remember`) | localStorage + `settings.json` | same |
  | Unsent message, open canvas | localStorage `nh-draft`/`nh-canvas` + `settings.json` | 400 ms after typing, at once on quit |
  | Plugins (MCP servers) | app config `mcp.json` | at once on Save (write_file) |
  | API keys / server | app data `api.json` (0600) | at once on change (write_file, private) |
  | Browser panel key, share settings | `browser.json`, share settings (0600) | at once (write_file, private) |
  | Web search on/off, Faster answers, chosen model | `websearch.json`, `faster.json`, `settings.json` (app data) | at once (write_file) |
  | Per-model answer settings | fixed published values (sampling.rs, sampling.js) | nothing to save |
  | Keyboard shortcuts | fixed in main.js `SHORTCUTS` | nothing to save |
  | Downloaded models, updates | app data, .part then rename | already resumable |
- Tests: `cargo test --lib quit` (close waits for the page, never-answering page closes after 2 s, a second
  quit asks once, Mac quit only when dirty, re-ask after new changes, no window no wait) and `cargo test --lib
  store` (settings files and settings copy survive a crash). jsdom /home/claude/jsd-n-quit/n-quit/test.mjs
  (every quit path within 300 ms of a change, slow disk, store_dirty, pagehide/blur/hidden, update restart,
  question mid-answer, localStorage put back / newer / damaged, unsent message and canvas, web mode).

## Windows user folders with non-English letters (branch n-winpath)
- Problem: on Windows every model path holds the user's folder name (downloads in app data, the bundled model in
  %LOCALAPPDATA%\Programs because the installer is per-user). Read in the engines' source (no model run):
  bitnet-server (BitNet's llama.cpp fork 1f86f058) has `main(argc, argv)` (ANSI code page) but opens files with
  `ggml_fopen` (UTF-8 -> `_wfopen`), so ANY non-English letter broke New Horizon, even é. gguf-server (llama.cpp
  v1.1.1) embeds common/win-app.manifest (activeCodePage UTF-8): fine on Windows 10 1903+, not older. sd-cli
  (master-1218) reads args with GetCommandLineW and opens with u8path: fine. whisper.cpp (in the app) converts
  UTF-8 to UTF-16 with codecvt_utf8 (letters above U+FFFF throw). cloudflared (Go), Python, Node, plugins: UTF-16
  through CreateProcessW, fine.
- Fix, src-tauri/src/winpath.rs (Windows only; macOS/Linux unchanged): `for_engine(args)` (used by start_engine
  and imagegen) starts the engine in the folder of the first non-ASCII path and passes every path after a file
  flag (`-m --mmproj -md --diffusion-model --llm --vae -o`, list PATH_FLAGS) relative to it. The user-name part
  is shared, so it drops out ("model.gguf", "..\pictures\1.png"). If a relative path still has other letters
  (app installed in such a folder), the 8.3 short name (GetShortPathNameW) is used when it's plain letters; with
  short names off, a plain message asks to install in an English-named folder. Not chosen: moving models to
  ProgramData (multi-GB moves, shared-folder rights) or patching engine source. `for_library` (voice.rs): short
  name or message for letters above U+FFFF, so whisper can't take the app down.
- Terminal (Windows): the command line goes to cmd with `raw_arg` inside one pair of quotes (`/S` takes them
  off). Through `arg`, Rust wrote the folder's quotes as \" which cmd doesn't understand, so `cd /d` failed and
  NO command ever ran on Windows (the base CI's terminal test showed it). The folder after `__NH_CWD__` comes from
  `%ComSpec% /D /U /C cd` (UTF-16, so C:\Users\Иван survives; cmd's own output is in the OEM code page, and
  `chcp 65001` inside the line did not change that), and the marker is matched after trim_end (cmd's
  `echo X & cd` prints "X "). Lines go through `winpath::decode_line`: UTF-16 lines (zeros in every other byte),
  else UTF-8, else the OEM code page. Built-in output with letters outside the OEM code page (echo/dir of
  Cyrillic or Chinese on a Western Windows) still shows "?"; `cmd /U` for everything would make `echo x > file`
  write UTF-16 files, so it's only used for the folder. coder.rs run_quiet reads bytes + decode_line
  (read_to_string dropped non-UTF-8 output), Python checks run with `-X utf8`. models.rs free_space uses
  dunce::canonicalize (plain canonicalize gave "\\?\C:\..." which never matched the disk "C:\", so the free-space
  check before downloads never ran on Windows).
- Tests: `cargo test --lib winpath` (path choice for José/Иван/张伟/Zoë/Ελένη/محمد/emoji, bundled + downloads,
  sd-cli output, short-name fallback, message; all platforms) and Windows-only tests (real folder "José Иван 张伟":
  relative open, cmd `type`, `cd` decoding, short names, free space; terminal `cd` into "Ünï 子" and `echo José`).
  Not run on a real Windows PC with such a user name; GitHub's Windows runner only.

## Leftovers from the second review (branch n-fixes2)
- Coder checks on Windows: `quick_check` gives node/python/bash a `dunce::simplified` path (canonicalize's
  `\\?\C:\...` made `node --check` fail with "EISDIR lstat 'C:'"). `checks_never_install` wrote `tsc`, but on
  Windows the check looks for `node_modules/.bin/tsc.cmd` (as npm makes it); the test now writes that.
- `src-tauri/src/fsretry.rs`: store.rs's Windows rename retry as a shared helper. `rename` (5 x 40 ms, chats,
  settings, verify.rs's record) and `rename_download` / `rename_download_blocking` (about 5 s, for finished
  downloads: models, vision, speed, imagegen, voice, updates, cloudflared). No retry on macOS/Linux or for a
  missing source. Windows test holds the file with `share_mode(0)` as a scanner does.
- keep.js: store.js `flush(why)` passes "quit" (nh-store-flush), "leave" (pagehide/beforeunload) or "hidden"
  (blur, hidden, freeze) to the beforeFlush hooks. On "hidden" keep.js writes only the message box and canvas,
  so an alt-tab while an answer streams no longer saves the whole chat; `nh-sending` still covers a crash and a
  quit still saves the chat.
- main.js Esc: while answering, Esc with focus inside #canvas-panel doesn't stop the answer (canvas Esc then Tab).
- keep.js `nh-sending`: if #stop was already hidden when the submit's tick ran (answer done at once), it is
  forgotten 3 s later like any answer (before, the watcher had seen no question and it stayed set).
- store.js loadCopy collects the keys first, then removes (a removal can reorder localStorage's indexes).
- folders.rs `runs_as_program`: the name before the first ":" counts too ("a.exe::$DATA", "a.exe:x" = a.exe).
- jsdom: /home/claude/jsd-n-fixes2/n-fixes2/test.mjs (outside the repo) covers the four page fixes.

## Third review: n-fixes, n-review2, n-winpath, n-fixes2, n-quitmac (branch n-review3)
- Terminal on Windows: the folder line comes from `cmd /U` as UTF-16, where a letter can hold the byte "\n"
  (上 is 0A 4E, ਕ is 15 0A). The reader split at every "\n" byte, so C:\Users\上海 was cut in two and the
  terminal lost its folder. `winpath::read_line` ends a UTF-16 line only at "\n\0"; terminal.rs reads with it.
- Terminal on Windows: output whose last line has no line end (`type notes.txt`, `set /p`) ran into the marker
  (`echo __NH_CWD__` has no line end before it there, unlike Unix's `echo`), so the marker was missed: it and
  the folder showed in the output and a `cd` wasn't followed. `take_line` now finds the marker at a line's end
  and keeps the text before it as its own line.
- Restart the AI (main.js `addRestart`): opening another chat while the AI restarted removed that chat's last
  answer and sent the failed question there. The question is asked again only if its own chat is still open.
- Checked and left as they are: store.rs locks (FILES then FELL_BACK in both paths, no lock order clash) and
  `.broken-<time>` names; the five merges in store.rs; fsretry.rs; quit.rs "later" then yes (also when a close
  started the wait); winpath relative and 8.3 paths; imagine.js picture placement; nhCloseTurn; keep.js flush(why).
- jsdom: /home/claude/jsd-n-review3/fixes/test.mjs (outside the repo), part 6, covers the Restart fix.

## Third review leftovers (branch n-fixes3)
- `store_dirty` is an async command, so a quick false then true could be handled out of order and the app
  thought nothing waited. store.js now sends `page` (a random id) and `seq` (grows with each call); quit.rs
  `note_dirty` ignores a call older than one already heard from the same page. A new page id (a reload) starts afresh.
- Engine page ids (src/enginelink.js) are random, not `Date.now()`: a clock that went back made a new page's
  first request look older and it was refused once. enginekey.rs `see_page` now treats any page it hasn't heard
  of as the newest and remembers replaced pages (`gone`, last 32), whose late words are refused.
- store.rs `put_back`: when the user's broken file was moved aside but the `.bak` couldn't be copied back, a
  later read found no file and the note said "was missing". The note now keeps naming the kept file.
- jsdom: /home/claude/jsd-n-fixes3/n-quit and /enginekey (outside the repo) cover the page and seq fields.
