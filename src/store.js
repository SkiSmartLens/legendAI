// Chats and projects saved as files in the app's data folder (store.rs), not in the web view's
// localStorage, which holds only about 5 MB. Loaded before main.js; main.js calls window.NHStore.
// - The saved format is the same JSON as before (localStorage "legend-ai-chats" / "legend-ai-projects").
// - On the first start of this version, load() moves the localStorage copy into the file and removes
//   it only after the file was written (a failed write keeps it, and the next start tries again).
// - save() waits a moment (300 ms, at most 2 s while changes keep coming) and writes in the
//   background; the app writes a temporary file and renames it, keeping a .bak. A list is turned into
//   JSON a few entries at a time, giving the page back between them, so typing never waits for a save
//   of thousands of chats (branch n-perf).
// - Nothing is lost when the app closes (n-quit): every way of quitting asks the page to write what's
//   waiting and waits for it (quit.rs, event "nh-store-flush"); the page also writes when it is
//   hidden, loses focus or is unloaded (hooks get flush("hidden") then). It tells the app when changes are waiting (store_dirty), so
//   a Mac quit or log out is held only then. flush() runs the beforeFlush hooks first (keep.js
//   writes the unsent message and the canvas).
// - The page's localStorage (preferences, memory facts, tool switches...) is copied to settings.json
//   on each change, with a change counter ("nh-saved-rev") in both. The web view may not have
//   written its localStorage to the disk when the app quits or crashes; if the file is newer at the
//   next start, its values are put back and the page reloads once.
// - 0.7.1: the app keeps chats and projects as rows in a database (db.rs), with a full-text index the
//   sidebar search uses (search()), and memory facts and folder links in it too (kv).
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
    return call("store_save", typeof text === "string" ? enc.encode(text) : text, { headers: { "x-name": name } });
  }

  const SLICE_MS = 8;
  let hurry = 0; // flushes running: a save in slices finishes without giving the page back
  const yieldNow = () => new Promise((r) => setTimeout(r, 0));
  /** make()'s answer as UTF-8 bytes: a string, or { list, each } (JSON of list.map(each), exactly as
   *  JSON.stringify writes it), built in slices of about 8 ms unless `now`. */
  async function bytesOf(made, now) {
    if (typeof made === "string") return enc.encode(made);
    const parts = [enc.encode("[")];
    let t0 = performance.now();
    for (let i = 0; i < made.list.length; i++) {
      if (i) parts.push(COMMA);
      parts.push(enc.encode(JSON.stringify(made.each(made.list[i])) ?? "null"));
      // Not while a flush waits for it (a quit), nor in a hidden window, where browsers run the timer
      // between slices only about once a second (n-review2).
      if (!now && !hurry && !document.hidden && performance.now() - t0 > SLICE_MS) { await yieldNow(); t0 = performance.now(); }
    }
    parts.push(enc.encode("]"));
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  const COMMA = enc.encode(",");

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

  function run(name, now) {
    const s = slots[name];
    clearTimeout(s.timer);
    s.timer = null;
    if (s.writing || !s.make) return s.writing || Promise.resolve();
    const make = s.make;
    s.make = null;
    s.first = 0;
    let made;
    try { made = make(); } catch (e) { console.error(e); return Promise.resolve(); }
    s.writing = bytesOf(made, now).then((bytes) => write(name, bytes)).then(
      () => { s.failed = false; s.retry = 0; },
      (e) => {
        if (!s.failed) api.onError?.(name, e);
        s.failed = true;
        // Not written: it still waits (so a quit is held and flush() tries again), and is tried again later.
        if (!s.make) { s.make = make; s.first = Date.now(); }
        s.retry = Math.min((s.retry || 1000) * 2, 60_000);
      },
    ).finally(() => {
      s.writing = null;
      if (s.make && !s.timer) s.timer = setTimeout(() => run(name), s.failed ? s.retry : DELAY);
      tellDirty();
    });
    return s.writing;
  }

  // The app holds a Mac quit (Cmd+Q, the Dock, logging out) only while something waits (quit.rs).
  let toldDirty = false;
  // store_dirty is async, so two quick calls can be handled out of order: each names this page (a random
  // id) and a growing number, and the app ignores an older one (quit.rs note_dirty; n-fixes3).
  const DIRTY_PAGE = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  let dirtySeq = 0;
  const tellApp = (dirty) => call("store_dirty", { dirty, page: DIRTY_PAGE, seq: ++dirtySeq }).catch(() => {});
  const waiting = () => Object.values(slots).some((s) => s.make || s.writing || s.timer);
  function tellDirty() {
    const d = waiting();
    if (d === toldDirty || !file) return;
    toldDirty = d;
    tellApp(d);
  }

  /** Saves `name` a moment from now; `make` turns the current list into JSON text then (or answers
   *  { list, each } to have it done in slices), so a burst of changes is written once. */
  function save(name, make) {
    const s = (slots[name] ||= { make: null, timer: null, first: 0, writing: null });
    s.make = make;
    const now = Date.now();
    if (!s.first) s.first = now;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => run(name), Math.max(0, Math.min(DELAY, s.first + MAX_WAIT - now)));
    tellDirty();
  }

  /** Writes everything waiting now (quitting, the page hidden, an update, tests). The beforeFlush
   *  hooks run first, so text kept a moment later (the unsent message) is written too. */
  async function flush(why) {
    hurry++;
    try {
      for (const f of api.beforeFlush) { try { f(why); } catch (e) { console.error(e); } }
      // The copy of localStorage last: what it says was saved (keep.js) is in the chats by then.
      const names = Object.keys(slots).sort((a, b) => (a === "settings") - (b === "settings"));
      for (const name of names) {
        const s = slots[name];
        for (let i = 0; i < 5 && (s.make || s.writing); i++) await (s.writing || run(name, true));
      }
    } finally { hurry--; }
  }

  // ---------- a copy of localStorage in the app's files ----------
  const REV_KEY = "nh-saved-rev";
  // Not copied: the chats and projects (their own files; only an old copy waiting to move over), the
  // counter itself, the browser version's key. A value over 1 MB isn't copied (and isn't removed).
  const KEEP_OUT = new Set(["legend-ai-chats", "legend-ai-projects", REV_KEY, "nh-web-key"]);
  const BIG = 1_000_000;
  let ls = null;
  try { ls = window.localStorage; } catch { ls = null; }
  const proto = window.Storage?.prototype;
  const origSet = proto?.setItem, origRemove = proto?.removeItem, origClear = proto?.clear;
  const lsRead = (k) => { try { return ls.getItem(k); } catch { return null; } };
  const startRev = Number(lsRead(REV_KEY)) || 0; // before main.js changes anything
  let rev = startRev;
  let copyReady = false; // the saved copy was compared with localStorage
  let changedEarly = false;

  /** { rev, items: {key: value}, big: [keys too big to copy] } of localStorage now. */
  function snapshot() {
    const items = {}, big = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k == null || KEEP_OUT.has(k)) continue;
      const v = lsRead(k);
      if (v == null) continue;
      if (v.length > BIG) big.push(k); else items[k] = v;
    }
    return JSON.stringify({ rev, items, big });
  }
  function copyChanged() {
    if (!copyReady) { changedEarly = true; return; }
    rev++;
    try { origSet.call(ls, REV_KEY, String(rev)); } catch { /* full: the file still gets it */ }
    save("settings", snapshot);
  }
  /** Compares the saved copy with localStorage at the start; puts back what the web view lost. */
  async function loadCopy() {
    let saved = null;
    try { const t = await read("settings"); if (t) saved = JSON.parse(t); } catch { saved = null; }
    if (!saved || typeof saved !== "object" || !saved.items || typeof saved.items !== "object") saved = null;
    let putBack = 0;
    if (saved && Number(saved.rev) > startRev) {
      // The file is newer: localStorage missed the last changes before a quit or a crash.
      const keep = new Set(saved.big || []);
      for (const [k, v] of Object.entries(saved.items)) {
        if (KEEP_OUT.has(k) || typeof v !== "string" || lsRead(k) === v) continue;
        try { origSet.call(ls, k, v); putBack++; } catch { /* full */ }
      }
      // The keys first, then remove: a removal can change which key is at which index.
      const names = [];
      for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k != null) names.push(k); }
      for (const k of names) {
        if (KEEP_OUT.has(k) || keep.has(k) || k in saved.items) continue;
        try { origRemove.call(ls, k); putBack++; } catch { /* blocked */ }
      }
      rev = Number(saved.rev);
      try { origSet.call(ls, REV_KEY, String(rev)); } catch { /* full */ }
    }
    copyReady = true;
    api.putBack = putBack;
    if (putBack) {
      // The page read the older values as it loaded: load it again, once.
      let again = false;
      try { again = sessionStorage.getItem("nh-put-back") !== "1"; sessionStorage.setItem("nh-put-back", "1"); } catch { again = false; }
      if (again) { (window.nhReload || (() => location.reload()))(); return; }
    }
    // First start with the copy, localStorage newer than the file, or changes made meanwhile.
    if (!saved || rev > Number(saved.rev) || changedEarly || startRev > Number(saved.rev)) copyChanged();
  }

  // ---------- small settings in the app's database (0.7.1) ----------
  // Memory facts and folder links lived in localStorage. adopt() reads the database's copy; the first
  // time, it writes the localStorage copy in and removes it only after that worked.
  const kv = {
    get: (key) => call("store_kv_get", { key }).then((t) => (t == null ? null : JSON.parse(t))),
    set: (key, value) => call("store_kv_set", { key, value: JSON.stringify(value) }),
    async adopt(key, lsKey) {
      const stored = await kv.get(key);
      let local = null;
      try { local = JSON.parse(lsRead(lsKey)); } catch { local = null; }
      if (stored == null && local != null) await kv.set(key, local);
      try { if (lsRead(lsKey) != null) ls.removeItem(lsKey); } catch { /* kept: harmless */ }
      return stored ?? local;
    },
  };
  /** Ids of saved chats whose title or words contain `query` (db.rs, full-text index). */
  const search = (query) => call("store_search", { query });
  const note = () => call("store_note").catch(() => null);

  const api = { file, load, save, flush, onError: null, beforeFlush: [], putBack: 0, copied: null, kv: file ? kv : null, search: file ? search : null, note };
  window.NHStore = api;

  if (file) {
    // A page that went away with a change waiting (a reload) never said "all written": start clean, or
    // every later Mac quit or log out would be held for nothing (quit.rs; n-review2).
    tellApp(false);
    if (ls && origSet && origRemove && origClear) {
      // Every change to localStorage (this page's scripts write it directly) updates the copy.
      proto.setItem = function (k, v) {
        origSet.call(this, k, v);
        if (this === ls && !KEEP_OUT.has(String(k))) copyChanged();
      };
      proto.removeItem = function (k) {
        origRemove.call(this, k);
        if (this === ls && !KEEP_OUT.has(String(k))) copyChanged();
      };
      proto.clear = function () {
        origClear.call(this);
        if (this === ls) copyChanged();
      };
      api.copied = loadCopy().catch((e) => { copyReady = true; console.error(e); });
    }
    // The app asks before it closes or quits (quit.rs), so a change from the last moment is kept.
    window.__TAURI__?.event?.listen?.("nh-store-flush", async () => {
      try { await flush("quit"); } finally { call("store_flushed").catch(() => {}); }
    }).catch?.(() => {});
    // Also when the page goes away or out of sight (minimised, the computer going to sleep, another
    // app in front): a crash or a flat battery then loses nothing either.
    // The hooks hear why ("hidden" here): keep.js then writes only its own few keys, not the chat.
    const now = () => { flush("leave"); };
    const away = () => { flush("hidden"); };
    window.addEventListener("pagehide", now);
    window.addEventListener("beforeunload", now);
    window.addEventListener("blur", away);
    document.addEventListener("visibilitychange", () => { if (document.hidden) away(); });
    document.addEventListener("freeze", away);
  }
})();
