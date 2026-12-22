// 0.8: saved answers. "Save to Knowledge" in an answer's More menu keeps the whole answer (with the question it
// answered and its chat) under Knowledge → Saved, where it can be read, opened in its chat, or removed. Saved
// answers are searched by Knowledge and can answer Ask (knowledge.js). Kept on this computer: in the app's
// database (kv "saved"), in the browser version in localStorage ("nh-saved", up to about 1.5 MB). Newest first,
// up to 300. Whether a cloud model may read one is decided from its chat as it is now (knowledge.js).
(() => {
  "use strict";
  const KEY = "nh-saved";
  const MAX = 300;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const LOCAL_MAX = 1_500_000; // characters, in the browser version (localStorage also keeps its chats)
  const clean = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x.text === "string" && typeof x.id === "string") : []);
  let list = [];
  const kv = window.NHStore?.kv;
  // The saved list, read once (a backup waits for it). Nothing is written to the database until it was
  // read: a write before then would replace the saved answers with this session's.
  let readOk = !kv;
  let ready = Promise.resolve();
  if (!kv) { try { list = clean(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch { list = []; } }
  else {
    ready = kv.adopt("saved", KEY).then((v) => {
      const have = new Set(list.map((x) => x.id)); // saved before the database answered
      list = [...list, ...clean(v).filter((x) => !have.has(x.id))].slice(0, MAX);
      readOk = true;
    }).catch((e) => console.error("Saved answers couldn't be read", e));
  }
  /** Writes the list; false when it couldn't be kept. */
  async function store() {
    if (kv) {
      await ready;
      if (!readOk) return false; // the saved list couldn't be read: not written over
      try { await kv.set("saved", list.slice(0, MAX)); return true; } catch { return false; }
    }
    const text = JSON.stringify(list.slice(0, MAX));
    if (text.length > LOCAL_MAX) return false; // full: older saved answers are not removed to make room
    try { localStorage.setItem(KEY, text); return true; } catch { return false; }
  }

  /** "saved", "already" (it's there) or "failed" (no room). `keep`: the entry's own id and date (a restore). */
  async function add(entry, keep = false) {
    const text = String(entry.text || "").trim().slice(0, 40000);
    if (!text) return "failed";
    await ready;
    if (!readOk) return "unread";
    if (list.some((x) => x.text === text && x.chat === entry.chat)) return "already";
    const id = keep && typeof entry.id === "string" && !list.some((x) => x.id === entry.id) ? entry.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const ts = keep && Number.isFinite(entry.ts) && entry.ts > 0 ? entry.ts : Date.now();
    const item = { id, text, question: String(entry.question || "").slice(0, 500), title: String(entry.title || "Saved answer").slice(0, 120), chat: entry.chat || undefined, project: entry.project || undefined, private: entry.private || undefined, ts };
    list.unshift(item);
    if (keep) list.sort((a, b) => b.ts - a.ts);
    const before = list.length > MAX ? list.slice(MAX) : [];
    if (list.length > MAX) list.length = MAX;
    // A restored old answer past the most kept didn't make it in: say so rather than "saved".
    if (!list.includes(item)) { list.push(...before.filter((x) => x !== item)); list.length = Math.min(list.length, MAX); return "failed"; }
    if (await store()) return "saved";
    list = list.filter((x) => x !== item);
    return "failed";
  }
  async function remove(id) { list = list.filter((x) => x.id !== id); await store(); }

  /** For an answer's More menu. */
  function answerItems(bubble) {
    const c = typeof current === "object" ? current : null;
    if (!c) return [];
    return [{
      name: "Save to Knowledge",
      sub: "Keep the whole answer under Knowledge → Saved",
      run: async () => {
        if (bubble.closest(".msg")?.classList.contains("live") || bubble.classList.contains("error")) { setToast("Save a finished answer: this one is still being written, or it failed.", 5000); return; }
        const text = (bubble.dataset.raw || bubble.textContent || "").trim();
        // The question it answered: the user message before this answer's row.
        let q = "";
        const rows = [...document.querySelectorAll("#messages .msg")];
        const at = rows.indexOf(bubble.closest(".msg"));
        for (let i = at - 1; i >= 0 && !q; i--) if (rows[i].classList.contains("user")) q = (rows[i].querySelector(".bubble")?.textContent || "").trim();
        const got = await add({ text, question: q, title: c.title, chat: c.id, project: c.project, private: c.private });
        setToast(got === "saved" ? "Saved. Find it under Knowledge → Saved." : got === "already" ? "That answer is saved already." : got === "unread" ? "Your saved answers couldn't be read, so this one wasn't saved. Restart New Horizon and try again." : "There's no room left to save answers. Remove some under Knowledge → Saved.", 6000);
      },
    }];
  }

  /** Knowledge → Saved. */
  function manage(out) {
    out.appendChild(el("h2", "section-title", "Saved answers"));
    if (!list.length) { out.appendChild(el("p", "empty-note", "Nothing saved yet. Under any answer, pick More, then Save to Knowledge.")); return; }
    const rows = el("div", "row-list");
    for (const x of list) {
      const d = el("details", "x-card saved-answer");
      const s = el("summary");
      s.append(el("span", "ri-title", x.question ? x.question.slice(0, 120) : x.title), el("span", "ri-sub", ` · ${x.title} · ${new Date(x.ts).toLocaleDateString()}`));
      d.appendChild(s);
      const body = el("div", "md");
      if (typeof setAnswer === "function") setAnswer(body, x.text); else body.textContent = x.text;
      d.appendChild(body);
      const bar = el("div", "btn-row");
      if (x.chat && typeof chats !== "undefined" && chats.some((c) => c.id === x.chat)) {
        const o = el("button", "btn-outline small", "Open its chat"); o.type = "button";
        o.onclick = () => { NHShell.go("chat"); openChat(x.chat); };
        bar.appendChild(o);
      }
      const cp = el("button", "btn-outline small", "Copy"); cp.type = "button";
      cp.onclick = async () => setToast((await copyText(x.text)) ? "Copied." : "Couldn't copy.");
      const rm = el("button", "btn-outline small", "Remove"); rm.type = "button";
      rm.onclick = async () => { await remove(x.id); NHShell.redraw(); };
      bar.append(cp, rm);
      d.appendChild(bar);
      rows.appendChild(d);
    }
    out.appendChild(rows);
    // 0.8: every saved answer in one Word document (docx.js), in the app
    if (window.NHDocx && window.__TAURI__?.core?.invoke && !window.NH_WEB) {
      const all = el("button", "btn-outline small", "Save all as a Word document"); all.type = "button";
      all.onclick = () => {
        const d = NHDocx.doc("Saved answers").heading("Saved answers", 0);
        for (const x of list) d.heading(x.question ? x.question.slice(0, 200) : x.title, 2).note(`${x.title} · ${new Date(x.ts).toLocaleDateString()}`).markdown(x.text);
        NHDocx.save("Saved answers.docx", d);
      };
      const row = el("div", "btn-row"); row.appendChild(all);
      out.appendChild(row);
    }
  }

  window.NHSaved = { add, remove, answerItems, manage, ready, get list() { return list; }, get readOk() { return readOk; } };
})();
