// New Horizon: the unsent message and the canvas are kept when the app closes (n-quit).
// - The message box: what's typed and not sent yet is kept a moment after typing stops, and written
//   at once when the app closes (store.js flush runs keepNow first). At the next start it is back in
//   the box (only when the box is empty).
// - A question sent while its answer is still being written is saved when the app closes. If the app
//   crashes before the answer is done (the chat is saved only then, n-perf), the question is back in
//   the message box at the next start ("nh-sending", kept until a few seconds after the answer).
// - The canvas: text changed by hand or by New Horizon is kept while the canvas is open. If the app
//   closes with it open, it opens again at the next start with that text. Closing the canvas forgets it.
// Kept in localStorage ("nh-draft", "nh-canvas"); in the app, store.js copies localStorage to a file,
// so a quit or a crash right after typing loses nothing. Loaded after canvas.js.
(() => {
  "use strict";
  const DRAFT_KEY = "nh-draft";
  const CANVAS_KEY = "nh-canvas";
  const SENDING_KEY = "nh-sending";
  const SENT_KEPT_MS = 3000; // the chat's own save is done by then (2 s at most)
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
  let canvasKept = false; // the canvas was opened or changed since the start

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
    try {
      if (typeof busy !== "undefined" && busy && typeof saveChats === "function") { saveChats(); return true; }
    } catch (e) { console.error(e); }
    return false;
  }
  /** `why` is "hidden" when store.js flushes because the window lost focus or was hidden (an alt-tab):
   *  then only the message box and the canvas are written, not the whole chat on every switch while an
   *  answer streams ("nh-sending" still has the question if the app crashes). Quitting saves the chat. */
  const leaving = (why) => {
    keepNow();
    if (why === "hidden") return;
    // Saved with the chat now (written before the copy of localStorage): no need to put it back.
    if (keepAnswering()) put(SENDING_KEY, null);
  };
  box.addEventListener("input", keepSoon);
  // Sending empties the box without an input event. The question is kept apart until its answer is
  // done, in case the app crashes meanwhile.
  let sendingTimer = null;
  const stop = document.getElementById("stop");
  /** Forgets the question a few seconds after the answer is done (#stop hidden), when the chat's own
   *  save has written it. */
  const forgetSoon = () => {
    clearTimeout(sendingTimer);
    sendingTimer = setTimeout(() => { if (stop?.hidden) put(SENDING_KEY, null); }, SENT_KEPT_MS);
  };
  document.addEventListener("submit", (e) => {
    if (e.target?.id !== "composer") return;
    const text = box.value;
    setTimeout(() => {
      keepNow();
      if (text.trim() && !box.value.trim()) {
        put(SENDING_KEY, text);
        // An answer that was already done (#stop shown and hidden before this ran) was missed by the
        // watcher below, which saw no question kept yet: forget it the same way.
        if (stop?.hidden) forgetSoon();
      }
    }, 0);
  }, true);
  if (stop) {
    new MutationObserver(() => {
      if (!stop.hidden || get(SENDING_KEY) === null) return;
      forgetSoon();
    }).observe(stop, { attributes: true, attributeFilter: ["hidden"] });
  }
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
    const sending = get(SENDING_KEY);
    if (sending !== null) {
      put(SENDING_KEY, null);
      if (!box.value.trim()) {
        // A draft typed while it was answering comes back after the question, so neither is lost.
        const draft = get(DRAFT_KEY);
        box.value = draft && draft.trim() !== sending.trim() ? `${sending}\n\n${draft}` : sending;
        if (draft) put(DRAFT_KEY, null);
        box.dispatchEvent(new Event("input"));
        if (typeof setToast === "function") setToast("New Horizon closed before your last question was answered, so it is back in the message box.", 8000);
      }
    }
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
