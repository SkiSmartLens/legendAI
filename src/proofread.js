"use strict";
// 0.8: Read aloud in the canvas, for proofreading by ear. It reads from the cursor (or just the selected part),
// one sentence at a time, and selects each sentence as it's read so you can see where it is. Typing, Stop,
// closing the canvas or New Horizon changing the writing stops it. Uses the computer's own voices (the one
// chosen in Settings → Voice); the button shows only where there is a voice.
(() => {
  const text = document.getElementById("canvas-text");
  const btn = document.getElementById("canvas-read");
  if (!text || !btn) return;
  const synth = () => window.speechSynthesis || null;
  const available = () => !!(synth() && typeof window.SpeechSynthesisUtterance === "function" && (synth().getVoices?.() || []).length);
  let run = 0; // which reading is going on (0: none); a stop or a new reading makes the old one's callbacks do nothing

  /** Sentences of `t` from `from` to `to`, with where each is: [{start, end, say}]. */
  function sentences(t, from = 0, to = t.length) {
    const out = [];
    const re = /[^.!?\n]+(?:[.!?]+["'”’)\]]*)?/g;
    re.lastIndex = from;
    let m;
    while ((m = re.exec(t)) && m.index < to) {
      let start = m.index, end = Math.min(m.index + m[0].length, to);
      while (start < end && /\s/.test(t[start])) start++;
      while (end > start && /\s/.test(t[end - 1])) end--;
      const say = t.slice(start, end).replace(/[#*_`>|]+/g, " ").replace(/\s+/g, " ").trim();
      if (/[\p{L}\p{N}]/u.test(say)) out.push({ start, end, say });
      if (re.lastIndex === m.index) re.lastIndex++;
    }
    return out;
  }

  function stop() {
    if (!run) return;
    run = 0;
    try { synth()?.cancel(); } catch { /* nothing to stop */ }
    btn.textContent = "Read aloud";
    btn.setAttribute("aria-pressed", "false");
  }

  function start() {
    if (!available()) return;
    if (canvas?.busy) return;
    // A chat answer being read stops first (its own stop doesn't then cancel this reading).
    window.NHVoice?.stop?.();
    const t = text.value;
    const a = text.selectionStart ?? 0, b = text.selectionEnd ?? 0;
    // A selection is read by itself; a cursor at the very end (or nowhere) reads from the top.
    const from = a !== b ? a : a >= t.trimEnd().length ? 0 : a;
    const to = a !== b ? b : t.length;
    // From the start of the sentence the cursor is in.
    let s0 = from;
    if (a === b) { while (s0 > 0 && !/[.!?\n]/.test(t[s0 - 1])) s0--; }
    const list = sentences(t, s0, to);
    if (!list.length) { if (typeof canvasNote === "function") canvasNote("There's nothing to read from here."); return; }
    try { synth().cancel(); } catch { /* */ }
    const me = ++run;
    btn.textContent = "Stop reading";
    btn.setAttribute("aria-pressed", "true");
    const voice = window.NHVoice?.voice?.() || null;
    const rate = Math.max(0.5, Math.min(2, Number(localStorage.getItem("nh-read-rate")) || 1));
    let i = 0;
    const next = () => {
      if (run !== me) return;
      // Undo, another canvas or a new version changed the text: what's left would be the old words.
      if (i >= list.length || text.value !== t) { stop(); return; }
      const s = list[i++];
      const u = new SpeechSynthesisUtterance(s.say);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      u.rate = rate;
      u.onstart = () => {
        if (run !== me) return;
        // Show where it is (the selection shows only while the box has the focus).
        // Not while you're typing somewhere else (the ask box): that would take your focus away.
        const here = document.activeElement;
        if (text.value === t && (here === text || here === btn)) {
          text.focus({ preventScroll: true });
          text.setSelectionRange(s.start, s.end);
        }
      };
      u.onend = () => next();
      // Any error, a cancel by other speech in the app included, ends this reading (Read aloud shows again).
      u.onerror = () => { if (run === me) stop(); };
      synth().speak(u);
    };
    next();
  }

  btn.onclick = () => (run ? stop() : start());
  // A key while reading: stop first, and let go of the sentence's selection so typing doesn't replace it.
  text.addEventListener("keydown", (e) => {
    if (!run || ["Shift", "Control", "Alt", "Meta", "Tab"].includes(e.key)) return;
    stop();
    if (text.selectionStart !== text.selectionEnd && !e.ctrlKey && !e.metaKey) text.setSelectionRange(text.selectionEnd, text.selectionEnd);
  });
  text.addEventListener("input", () => { if (run) stop(); });
  const panel = document.getElementById("canvas-panel");
  if (panel) new MutationObserver(() => { if (panel.hidden) stop(); }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  window.speechSynthesis?.addEventListener?.("voiceschanged", () => { if (typeof canvasButtons === "function") canvasButtons(); });

  window.NHProof = { available, sentences, stop, get reading() { return !!run; } };
})();
