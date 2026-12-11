// New Horizon: the unsent message and the canvas are kept when the app closes (n-quit).
// - The message box: what's typed and not sent yet is kept a moment after typing stops, and written
//   at once when the app closes (store.js flush runs keepNow first). At the next start it is back in
//   the box (only when the box is empty).
// - A question sent while its answer is still being written is saved when the app closes.
// - The canvas: text changed by hand or by New Horizon is kept while the canvas is open. If the app
//   closes with it open, it opens again at the next start with that text. Closing the canvas forgets it.
// Kept in localStorage ("nh-draft", "nh-canvas"); in the app, store.js copies localStorage to a file,
// so a quit or a crash right after typing loses nothing. Loaded after canvas.js.
(() => {
  "use strict";
  const DRAFT_KEY = "nh-draft";
  const CANVAS_KEY = "nh-canvas";
  const WAIT = 400;
  const box = document.getElementById("prompt");
  const panel = document.getElementById("canvas-panel");
  const area = document.getElementById("canvas-text");
  if (!box) return;
  const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const put = (k, v) => {
    try {
      if (v == null) { if (get(k) !== null) localStorage.removeItem(k); }
      else if (get(k) !== v) localStorage.setItem(k, v);
    } catch { /* full or blocked: nothing else to do */ }
  };
  const canvasOpen = () => !!panel && !panel.hidden;

  function keepDraft() {
    const t = box.value;
    put(DRAFT_KEY, t.trim() ? t : null);
  }
  function keepCanvas() {
    if (!area) return;
    // A picture shown in the preview has no text to keep.
    if (!canvasOpen() || !area.value) { put(CANVAS_KEY, null); return; }
    let c = {};
    try { c = typeof canvas === "object" && canvas ? canvas : {}; } catch { c = {}; }
    put(CANVAS_KEY, JSON.stringify({ text: area.value, code: !!c.code, lang: c.lang || "" }));
  }
  let timer = null;
  function keepSoon() {
    clearTimeout(timer);
    timer = setTimeout(keepNow, WAIT);
  }
  function keepNow() {
    clearTimeout(timer);
    timer = null;
    keepDraft();
    if (canvasKept || canvasOpen()) keepCanvas();
  }
  /** An answer still being written: its chat (with the question just sent) is saved only when the
   *  answer is done (n-perf: no saves while it streams), so the app closing now saves it first. */
  function keepAnswering() {
    try { if (typeof busy !== "undefined" && busy && typeof saveChats === "function") saveChats(); } catch (e) { console.error(e); }
  }
  const leaving = () => { keepNow(); keepAnswering(); };
  let canvasKept = false;

  box.addEventListener("input", keepSoon);
  // Sending empties the box without an input event.
  document.getElementById("composer")?.addEventListener("submit", () => setTimeout(keepNow, 0));
  if (area) {
    area.addEventListener("input", () => { canvasKept = true; keepSoon(); });
    // Opened, closed, or changed by New Horizon (its new version replaces the text).
    const watch = () => { canvasKept = true; keepSoon(); };
    new MutationObserver(watch).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    const undo = document.getElementById("canvas-undo");
    if (undo) new MutationObserver(watch).observe(undo, { attributes: true, attributeFilter: ["disabled"] });
  }
  window.NHStore?.beforeFlush?.push(leaving);
  // The browser version has no app to ask: write when the page goes away.
  window.addEventListener("pagehide", leaving);
  window.addEventListener("beforeunload", leaving);

  // ---------- back at the next start ----------
  function restore() {
    const draft = get(DRAFT_KEY);
    if (draft && !box.value.trim()) {
      box.value = draft;
      box.dispatchEvent(new Event("input")); // size the box, switch Send on
    }
    let c = null;
    try { c = JSON.parse(get(CANVAS_KEY)); } catch { c = null; }
    if (c && typeof c.text === "string" && c.text && typeof openCanvas === "function" && !canvasOpen()) {
      try {
        openCanvas({ text: c.text, code: !!c.code, lang: typeof c.lang === "string" ? c.lang : "" });
        if (typeof canvasNote === "function") canvasNote("Your canvas from last time is back. Close it if you don't need it.");
      } catch (e) { console.error(e); }
    }
  }
  window.NHKeep = { keepNow, leaving, restore };
  // In the app, wait until store.js has compared localStorage with its saved copy.
  Promise.resolve(window.NHStore?.copied).then(restore, restore);
})();
