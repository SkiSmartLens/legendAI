// Legend AI front end: chat, workspace (tools + plugins), models and plugins panels.
const CHAT_SYSTEM =
  "You are Legend AI, a helpful assistant running fully offline on the user's computer. " +
  "Answer clearly and concisely. If you are not sure, say so.";
const WORK_SYSTEM = (folder) =>
  "You are Legend AI, an assistant working on the user's computer inside the folder \"" + folder + "\". " +
  "Use the tools to look at files before answering questions about them. Paths are relative to that folder. " +
  "Before changing a file, read it first. Keep answers short and say what you did. " +
  "Never invent file contents.";
const MAX_FILE_CHARS = 8000;
const MAX_STEPS = 15;
const STORE_KEY = "legend-ai-chats";

const $ = (id) => document.getElementById(id);
const invoke = window.__TAURI__?.core?.invoke;
const listen = window.__TAURI__?.event?.listen;

const els = {
  messages: $("messages"), empty: $("empty"), emptyTitle: $("empty-title"), emptyText: $("empty-text"),
  prompt: $("prompt"), send: $("send"), stop: $("stop"), form: $("composer"),
  file: $("file"), attachLabel: $("attach-label"), attachment: $("attachment"),
  history: $("history"), title: $("chat-title"), status: $("status"), statusText: $("status-text"),
  newChat: $("new-chat"), modelButton: $("model-button"), modelName: $("model-name"), modelMenu: $("model-menu"),
  modeChat: $("mode-chat"), modeWork: $("mode-work"), workbar: $("workbar"), workFolder: $("work-folder"),
  chooseFolder: $("choose-folder"), workNote: $("work-note"),
  modelsPanel: $("models-panel"), modelList: $("model-list"), ram: $("ram"),
  pluginsPanel: $("plugins-panel"), mcpText: $("mcp-text"), mcpPath: $("mcp-path"), mcpMsg: $("mcp-msg"),
  mcpList: $("mcp-list"), mcpSave: $("mcp-save"), mcpExample: $("mcp-example"),
};

let engine = { model: null, port: null, error: null, tools: false };
let baseUrl = null;
let busy = false;
let abort = null;
let attached = null;
let mode = "chat";
let folder = null;
let pluginTools = [];               // [{server, tool, def}]
const alwaysAllow = new Set();      // tool names the user allowed for this session
let models = [];
let ramGb = 0;
const downloads = {};               // id -> {received,total,stage,message}
let chats = loadChats();
let current = null;

// ---------------- engine ----------------
function setStatus(kind, text) {
  els.status.className = "status " + kind;
  els.statusText.textContent = text;
}

async function refreshEngine() {
  if (invoke) engine = await invoke("engine_info");
  else engine = { model: "legend", port: Number(new URLSearchParams(location.search).get("port")) || 8080, error: null, tools: new URLSearchParams(location.search).has("tools") };
  const m = models.find((x) => x.id === engine.model);
  els.modelName.textContent = m ? m.name : "Legend AI";
}

async function waitForEngine() {
  baseUrl = null;
  updateSend();
  setStatus("starting", "Starting the AI…");
  for (;;) {
    try {
      await refreshEngine();
      if (engine.error) { setStatus("error", engine.error); return; }
      if (engine.port) {
        const res = await fetch(`http://127.0.0.1:${engine.port}/health`);
        if (res.ok) {
          baseUrl = `http://127.0.0.1:${engine.port}`;
          setStatus("ready", "Running offline");
          updateMode();
          updateSend();
          return;
        }
      }
    } catch (_) { /* still loading */ }
    await new Promise((r) => setTimeout(r, 800));
  }
}

// ---------------- chats ----------------
function loadChats() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch { return []; }
}
function saveChats() {
  try {
    const slim = chats.slice(0, 50).map((c) => ({ id: c.id, title: c.title, mode: c.mode, items: c.items }));
    localStorage.setItem(STORE_KEY, JSON.stringify(slim));
  } catch { /* storage full */ }
}
function newChat() {
  current = { id: Date.now().toString(36), title: "New chat", mode, items: [], context: [] };
  render();
}
function openChat(id) {
  const c = chats.find((x) => x.id === id);
  if (!c) return;
  current = c;
  current.context = current.context || [];
  render();
}

function render() {
  els.title.textContent = current.title;
  els.messages.querySelectorAll(".msg, .tool").forEach((n) => n.remove());
  els.empty.hidden = current.items.length > 0;
  for (const it of current.items) {
    if (it.kind === "tool") addToolCard(it.label, it.detail, it.result, it.denied);
    else addBubble(it.role, it.content, it.file);
  }
  els.history.innerHTML = "";
  for (const c of chats) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = (c.mode === "work" ? "▸ " : "") + c.title;
    if (c.id === current.id) b.className = "active";
    b.onclick = () => openChat(c.id);
    els.history.appendChild(b);
  }
  scrollDown();
}

function addBubble(role, text, file) {
  const row = document.createElement("div");
  row.className = "msg " + (role === "user" ? "user" : "ai");
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;
  if (file) {
    const chip = document.createElement("span");
    chip.className = "file-chip";
    chip.textContent = "Attached: " + file;
    bubble.appendChild(chip);
  }
  row.appendChild(bubble);
  els.messages.appendChild(row);
  els.empty.hidden = true;
  return bubble;
}

function addToolCard(label, detail, result, denied) {
  const card = document.createElement("div");
  card.className = "tool" + (denied ? " denied" : "");
  const head = document.createElement("div");
  head.className = "tool-head";
  const strong = document.createElement("strong");
  strong.textContent = label;
  const span = document.createElement("span");
  span.textContent = detail || "";
  head.append(strong, span);
  card.appendChild(head);
  if (result) {
    const pre = document.createElement("pre");
    pre.textContent = result;
    card.appendChild(pre);
  }
  els.messages.appendChild(card);
  els.empty.hidden = true;
  return card;
}
function scrollDown() { els.messages.scrollTop = els.messages.scrollHeight; }

function startTurn(text, file) {
  if (current.title === "New chat") current.title = text.slice(0, 40) || "New chat";
  current.mode = mode;
  if (!chats.includes(current)) chats.unshift(current);
  current.items.push({ role: "user", content: text, file });
  addBubble("user", text, file);
  els.title.textContent = current.title;
}

// ---------------- chat mode (streaming) ----------------
function chatMessages() {
  const msgs = [{ role: "system", content: CHAT_SYSTEM }];
  for (const it of current.items) {
    if (it.kind === "tool") continue;
    let content = it.content;
    if (it.fileText) content = `Here is the file "${it.file}":\n\n${it.fileText}\n\n---\n\n${content}`;
    msgs.push({ role: it.role, content });
  }
  while (msgs.length > 13) msgs.splice(1, 1);
  return msgs;
}

async function sendChat(text) {
  startTurn(text, attached?.name);
  if (attached) current.items[current.items.length - 1].fileText = attached.text;
  clearAttachment();
  const bubble = addBubble("assistant", "");
  bubble.classList.add("cursor");
  let reply = "";
  try {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: chatMessages(), stream: true, temperature: 0.6, max_tokens: 1500 }),
      signal: abort.signal,
    });
    if (!res.ok || !res.body) throw new Error(`The engine answered ${res.status}.`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          const delta = JSON.parse(data).choices?.[0]?.delta?.content;
          if (delta) { reply += delta; bubble.textContent = reply; scrollDown(); }
        } catch { /* partial line */ }
      }
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      bubble.classList.add("error");
      reply = reply || "Something went wrong: " + err.message;
      bubble.textContent = reply;
    }
  }
  bubble.classList.remove("cursor");
  current.items.push({ role: "assistant", content: reply.trim() || "(stopped)" });
}

// ---------------- workspace mode (tools + plugins) ----------------
const BUILTIN_TOOLS = [
  { name: "list_folder", description: "List the files and folders at a path in the workspace. Use \"\" for the top folder.",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "read_file", description: "Read a text file in the workspace.",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "search_files", description: "Search all text files in the workspace for some text. Returns file:line matches.",
    parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  { name: "write_file", description: "Create or overwrite a text file in the workspace with the full new content. The user must approve.",
    parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } },
  { name: "run_command", description: "Run a terminal command in the workspace folder and return its output. The user must approve.",
    parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } },
];
const NEEDS_APPROVAL = new Set(["write_file", "run_command"]);

function toolDefs() {
  const defs = BUILTIN_TOOLS.map((t) => ({ type: "function", function: t }));
  for (const p of pluginTools) defs.push({ type: "function", function: p.def });
  return defs;
}

function describeCall(name, args) {
  switch (name) {
    case "list_folder": return ["Looked in folder", args.path || "(top folder)"];
    case "read_file": return ["Read file", args.path];
    case "search_files": return ["Searched for", `"${args.text}"`];
    case "write_file": return ["Write file", `${args.path} (${(args.content || "").length} characters)`];
    case "run_command": return ["Run command", args.command];
    default: {
      const p = pluginTools.find((x) => x.def.name === name);
      return [p ? `Plugin ${p.server}: ${p.tool}` : name, JSON.stringify(args).slice(0, 160)];
    }
  }
}

function askApproval(card, name, args) {
  return new Promise((resolve) => {
    const ask = document.createElement("div");
    ask.className = "ask";
    if (name === "write_file") {
      const pre = document.createElement("pre");
      pre.textContent = (args.content || "").slice(0, 3000);
      card.appendChild(pre);
    }
    const mk = (label, cls, value) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = cls; b.textContent = label;
      b.onclick = () => { ask.remove(); resolve(value); };
      return b;
    };
    ask.append(
      mk("Allow", "btn-primary small", "yes"),
      mk("Always allow this session", "btn-outline small", "always"),
      mk("Deny", "btn-outline small", "no"),
    );
    card.appendChild(ask);
    scrollDown();
  });
}

async function runToolCall(name, args) {
  const [label, detail] = describeCall(name, args);
  const card = addToolCard(label, detail);
  scrollDown();
  const plugin = pluginTools.find((x) => x.def.name === name);
  const needsOk = (NEEDS_APPROVAL.has(name) || plugin) && !alwaysAllow.has(name);
  if (needsOk) {
    const answer = await askApproval(card, name, args);
    if (answer === "no") {
      card.classList.add("denied");
      current.items.push({ kind: "tool", label, detail, result: "Denied by you", denied: true });
      return "The user denied this action. Ask them what they would like instead.";
    }
    if (answer === "always") alwaysAllow.add(name);
  }
  let result;
  try {
    if (plugin) result = await invoke("mcp_call", { server: plugin.server, tool: plugin.tool, args });
    else if (invoke) result = await invoke("run_tool", { name, args });
    else result = await window.__testTool(name, args); // browser testing only
  } catch (err) {
    result = "Error: " + err;
  }
  const pre = document.createElement("pre");
  pre.textContent = String(result).slice(0, 4000);
  card.appendChild(pre);
  current.items.push({ kind: "tool", label, detail, result: String(result).slice(0, 4000) });
  scrollDown();
  return String(result);
}

async function sendWork(text) {
  startTurn(text);
  if (!current.context.length) current.context.push({ role: "system", content: WORK_SYSTEM(folder) });
  current.context.push({ role: "user", content: text });
  const thinking = addBubble("assistant", "Working…");
  thinking.classList.add("cursor");
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: current.context, tools: toolDefs(), temperature: 0.3, max_tokens: 2000 }),
        signal: abort.signal,
      });
      if (!res.ok) throw new Error(`The engine answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const msg = (await res.json()).choices[0].message;
      const calls = msg.tool_calls || [];
      current.context.push({ role: "assistant", content: msg.content || "", tool_calls: calls.length ? calls : undefined });
      if (!calls.length) {
        thinking.parentElement.remove();
        const answer = (msg.content || "").trim() || "(no answer)";
        addBubble("assistant", answer);
        current.items.push({ role: "assistant", content: answer });
        return;
      }
      for (const call of calls) {
        let args = {};
        try { args = JSON.parse(call.function.arguments || "{}"); } catch { /* bad JSON from model */ }
        thinking.parentElement.remove();
        const result = await runToolCall(call.function.name, args);
        els.messages.appendChild(thinking.parentElement);
        current.context.push({ role: "tool", tool_call_id: call.id, content: result.slice(0, 12000) });
      }
    }
    thinking.parentElement.remove();
    addBubble("assistant", "I stopped after " + MAX_STEPS + " steps. Tell me how to continue.");
  } catch (err) {
    thinking.parentElement?.remove();
    if (err.name !== "AbortError") {
      const b = addBubble("assistant", "Something went wrong: " + err.message);
      b.classList.add("error");
    }
  }
}

// ---------------- sending ----------------
function updateSend() {
  const needFolder = mode === "work" && !folder;
  els.send.disabled = busy || !baseUrl || !els.prompt.value.trim() || needFolder;
  els.stop.hidden = !busy;
}

async function send(text) {
  busy = true;
  abort = new AbortController();
  updateSend();
  if (mode === "work") await sendWork(text);
  else await sendChat(text);
  saveChats();
  render();
  busy = false;
  updateSend();
  els.prompt.focus();
}

// ---------------- modes ----------------
function updateMode() {
  const work = mode === "work";
  els.modeChat.classList.toggle("on", !work);
  els.modeWork.classList.toggle("on", work);
  els.modeChat.setAttribute("aria-pressed", String(!work));
  els.modeWork.setAttribute("aria-pressed", String(work));
  els.workbar.hidden = !work;
  els.attachLabel.hidden = work;
  els.prompt.placeholder = work ? "Ask Legend AI to do something in this folder…" : "Ask Legend AI anything…";
  els.emptyTitle.textContent = work ? "Work with your files" : "What can I help with?";
  els.emptyText.textContent = work
    ? "Legend AI Pro can read, search and change files in the folder you choose, run commands and use plugins. It asks before changing anything."
    : "Everything runs on this computer. Nothing is sent to the internet.";
  els.workNote.textContent = pluginTools.length ? `${pluginTools.length} plugin tools ready` : "";
  renderGetMore();
  updateSend();
}

async function setMode(next) {
  if (next === "work" && !engine.tools) {
    const pro = models.find((m) => m.tools && m.installed);
    if (pro) {
      if (!confirm(`Workspace mode needs ${pro.name}. Switch to it now?`)) return;
      mode = "work";
      await useModel(pro.id);
      newChat();
      updateMode();
      return;
    }
    openModels("Workspace mode needs Legend AI Pro. Download it here, then switch to it.");
    return;
  }
  if (next === mode) return;
  mode = next;
  newChat();
  updateMode();
}

// ---------------- models: menu, panel, downloads ----------------
function fmtGB(bytes) { return (bytes / 1e9).toFixed(1) + " GB"; }
let freeBytes = 0;
const queue = [];          // model ids waiting to download
let activeDownload = null; // id downloading now

async function loadModels() {
  if (!invoke) { models = [{ id: "legend", name: "Legend AI", detail: "BitNet 2B", installed: true, downloadable: false, size: 1.19e9, min_ram_gb: 4, partial: 0 }]; return; }
  const data = await invoke("list_models");
  models = data.models;
  ramGb = data.ram_gb;
  freeBytes = data.free_bytes || 0;
}

const isDownloading = (id) => activeDownload === id || queue.includes(id);
const missing = () => models.filter((m) => m.downloadable && !m.installed);
const missingBytes = () => missing().reduce((t, m) => t + m.size - (m.partial || 0), 0);

function refreshModelViews() {
  const m = models.find((x) => x.id === engine.model);
  els.modelName.textContent = m ? m.name : "Legend AI";
  if (!els.modelsPanel.hidden) renderModels();
  if (!els.modelMenu.hidden) renderMenu();
  renderDownloadBox();
  renderGetMore();
}

function renderGetMore() {
  const left = missing().filter((m) => !isDownloading(m.id));
  $("get-more").hidden = !invoke || mode !== "chat" || left.length === 0;
  $("get-more-size").textContent = fmtGB(left.reduce((t, m) => t + m.size, 0));
}

function renderDownloadBox() {
  const box = $("dl-box");
  if (!activeDownload) { box.hidden = true; return; }
  const m = models.find((x) => x.id === activeDownload);
  const d = downloads[activeDownload] || { received: m?.partial || 0, total: m?.size || 1, stage: "downloading" };
  box.hidden = false;
  const pct = Math.min(100, Math.round((d.received / d.total) * 100));
  const more = queue.length ? ` · ${queue.length} more waiting` : "";
  $("dl-text").textContent = d.stage === "checking" ? `Checking ${m?.name}…` : `Downloading ${m?.name} · ${pct}%${more}`;
  $("dl-bar").style.width = pct + "%";
}

function renderMenu() {
  const box = $("menu-items");
  box.innerHTML = "";
  for (const m of models) {
    const current = engine.model === m.id;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "menu-item" + (current ? " current" : "");
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(current));
    const d = downloads[m.id];
    let tag = "";
    if (isDownloading(m.id)) {
      tag = activeDownload === m.id && d ? `${Math.round((d.received / d.total) * 100)}%` : "waiting";
    } else if (!m.installed) {
      tag = `Download · ${fmtGB(m.size)}`;
    } else if (ramGb && m.min_ram_gb > ramGb) {
      tag = `needs ${m.min_ram_gb} GB`;
    }
    b.innerHTML = `<span class="check"></span><span class="mi-text"><p class="mi-name"></p><p class="mi-sub"></p></span><span class="mi-tag"></span>`;
    if (current) b.querySelector(".check").innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" fill="none" stroke="#FF8A3D" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    b.querySelector(".mi-name").textContent = m.name;
    b.querySelector(".mi-sub").textContent = m.detail;
    b.querySelector(".mi-tag").textContent = tag;
    if (current || isDownloading(m.id)) b.disabled = current;
    b.onclick = () => {
      closeMenu();
      if (isDownloading(m.id)) { openModels(); return; }
      if (!m.installed) { queueDownloads([m.id]); return; }
      if (!current) useModel(m.id);
    };
    box.appendChild(b);
  }
  const all = $("menu-download-all");
  const left = missing().filter((m) => !isDownloading(m.id));
  all.hidden = left.length === 0;
  all.textContent = `Download all (${fmtGB(left.reduce((t, m) => t + m.size, 0))})`;
}

function openMenu() {
  renderMenu();
  els.modelMenu.hidden = false;
  els.modelButton.setAttribute("aria-expanded", "true");
}
function closeMenu() {
  els.modelMenu.hidden = true;
  els.modelButton.setAttribute("aria-expanded", "false");
}

function renderModels() {
  els.ram.textContent = ramGb ? `${ramGb} GB` : "unknown";
  $("disk").textContent = freeBytes ? fmtGB(freeBytes) : "unknown";
  const left = missing().filter((m) => !isDownloading(m.id));
  const need = left.reduce((t, m) => t + m.size, 0);
  $("download-all").hidden = left.length === 0;
  $("download-all").textContent = `Download all (${fmtGB(need)})`;
  $("all-text").textContent = !missing().length ? "All models are downloaded."
    : freeBytes && need > freeBytes ? `Not enough free space for all of them: ${fmtGB(need)} needed.` : "";
  els.modelList.innerHTML = "";
  for (const m of models) {
    const card = document.createElement("div");
    const active = engine.model === m.id;
    card.className = "model-card" + (active ? " active" : "");
    const info = document.createElement("div");
    info.innerHTML = `<p class="m-name"></p><p class="m-sub"></p>`;
    info.querySelector(".m-name").textContent = m.name + (active ? " · in use" : m.installed ? " · downloaded" : "");
    info.querySelector(".m-sub").textContent = `${m.detail} · ${fmtGB(m.size)}${m.min_ram_gb ? ` · needs ${m.min_ram_gb} GB memory` : ""}`;
    if (ramGb && m.min_ram_gb > ramGb) {
      const w = document.createElement("p");
      w.className = "m-warn";
      w.textContent = `This computer has ${ramGb} GB. It may be very slow or fail to start.`;
      info.appendChild(w);
    }
    const d = downloads[m.id];
    if (activeDownload === m.id && d && (d.stage === "downloading" || d.stage === "checking")) {
      const bar = document.createElement("div");
      bar.className = "bar";
      bar.innerHTML = "<div></div>";
      bar.firstChild.style.width = Math.round((d.received / d.total) * 100) + "%";
      info.appendChild(bar);
      const p = document.createElement("p");
      p.className = "m-sub";
      p.textContent = d.stage === "checking" ? "Checking the download…" : `${fmtGB(d.received)} of ${fmtGB(d.total)}`;
      info.appendChild(p);
    } else if (queue.includes(m.id)) {
      const p = document.createElement("p");
      p.className = "m-sub";
      p.textContent = "Waiting to download…";
      info.appendChild(p);
    } else if (d?.message && !m.installed) {
      const p = document.createElement("p");
      p.className = "m-warn";
      p.textContent = d.message;
      info.appendChild(p);
    }
    const actions = document.createElement("div");
    actions.className = "m-actions";
    const btn = (label, cls, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = cls; b.textContent = label; b.onclick = fn;
      actions.appendChild(b);
    };
    if (!m.installed && !isDownloading(m.id)) btn(m.partial ? "Resume download" : "Download", "btn-primary small", () => queueDownloads([m.id]));
    if (activeDownload === m.id && d?.stage !== "checking") btn("Pause", "btn-outline small", () => pauseDownloads());
    if (queue.includes(m.id)) btn("Cancel", "btn-outline small", () => { queue.splice(queue.indexOf(m.id), 1); refreshModelViews(); });
    if (m.installed && !active) btn("Use this model", "btn-primary small", () => useModel(m.id));
    if (m.installed && !active && m.downloadable) btn("Remove", "btn-outline small", () => removeModel(m.id));
    card.append(info, actions);
    els.modelList.appendChild(card);
  }
}

async function openModels(message) {
  await loadModels();
  renderModels();
  els.modelsPanel.hidden = false;
  if (message) {
    const p = document.createElement("p");
    p.className = "m-warn";
    p.textContent = message;
    els.modelList.prepend(p);
  }
}

/** Add models to the download line; they download one after another in the background. */
function queueDownloads(ids) {
  for (const id of ids) if (!isDownloading(id)) queue.push(id);
  refreshModelViews();
  runQueue();
}

async function runQueue() {
  if (activeDownload) return;
  while (queue.length) {
    activeDownload = queue.shift();
    const m = models.find((x) => x.id === activeDownload);
    downloads[activeDownload] = { received: m?.partial || 0, total: m?.size || 1, stage: "downloading" };
    refreshModelViews();
    try {
      await invoke("download_model", { id: activeDownload });
      downloads[activeDownload] = { ...downloads[activeDownload], stage: "done", message: null };
    } catch (err) {
      downloads[activeDownload] = { ...(downloads[activeDownload] || {}), stage: "error", message: String(err) };
      if (String(err).includes("paused")) queue.length = 0; // Pause stops the whole line
    }
    activeDownload = null;
    await loadModels();
    refreshModelViews();
  }
}

function pauseDownloads() {
  if (activeDownload) invoke("cancel_download", { id: activeDownload });
}

async function useModel(id) {
  els.modelsPanel.hidden = true;
  closeMenu();
  setStatus("starting", "Switching model…");
  try {
    await invoke("switch_model", { id });
  } catch (err) {
    setStatus("error", String(err));
    return;
  }
  if (mode === "work" && !models.find((m) => m.id === id)?.tools) { mode = "chat"; newChat(); }
  await waitForEngine();
  refreshModelViews();
  updateMode();
}

async function removeModel(id) {
  if (!confirm("Remove this model from your computer? You can download it again later.")) return;
  try { await invoke("delete_model", { id }); } catch (err) { alert(err); }
  await loadModels();
  refreshModelViews();
}

if (listen) {
  listen("download-progress", (e) => {
    downloads[e.payload.id] = e.payload;
    refreshModelViews();
  });
}

const downloadAll = () => queueDownloads(missing().map((m) => m.id));
$("download-all").onclick = downloadAll;
$("menu-download-all").onclick = () => { closeMenu(); downloadAll(); };
$("get-more-btn").onclick = downloadAll;
$("menu-manage").onclick = () => { closeMenu(); openModels(); };
$("dl-box").onclick = () => openModels();
document.addEventListener("click", (e) => { if (!e.target.closest(".picker")) closeMenu(); });

// ---------------- plugins panel ----------------
const EXAMPLE_SERVER = {
  files: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "PUT/A/FOLDER/PATH/HERE"] },
};

async function openPlugins() {
  if (!invoke) return;
  const cfg = await invoke("mcp_get_config");
  els.mcpPath.textContent = cfg.path;
  els.mcpText.value = cfg.text;
  els.mcpMsg.textContent = "";
  els.pluginsPanel.hidden = false;
}

function renderPluginReport(report) {
  els.mcpList.innerHTML = "";
  pluginTools = [];
  for (const r of report) {
    const item = document.createElement("div");
    item.className = "mcp-item" + (r.error ? " err" : "");
    const strong = document.createElement("strong");
    strong.textContent = r.server;
    item.appendChild(strong);
    if (r.error) {
      item.append(": " + r.error);
    } else {
      item.append(` · ${r.tools.length} tools: ${r.tools.map((t) => t.name).join(", ")}`);
      for (const t of r.tools) {
        const safe = `${r.server}__${t.name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
        pluginTools.push({
          server: r.server, tool: t.name,
          def: { name: safe, description: (t.description || t.name).slice(0, 1000), parameters: t.inputSchema || { type: "object", properties: {} } },
        });
      }
    }
    els.mcpList.appendChild(item);
  }
  updateMode();
}

async function startPlugins() {
  if (!invoke) return;
  try { renderPluginReport(await invoke("mcp_start")); } catch (err) { els.mcpMsg.textContent = String(err); }
}

els.mcpSave.onclick = async () => {
  els.mcpMsg.textContent = "Starting plugins…";
  try {
    await invoke("mcp_save_config", { text: els.mcpText.value });
    await startPlugins();
    els.mcpMsg.textContent = "Saved. Plugins are available in Workspace mode.";
  } catch (err) {
    els.mcpMsg.textContent = String(err);
  }
};
els.mcpExample.onclick = () => {
  let cfg;
  try { cfg = JSON.parse(els.mcpText.value || "{}"); } catch { cfg = {}; }
  cfg.servers = { ...(cfg.servers || {}), ...EXAMPLE_SERVER };
  els.mcpText.value = JSON.stringify(cfg, null, 2);
  els.mcpMsg.textContent = "Change the folder path, then save. This example needs Node.js installed.";
};


// ---------------- share online panel ----------------
const sh = {
  panel: $("share-panel"), state: $("share-state"), stateText: $("share-state-text"), msg: $("share-msg"),
  urlRow: $("share-url-row"), url: $("share-url"), copy: $("share-copy"), stats: $("share-stats"),
  token: $("share-token"), host: $("share-host"), tokenFields: $("token-fields"), portHint: $("port-hint"),
  perHour: $("share-per-hour"), maxTokens: $("share-max-tokens"), queue: $("share-queue"),
  port: $("share-port"), link: $("share-link"), err: $("share-err"),
  start: $("share-start"), stop: $("share-stop"), dot: $("share-dot"),
};
let shareSettings = null;
let sharePoll = null;
const SHARE_LABELS = { off: "Not sharing", preparing: "Getting ready…", starting: "Connecting…", online: "Online", error: "Problem" };

function shareMode() { return document.querySelector('input[name="share-mode"]:checked').value; }

function fillShareForm(s) {
  document.querySelector(`input[name="share-mode"][value="${s.mode}"]`).checked = true;
  sh.token.value = s.token; sh.host.value = s.hostname;
  sh.perHour.value = s.per_hour; sh.maxTokens.value = s.max_tokens; sh.queue.value = s.max_queue;
  sh.port.value = s.port; sh.link.value = s.download_link;
  sh.portHint.textContent = s.port;
  sh.tokenFields.hidden = s.mode !== "token";
}

function readShareForm() {
  const n = (el, d) => Math.max(1, parseInt(el.value, 10) || d);
  return {
    mode: shareMode(), token: sh.token.value.trim(), hostname: sh.host.value.trim(),
    per_hour: n(sh.perHour, 20), max_tokens: n(sh.maxTokens, 400), max_queue: n(sh.queue, 8),
    port: n(sh.port, 8787), download_link: sh.link.value.trim(),
  };
}

function renderShareStatus(st) {
  const state = st.state || "off";
  sh.state.className = "share-state " + state;
  sh.stateText.textContent = SHARE_LABELS[state] || state;
  sh.msg.textContent = st.message || (state === "online" ? "Anyone with this address can use the AI. Put it on your website's \"Try it online\" button." : "");
  sh.urlRow.hidden = !st.url;
  sh.url.value = st.url || "";
  sh.stats.textContent = state === "online" ? `${st.served || 0} answers given · ${st.waiting || 0} waiting` : "";
  const running = state !== "off" && state !== "error";
  sh.start.hidden = running;
  sh.stop.hidden = !running;
  sh.dot.hidden = state !== "online";
  if (state === "online") setStatus("ready", "Running offline · shared online");
  else if (baseUrl) setStatus("ready", "Running offline");
}

async function openShare() {
  if (!invoke) return;
  const data = await invoke("share_get");
  shareSettings = data.settings;
  fillShareForm(shareSettings);
  renderShareStatus(data.status);
  sh.err.textContent = "";
  sh.panel.hidden = false;
  clearInterval(sharePoll);
  sharePoll = setInterval(async () => {
    if (sh.panel.hidden) { clearInterval(sharePoll); return; }
    renderShareStatus(await invoke("share_status"));
  }, 2000);
}

document.querySelectorAll('input[name="share-mode"]').forEach((r) =>
  r.addEventListener("change", () => { sh.tokenFields.hidden = shareMode() !== "token"; }));
sh.port.addEventListener("input", () => { sh.portHint.textContent = sh.port.value; });
sh.copy.onclick = async () => {
  try { await navigator.clipboard.writeText(sh.url.value); sh.copy.textContent = "Copied"; }
  catch { sh.url.select(); document.execCommand("copy"); sh.copy.textContent = "Copied"; }
  setTimeout(() => (sh.copy.textContent = "Copy"), 1500);
};
sh.start.onclick = async () => {
  sh.err.textContent = "";
  if (!baseUrl) { sh.err.textContent = "Wait until the AI has started, then try again."; return; }
  try {
    await invoke("share_save_settings", { settings: readShareForm() });
    renderShareStatus({ state: "preparing", message: "Starting…" });
    await invoke("share_start");
    renderShareStatus(await invoke("share_status"));
  } catch (err) {
    sh.err.textContent = String(err);
    renderShareStatus(await invoke("share_status"));
  }
};
sh.stop.onclick = async () => { await invoke("share_stop"); renderShareStatus(await invoke("share_status")); };
if (listen) listen("share-status", (e) => { if (!sh.panel.hidden) renderShareStatus(e.payload); else sh.dot.hidden = e.payload.state !== "online"; });
$("open-share").onclick = openShare;

// ---------------- attachments ----------------
function clearAttachment() {
  attached = null;
  els.attachment.hidden = true;
  els.attachment.innerHTML = "";
  els.file.value = "";
}
els.file.addEventListener("change", async () => {
  const f = els.file.files?.[0];
  if (!f) return;
  let text = await f.text();
  const cut = text.length > MAX_FILE_CHARS;
  if (cut) text = text.slice(0, MAX_FILE_CHARS);
  attached = { name: f.name, text };
  els.attachment.hidden = false;
  els.attachment.textContent = `Attached: ${f.name}${cut ? " (first part only)" : ""} `;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Remove";
  remove.onclick = clearAttachment;
  els.attachment.appendChild(remove);
});

// ---------------- events ----------------
els.form.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = els.prompt.value.trim();
  if (!text || els.send.disabled) return;
  els.prompt.value = "";
  els.prompt.style.height = "";
  send(text);
});
els.prompt.addEventListener("input", () => {
  els.prompt.style.height = "auto";
  els.prompt.style.height = Math.min(els.prompt.scrollHeight, 200) + "px";
  updateSend();
});
els.prompt.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); els.form.requestSubmit(); }
});
els.stop.onclick = () => abort?.abort();
els.newChat.onclick = newChat;
els.modeChat.onclick = () => setMode("chat");
els.modeWork.onclick = () => setMode("work");
els.modelButton.onclick = (e) => { e.stopPropagation(); els.modelMenu.hidden ? openMenu() : closeMenu(); };
$("open-models").onclick = () => openModels();
$("open-plugins").onclick = openPlugins;
els.chooseFolder.onclick = async () => {
  if (!invoke) { folder = "test-folder"; }
  else {
    const picked = await invoke("choose_workspace");
    if (!picked) return;
    folder = picked;
  }
  els.workFolder.textContent = folder;
  els.chooseFolder.textContent = "Change";
  current.context = [];
  updateSend();
};
document.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => (b.closest(".overlay").hidden = true)));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { document.querySelectorAll(".overlay").forEach((o) => (o.hidden = true)); closeMenu(); }
});

(async () => {
  newChat();
  await loadModels();
  refreshModelViews();
  await waitForEngine();
  refreshModelViews();
  startPlugins();
})();
