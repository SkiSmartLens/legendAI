// New Horizon: the writing canvas. A long answer, an essay or code opens beside the chat
// ("Open in canvas" under the answer) as an editable page: change it by hand, copy it, download it,
// or ask New Horizon to change it (the new version replaces the old one, with Undo).
// Closing it gives the chat its full width back; on narrow windows it covers the chat, with a back button.
// It is also the Code tab of the preview panel (preview.js): web pages, pictures, diagrams and Python
// show in its Preview tab, and changes made here update the preview.

const cv = { panel: $("canvas-panel"), text: $("canvas-text"), title: $("canvas-title"), undo: $("canvas-undo"), msg: $("canvas-msg"), ask: $("canvas-ask"), go: $("canvas-go") };
let canvas = null; // { code: bool, lang, history: [earlier texts] }

/** Under an answer: "Open in canvas" for long answers and answers with code. */
window.nhAnswerActions = (actions, bubble, text) => {
  const shows = window.NHPreview?.blocks(bubble.dataset.raw || text || "") || [];
  if (shows.length) {
    const p = document.createElement("button");
    p.type = "button";
    p.textContent = "Open preview";
    p.title = "See it working beside the chat, and change it";
    p.onclick = () => NHPreview.open(shows[shows.length - 1]);
    actions.appendChild(p);
    return;
  }
  if (!text || (text.length < 400 && !text.includes("```"))) return;
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = "Open in canvas";
  b.title = "Edit it beside the chat, or ask New Horizon to change it";
  b.onclick = () => openCanvas(canvasFrom(bubble.dataset.raw || text));
  actions.appendChild(b);
};

/** An answer that is one code block (with at most a few words around it) opens as code; anything else opens as writing. */
function canvasFrom(raw) {
  const parts = raw.split("```");
  if (parts.length === 3) {
    const block = parts[1];
    const nl = block.indexOf("\n");
    const first = nl >= 0 ? block.slice(0, nl).trim() : "";
    const hasLang = nl >= 0 && /^[\w+#.-]*$/.test(first);
    const body = (hasLang ? block.slice(nl + 1) : block).replace(/\n$/, "");
    // Mostly code, or code with a few words around it: open the code itself.
    if (body.trim() && (body.length >= raw.length * 0.6 || raw.length - block.length < 300)) return { text: body, code: true, lang: hasLang ? first.toLowerCase() : "" };
  }
  return { text: raw, code: false, lang: "" };
}

function openCanvas(c) {
  if (doc) closeDoc();
  if (!$("term-panel").hidden) closeTerm();
  canvas = { code: c.code, lang: c.lang || "", history: [] };
  cv.text.value = c.text;
  cv.text.classList.toggle("mono", !!c.code);
  cv.text.spellcheck = !c.code;
  cv.title.textContent = c.code ? `Canvas · ${c.lang ? c.lang.toUpperCase() : "Code"}` : "Canvas";
  cv.msg.hidden = true;
  cv.panel.hidden = false;
  els.app.classList.add("doc-open", "canvas-open");
  canvasButtons();
  cv.text.focus();
  cv.text.setSelectionRange(0, 0);
  cv.text.scrollTop = 0;
  window.NHPreview?.opened(c); // preview.js: tabs, and the preview itself
}
window.closeCanvas = () => {
  if (cv.panel.hidden) return;
  if (canvas?.busy) abort?.abort();
  cv.panel.hidden = true;
  window.NHPreview?.closed();
  els.app.classList.remove("canvas-open");
  if ($("doc-panel").hidden && $("term-panel").hidden) els.app.classList.remove("doc-open");
};
/** 0.8: words and reading time of the writing (code shows lines). */
function canvasCount() {
  const el = $("canvas-count");
  if (!el) return;
  if (!canvas) { el.textContent = ""; return; }
  const t = cv.text.value;
  if (canvas.code) { const n = t ? t.split("\n").length : 0; el.textContent = `${n} line${n === 1 ? "" : "s"}`; return; }
  const list = t.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
  const words = list.length;
  const mins = Math.max(1, Math.round(words / 230));
  const grade = canvasGrade(t, list);
  el.textContent = words ? `${words.toLocaleString()} word${words === 1 ? "" : "s"} · ${mins} min read${grade ? ` · ${grade}` : ""}` : "";
  el.title = grade ? "Reading level by the Flesch-Kincaid grade: the school year that can read it easily. Shorter sentences and shorter words bring it down." : "";
}
/** 0.8: the Flesch-Kincaid reading level of English writing ("Grade 8 reading level"), from 100 words up. */
function canvasGrade(t, list) {
  if (list.length < 100) return "";
  const latin = list.filter((w) => /^[a-z'’-]+$/i.test(w));
  if (latin.length < list.length * 0.8) return ""; // the formula is for English
  const sentences = Math.max(1, (t.match(/[.!?]+(\s|$)/g) || []).length);
  const syll = (w) => {
    const x = w.toLowerCase().replace(/[^a-z]/g, "").replace(/e$/, "");
    const groups = x.match(/[aeiouy]+/g);
    return Math.max(1, groups ? groups.length : 1);
  };
  const s = latin.reduce((n, w) => n + syll(w), 0);
  const g = Math.round(0.39 * (latin.length / sentences) + 11.8 * (s / latin.length) - 15.59);
  if (!Number.isFinite(g)) return "";
  return g <= 4 ? "very easy to read" : g >= 16 ? "college reading level" : `grade ${g} reading level`;
}
cv.text.addEventListener("input", () => {
  canvasCount();
  const quick = $("canvas-quick");
  if (quick && canvas && !canvas.code) quick.hidden = !cv.text.value.trim();
});
function canvasButtons() {
  canvasCount();
  const quick = $("canvas-quick");
  // Writing only, and only once there is something to change (on a blank page they'd be read as what to write).
  if (quick) { quick.hidden = !canvas || !!canvas.code || !cv.text.value.trim(); for (const b of quick.children) b.disabled = !!canvas?.busy; }
  const word = $("canvas-docx");
  if (word) word.hidden = !canvas || !!canvas.code || !window.NHDocx || !invoke || WEB; // 0.8: text, not code
  const cite = $("canvas-cite");
  if (cite) { cite.hidden = !canvas || !!canvas.code || !window.NHCite; cite.disabled = !!canvas?.busy; } // 0.8: citations (cite.js)
  const outl = $("canvas-outline"); // 0.8: the writing's outline (outline.js)
  if (outl) outl.hidden = !canvas || !!canvas.code || !window.NHOutline;
  const style = $("canvas-style"); // 0.8: wordy phrases, passive verbs and the like (stylecheck.js)
  if (style) style.hidden = !canvas || !!canvas.code || !window.NHStyle;
  const read = $("canvas-read"); // 0.8: proofread by ear (proofread.js)
  if (read) { read.hidden = !canvas || !!canvas.code || !window.NHProof?.available(); read.disabled = !!canvas?.busy; if (canvas?.busy) window.NHProof?.stop(); }
  cv.undo.disabled = !canvas?.history.length || !!canvas?.busy;
  cv.go.disabled = !!canvas?.busy;
  cv.ask.disabled = !!canvas?.busy;
  window.nhCanvasDiff?.(); // 0.8: What changed (diffview.js)
}
function canvasNote(text) {
  cv.msg.textContent = text || "";
  cv.msg.hidden = !text;
}

/** The model's new version without the bits around it: a code fence, or a "Here is ..." line. */
function canvasClean(t, code) {
  let s = String(t || "").trim();
  const fence = s.match(/```[\w+#.-]*\n([\s\S]*?)(?:\n```|$)/);
  if (fence && (code || s.startsWith("```") || fence[1].length > s.length * 0.6)) s = fence[1];
  const lines = s.split("\n");
  if (lines.length > 1 && lines[0].length < 90 && /^(here|sure|okay|ok|certainly|of course)\b/i.test(lines[0]) && /:\s*$/.test(lines[0])) s = lines.slice(1).join("\n");
  return s.replace(/^\n+/, "").replace(/\s+$/, "");
}

async function canvasChange(request) {
  if (!canvas || canvas.busy) return;
  if (busy) { canvasNote("Wait for the answer in the chat to finish, then try again."); return; }
  if (!baseUrl && !engine.cloud) { canvasNote("New Horizon is still starting. Try again in a moment."); return; }
  const before = cv.text.value;
  const fresh = !before.trim(); // 0.8: an empty canvas: the request is what to write
  const ctx = nhContext();
  const inTokens = nhTokens(before) + nhTokens(request) + 120;
  const max = fresh ? Math.min(2000, ctx - inTokens) : Math.min(Math.max(512, Math.round(nhTokens(before) * 1.6) + 200), ctx - inTokens);
  if (!fresh && max < nhTokens(before) * 0.8) {
    canvasNote(`This is too long for ${modelName()} to change in one go. Try a shorter piece, or switch to New Horizon Pro or Ultra, which can see more.`);
    return;
  }
  const prompt = fresh && canvas.code
    ? `Write this ${canvas.lang || "code"}: ${request}\n\nReply with only the complete code. No explanation and no \`\`\` fences.`
    : fresh
    ? `Write this: ${request}\n\nReply with only the writing itself, in Markdown, with nothing before or after it.`
    : canvas.code
    ? `Here is some ${canvas.lang || "code"}:\n\n${before}\n\nChange it like this: ${request}\n\nReply with only the complete new code. No explanation and no \`\`\` fences.`
    : `Here is a piece of writing:\n\n${before}\n\nChange it like this: ${request}\n\nReply with only the complete new version, with nothing before or after it.`;
  const msgs = engine.tools ? [{ role: "system", content: CHAT_SYSTEM }, { role: "user", content: prompt }] : [{ role: "user", content: prompt }];
  canvas.busy = true;
  busy = true;
  abort = new AbortController();
  updateSend();
  canvasButtons();
  cv.text.readOnly = true;
  cv.panel.classList.add("working");
  canvasNote(`${modelName()} is changing it…`);
  let note = "";
  try {
    const { text, looped } = await nhAsk(msgs, { max, copy: true, temperature: canvas.code ? 0.2 : 0.6, onText: (t) => { cv.text.value = canvasClean(t, canvas.code); } });
    const next = canvasClean(text, canvas.code);
    if (!next) { cv.text.value = before; note = "No new version came back. Try asking in a different way."; }
    else {
      canvas.history.push(before);
      if (canvas.history.length > 30) canvas.history.shift();
      cv.text.value = next;
      window.NHPreview?.changed();
      note = looped ? `${NHRepeat.NOTE} Press Undo to go back, or ask again.` : "Changed. Press Undo to go back.";
    }
  } catch (err) {
    cv.text.value = before;
    note = err.name === "AbortError" ? "Stopped. Nothing changed." : await explainFailure(err);
  }
  canvas.busy = false;
  busy = false;
  cv.text.readOnly = false;
  cv.panel.classList.remove("working");
  updateSend();
  canvasButtons();
  canvasNote(note);
  // A chat, model or mode picked while it was changing (whenIdle in main.js stopped it): do that now.
  const next = afterStop;
  afterStop = null;
  next?.();
}

// 0.8: one-click changes for writing (What changed shows what each did).
(() => {
  const form = $("canvas-form");
  if (!form) return;
  const row = document.createElement("div");
  row.id = "canvas-quick";
  row.className = "canvas-quick";
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Quick changes");
  for (const [label, ask] of [
    ["Fix spelling and grammar", "Fix the spelling, grammar and punctuation. Change nothing else: keep my words, style and meaning."],
    ["Shorter", "Make it about a third shorter, keeping every important point."],
    ["Clearer", "Make it clearer and easier to read: shorter sentences, simpler words, the same meaning."],
    ["More formal", "Make the tone more formal and professional, keeping the meaning."],
  ]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip-action";
    b.textContent = label;
    b.onclick = () => { if (canvas && !canvas.busy && cv.text.value.trim()) canvasChange(ask); };
    row.appendChild(b);
  }
  form.before(row);
})();
// 0.8: the canvas without an answer: a blank page, or a document from this computer to edit (then Word or Save).
// A change still being written would land in the newly opened page, so neither opens while one runs.
const canvasFree = () => {
  if (!canvas?.busy && !busy) return true;
  setToast("Wait until New Horizon has finished writing, or press Stop, then try again.", 5000);
  return false;
};
window.NHCanvas = {
  blank() {
    if (!canvasFree()) return;
    if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
    openCanvas({ text: "", code: false });
    canvasNote("Write here, or ask New Horizon below what to write (like: a cover letter for a summer job).");
  },
  openFile() {
    if (!canvasFree()) return;
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".docx,.odt,.rtf,.txt,.md,.markdown";
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      const { files, note } = await readTextFiles([f], 200000);
      if (!files.length) { setToast(note || "That file couldn't be read.", 6000); return; }
      if (!canvasFree()) return;
      if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
      openCanvas({ text: files[0].text, code: false });
      canvasNote(`${f.name} is open as plain text. Save it as a Word document when you're done.${note ? " " + note : ""}`);
    };
    inp.click();
  },
};
$("canvas-form").onsubmit = (e) => {
  e.preventDefault();
  const r = cv.ask.value.trim();
  if (!r) { cv.ask.focus(); return; }
  cv.ask.value = "";
  canvasChange(r);
};
cv.undo.onclick = () => {
  if (!canvas?.history.length || canvas.busy) return;
  cv.text.value = canvas.history.pop();
  window.NHPreview?.changed();
  canvasNote(canvas.history.length ? "Went back one version." : "Back to the first version.");
  canvasButtons();
};
$("canvas-copy").onclick = async (e) => flash(e.currentTarget, await copyText(cv.text.value));
$("canvas-save").onclick = async (e) => {
  if (!canvas) return;
  if (window.NHPreview?.download(e.currentTarget)) return; // the right file type for previews
  const name = canvas.code
    ? `${(current.title || "code").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "code"}.${EXT[canvas.lang] || "txt"}`
    : fileNameFor(current.title, "md");
  try { await saveText(name, cv.text.value); } catch (err) { alert("Couldn't save: " + err); }
};
$("canvas-cite").onclick = (e) => window.NHCite?.canvasMenu(e.currentTarget, cv.text);
$("canvas-docx").onclick = () => {
  if (!canvas || !window.NHDocx) return;
  NHDocx.save(fileNameFor(current.title, "docx"), NHDocx.doc(current.title).markdown(cv.text.value));
};
$("canvas-close").onclick = window.closeCanvas;
$("canvas-back").onclick = window.closeCanvas;
// Tab types a tab in code instead of leaving the box. Esc and then Tab leaves it (no keyboard trap).
let tabLeaves = false;
cv.text.addEventListener("blur", () => { tabLeaves = false; });
cv.text.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { tabLeaves = true; return; }
  const leave = tabLeaves;
  if (e.key !== "Shift") tabLeaves = false;
  if (e.key === "Tab" && !leave && canvas?.code && !e.shiftKey && !e.ctrlKey && !e.metaKey && !cv.text.readOnly) {
    e.preventDefault();
    const { selectionStart: a, selectionEnd: b, value } = cv.text;
    cv.text.value = value.slice(0, a) + "\t" + value.slice(b);
    cv.text.selectionStart = cv.text.selectionEnd = a + 1;
  }
});
