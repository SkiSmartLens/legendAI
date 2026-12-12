// The chat on the website. Two ways to answer:
//  - "Demo in browser": a small open model (Qwen2.5) runs in the visitor's browser with WebLLM
//    (WebGPU). Nothing is sent to a server; the model files come from Hugging Face once and the
//    browser caches them. The library is only downloaded when the visitor presses Start.
//  - "My app": talks to New Horizon on the visitor's own computer through its local,
//    OpenAI-compatible API (http://127.0.0.1:8788/v1, key from the app's API keys screen).
const WEBLLM_URL = "https://esm.run/@mlc-ai/web-llm@0.2.89";
const DEMO_MODELS = {
  small: { base: "Qwen2.5-0.5B-Instruct", label: "Qwen2.5 0.5B" },
  better: { base: "Qwen2.5-1.5B-Instruct", label: "Qwen2.5 1.5B" },
};
const SYSTEM = "You are the New Horizon web demo: a small AI model running inside the visitor's own web browser. " +
  "Answer helpfully, clearly and briefly. If asked about yourself, say you're a small demo model on the New Horizon " +
  "website, and that the New Horizon desktop app runs bigger models privately and offline on the visitor's computer.";
const MAX_TURNS = 12; // messages kept in the conversation sent to the model
// The app's API model ids (src-tauri/src/api.rs model_id) and their names.
const APP_NAMES = { "legend-ai": "New Horizon", "legend-ai-plus": "New Horizon Plus", "legend-ai-pro": "New Horizon Pro", "legend-ai-ultra": "New Horizon Ultra", "legend-ai-titan": "New Horizon Titan", "legend-ai-coder": "New Horizon Coder", "legend-ai-qwen4-iq1": "New Horizon Qwen 4", "legend-ai-qwen4": "New Horizon Qwen 4", "legend-ai-qwen4-heretic": "New Horizon Qwen 4 Uncensored", "legend-ai-qwen4-iq3": "New Horizon Qwen 4", "legend-ai-qwen4-iq4": "New Horizon Qwen 4" };
const BITNET = ["legend-ai", "legend-ai-plus"]; // the others are Qwen models that think unless told not to

/** Request settings like the app's own: no long thinking for this quick chat, and repeat protection. */
function appOptions(id) {
  if (BITNET.includes(id)) return { repeat_penalty: 1.1, repeat_last_n: 64, ...(id === "legend-ai" ? { stop: ["User:", "<|eot_id|>"] } : {}) };
  return { chat_template_kwargs: { enable_thinking: false }, temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0,
    presence_penalty: 1.5, dry_multiplier: 0.8, dry_base: 1.75, dry_allowed_length: 12, dry_penalty_last_n: 1024 };
}

const $ = (id) => document.getElementById(id);
const els = {
  msgs: $("live-msgs"), form: $("live-form"), input: $("live-input"), send: $("live-send"),
  status: $("live-status"), model: $("live-model"), starters: $("starters"), clear: $("live-clear"),
  modeWeb: $("mode-web"), modeApp: $("mode-app"),
};

let mode = "web";
let history = [];     // {role, content}
let busy = false;
let stopFn = null;
const web = { engine: null, loading: false, label: "", choice: "small" };
const app = { base: "", key: "", model: "" };

// ---------- small helpers ----------
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function scrollDown() { els.msgs.scrollTop = els.msgs.scrollHeight; }
function setStatus(text) { els.status.textContent = text; }
function addBubble(role, text) {
  const b = el("div", "bubble " + (role === "user" ? "me" : role === "error" ? "ai err" : "ai"));
  if (role === "assistant") b.appendChild(el("span", "who", "New Horizon"));
  const body = el("span", null, text || "");
  b.appendChild(body);
  els.msgs.appendChild(b);
  scrollDown();
  return body;
}
function enableInput(on, placeholder) {
  els.input.disabled = !on;
  els.send.disabled = !on;
  els.input.placeholder = placeholder || (on ? "Message New Horizon" : "Start the demo to chat");
  els.starters.hidden = !on || history.length > 0;
}
function setSendMode(stop) {
  els.send.setAttribute("aria-label", stop ? "Stop" : "Send");
  els.send.innerHTML = stop
    ? '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>'
    : '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}
function resetChat() {
  history = [];
  els.msgs.innerHTML = "";
  els.clear.hidden = true;
}

// ---------- screens shown before chatting ----------
function startScreenWeb() {
  resetChat();
  const box = el("div", "live-start");
  const mark = el("img", "mark"); mark.src = "/favicon.svg"; mark.alt = "";
  box.append(mark, el("h3", null, "Chat with a demo model"),
    el("p", null, "A small open model downloads to your browser and answers on your own graphics chip. Nothing you type is sent anywhere."));
  const choices = el("div", "choices");
  for (const [id, m, desc] of [["small", DEMO_MODELS.small, "Fastest. A few hundred MB, downloaded once."],
                                ["better", DEMO_MODELS.better, "Smarter. About 1 GB, downloaded once."]]) {
    const lab = el("label", "choice");
    const r = el("input"); r.type = "radio"; r.name = "demo-model"; r.value = id; r.checked = web.choice === id;
    r.addEventListener("change", () => { web.choice = id; });
    const t = el("span"); t.append(el("b", null, m.label), el("small", null, desc));
    lab.append(r, t);
    choices.appendChild(lab);
  }
  const go = el("button", "btn btn-primary", "Start the demo"); go.type = "button";
  go.addEventListener("click", () => startWeb(box, go));
  box.append(choices, go, el("p", "fine", "Works in Chrome and Edge on most computers. Your browser keeps the model, so next time it starts in seconds."));
  els.msgs.appendChild(box);
  setStatus("Demo · ready to start");
  // Say up front when this browser can't run the demo, instead of after pressing Start.
  if (!("gpu" in navigator)) {
    go.disabled = true;
    box.querySelectorAll("input").forEach((i) => (i.disabled = true));
    const why = el("p", "fine", "This browser can't run the demo because it doesn't have WebGPU. Open this page in Chrome or Edge on a computer, or connect your New Horizon app.");
    why.style.color = "var(--text)";
    const useApp = el("button", "btn btn-ghost", "Use my app"); useApp.type = "button";
    useApp.style.marginTop = "12px";
    useApp.addEventListener("click", () => setMode("app"));
    box.append(why, useApp);
    setStatus("Demo · needs Chrome or Edge");
  }
  els.model.textContent = "Answers can be wrong.";
  enableInput(false);
}

function startScreenApp() {
  resetChat();
  const box = el("div", "live-start");
  const mark = el("img", "mark"); mark.src = "/favicon.svg"; mark.alt = "";
  box.append(mark, el("h3", null, "Use New Horizon on this computer"),
    el("p", null, "Open New Horizon, go to API keys, turn on the API and copy your key. Paste it here. Your key and your chat only go to the app on this computer."));
  const form = el("form", "connect-form");
  const keyLab = el("label", null, "API key"); keyLab.htmlFor = "app-key";
  const key = el("input", "field"); key.id = "app-key"; key.type = "password"; key.autocomplete = "off"; key.placeholder = "lgd-…"; key.spellcheck = false;
  key.value = sessionStorage.getItem("nh-app-key") || "";
  const portLab = el("label", null, "Port (leave as 8788 unless you changed it)"); portLab.htmlFor = "app-port";
  const port = el("input", "field"); port.id = "app-port"; port.inputMode = "numeric"; port.value = sessionStorage.getItem("nh-app-port") || "8788";
  const go = el("button", "btn btn-primary", "Connect"); go.type = "submit";
  const note = el("p", "fine", "If your browser asks to allow access to apps or devices on this computer or network, choose Allow. Safari doesn't allow this, so use Chrome, Edge or Firefox.");
  form.append(keyLab, key, portLab, port, go);
  form.addEventListener("submit", (e) => { e.preventDefault(); connectApp(key.value.trim(), port.value.trim(), go, box); });
  box.append(form, note);
  els.msgs.appendChild(box);
  setStatus("My app · connect below");
  els.model.textContent = "Uses the model that's selected in your app.";
  enableInput(false, "Connect to your app to chat");
}

// ---------- demo in the browser (WebLLM) ----------
async function startWeb(box, button) {
  if (web.loading) return;
  web.loading = true;
  els.modeApp.disabled = true; // switching away mid-download would leave the screen behind
  button.disabled = true;
  box.querySelectorAll("input").forEach((i) => (i.disabled = true));
  const prog = el("div", "progress");
  const track = el("div", "track"); const fill = el("div", "fill"); track.appendChild(fill);
  const text = el("p", null, "Checking your browser…");
  prog.append(track, text);
  box.appendChild(prog);
  setStatus("Starting…");
  try {
    if (!("gpu" in navigator)) throw new Error("nogpu");
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error("nogpu");
    const f16 = adapter.features && adapter.features.has("shader-f16");
    text.textContent = "Loading the AI library…";
    const webllm = await import(WEBLLM_URL);
    const known = new Set((webllm.prebuiltAppConfig?.model_list || []).map((m) => m.model_id));
    const wanted = DEMO_MODELS[web.choice];
    const ids = [wanted.base + (f16 ? "-q4f16_1-MLC" : "-q4f32_1-MLC"), wanted.base + "-q4f32_1-MLC",
                 DEMO_MODELS.small.base + (f16 ? "-q4f16_1-MLC" : "-q4f32_1-MLC")];
    const modelId = ids.find((id) => known.has(id));
    if (!modelId) throw new Error("nomodel");
    web.label = modelId.startsWith(DEMO_MODELS.better.base) ? DEMO_MODELS.better.label : DEMO_MODELS.small.label;
    const initProgressCallback = (r) => {
      const p = Math.max(0, Math.min(1, r.progress || 0));
      fill.style.width = (p * 100).toFixed(1) + "%";
      text.textContent = friendlyProgress(r.text || "", p);
    };
    // Run the model in a worker so the page stays smooth. If the worker itself can't start
    // (some browsers can't load module workers), run it on the page instead.
    let engine = null, worker = null;
    try { worker = new Worker(new URL("/chat-worker.js?v=7", location.href), { type: "module" }); } catch (_) { worker = null; }
    if (worker) {
      const workerFailed = new Promise((_, reject) =>
        worker.addEventListener("error", () => reject(new Error("worker-failed")), { once: true }));
      try {
        engine = await Promise.race([webllm.CreateWebWorkerMLCEngine(worker, modelId, { initProgressCallback }), workerFailed]);
      } catch (err) {
        if (!(err && err.message === "worker-failed")) throw err;
        worker.terminate();
        engine = null;
      }
    }
    if (!engine) engine = await webllm.CreateMLCEngine(modelId, { initProgressCallback });
    web.engine = engine;
    if (mode !== "web") return;
    resetChat();
    setStatus("Demo · running in your browser");
    els.model.textContent = web.label + " in your browser · smaller than the app's models · answers can be wrong.";
    addBubble("assistant", "Hi! I'm a small demo model running right here in your browser. Ask me anything.");
    enableInput(true);
    els.input.focus({ preventScroll: true });
  } catch (err) {
    console.warn("New Horizon demo:", err);
    const msg = String(err && err.message || err);
    let why;
    if (msg === "nogpu") why = "Your browser doesn't have WebGPU turned on, so it can't run the demo. Try Chrome or Edge on a computer, or connect your New Horizon app instead.";
    else if (msg === "nomodel") why = "The demo model isn't available right now. Try again later, or connect your New Horizon app instead.";
    else if (/memory|OOM|allocate|device.*lost/i.test(msg)) why = "Your device ran out of graphics memory. Try the smaller model, close other tabs, or connect your New Horizon app instead.";
    else if (/fetch|network|Failed to fetch|load/i.test(msg)) why = "The model couldn't download. Check your connection and try again.";
    else why = "The demo couldn't start on this device (" + msg.slice(0, 140) + ").";
    prog.remove();
    box.appendChild(el("p", "fine", why));
    const row = el("div"); row.style.cssText = "display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:14px";
    const retry = el("button", "btn btn-ghost", "Try again"); retry.type = "button";
    retry.addEventListener("click", () => { box.remove(); startScreenWeb(); });
    const useApp = el("button", "btn btn-ghost", "Use my app"); useApp.type = "button";
    useApp.addEventListener("click", () => setMode("app"));
    row.append(retry, useApp);
    box.appendChild(row);
    setStatus("Demo · see the message below");
  } finally {
    web.loading = false;
    els.modeApp.disabled = false;
  }
}

function friendlyProgress(t, p) {
  if (/from cache/i.test(t)) return "Loading from your browser's cache… " + Math.round(p * 100) + "%";
  if (/fetch|download/i.test(t)) {
    const mb = /(\d+(?:\.\d+)?)\s*MB/i.exec(t);
    return "Downloading the model" + (mb ? " · " + mb[1] + " MB so far" : "") + "… " + Math.round(p * 100) + "%";
  }
  if (/shader|compil|gpu|load/i.test(t)) return "Getting your graphics chip ready… " + Math.round(p * 100) + "%";
  return "Starting… " + Math.round(p * 100) + "%";
}

async function* askWeb(messages) {
  const stream = await web.engine.chat.completions.create({
    messages: [{ role: "system", content: SYSTEM }, ...messages],
    stream: true, temperature: 0.7, max_tokens: 700,
  });
  stopFn = () => { try { web.engine.interruptGenerate(); } catch (_) {} };
  for await (const chunk of stream) {
    const d = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
    if (d && d.content) yield { text: d.content };
  }
}

// ---------- the visitor's own New Horizon app ----------
async function connectApp(key, port, button, box) {
  box.querySelectorAll(".fine.err-note").forEach((n) => n.remove());
  const fail = (t) => { const n = el("p", "fine err-note", t); n.style.color = "#FECACA"; box.appendChild(n); button.disabled = false; setStatus("My app · connect below"); };
  if (!/^\d{2,5}$/.test(port)) return fail("The port should be a number, like 8788.");
  if (!key) return fail("Paste the API key from New Horizon → API keys.");
  button.disabled = true;
  setStatus("Connecting…");
  const base = "http://127.0.0.1:" + port + "/v1";
  let r;
  try {
    r = await fetch(base + "/models", { headers: { Authorization: "Bearer " + key } });
  } catch (_) {
    return fail("Couldn't reach New Horizon on this computer. Check that the app is open and the API is turned on. If your browser asked about access to this computer or network, allow it.");
  }
  if (r.status === 401) return fail("That key didn't work. Copy it again from New Horizon → API keys.");
  if (!r.ok) return fail("New Horizon answered with an error (" + r.status + "). Try again in a moment.");
  let data = {};
  try { data = await r.json(); } catch (_) {}
  const id = data.data && data.data[0] && data.data[0].id;
  if (!id) return fail("New Horizon is open, but no model is running yet. Wait for it to finish starting, then connect again.");
  Object.assign(app, { base, key, model: id });
  sessionStorage.setItem("nh-app-key", key);
  sessionStorage.setItem("nh-app-port", port);
  if (mode !== "app") return;
  resetChat();
  const name = APP_NAMES[id] || id;
  setStatus("Connected to your app · " + name);
  els.model.textContent = name + " on your computer · switch models in the app.";
  addBubble("assistant", "Connected to " + name + " on your computer. What would you like to do?");
  enableInput(true);
  els.input.focus({ preventScroll: true });
}

async function* askApp(messages) {
  const ctrl = new AbortController();
  stopFn = () => ctrl.abort();
  let r;
  try {
    r = await fetch(app.base + "/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { Authorization: "Bearer " + app.key, "Content-Type": "application/json" },
      body: JSON.stringify({ model: app.model, messages, stream: true, max_tokens: 1500, ...appOptions(app.model) }),
    });
  } catch (e) {
    if (ctrl.signal.aborted) return;
    throw new Error("Couldn't reach New Horizon. Is the app still open with the API on?");
  }
  if (!r.ok || !r.body) {
    let m = "";
    try { m = (await r.json()).error.message; } catch (_) {}
    throw new Error(m || "New Horizon answered with an error (" + r.status + ").");
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") return;
        let j; try { j = JSON.parse(payload); } catch (_) { continue; }
        const d = j.choices && j.choices[0] && j.choices[0].delta;
        if (d && d.reasoning_content) yield { thinking: true };
        if (d && d.content) yield { text: d.content };
      }
    }
  } catch (e) {
    if (!ctrl.signal.aborted) throw e;
  }
}

// ---------- sending ----------
async function send(text) {
  text = text.trim();
  if (!text || busy) return;
  const ready = mode === "web" ? !!web.engine : !!app.model;
  if (!ready) return;
  busy = true;
  els.starters.hidden = true;
  els.clear.hidden = false;
  els.input.value = ""; autosize();
  addBubble("user", text);
  history.push({ role: "user", content: text });
  const body = addBubble("assistant", "");
  const caret = el("i", "caret"); body.parentNode.appendChild(caret);
  setSendMode(true);
  els.input.disabled = true;
  let answer = "", thought = false;
  try {
    const recent = history.slice(-MAX_TURNS);
    const gen = mode === "web" ? askWeb(recent) : askApp(recent);
    for await (const part of gen) {
      if (part.thinking && !answer) { thought = true; body.textContent = "Thinking…"; }
      if (part.text) { answer += part.text; body.textContent = answer; scrollDown(); }
    }
    if (!answer) body.textContent = thought ? "It used all its room thinking before it could answer. Try a shorter question." : "(No answer. Try asking another way.)";
    else history.push({ role: "assistant", content: answer });
  } catch (e) {
    body.parentNode.remove();
    addBubble("error", String(e && e.message || e));
    history.pop();
  } finally {
    caret.remove();
    stopFn = null;
    busy = false;
    setSendMode(false);
    els.input.disabled = false;
    els.input.focus({ preventScroll: true });
    scrollDown();
  }
}

function autosize() {
  els.input.style.height = "auto";
  els.input.style.height = Math.min(160, els.input.scrollHeight) + "px";
}

function setMode(m) {
  if (m === mode) return;
  if (busy && stopFn) stopFn();
  mode = m;
  els.modeWeb.setAttribute("aria-pressed", String(m === "web"));
  els.modeApp.setAttribute("aria-pressed", String(m === "app"));
  if (m === "web") {
    if (web.engine) {
      resetChat();
      setStatus("Demo · running in your browser");
      els.model.textContent = web.label + " in your browser · smaller than the app's models · answers can be wrong.";
      addBubble("assistant", "Back to the demo model. Ask me anything.");
      enableInput(true);
    } else if (!web.loading) startScreenWeb();
  } else {
    if (app.model) {
      resetChat();
      setStatus("Connected to your app · " + (APP_NAMES[app.model] || app.model));
      addBubble("assistant", "Connected to your New Horizon app. What would you like to do?");
      enableInput(true);
    } else startScreenApp();
  }
}

// ---------- wiring ----------
els.form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (busy) { if (stopFn) stopFn(); return; }
  send(els.input.value);
});
els.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) send(els.input.value); }
});
els.input.addEventListener("input", autosize);
els.starters.addEventListener("click", (e) => { if (e.target.tagName === "BUTTON") send(e.target.textContent); });
els.clear.addEventListener("click", () => {
  if (busy) return;
  resetChat();
  addBubble("assistant", "New chat. What's on your mind?");
  els.starters.hidden = false;
});
els.modeWeb.addEventListener("click", () => setMode("web"));
els.modeApp.addEventListener("click", () => setMode("app"));

startScreenWeb();
