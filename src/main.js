// New Horizon front end: chat, workspace (tools + plugins), models and plugins panels.
const CHAT_SYSTEM =
  "You are New Horizon, a helpful assistant running fully offline on the user's computer. " +
  "Answer clearly and concisely. If you are not sure, say so.";
const WORK_SYSTEM = (folder) =>
  "You are New Horizon, an assistant working on the user's computer inside the folder \"" + folder + "\". " +
  "Use the tools to look at files before answering questions about them. Paths are relative to that folder. " +
  "Before changing a file, read it first. Keep answers short and say what you did. " +
  "Never invent file contents.";
const MAX_FILE_CHARS = 8000;
// "Effort": how hard New Horizon tries, in Claude's five levels. Higher levels allow longer answers,
// and from High up New Horizon Pro thinks before answering (folded "Thinking" box). The small
// models can't think out loud, so for them each level adds a note asking for more care instead.
// Answer length is still capped by each model's context (4096 tokens, Pro 8192).
const EFFORTS = {
  low: { label: "Low", sub: "Short answers, fastest", max: 512, temp: 0.4, think: false,
    note: "Answer briefly, in a few sentences at most." },
  medium: { label: "Medium", sub: "Clear answers at normal speed", max: 1500, temp: 0.6, think: false, note: "" },
  high: { label: "High", sub: "Thinks before answering, more complete answers", max: 3000, temp: 0.6, think: true,
    note: "Think it through first, then give a clear and complete answer." },
  xhigh: { label: "Extra high", sub: "Thinks longer and checks its work. Slower", max: 6000, temp: 0.6, think: true,
    note: "Think through the problem step by step, check your work, then give a clear final answer." },
  max: { label: "Max", sub: "Tries its hardest. Slowest, for the hardest questions", max: 8192, temp: 0.6, think: true,
    note: "Take your time. Work through the problem step by step, consider other approaches, check your work carefully, then give a thorough, well-organized final answer." },
};
// Names from before 0.5.2, so a saved choice carries over.
const OLD_EFFORTS = { quick: "low", balanced: "medium", thorough: "high" };
const EFFORT_KEY = "legend-ai-effort";
const MEM_KEY = "legend-ai-memory";
const MAX_STEPS = 15;
const STORE_KEY = "legend-ai-chats";

const $ = (id) => document.getElementById(id);
const invoke = window.__TAURI__?.core?.invoke;
const listen = window.__TAURI__?.event?.listen;

/** Copy text. The system clipboard API is not always allowed inside the app window, so fall back to a hidden text box. */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* use the fallback */ }
  const t = document.createElement("textarea");
  t.value = text;
  t.setAttribute("readonly", "");
  t.style.cssText = "position:fixed;top:-1000px;opacity:0";
  document.body.appendChild(t);
  t.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  t.remove();
  return ok;
}
function flash(btn, ok, label = "Copy") {
  btn.textContent = ok ? "Copied" : "Couldn't copy";
  btn.classList.toggle("done", ok);
  setTimeout(() => { btn.textContent = label; btn.classList.remove("done"); }, 1500);
}

const els = {
  messages: $("messages"), empty: $("empty"), emptyTitle: $("empty-title"), emptyText: $("empty-text"),
  prompt: $("prompt"), send: $("send"), stop: $("stop"), form: $("composer"),
  file: $("file"), attachLabel: $("attach-label"), attachment: $("attachment"),
  history: $("history"), title: $("chat-title"), status: $("status"), statusText: $("status-text"),
  newChat: $("new-chat"), modelButton: $("model-button"), modelName: $("model-name"), modelMenu: $("model-menu"),
  effortName: $("effort-name"),
  modeChat: $("mode-chat"), modeWork: $("mode-work"), workbar: $("workbar"), workFolder: $("work-folder"),
  chooseFolder: $("choose-folder"), workNote: $("work-note"),
  modelsPanel: $("models-panel"), modelList: $("model-list"), ram: $("ram"),
  pluginsPanel: $("plugins-panel"), mcpText: $("mcp-text"), mcpPath: $("mcp-path"), mcpMsg: $("mcp-msg"),
  mcpList: $("mcp-list"), mcpSave: $("mcp-save"), mcpExample: $("mcp-example"),
  app: document.querySelector(".app"), find: $("find"), ideas: $("ideas"),
};
let query = "";                     // the chat search box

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
let effort = (() => {
  try {
    const saved = localStorage.getItem(EFFORT_KEY);
    const id = OLD_EFFORTS[saved] || saved;
    return EFFORTS[id] ? id : "medium";
  } catch { return "medium"; }
})();
let measured = (() => { try { return JSON.parse(localStorage.getItem(MEM_KEY)) || {}; } catch { return {}; } })();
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
  els.modelName.textContent = m ? m.name : "New Horizon";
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

/** Turn a failed request into a message that says what happened, using the engine's own state. */
async function explainFailure(err) {
  let info = null;
  try { if (invoke) info = await invoke("engine_info"); } catch { /* ignore */ }
  if (info?.error) return info.error;
  if (info && !info.port) return "The AI engine isn't running. Press Restart the AI to start it again.";
  const network = err instanceof TypeError || /load failed|failed to fetch|network/i.test(err.message);
  return network
    ? "The AI engine didn't answer. It may have stopped while writing. Press Restart the AI to try again."
    : "Something went wrong: " + err.message;
}

/** A Restart button under a failed answer: starts the engine again, then asks the same question again. */
function addRestart(bubble, text) {
  if (!invoke) return;
  const row = bubble.parentElement.querySelector(".msg-actions") || bubble.parentElement;
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = "Restart the AI";
  b.className = "restart";
  b.onclick = async () => {
    b.disabled = true;
    b.textContent = "Restarting…";
    try { await invoke("restart_engine"); } catch (e) { b.textContent = String(e); return; }
    await waitForEngine();
    b.textContent = "Restarted";
    if (text && baseUrl && !busy) {
      bubble.closest(".msg").remove();
      current.items = current.items.filter((it, i, all) => !(i === all.length - 1 && it.role === "assistant"));
      const last = current.items[current.items.length - 1];
      if (last?.role === "user" && last.content === text) current.items.pop();
      els.messages.lastElementChild?.classList.contains("user") && els.messages.lastElementChild.remove();
      send(text);
    }
  };
  row.appendChild(b);
  const log = document.createElement("button");
  log.type = "button";
  log.textContent = "Copy engine log";
  log.onclick = async () => flash(log, await copyText((await invoke("engine_log")).join("\n") || "(no engine output)"), "Copy engine log");
  row.appendChild(log);
}

// ---------------- chats ----------------
function loadChats() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch { return []; }
}
function saveChats() {
  try {
    const keep = [...chats.filter((c) => c.pinned), ...chats.filter((c) => !c.pinned)].slice(0, 50);
    const slim = chats.filter((c) => keep.includes(c)).map((c) => ({ id: c.id, title: c.title, mode: c.mode, items: c.items, pinned: c.pinned || undefined }));
    localStorage.setItem(STORE_KEY, JSON.stringify(slim));
  } catch { /* storage full */ }
}
function newChat() {
  current = { id: Date.now().toString(36), title: "New chat", mode, items: [], context: [] };
  closeDrawer();
  render();
  playHero();
}
function openChat(id) {
  const c = chats.find((x) => x.id === id);
  if (!c) return;
  current = c;
  current.context = current.context || [];
  closeDrawer();
  render();
}
/** The sunrise on the start screen plays once each time a new chat opens. */
function playHero() {
  els.empty.classList.remove("play");
  void els.empty.offsetWidth;
  els.empty.classList.add("play");
}
function closeDrawer() { els.app.classList.remove("drawer"); }

function deleteChat(id) {
  const c = chats.find((x) => x.id === id);
  if (!c || !confirm(`Delete "${c.title}"?`)) return;
  chats = chats.filter((x) => x.id !== id);
  saveChats();
  if (current.id === id) newChat(); else render();
}

function render() {
  els.title.textContent = current.title;
  els.messages.querySelectorAll(".msg, .tool").forEach((n) => n.remove());
  els.empty.hidden = current.items.length > 0;
  let lastAi = null;
  for (const it of current.items) {
    if (it.kind === "tool") addToolCard(it.label, it.detail, it.result, it.denied);
    else {
      const b = addBubble(it.role, it.content, it.file, { model: it.model });
      if (it.thinking) addThinking(b, it.thinking, false).querySelector("summary").textContent = "Thought it through";
      lastAi = it.role === "assistant" ? b : null;
    }
  }
  // The newest answer keeps its buttons in view, and a chat answer can be asked again.
  if (lastAi) {
    const row = lastAi.closest(".msg");
    row.classList.add("last");
    if (current.mode !== "work" && !busy && !lastAi.classList.contains("error")) {
      const again = document.createElement("button");
      again.type = "button";
      again.textContent = "Try again";
      again.onclick = retryLast;
      row.querySelector(".msg-actions")?.appendChild(again);
    }
  }
  renderList();
  scrollDown();
}

/** Ask the last question again and replace its answer. */
function retryLast() {
  if (busy || !baseUrl) return;
  const items = current.items;
  if (items[items.length - 1]?.role !== "assistant") return;
  items.pop();
  const u = items.pop();
  if (u?.role !== "user") { if (u) items.push(u); return; }
  if (u.fileText) attached = { name: u.file, text: u.fileText };
  render();
  send(u.content);
}

// ---------------- chat list: search, pins, renaming ----------------
const ICONS = {
  pin: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5M9 3h6l-1 6 4 4H6l4-4z"/></svg>',
  pinned: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5" fill="none"/><path d="M9 3h6l-1 6 4 4H6l4-4z"/></svg>',
  rename: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  del: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
};
function chatMatches(c, q) {
  if (!q) return true;
  if (c.title.toLowerCase().includes(q)) return true;
  return c.items.some((it) => typeof it.content === "string" && it.content.toLowerCase().includes(q));
}
function toolButton(kind, label, onclick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "tool-btn";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.innerHTML = ICONS[kind];
  b.onclick = (e) => { e.stopPropagation(); onclick(); };
  return b;
}
function chatItem(c) {
  const row = document.createElement("div");
  row.className = "chat-item" + (c.mode === "work" ? " work" : "") + (c.id === current.id ? " active" : "");
  const open = document.createElement("button");
  open.type = "button";
  open.className = "open";
  open.textContent = c.title;
  open.title = c.title;
  if (c.id === current.id) open.setAttribute("aria-current", "true");
  open.onclick = () => openChat(c.id);
  const pin = toolButton(c.pinned ? "pinned" : "pin", c.pinned ? "Unpin" : "Pin to top", () => {
    c.pinned = !c.pinned;
    saveChats();
    renderList();
  });
  if (c.pinned) pin.classList.add("pinned");
  const rename = toolButton("rename", "Rename", () => startRename(row, c));
  const del = toolButton("del", "Delete chat", () => deleteChat(c.id));
  del.classList.add("chat-del");
  row.append(open, pin, rename, del);
  return row;
}
function startRename(row, c) {
  const input = document.createElement("input");
  input.className = "rename";
  input.value = c.title;
  input.maxLength = 80;
  input.setAttribute("aria-label", "Chat name");
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (keep && v && v !== c.title) {
      c.title = v;
      if (c === current) els.title.textContent = v;
      saveChats();
    }
    renderList();
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
  };
  input.onblur = () => finish(true);
  row.replaceChildren(input);
  input.focus();
  input.select();
}
function renderList() {
  const q = query.trim().toLowerCase();
  const list = chats.filter((c) => chatMatches(c, q));
  els.history.innerHTML = "";
  const group = (name, arr) => {
    if (!arr.length) return;
    const head = document.createElement("div");
    head.className = "list-head";
    head.textContent = name;
    els.history.appendChild(head);
    for (const c of arr) els.history.appendChild(chatItem(c));
  };
  group("Pinned", list.filter((c) => c.pinned));
  group(q ? "Matches" : "Recent", list.filter((c) => !c.pinned));
  if (!list.length) {
    const p = document.createElement("p");
    p.className = "list-empty";
    p.textContent = q ? "No chats match that." : "Your chats will show up here.";
    els.history.appendChild(p);
  }
}

// Small, safe Markdown: everything is escaped first, then a few patterns become tags.
function esc(t) { return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
const MATH = { times: "×", cdot: "·", div: "÷", le: "≤", ge: "≥", neq: "≠", approx: "≈", pm: "±" };
function inline(t) {
  return t
    // Models sometimes write math the LaTeX way: $4 \times 3$, \$12.
    .replace(/\\\$/g, "$")
    .replace(/\$\s*\\(times|cdot|div|le|ge|neq|approx|pm)\s*\$/g, (_, k) => MATH[k])
    .replace(/\\(times|cdot|div|le|ge|neq|approx|pm)\b/g, (_, k) => MATH[k])
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
}
function markdown(src) {
  const out = [];
  const parts = src.split(/```/);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const nl = part.indexOf("\n");
      const body = nl >= 0 && /^[\w+-]*$/.test(part.slice(0, nl).trim()) ? part.slice(nl + 1) : part;
      out.push(`<pre class="code-block"><code>${esc(body.replace(/\n$/, ""))}</code></pre>`);
      return;
    }
    let list = null;
    const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
    let para = [];
    const flush = () => { if (para.length) { out.push(`<p>${para.map((l) => inline(esc(l))).join("<br>")}</p>`); para = []; } };
    for (const line of part.split("\n")) {
      let m;
      if (!line.trim()) { flush(); continue; } // a blank line between list items keeps the list going
      if ((m = line.match(/^(#{1,4})\s+(.*)/))) { flush(); close(); out.push(`<h${m[1].length + 2}>${inline(esc(m[2]))}</h${m[1].length + 2}>`); continue; }
      if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { flush(); if (list !== "ul") { close(); out.push("<ul>"); list = "ul"; } out.push(`<li>${inline(esc(m[1]))}</li>`); continue; }
      if ((m = line.match(/^\s*(\d+)[.)]\s+(.*)/))) { flush(); if (list !== "ol") { close(); out.push(`<ol start="${m[1]}">`); list = "ol"; } out.push(`<li>${inline(esc(m[2]))}</li>`); continue; }
      close();
      para.push(line);
    }
    flush(); close();
  });
  return out.join("");
}
function setAnswer(bubble, text) {
  bubble.classList.remove("waiting");
  bubble.dataset.raw = text;
  bubble.innerHTML = markdown(text);
  bubble.querySelectorAll("pre.code-block").forEach((pre) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "code-copy";
    b.textContent = "Copy";
    b.onclick = async () => flash(b, await copyText(pre.querySelector("code").textContent));
    pre.appendChild(b);
  });
}

/** While waiting for the first words: a small sun bobbing on the horizon. */
function setWaiting(bubble, text) {
  bubble.classList.add("cursor", "waiting");
  bubble.innerHTML = '<span class="waiting-line"><span class="sunload" aria-hidden="true"></span><span></span></span>';
  bubble.querySelector(".waiting-line > span:last-child").textContent = text;
}

function addBubble(role, text, file, opts = {}) {
  const row = document.createElement("div");
  row.className = "msg " + (role === "user" ? "user" : "ai") + (opts.enter ? " enter" : "");
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (role === "user") bubble.textContent = text;
  else setAnswer(bubble, text);
  if (file) {
    const chip = document.createElement("span");
    chip.className = "file-chip";
    chip.textContent = "Attached: " + file;
    bubble.appendChild(chip);
  }
  if (role === "user") row.appendChild(bubble);
  else {
    row.insertAdjacentHTML("beforeend", '<svg class="avatar" viewBox="0 0 34 34" aria-hidden="true"><use href="#nh-logo"/></svg>');
    const col = document.createElement("div");
    col.className = "bot-col";
    const who = document.createElement("span");
    who.className = "who";
    who.textContent = opts.model || "New Horizon";
    const actions = document.createElement("div");
    actions.className = "msg-actions";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Copy";
    copy.onclick = async () => {
      flash(copy, await copyText(bubble.dataset.raw || bubble.textContent));
    };
    actions.appendChild(copy);
    col.append(who, bubble, actions);
    row.appendChild(col);
  }
  els.messages.appendChild(row);
  els.empty.hidden = true;
  return bubble;
}

/** A folded "Thinking" box above an answer (High effort and up, with New Horizon Pro). */
function addThinking(bubble, text, open) {
  const box = document.createElement("details");
  box.className = "think";
  if (open) box.open = true;
  box.innerHTML = "<summary>Thinking</summary><div></div>";
  box.lastChild.textContent = text || "";
  bubble.parentElement.insertBefore(box, bubble);
  return box;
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
  if (current.title === "New chat") current.title = text.slice(0, 48).trim() || "New chat";
  current.mode = mode;
  if (!chats.includes(current)) chats.unshift(current);
  current.items.push({ role: "user", content: text, file });
  addBubble("user", text, file, { enter: true });
  els.title.textContent = current.title;
}

// ---------------- chat mode (streaming) ----------------
function currentModel() { return models.find((m) => m.id === engine.model); }

/** Request settings for the chosen effort and the running model. */
function effortOptions() {
  const e = EFFORTS[effort];
  const opts = { temperature: e.temp, max_tokens: e.max };
  if (engine.tools) opts.chat_template_kwargs = { enable_thinking: e.think }; // New Horizon Pro (Gemma 4)
  if (engine.model === "legend") opts.stop = ["User:", "<|eot_id|>"]; // keeps the small model from writing the next turn
  return opts;
}

/** BitNet models ignore system messages, so the effort note rides on the last question. */
function withEffortNote(msgs) {
  const note = EFFORTS[effort].note;
  if (!note || engine.tools) return msgs;
  const last = msgs[msgs.length - 1];
  if (last?.role === "user") msgs[msgs.length - 1] = { ...last, content: `${last.content}\n\n(${note})` };
  return msgs;
}

function chatMessages() {
  const msgs = [{ role: "system", content: CHAT_SYSTEM }];
  for (const it of current.items) {
    if (it.kind === "tool") continue;
    let content = it.content;
    if (it.fileText) content = `Here is the file "${it.file}":\n\n${it.fileText}\n\n---\n\n${content}`;
    msgs.push({ role: it.role, content });
  }
  while (msgs.length > 13) msgs.splice(1, 1);
  return withEffortNote(msgs);
}

async function sendChat(text) {
  startTurn(text, attached?.name);
  if (attached) current.items[current.items.length - 1].fileText = attached.text;
  clearAttachment();
  const who = currentModel()?.name || "New Horizon";
  const bubble = addBubble("assistant", "", null, { enter: true, model: who });
  const row = bubble.closest(".msg");
  row.classList.add("live");
  setWaiting(bubble, EFFORTS[effort].think && engine.tools ? "Thinking it through…" : "Thinking…");
  let reply = "";
  let thought = "";
  let thinkBox = null;
  try {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: chatMessages(), stream: true, ...effortOptions() }),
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
          const d = JSON.parse(data).choices?.[0]?.delta || {};
          if (d.reasoning_content) {
            thought += d.reasoning_content;
            if (!thinkBox) thinkBox = addThinking(bubble, "", true);
            thinkBox.lastChild.textContent = thought;
            scrollDown();
          }
          if (d.content) {
            reply += d.content;
            if (thinkBox?.open) { thinkBox.open = false; thinkBox.querySelector("summary").textContent = "Thought it through"; }
            setAnswer(bubble, reply);
            scrollDown();
          }
        } catch { /* partial line */ }
      }
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      bubble.classList.add("error");
      reply = reply || await explainFailure(err);
      setAnswer(bubble, reply);
      addRestart(bubble, text);
    }
  }
  bubble.classList.remove("cursor", "waiting");
  row.classList.remove("live");
  if (!reply.trim()) setAnswer(bubble, "(stopped)");
  current.items.push({ role: "assistant", content: reply.trim() || "(stopped)", thinking: thought || undefined, model: who });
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
  const who = currentModel()?.name || "New Horizon";
  const thinking = addBubble("assistant", "", null, { enter: true, model: who });
  const thinkingRow = thinking.closest(".msg");
  thinkingRow.classList.add("live");
  setWaiting(thinking, "Working…");
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: current.context, tools: toolDefs(), ...effortOptions(), temperature: 0.3 }),
        signal: abort.signal,
      });
      if (!res.ok) throw new Error(`The engine answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const msg = (await res.json()).choices[0].message;
      const calls = msg.tool_calls || [];
      current.context.push({ role: "assistant", content: msg.content || "", tool_calls: calls.length ? calls : undefined });
      if (!calls.length) {
        thinkingRow.remove();
        const answer = (msg.content || "").trim() || "(no answer)";
        addBubble("assistant", answer, null, { enter: true, model: who });
        current.items.push({ role: "assistant", content: answer, model: who });
        return;
      }
      for (const call of calls) {
        let args = {};
        try { args = JSON.parse(call.function.arguments || "{}"); } catch { /* bad JSON from model */ }
        thinkingRow.remove();
        const result = await runToolCall(call.function.name, args);
        els.messages.appendChild(thinkingRow);
        current.context.push({ role: "tool", tool_call_id: call.id, content: result.slice(0, 12000) });
      }
    }
    thinkingRow.remove();
    addBubble("assistant", "I stopped after " + MAX_STEPS + " steps. Tell me how to continue.");
  } catch (err) {
    thinkingRow.remove();
    if (err.name !== "AbortError") {
      const b = addBubble("assistant", await explainFailure(err));
      b.classList.add("error");
      addRestart(b, null);
    }
  }
}

// ---------------- sending ----------------
function updateSend() {
  const needFolder = mode === "work" && !folder;
  els.send.disabled = busy || !baseUrl || !els.prompt.value.trim() || needFolder;
  els.stop.hidden = !busy;
  els.send.hidden = busy;
}

async function send(text) {
  busy = true;
  abort = new AbortController();
  updateSend();
  if (mode === "work") await sendWork(text);
  else await sendChat(text);
  saveChats();
  busy = false;
  render();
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
  els.ideas.hidden = work;
  els.prompt.placeholder = work ? "Ask New Horizon to do something in this folder…" : "Ask New Horizon anything…";
  els.emptyTitle.textContent = work ? "Work with your files" : "What are you working on?";
  els.emptyText.textContent = work
    ? "New Horizon Pro can read, search and change files in the folder you choose, run commands and use plugins. It asks before changing anything."
    : "Everything runs on this computer, and nothing you type leaves it. Start with an idea below, or ask anything.";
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
    openModels("Workspace mode needs New Horizon Pro. Download it here, then switch to it.");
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
  if (!invoke) { models = [{ id: "legend", name: "New Horizon", detail: "BitNet 2B", installed: true, downloadable: false, size: 1.19e9, min_ram_gb: 4, partial: 0 }]; return; }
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
  els.modelName.textContent = m ? m.name : "New Horizon";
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
      tag = `best with ${m.min_ram_gb} GB`;
    }
    b.innerHTML = `<span class="check"></span><span class="mi-text"><p class="mi-name"></p><p class="mi-sub"></p></span><span class="mi-tag"></span>`;
    if (current) b.querySelector(".check").innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    b.querySelector(".mi-name").textContent = m.name;
    b.querySelector(".mi-sub").textContent = m.detail;
    b.querySelector(".mi-text").appendChild(memoryLine(m));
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
  renderEffortMenu();
  const all = $("menu-download-all");
  const left = missing().filter((m) => !isDownloading(m.id));
  all.hidden = left.length === 0;
  all.textContent = `Download all (${fmtGB(left.reduce((t, m) => t + m.size, 0))})`;
}

/** "Uses about 1.5 GB", or, once measured here: "Uses ~~1.5 GB~~ 1.3 GB on this computer". */
function memoryLine(m) {
  const p = document.createElement("p");
  p.className = "mi-mem";
  const est = `${Number(m.uses_gb).toFixed(1)} GB`;
  const real = measured[m.id];
  if (real) {
    p.append("Uses ");
    const s = document.createElement("s");
    s.className = "est";
    s.textContent = est;
    s.title = "Our estimate";
    const b = document.createElement("strong");
    b.textContent = `${(real / 1073741824).toFixed(1)} GB on this computer`;
    p.append(s, " ", b);
  } else {
    p.textContent = `Uses about ${est} of memory`;
  }
  return p;
}

function renderEffortMenu() {
  const box = $("effort-items");
  box.innerHTML = "";
  for (const [id, e] of Object.entries(EFFORTS)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "menu-item" + (id === effort ? " current" : "");
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(id === effort));
    b.innerHTML = `<span class="check"></span><span class="mi-text"><p class="mi-name"></p><p class="mi-sub"></p></span>`;
    if (id === effort) b.querySelector(".check").innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    b.querySelector(".mi-name").textContent = e.label;
    b.querySelector(".mi-sub").textContent = e.sub + (e.think && !engine.tools ? " (thinks out loud only with New Horizon Pro)" : "");
    b.onclick = (ev) => { ev.stopPropagation(); setEffort(id); renderEffortMenu(); };
    box.appendChild(b);
  }
}

function setEffort(id) {
  effort = id;
  try { localStorage.setItem(EFFORT_KEY, id); } catch {}
  els.effortName.textContent = EFFORTS[id].label;
}

/** Remember how much memory each model really used on this computer (the highest seen). */
async function measureMemory() {
  if (!invoke || !baseUrl) return;
  try {
    const r = await invoke("engine_memory");
    if (!r.model || !r.bytes) return;
    if (!measured[r.model] || r.bytes > measured[r.model]) {
      measured[r.model] = r.bytes;
      try { localStorage.setItem(MEM_KEY, JSON.stringify(measured)); } catch {}
      if (!els.modelMenu.hidden) renderMenu();
      if (!els.modelsPanel.hidden) renderModels();
    }
  } catch {}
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
    info.querySelector(".m-sub").textContent = `${m.detail} · ${fmtGB(m.size)} download · for computers with ${m.min_ram_gb} GB or more`;
    info.appendChild(memoryLine(m));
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

// ---------------- API keys panel ----------------
const ap = {
  panel: $("api-panel"), state: $("api-state"), stateText: $("api-state-text"), msg: $("api-msg"),
  enabled: $("api-enabled"), url: $("api-url"), key: $("api-key"), show: $("api-show"), newKey: $("api-new"),
  online: $("api-online"), onlineUrl: $("api-online-url"), py: $("api-py"), curl: $("api-curl"),
  port: $("api-port"), err: $("api-err"), save: $("api-save"), dot: $("api-dot"),
};
let apiData = null;

function apiBase() { return `http://127.0.0.1:${parseInt(ap.port.value, 10) || 8788}/v1`; }

function renderApi() {
  const st = apiData.status, s = apiData.settings, share = apiData.share || {};
  const running = !!st.running;
  ap.state.className = "share-state " + (running ? "online" : st.error ? "error" : "off");
  ap.stateText.textContent = running ? "API is on" : st.error ? "Problem" : "API is off";
  const n = st.requests || 0;
  ap.msg.textContent = st.error || (running ? `${n} request${n === 1 ? "" : "s"} answered since the app started.` : "Turn it on below, then press Save.");
  ap.dot.hidden = !running;
  ap.url.value = apiBase();
  const pub = share.state === "online" && share.url ? share.url.replace(/\/$/, "") + "/v1" : null;
  ap.onlineUrl.textContent = pub || "your public address/v1";
  const key = s.key;
  ap.py.textContent =
`from openai import OpenAI

client = OpenAI(base_url="${apiBase()}", api_key="${key}")
reply = client.chat.completions.create(
    model="legend-ai",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(reply.choices[0].message.content)`;
  ap.curl.textContent =
`curl ${apiBase()}/chat/completions \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{"messages":[{"role":"user","content":"Hello!"}]}'`;
}

function readApiForm() {
  return {
    enabled: ap.enabled.checked, online: ap.online.checked, key: apiData.settings.key,
    port: Math.max(1024, parseInt(ap.port.value, 10) || 8788),
  };
}

async function openApi() {
  if (!invoke) return;
  apiData = await invoke("api_get");
  const s = apiData.settings;
  ap.enabled.checked = s.enabled; ap.online.checked = s.online;
  ap.port.value = s.port; ap.key.value = s.key; ap.key.type = "password"; ap.show.textContent = "Show";
  ap.err.textContent = "";
  renderApi();
  ap.panel.hidden = false;
}

ap.port.addEventListener("input", () => apiData && renderApi());
ap.show.onclick = () => {
  const hidden = ap.key.type === "password";
  ap.key.type = hidden ? "text" : "password";
  ap.show.textContent = hidden ? "Hide" : "Show";
};
ap.newKey.onclick = async () => {
  if (!confirm("Make a new key? Programs using the current key will stop working until you give them the new one.")) return;
  try {
    apiData.settings.key = await invoke("api_new_key");
    ap.key.value = apiData.settings.key;
    renderApi();
  } catch (err) { ap.err.textContent = String(err); }
};
ap.save.onclick = async () => {
  ap.err.textContent = "";
  try {
    const settings = readApiForm();
    apiData.status = await invoke("api_save", { settings });
    apiData.settings = settings;
  } catch (err) {
    ap.err.textContent = String(err);
    apiData = await invoke("api_get");
  }
  renderApi();
};
$("api-open-share").onclick = (e) => { e.preventDefault(); ap.panel.hidden = true; openShare(); };
document.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => {
  const el = $(b.dataset.copy);
  flash(b, await copyText(el.value !== undefined ? el.value : el.textContent));
}));
$("open-api").onclick = openApi;
// Show which version is running, so it's easy to tell an update worked.
window.__TAURI__?.app?.getVersion?.().then((v) => { $("app-version").textContent = "New Horizon " + v; }).catch(() => {});
if (invoke) invoke("api_get").then((d) => { ap.dot.hidden = !d.status.running; }).catch(() => {});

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

// ---------------- ideas and updates ----------------
document.querySelectorAll("[data-idea]").forEach((b) => (b.onclick = () => {
  els.prompt.value = b.dataset.idea;
  els.prompt.dispatchEvent(new Event("input"));
  if (!els.send.disabled) els.form.requestSubmit();
  else els.prompt.focus();
}));

// ---------------- theme: dark (default), light, or match the computer ----------------
const THEMES = ["dark", "light", "system"];
const THEME_NAMES = { light: "Light", dark: "Dark", system: "Match computer" };
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem("nh-theme-v2", t); } catch {}
  $("theme-label").textContent = "Theme: " + THEME_NAMES[t];
}
applyTheme(THEMES.includes(document.documentElement.dataset.theme) ? document.documentElement.dataset.theme : "dark");
/** The new theme spreads out in a circle from the button, like New Horizon's. */
$("theme-btn").onclick = (e) => {
  const now = document.documentElement.dataset.theme;
  const next = THEMES[(THEMES.indexOf(now) + 1) % THEMES.length];
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) { applyTheme(next); return; }
  const r = e.currentTarget.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const t = document.startViewTransition(() => applyTheme(next));
  t.ready.then(() => document.documentElement.animate(
    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
    { duration: 600, easing: "cubic-bezier(.4,0,.2,1)", pseudoElement: "::view-transition-new(root)" },
  )).catch(() => {});
};

// Updates download by themselves and install when the app closes (updates.rs).
let manualUpdate = false;
function renderUpdate(u) {
  const box = $("update-box"), text = $("update-text"), btn = $("update-btn");
  if (u.state === "downloading") {
    const pct = u.total ? ` · ${Math.round((u.received / u.total) * 100)}%` : "";
    $("update-title").textContent = "Updating";
    text.textContent = `Downloading New Horizon ${u.version}${pct}`;
    btn.hidden = true;
    box.hidden = false;
  } else if (u.state === "ready") {
    $("update-title").textContent = "Update ready";
    text.textContent = `New Horizon ${u.version} installs when you close the app. Your chats and models stay.`;
    btn.textContent = "Restart now";
    btn.hidden = false;
    manualUpdate = false;
    box.hidden = false;
  } else if (!manualUpdate) {
    box.hidden = true;
  }
}

/** Older way, used only if automatic updates aren't available: a notice with a download link. */
async function checkUpdate() {
  if (!invoke) return;
  try {
    const st = await invoke("update_status");
    if (["downloading", "ready"].includes(st.state)) return;
    const u = await invoke("check_update");
    if (!u.newer) return;
    manualUpdate = true;
    $("update-title").textContent = "Update available";
    $("update-text").textContent = `New Horizon ${u.latest} is out. You have ${u.current}. Your chats and models stay when you install it.`;
    $("update-btn").textContent = "Download";
    $("update-btn").hidden = false;
    $("update-box").hidden = false;
  } catch {}
}
$("update-btn").onclick = async () => {
  const btn = $("update-btn");
  if (manualUpdate) { invoke("open_update").catch((e) => alert(e)); return; }
  btn.disabled = true;
  btn.textContent = "Restarting…";
  setStatus("starting", "Installing the update…");
  try { await invoke("update_install_now"); }
  catch (e) { alert(e); btn.disabled = false; btn.textContent = "Restart now"; waitForEngine(); }
};
if (listen) listen("update-status", (e) => renderUpdate(e.payload));
if (invoke) invoke("update_status").then(renderUpdate).catch(() => {});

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
els.find.addEventListener("input", () => { query = els.find.value; renderList(); });
els.find.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && els.find.value) { e.stopPropagation(); els.find.value = ""; query = ""; renderList(); }
});
$("menu-btn").onclick = () => els.app.classList.toggle("drawer");
$("backdrop").onclick = closeDrawer;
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
  if (e.key === "Escape") { document.querySelectorAll(".overlay").forEach((o) => (o.hidden = true)); closeMenu(); closeDrawer(); }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n" && !busy) { e.preventDefault(); newChat(); els.prompt.focus(); }
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); els.app.classList.add("drawer"); els.find.focus(); els.find.select(); }
});

(async () => {
  newChat();
  await loadModels();
  refreshModelViews();
  setEffort(effort);
  setTimeout(checkUpdate, 60000);
  await waitForEngine();
  refreshModelViews();
  startPlugins();
  setInterval(measureMemory, 10000);
  setTimeout(measureMemory, 3000);
})();
