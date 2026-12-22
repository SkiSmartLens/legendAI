// 0.8: Recently deleted. A deleted chat isn't gone at once: it waits under Knowledge → Recently deleted for
// 30 days, where it can be put back or deleted for good. So does a deleted project (with which chats were in it). Kept on this computer: in the app's database
// (list "trash", db.rs). Not in the browser version, where it would take the chats' own room. Up to 1000
// entries; the oldest go first, and a delete that would push some out says so first (knowledge.js). A deleted
// chat is out of every list, search and answer (it isn't in `chats`).
(() => {
  "use strict";
  const DAYS = 30;
  const MAX = 1000;
  const LS = "nh-trash";
  const DAY = 86_400_000;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const store = window.NHStore;
  const file = !!store?.file;
  if (!file) return;
  let list = []; // newest first: { id, deletedAt, chat } or { id, deletedAt, project, chatIds }
  const thing = (x) => x.chat || x.project;
  const fresh = (x) => x && typeof x === "object" && thing(x) && typeof thing(x).id === "string" && Number.isFinite(x.deletedAt) && Date.now() - x.deletedAt < DAYS * DAY;

  // Written only once the saved list has been read: writing before would replace it with what this
  // session deleted so far. Until then (or while it can't be read) deletes wait here and are kept in memory.
  let read = false;
  let pending = false;
  function write() {
    list = list.filter(fresh).slice(0, MAX);
    if (!read) { pending = true; return; }
    store.save("trash", () => ({ list: list.slice(), each: (x) => x }));
  }
  let tries = 0;
  function loadSaved() {
    store.load("trash", LS).then((r) => {
      if (!r) throw new Error("not read");
      const have = new Set(list.map((x) => x.id)); // deleted before the database answered
      const got = (r.list || []).filter((x) => fresh(x) && !have.has(x.id));
      const before = (r.list || []).length;
      list = [...list, ...got].sort((a, b) => b.deletedAt - a.deletedAt).slice(0, MAX);
      read = true;
      if (got.length !== before || have.size || pending) write(); // drop what is past 30 days
      pending = false;
    }).catch((e) => {
      console.error("Recently deleted couldn't be read", e);
      if (++tries < 6) setTimeout(loadSaved, 30_000 * tries); // tried again; nothing is written meanwhile
    });
  }
  loadSaved();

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
  /** Keeps a project that was just deleted, and which chats were in it. */
  function putProject(p, chatIds) {
    const id = "p:" + p.id;
    list = [{ id, deletedAt: Date.now(), project: JSON.parse(JSON.stringify(p)), chatIds: [...chatIds] }, ...list.filter((x) => x.id !== id)];
    write();
  }
  /** Puts a project back, with its chats that are still in no project. */
  function restoreProject(id) {
    const x = list.find((y) => y.id === id && y.project);
    if (!x || typeof projects === "undefined") return false;
    const there = projects.find((y) => y.id === x.project.id); // back already (a backup brought it in)
    const p = there || { ...x.project };
    if (!there) projects.push(p);
    let n = 0;
    for (const c of chats) if (x.chatIds.includes(c.id) && !c.project) { c.project = p.id; n++; }
    list = list.filter((y) => y !== x);
    write();
    if (typeof saveProjects === "function") saveProjects();
    saveChats();
    if (typeof renderProjectList === "function") renderProjectList();
    if (typeof renderList === "function") renderList();
    if (typeof routeChanged === "function" && n && chats.some((c) => c === current && c.project === p.id)) routeChanged(); // its privacy counts again
    return { project: p, chats: n, already: !!there };
  }

  function forget(id) { list = list.filter((y) => y.id !== id); write(); }
  function empty() { list = []; write(); }

  function manage(out) {
    out.appendChild(el("h2", "section-title", "Recently deleted"));
    list = list.filter(fresh);
    if (!list.length) { out.appendChild(el("p", "empty-note", `Nothing here. Chats you delete wait here for ${DAYS} days, so you can put them back.`)); return; }
    out.appendChild(el("p", "hint-text", `Deleted chats and projects stay here for ${DAYS} days, then they're gone for good. They aren't searched and no model reads them.`));
    const rows = el("div", "row-list");
    for (const x of list) {
      const r = el("div", "x-card trash-row");
      const left = Math.max(1, Math.ceil((x.deletedAt + DAYS * DAY - Date.now()) / DAY));
      const t = el("div");
      const what = x.project ? `Project · ${x.chatIds.length} chat${x.chatIds.length === 1 ? "" : "s"} were in it` : `${x.chat.items?.length || 0} message${x.chat.items?.length === 1 ? "" : "s"}`;
      t.append(el("span", "ri-title", thing(x).title || thing(x).name || "Chat"), el("span", "ri-sub", ` · ${what} · deleted ${new Date(x.deletedAt).toLocaleDateString()} · ${left} day${left === 1 ? "" : "s"} left`));
      const bar = el("div", "btn-row");
      const back = el("button", "btn-outline small", "Put back"); back.type = "button";
      back.onclick = () => {
        if (x.project) {
          const r = restoreProject(x.id);
          if (!r) return;
          setToast(`"${r.project.name}" is back${r.chats ? `, with ${r.chats} chat${r.chats === 1 ? "" : "s"}` : ""}.`, 4000);
        } else {
          const c = restore(x.id);
          if (!c) return;
          setToast(`"${c.title || "Chat"}" is back in your chats.`, 4000);
        }
        NHShell.redraw();
      };
      const gone = el("button", "btn-outline small danger", "Delete for good"); gone.type = "button";
      gone.onclick = () => { if (!confirm(`Delete "${thing(x).title || thing(x).name || "this chat"}" for good? This can't be undone.`)) return; forget(x.id); NHShell.redraw(); };
      bar.append(back, gone);
      r.append(t, bar);
      rows.appendChild(r);
    }
    out.appendChild(rows);
    const all = el("button", "btn-outline small danger", "Empty Recently deleted"); all.type = "button";
    all.onclick = () => { if (!confirm(`Delete all ${list.length} here for good? This can't be undone.`)) return; empty(); NHShell.redraw(); };
    const row = el("div", "btn-row"); row.appendChild(all);
    out.appendChild(row);
  }

  window.NHTrash = { put, restore, putProject, restoreProject, forget, empty, manage, DAYS, MAX, get list() { return list; } };
})();
