// New Horizon: Memory. An optional list of short facts about the person, used in every chat
// (with their personal preferences). Off until they turn it on in Settings, kept on this computer
// only, and never saved behind their back: when they say "remember that ..." in a chat,
// New Horizon offers a small "Save to memory" chip with the fact, and they choose.
// 0.7.1: kept in the app's database (db.rs, NHStore.kv), not localStorage; up to 300 facts, and when
// they don't all fit in a prompt, the ones that share the most words with the question are sent.

const MEMORY_KEY = "legend-ai-remember";       // {on: bool, facts: [string]} ("legend-ai-memory" holds model memory use)
const MEMORY_MAX_FACTS = 300;
const MEMORY_MAX_CHARS = 200;                  // one fact
const MEMORY_PROMPT_CHARS = 900;               // all facts in a prompt; small models see 4096 tokens
let memory = (() => {
  try {
    const m = JSON.parse(localStorage.getItem(MEMORY_KEY));
    if (m && typeof m === "object") return { on: !!m.on, facts: Array.isArray(m.facts) ? m.facts.filter((f) => typeof f === "string" && f.trim()) : [] };
  } catch { /* nothing saved */ }
  return { on: false, facts: [] };
})();
const memoryNormal = (m) => (m && typeof m === "object" ? { on: !!m.on, facts: Array.isArray(m.facts) ? m.facts.filter((f) => typeof f === "string" && f.trim()) : [] } : null);
let memoryAdopted = !window.NHStore?.kv; // the app: the database's copy has been read
let memoryChangedEarly = false;
let memoryReadFailed = false;
function memorySave() {
  const kv = window.NHStore?.kv;
  if (kv && !memoryReadFailed) {
    // Before the database's copy is read, a write would replace it: the change waits and is merged then.
    if (!memoryAdopted) { memoryChangedEarly = true; return true; }
    kv.set("memory", memory).catch((e) => setToast("Couldn't save your memory: " + (e?.message || e), 9000));
    return true;
  }
  try { localStorage.setItem(MEMORY_KEY, JSON.stringify(memory)); return true; } catch { return false; }
}
if (window.NHStore?.kv) {
  NHStore.kv.adopt("memory", MEMORY_KEY).then((v) => {
    memoryAdopted = true;
    const m = memoryNormal(v);
    if (memoryChangedEarly) {
      // Facts added before the database answered join the ones it kept.
      if (m) {
        const have = new Set(m.facts.map((f) => f.toLowerCase()));
        memory = { ...m, on: memory.on, facts: [...m.facts, ...memory.facts.filter((f) => !have.has(f.toLowerCase()))].slice(0, MEMORY_MAX_FACTS) };
        memoryRender();
      }
      NHStore.kv.set("memory", memory).catch(() => {});
      return;
    }
    if (m) { memory = m; memoryRender(); }
  }).catch((e) => { memoryAdopted = true; memoryReadFailed = true; console.error("Memory stays in localStorage for now", e); });
}
function memoryClean(fact) {
  let f = String(fact || "").replace(/\s+/g, " ").trim().replace(/[.!\s]+$/, "");
  if (!f) return "";
  f = f[0].toUpperCase() + f.slice(1);
  return f.slice(0, MEMORY_MAX_CHARS);
}
function memoryAdd(fact) {
  const f = memoryClean(fact);
  if (!f) return false;
  if (memory.facts.some((x) => x.toLowerCase() === f.toLowerCase())) return true;
  if (memory.facts.length >= MEMORY_MAX_FACTS) return false;
  memory.facts.push(f);
  memorySave();
  return true;
}

/** Words of three letters or more, lower case, without a plural s ("cats" and "cat" match). */
function memoryWords(text) {
  return new Set((String(text || "").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w)));
}
/** The facts for this question, in the order they were saved: all of them when they fit, else the
 *  ones sharing the most words with the question (and the project's name), newest first on a tie. */
function memoryPick(question) {
  const all = memory.facts.map((f, i) => ({ f, i, s: 0 }));
  const total = all.reduce((n, x) => n + x.f.length + 2, 0);
  if (total > MEMORY_PROMPT_CHARS) {
    const q = memoryWords(question);
    for (const x of all) for (const w of memoryWords(x.f)) if (q.has(w)) x.s++;
    all.sort((a, b) => b.s - a.s || b.i - a.i);
  }
  const keep = [];
  let used = 0;
  for (const x of all) {
    if (used + x.f.length > MEMORY_PROMPT_CHARS) continue;
    keep.push(x);
    used += x.f.length + 2;
  }
  return keep.sort((a, b) => a.i - b.i).map((x) => x.f);
}
/** For main.js guidance(): the facts, when memory is on. */
window.nhMemoryNote = () => {
  if (!memory.on || !memory.facts.length) return "";
  const items = (typeof current !== "undefined" && current?.items) || [];
  const last = [...items].reverse().find((it) => it.role === "user" && typeof it.content === "string");
  const project = typeof projectOf === "function" ? projectOf(current)?.name || "" : "";
  const keep = memoryPick((last?.content || "") + " " + project);
  return keep.length ? "Things to remember about me: " + keep.map((f) => f.replace(/[.!]?$/, ".")).join(" ") : "";
};

/**
 * The fact in "remember that ...": a sentence that starts with remember (after "please", "can you" and
 * the like). "Do you remember ...?" and "remember to ..." (a reminder, not a fact) don't count.
 */
function memoryFind(text) {
  const sentences = String(text || "").replace(/([.!?])\s+/g, "$1\n").split(/\n+/);
  for (const s of sentences) {
    const m = s.trim().match(/^(?:(?:hey|hi|ok|okay|so|also|and|oh|btw|by the way),?\s+)*(?:(?:please|pls)\s+|(?:can|could|would|will) you(?: please)?\s+)?(?:always\s+)?remember\s*(?:that|this)?\s*:?\s+(.+)$/i);
    if (!m) continue;
    let fact = m[1].replace(/[?]+$/, "").trim();
    if (/^(to|me|when|where|what|how|why|who|if)\b/i.test(fact)) continue;
    fact = fact.replace(/\s*,?\s*(?:please|thanks|thank you|ok)[.!]*$/i, "").replace(/^(?:that|this)\s+/i, "");
    fact = memoryClean(fact);
    if (fact.length >= 3) return fact;
  }
  return "";
}

/** After an answer: offer to save what the person asked New Horizon to remember. */
window.nhAfterSend = (text) => {
  if (nhLastQuestion()?.study) return; // notes for a quiz aren't a request to remember
  const fact = memoryFind(text);
  if (!fact) return;
  const rows = els.messages.querySelectorAll(".msg.ai .bot-col");
  const col = rows[rows.length - 1];
  if (!col) return;
  const offer = document.createElement("div");
  offer.className = "mem-offer";
  if (!memory.on) {
    const p = document.createElement("span");
    p.textContent = "Memory is off, so New Horizon won't keep this for other chats.";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn-outline small";
    b.textContent = "Memory settings";
    b.onclick = () => { openSettings(); memoryRender(); $("memory-box").scrollIntoView?.({ block: "nearest" }); };
    offer.append(p, b);
    col.appendChild(offer);
    return;
  }
  if (memory.facts.some((x) => x.toLowerCase() === fact.toLowerCase())) return;
  const label = document.createElement("span");
  label.className = "mem-label";
  label.textContent = "Save to memory?";
  const input = document.createElement("input");
  input.className = "text-input mem-fact";
  input.value = fact;
  input.maxLength = MEMORY_MAX_CHARS;
  input.setAttribute("aria-label", "Fact to remember");
  const save = document.createElement("button");
  save.type = "button";
  save.className = "btn-primary small";
  save.textContent = "Save to memory";
  const no = document.createElement("button");
  no.type = "button";
  no.className = "btn-outline small";
  no.textContent = "Not now";
  save.onclick = () => {
    const ok = memoryAdd(input.value);
    offer.replaceChildren(Object.assign(document.createElement("span"), {
      textContent: ok ? "Saved to memory. You can change it in Settings." : memory.facts.length >= MEMORY_MAX_FACTS ? "Memory is full. Delete a fact in Settings first." : "Couldn't save it.",
    }));
    memoryRender();
  };
  no.onclick = () => offer.remove();
  input.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); save.click(); } };
  offer.append(label, input, save, no);
  col.appendChild(offer);
  scrollDown();
};

// ---------------- Settings: the Memory list ----------------
function memoryRender() {
  const box = $("memory-box");
  box.innerHTML = "";
  const h = document.createElement("h3");
  h.className = "set-head";
  h.textContent = "Memory";
  const sw = document.createElement("label");
  sw.className = "switch-row";
  const on = document.createElement("input");
  on.type = "checkbox";
  on.id = "memory-on";
  on.checked = memory.on;
  on.onchange = () => { memory.on = on.checked; memorySave(); memoryRender(); };
  const t = document.createElement("span");
  t.innerHTML = "<strong>Remember facts about me</strong>: New Horizon uses these in every chat. Say \"remember that ...\" in a chat and it offers to save the fact. Nothing is saved unless you choose.";
  sw.append(on, t);
  box.append(h, sw);
  const list = document.createElement("ul");
  list.className = "mem-list" + (memory.on ? "" : " off");
  memory.facts.forEach((f, i) => list.appendChild(memoryRow(f, i)));
  if (!memory.facts.length) {
    const li = document.createElement("li");
    li.className = "mem-empty";
    li.textContent = "No facts yet.";
    list.appendChild(li);
  }
  box.appendChild(list);
  const add = document.createElement("form");
  add.className = "row mem-add";
  const input = document.createElement("input");
  input.className = "text-input";
  input.id = "memory-new";
  input.maxLength = MEMORY_MAX_CHARS;
  input.placeholder = "Add a fact, like: I'm learning Spanish";
  input.setAttribute("aria-label", "New fact");
  const b = document.createElement("button");
  b.type = "submit";
  b.className = "btn-outline small";
  b.textContent = "Add";
  add.onsubmit = (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    if (!memoryAdd(input.value)) { input.setCustomValidity?.("Memory is full. Delete a fact first."); input.reportValidity?.(); return; }
    memoryRender();
    $("memory-new").focus();
  };
  add.append(input, b);
  box.appendChild(add);
  const note = document.createElement("p");
  note.className = "m-sub";
  note.textContent = memory.on
    ? "Kept on this computer only. When there are more facts than fit, New Horizon uses the ones closest to your question."
    : "Memory is off: these facts aren't used until you turn it on. Kept on this computer only.";
  box.appendChild(note);
}
function memoryRow(f, i) {
  const li = document.createElement("li");
  li.className = "mem-row";
  const text = document.createElement("span");
  text.className = "mem-text";
  text.textContent = f;
  const edit = document.createElement("button");
  edit.type = "button";
  edit.className = "mem-btn";
  edit.textContent = "Edit";
  edit.setAttribute("aria-label", "Edit: " + f);
  const del = document.createElement("button");
  del.type = "button";
  del.className = "mem-btn";
  del.textContent = "Delete";
  del.setAttribute("aria-label", "Delete: " + f);
  del.onclick = () => { memory.facts.splice(i, 1); memorySave(); memoryRender(); };
  edit.onclick = () => {
    const input = document.createElement("input");
    input.className = "text-input";
    input.value = f;
    input.maxLength = MEMORY_MAX_CHARS;
    input.setAttribute("aria-label", "Edit fact");
    const ok = document.createElement("button");
    ok.type = "button";
    ok.className = "mem-btn";
    ok.textContent = "Save";
    const done = (keep) => {
      const v = memoryClean(input.value);
      if (keep && v) { memory.facts[i] = v; memorySave(); }
      memoryRender();
    };
    ok.onclick = () => done(true);
    input.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); done(true); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
    };
    li.replaceChildren(input, ok);
    input.focus();
  };
  li.append(text, edit, del);
  return li;
}
$("open-settings").addEventListener("click", memoryRender);
memoryRender();
