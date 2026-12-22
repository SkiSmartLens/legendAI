// 0.8: Recently deleted. A deleted chat isn't gone at once: it waits under Knowledge → Recently deleted for
// 30 days, where it can be put back or deleted for good. Kept on this computer: in the app's database
// (list "trash", db.rs), in the browser version in localStorage ("nh-trash", up to about 1 MB). Up to 100
// chats; the oldest go first. A deleted chat is out of every list, search and answer (it isn't in `chats`).
(() => {
  "use strict";
  const DAYS = 30;
  const MAX = 100;
  const LS = "nh-trash";
  const LOCAL_MAX = 1_000_000;
  const DAY = 86_400_000;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const store = window.NHStore;
  const file = !!store?.file;
  let list = []; // newest first: { id, deletedAt, chat }
  const fresh = (x) => x && typeof x === "object" && x.chat && typeof x.chat.id === "string" && Number.isFinite(x.deletedAt) && Date.now() - x.deletedAt < DAYS * DAY;

  function write() {
    list = list.filter(fresh).slice(0, MAX);
    if (file) { store.save("trash", () => JSON.stringify(list)); return; }
    let text = JSON.stringify(list);
    while (text.length > LOCAL_MAX && list.length > 1) { list.pop(); text = JSON.stringify(list); }
    try { localStorage.setItem(LS, text); } catch { /* full: the newest stay in memory until a restart */ }
  }
  if (file) {
    store.load("trash", LS).then((r) => {
      const have = new Set(list.map((x) => x.id)); // deleted before the database answered
      const got = (r?.list || []).filter((x) => fresh(x) && !have.has(x.id));
      const before = (r?.list || []).length;
      list = [...list, ...got].sort((a, b) => b.deletedAt - a.deletedAt).slice(0, MAX);
      if (got.length !== before || have.size) write(); // drop what is past 30 days
    }).catch((e) => console.error("Recently deleted couldn't be read", e));
  } else {
    try { list = JSON.parse(localStorage.getItem(LS) || "[]").filter(fresh); } catch { list = []; }
  }

  /** Keeps chats that were just taken out of `chats`. */
  function put(gone) {
    const now = Date.now();
    const ids = new Set(gone.map((c) => c.id));
    list = [...gone.filter((c) => c?.items?.length).map((c) => ({ id: c.id, deletedAt: now, chat: typeof slimChat === "function" ? slimChat(c, false) : c })), ...list.filter((x) => !ids.has(x.id))];
    write();
  }

  /** Puts a chat back in the chat list (under a new id if one like it came back since). */
  function restore(id) {
    const x = list.find((y) => y.id === id);
    if (!x || typeof chats === "undefined") return false;
    const c = { ...x.chat };
    if (chats.some((y) => y.id === c.id)) c.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    if (c.project && typeof projects !== "undefined" && !projects.some((p) => p.id === c.project)) delete c.project; // its project is gone
    chats.unshift(c);
    list = list.filter((y) => y !== x);
    write();
    saveChats();
    if (typeof renderList === "function") renderList();
    return c;
  }
  function forget(id) { list = list.filter((y) => y.id !== id); write(); }
  function empty() { list = []; write(); }

  function manage(out) {
    out.appendChild(el("h2", "section-title", "Recently deleted"));
    list = list.filter(fresh);
    if (!list.length) { out.appendChild(el("p", "empty-note", `Nothing here. Chats you delete wait here for ${DAYS} days, so you can put them back.`)); return; }
    out.appendChild(el("p", "hint-text", `Deleted chats stay here for ${DAYS} days, then they're gone for good. They aren't searched and no model reads them.`));
    const rows = el("div", "row-list");
    for (const x of list) {
      const r = el("div", "x-card trash-row");
      const left = Math.max(1, Math.ceil((x.deletedAt + DAYS * DAY - Date.now()) / DAY));
      const n = x.chat.items?.length || 0;
      const t = el("div");
      t.append(el("span", "ri-title", x.chat.title || "Chat"), el("span", "ri-sub", ` · ${n} message${n === 1 ? "" : "s"} · deleted ${new Date(x.deletedAt).toLocaleDateString()} · ${left} day${left === 1 ? "" : "s"} left`));
      const bar = el("div", "btn-row");
      const back = el("button", "btn-outline small", "Put back"); back.type = "button";
      back.onclick = () => {
        const c = restore(x.id);
        if (!c) return;
        setToast(`"${c.title || "Chat"}" is back in your chats.`, 4000);
        NHShell.redraw();
      };
      const gone = el("button", "btn-outline small danger", "Delete for good"); gone.type = "button";
      gone.onclick = () => { if (!confirm(`Delete "${x.chat.title || "this chat"}" for good? This can't be undone.`)) return; forget(x.id); NHShell.redraw(); };
      bar.append(back, gone);
      r.append(t, bar);
      rows.appendChild(r);
    }
    out.appendChild(rows);
    const all = el("button", "btn-outline small danger", "Empty Recently deleted"); all.type = "button";
    all.onclick = () => { if (!confirm(`Delete all ${list.length} chat${list.length === 1 ? "" : "s"} here for good? This can't be undone.`)) return; empty(); NHShell.redraw(); };
    const row = el("div", "btn-row"); row.appendChild(all);
    out.appendChild(row);
  }

  window.NHTrash = { put, restore, forget, empty, manage, DAYS, get list() { return list; } };
})();
