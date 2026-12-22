// New Horizon: shared helpers for Study (study.js), Memory (memory.js), Canvas (canvas.js) and
// Web search (search.js). Loaded after main.js and uses its globals (engine, baseUrl, current, ...).
// main.js reaches these features only through small window.nh* hooks, so each stays in its own file.

/** How many tokens the running model can see (4096 for the small models, more for Pro and Ultra). */
function nhContext() { return engine.context || (engine.tools ? 8192 : 4096); }
/** Rough size of a text in tokens (the same 3.2 characters per token main.js uses). */
function nhTokens(text) { return Math.ceil((text || "").length / 3.2); }

/**
 * Ask the model and stream the answer. Returns { text, thought }.
 * opts: max (tokens), temperature, json (a JSON schema the engine may use to keep the answer valid JSON),
 * effort (true: use the chosen effort, with thinking for Pro and Ultra), onText(text), onThink(text),
 * copy (true: the answer copies text it was given, so repeat protection is gentler; Canvas).
 * An answer that starts repeating itself is stopped and cut (repeat.js): the result then has looped: true.
 */
async function nhAsk(messages, opts = {}) {
  let body;
  if (opts.effort) body = { messages, stream: true, ...effortOptions() };
  else {
    body = { messages, stream: true, max_tokens: opts.max || 800, temperature: opts.temperature ?? 0.3, cache_prompt: true };
    if (engine.tools) body.chat_template_kwargs = { enable_thinking: false };
    // The model's own non-thinking settings (sampling.js), keeping this task's own temperature.
    Object.assign(body, window.NHSampling?.request(engine.model, false) || {}, { temperature: body.temperature });
    if (nhTraits().stop.length) body.stop = [...nhTraits().stop]; // the BitNet models' turn markers (models.rs traits)
    body = { ...(window.NHRepeat?.options({ copy: opts.copy, json: !!opts.json }) || {}), ...body };
  }
  if (opts.effort && opts.copy && window.NHRepeat) Object.assign(body, NHRepeat.options({ copy: true }));
  if (opts.json) body.response_format = { type: "json_object", schema: opts.json };
  const post = () => NHAsk.post(body, abort?.signal); // the one way out to a model (ask.js)
  let res = await post();
  // An engine that doesn't know response_format says so with an error: ask again without it.
  if (!res.ok && body.response_format && res.status >= 400 && res.status < 500) {
    delete body.response_format;
    res = await post();
  }
  if (!res.ok || !res.body) throw typeof engineError === "function" ? await engineError(res) : new Error(`The engine answered ${res.status}.`);
  let text = "", thought = "", looped = false;
  const loopA = window.NHRepeat?.watcher(), loopT = window.NHRepeat?.watcher();
  // onText and onThink run at most once per frame with the newest text (chat.js), not for every word.
  const framed = (fn) => {
    if (!fn || !window.NHChat?.painter) return { call: (v) => fn?.(v), flush() {} };
    let last;
    const p = NHChat.painter(() => fn(last));
    return { call: (v) => { last = v; p.schedule(); }, flush: () => p.flush() };
  };
  const onText = framed(opts.onText), onThink = framed(opts.onThink);
  try {
    const got = await NHAsk.read(res, (j) => {
      const d = j.choices?.[0]?.delta || {};
      if (d.reasoning_content) { thought += d.reasoning_content; onThink.call(thought); }
      if (d.content) { text += d.content; onText.call(text); }
    }, () => !!(loopA?.check(text) || loopT?.check(thought)));
    // A whole JSON answer instead of a stream (some servers ignore stream: true): its message is the answer.
    if (!got.sse && got.raw) {
      try {
        const m = JSON.parse(got.raw)?.choices?.[0]?.message || {};
        if (typeof m.content === "string") { text = m.content; onText.call(text); }
        if (typeof m.reasoning_content === "string" && m.reasoning_content) { thought = m.reasoning_content; onThink.call(thought); }
      } catch { /* not JSON: nothing came */ }
    }
    looped = got.stopped;
  } finally {
    onThink.flush();
    onText.flush();
  }
  if (looped) {
    text = NHRepeat.trim(text);
    thought = NHRepeat.trim(thought);
    opts.onText?.(text);
    if (thought) opts.onThink?.(thought);
  }
  return { text, thought, looped };
}

// ---------------- "for the next message" modes (Study, Search the web) ----------------
// A chip above the message box says what the next message will do, with a × to cancel it.
const nhNext = { mode: null };
const nhDefaultPlaceholder = () => (mode === "work" ? "Ask New Horizon to do something in this folder…" : "Ask New Horizon anything…");
/** mode: { id, label, placeholder, controls(): Node | null } */
function nhArm(m) {
  nhNext.mode = m;
  nhRenderNext();
  els.prompt.focus();
}
function nhDisarm() {
  nhNext.mode = null;
  nhRenderNext();
}
function nhRenderNext() {
  const box = $("next-mode");
  box.innerHTML = "";
  const m = nhNext.mode;
  box.hidden = !m;
  els.prompt.placeholder = m?.placeholder || nhDefaultPlaceholder();
  updateSend();
  if (!m) return;
  const chip = document.createElement("span");
  chip.className = "chip next-chip";
  const name = document.createElement("span");
  name.className = "chip-name";
  name.textContent = m.label;
  chip.appendChild(name);
  const extra = m.controls?.();
  if (extra) chip.appendChild(extra);
  const x = document.createElement("button");
  x.type = "button";
  x.className = "chip-x";
  x.setAttribute("aria-label", "Cancel " + m.label);
  x.title = "Cancel";
  x.textContent = "×";
  x.onclick = () => { nhDisarm(); els.prompt.focus(); };
  chip.appendChild(x);
  box.appendChild(chip);
}
// Leaving chat mode cancels it.
els.modeWork.addEventListener("click", () => { if (mode === "work") nhDisarm(); });

// ---------------- hooks main.js calls ----------------
const nhSenders = [];      // (text, opts) => async function, or null
const nhDecorators = [];   // (bubble, item) => void
window.nhPickSender = (text, opts) => {
  for (const pick of nhSenders) { const f = pick(text, opts); if (f) return f; }
  return null;
};
window.nhDecorate = (bubble, item) => { for (const d of nhDecorators) d(bubble, item); };
window.nhCanSendEmpty = () => !!nhNext.mode?.canSendEmpty?.();

/** A message with its words changed by fn: the words may sit in a text part next to pictures (vision.js). */
function nhWithText(m, fn) {
  if (!Array.isArray(m.content)) return { ...m, content: fn(m.content || "") };
  return { ...m, content: m.content.map((p) => (p.type === "text" ? { ...p, text: fn(p.text || "") } : p)) };
}

/** The user's question that an answer belongs to (for Try again). */
function nhLastQuestion() {
  for (let i = current.items.length - 1; i >= 0; i--) if (current.items[i].role === "user") return current.items[i];
  return null;
}

/** A waiting answer bubble, like the one sendChat shows. */
function nhStartAnswer(waitingText) {
  const who = modelName();
  const bubble = addBubble("assistant", "", null, { enter: true, model: who });
  const row = bubble.closest(".msg");
  row.classList.add("live");
  setWaiting(bubble, waitingText);
  return { who, bubble, row };
}
function nhEndAnswer(a) {
  a.bubble.classList.remove("cursor", "waiting");
  a.row.classList.remove("live");
}

// ---------------- the top of the Tools menu: Study and Search, for every model ----------------
const nhMenuEntries = []; // { name, sub, show(): bool, run() }
function nhRenderMenuEntries() {
  const box = $("assist-items");
  box.innerHTML = "";
  const shown = nhMenuEntries.filter((e) => mode !== "work" && (!e.show || e.show()));
  // Math tools (mathtools.js): offline, for any model, so always at hand here.
  if (window.NHMathTools && mode !== "work") {
    const m = document.createElement("button");
    m.type = "button";
    m.className = "menu-item";
    m.setAttribute("role", "menuitem");
    m.innerHTML = '<span class="mi-text"><p class="mi-name">Math tools</p><p class="mi-sub">Graphs, equations, polynomials and more, without a model</p></span>';
    m.onclick = () => { closeToolsMenu(); window.NHMathTools.open(); };
    box.appendChild(m);
  }
  if (!shown.length) {
    if (box.childElementCount && !WEB) { const sep = document.createElement("div"); sep.className = "menu-sep"; box.appendChild(sep); }
    return;
  }
  const label = document.createElement("p");
  label.className = "menu-label";
  label.textContent = "For your next message";
  box.appendChild(label);
  for (const e of shown) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "menu-item" + (nhNext.mode?.id === e.id ? " current" : "");
    b.setAttribute("role", "menuitem");
    b.innerHTML = '<span class="mi-text"><p class="mi-name"></p><p class="mi-sub"></p></span>';
    b.querySelector(".mi-name").textContent = e.name;
    b.querySelector(".mi-sub").textContent = e.sub;
    b.onclick = () => { closeToolsMenu(); e.run(); };
    box.appendChild(b);
  }
  if (!WEB) {
    const sep = document.createElement("div");
    sep.className = "menu-sep";
    box.appendChild(sep);
  }
}
$("tools-button").addEventListener("click", () => { if (!$("tools-menu").hidden) nhRenderMenuEntries(); });
