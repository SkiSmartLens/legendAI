/* New Horizon: going back to a chat you just left is quick (n-chatcache, loaded last).
   main.js render() keeps a chat's message rows while it stays open (n-render). When another chat is
   opened, the rows of the chat that was left are kept here instead of being thrown away: the last 2
   chats left, at most 600 rows in all. Going back to one of them hands its rows to render(), which
   checks each one exactly as it checks the rows of the open chat (rowKey: the message itself, its
   place, the chat's mode; its own parts unchanged), so a message that changed in the meantime is
   made again and the page is the same as drawing the chat from nothing.
   A row the person did something in (a click, opening a Thinking box, typing in a quiz) is not kept:
   it is made again on the way back, as before. A deleted chat's rows go at once; a chat that is no
   longer in the list (deleted with its project, read again from the file) loses its rows too. */
(() => {
  const CHATS = 2;   // chats kept
  const ROWS = 600;  // rows kept in all (a chat with more is not kept)
  const kept = new Map(); // chat -> Map(item -> row), oldest first
  const box = document.getElementById("messages");
  if (!box) return;

  // Something done inside a row: that row is made again when its chat is opened again.
  const touched = (e) => {
    let n = e.target;
    while (n && n.parentNode !== box) n = n.parentNode;
    if (n) n._nhTouched = true;
  };
  for (const type of ["click", "toggle", "input", "change"]) box.addEventListener(type, touched, true);

  const size = () => { let n = 0; for (const m of kept.values()) n += m.size; return n; };
  /** Chats that are gone (deleted, or replaced when the saved file was read) lose their rows. */
  function prune() {
    const list = typeof chats !== "undefined" && Array.isArray(chats) ? new Set(chats) : null;
    if (list) for (const c of [...kept.keys()]) if (!list.has(c)) kept.delete(c);
  }

  window.NHChatCache = {
    /** render() is about to draw another chat: keep the rows of `chat` (item -> row). */
    leave(chat, rows) {
      if (!chat || !rows?.size) return;
      kept.delete(chat);
      prune();
      if (typeof chats === "undefined" || !chats.includes(chat) || rows.size > ROWS) return;
      const keep = new Map();
      for (const [it, row] of rows) {
        if (row.parentNode !== box || row._nhTouched) continue;
        row._nhCached = true;
        keep.set(it, row);
      }
      if (!keep.size) return;
      kept.set(chat, keep);
      while (kept.size > CHATS || size() > ROWS) kept.delete(kept.keys().next().value);
    },
    /** render() draws `chat`: its kept rows, if any (each still checked by render). */
    take(chat) {
      const rows = kept.get(chat);
      kept.delete(chat);
      prune();
      return rows ? new Map(rows) : new Map();
    },
    /** A chat was deleted (or changed somewhere else): its rows go. */
    drop(chat) { kept.delete(chat); },
    /** For tests: chats kept and their row counts. */
    get stats() { return [...kept].map(([c, m]) => [c.id, m.size]); },
  };
})();
