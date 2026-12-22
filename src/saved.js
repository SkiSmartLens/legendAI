// 0.8: saved answers. "Save to Knowledge" in an answer's More menu keeps the whole answer (with the question it
// answered and its chat) under Knowledge → Saved, where it can be read, opened in its chat, or removed. Saved
// answers are searched by Knowledge and can answer Ask (knowledge.js). Kept on this computer in localStorage
// ("nh-saved", newest first, up to 300); an answer from a private chat is marked so a cloud model never reads it.
(() => {
  "use strict";
  const KEY = "nh-saved";
  const MAX = 300;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  let list = [];
  try { const v = JSON.parse(localStorage.getItem(KEY) || "[]"); list = Array.isArray(v) ? v.filter((x) => x && typeof x.text === "string") : []; } catch { list = []; }
  const store = () => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { if (typeof setToast === "function") setToast("There's no room left to save answers. Remove some under Knowledge → Saved.", 6000); } };

  function add(entry) {
    const text = String(entry.text || "").trim();
    if (!text) return false;
    if (list.some((x) => x.text === text && x.chat === entry.chat)) return false; // already saved
    list.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text: text.slice(0, 40000), question: String(entry.question || "").slice(0, 500), title: String(entry.title || "Saved answer").slice(0, 120), chat: entry.chat || undefined, project: entry.project || undefined, private: entry.private || undefined, ts: Date.now() });
    if (list.length > MAX) list.length = MAX;
    store();
    return true;
  }
  function remove(id) { list = list.filter((x) => x.id !== id); store(); }

  /** For an answer's More menu. */
  function answerItems(bubble) {
    const c = typeof current === "object" ? current : null;
    if (!c) return [];
    return [{
      name: "Save to Knowledge",
      sub: "Keep the whole answer under Knowledge → Saved",
      run: () => {
        if (bubble.closest(".msg")?.classList.contains("live") || bubble.classList.contains("error")) { setToast("Save a finished answer: this one is still being written, or it failed.", 5000); return; }
        const text = (bubble.dataset.raw || bubble.textContent || "").trim();
        // The question it answered: the user message before this answer's row.
        let q = "";
        const rows = [...document.querySelectorAll("#messages .msg")];
        const at = rows.indexOf(bubble.closest(".msg"));
        for (let i = at - 1; i >= 0 && !q; i--) if (rows[i].classList.contains("user")) q = (rows[i].querySelector(".bubble")?.textContent || "").trim();
        const ok = add({ text, question: q, title: c.title, chat: c.id, project: c.project, private: c.private });
        setToast(ok ? "Saved. Find it under Knowledge → Saved." : "That answer is saved already.", 5000);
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
      rm.onclick = () => { remove(x.id); NHShell.redraw(); };
      bar.append(cp, rm);
      d.appendChild(bar);
      rows.appendChild(d);
    }
    out.appendChild(rows);
  }

  window.NHSaved = { add, remove, answerItems, manage, get list() { return list; } };
})();
