// Chats and projects saved as files in the app's data folder (store.rs), not in the web view's
// localStorage, which holds only about 5 MB. Loaded before main.js; main.js calls window.NHStore.
// - The saved format is the same JSON as before (localStorage "legend-ai-chats" / "legend-ai-projects").
// - On the first start of this version, load() moves the localStorage copy into the file and removes
//   it only after the file was written (a failed write keeps it, and the next start tries again).
// - save() waits a moment (300 ms, at most 2 s while changes keep coming) and writes in the
//   background; the app writes a temporary file and renames it, keeping a .bak.
// - In the browser version (window.NH_WEB) there's no app: main.js keeps using localStorage.
(() => {
  "use strict";
  const call = window.__TAURI__?.core?.invoke;
  const file = !!call && !window.NH_WEB;
  const DELAY = 300;
  const MAX_WAIT = 2000;
  const slots = {}; // name -> { make, timer, first, writing }
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  async function read(name) {
    const r = await call("store_load", { name });
    const kind = Object.prototype.toString.call(r);
    const bytes = kind === "[object ArrayBuffer]" ? new Uint8Array(r) : ArrayBuffer.isView(r) ? r : Array.isArray(r) ? Uint8Array.from(r) : null;
    if (!bytes) throw new Error("unexpected answer");
    return bytes.length ? dec.decode(bytes) : null;
  }
  function write(name, text) {
    return call("store_save", enc.encode(text), { headers: { "x-name": name } });
  }

  /** The saved list `name`, with the localStorage copy under `lsKey` moved in once. Answers
   *  { list, damaged } or null when the app can't keep files (then main.js uses localStorage). */
  async function load(name, lsKey) {
    if (!file) return null;
    let text = null;
    let damaged = false;
    try { text = await read(name); } catch (e) {
      if (!String(e?.message || e).startsWith("damaged")) return null; // an app without store_load
      damaged = true;
    }
    let list = null;
    if (text) { try { const v = JSON.parse(text); if (Array.isArray(v)) list = v; } catch { /* checked by the app */ } }
    let old = null;
    try { old = JSON.parse(localStorage.getItem(lsKey)); } catch { old = null; }
    if (Array.isArray(old)) {
      // Chats from localStorage that the file doesn't have yet (all of them, the first time).
      const have = new Set((list || []).map((x) => x?.id));
      const merged = [...(list || []), ...old.filter((x) => x && typeof x === "object" && !have.has(x.id))];
      try {
        if (merged.length !== (list || []).length || !list) await write(name, JSON.stringify(merged));
        localStorage.removeItem(lsKey);
      } catch (e) { console.error("Couldn't move saved " + name + " to a file yet", e); }
      list = merged;
    }
    return { list: list || [], damaged };
  }

  function run(name) {
    const s = slots[name];
    clearTimeout(s.timer);
    s.timer = null;
    if (s.writing || !s.make) return s.writing || Promise.resolve();
    const make = s.make;
    s.make = null;
    s.first = 0;
    let text;
    try { text = make(); } catch (e) { console.error(e); return Promise.resolve(); }
    s.writing = write(name, text).then(
      () => { s.failed = false; },
      (e) => { if (!s.failed) api.onError?.(name, e); s.failed = true; },
    ).finally(() => {
      s.writing = null;
      if (s.make && !s.timer) s.timer = setTimeout(() => run(name), DELAY);
    });
    return s.writing;
  }

  /** Saves `name` a moment from now; `make` turns the current list into JSON text then, so a burst
   *  of changes is written once. */
  function save(name, make) {
    const s = (slots[name] ||= { make: null, timer: null, first: 0, writing: null });
    s.make = make;
    const now = Date.now();
    if (!s.first) s.first = now;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => run(name), Math.max(0, Math.min(DELAY, s.first + MAX_WAIT - now)));
  }

  /** Writes everything waiting now (closing the window, tests). */
  async function flush() {
    for (const name of Object.keys(slots)) {
      const s = slots[name];
      for (let i = 0; i < 5 && (s.make || s.writing); i++) await (s.writing || run(name));
    }
  }

  const api = { file, load, save, flush, onError: null };
  window.NHStore = api;

  if (file) {
    // The app asks before its window closes (store.rs), so a change from the last moment is kept.
    window.__TAURI__?.event?.listen?.("nh-store-flush", async () => {
      try { await flush(); } finally { call("store_flushed").catch(() => {}); }
    }).catch?.(() => {});
    window.addEventListener("pagehide", () => { flush(); });
  }
})();
