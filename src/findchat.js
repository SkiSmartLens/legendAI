// New Horizon 0.8: find in this chat (Ctrl/⌘ F). The app's window has no find bar of its own, so this
// one finds words in the open chat's messages: Enter or ↓ goes to the next one, Shift Enter or ↑ to the one
// before, Esc closes. Matches are marked where the browser engine can (CSS Custom Highlights), and the
// message that holds the current one is outlined and scrolled to. Loaded after main.js.
(() => {
  "use strict";
  const box = document.getElementById("messages");
  if (!box) return;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const canMark = typeof CSS !== "undefined" && CSS.highlights && typeof Highlight === "function";
  let bar = null, input = null, count = null, hits = [], at = -1;

  function build() {
    bar = el("div", "find-bar");
    bar.setAttribute("role", "search");
    bar.hidden = true;
    input = el("input");
    input.type = "search";
    input.placeholder = "Find in this chat";
    input.setAttribute("aria-label", "Find in this chat");
    count = el("span", "find-count");
    count.setAttribute("aria-live", "polite");
    const prev = el("button", "icon-btn", "↑"); prev.type = "button"; prev.setAttribute("aria-label", "Previous match");
    const next = el("button", "icon-btn", "↓"); next.type = "button"; next.setAttribute("aria-label", "Next match");
    const x = el("button", "icon-btn", "×"); x.type = "button"; x.setAttribute("aria-label", "Close find");
    prev.onclick = () => move(-1);
    next.onclick = () => move(1);
    x.onclick = close;
    input.addEventListener("input", () => search(true));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 1); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    });
    bar.append(input, count, prev, next, x);
    box.before(bar);
  }

  /** Every place the words are found, in reading order: [{node, start, end, row}]. */
  function collect(q) {
    const out = [];
    if (!q) return out;
    const needle = q.toLowerCase();
    for (const bubble of box.querySelectorAll(".msg .bubble")) {
      const row = bubble.closest(".msg");
      const walk = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const t = n.data.toLowerCase();
        for (let i = t.indexOf(needle); i >= 0 && out.length < 2000; i = t.indexOf(needle, i + needle.length)) out.push({ node: n, start: i, end: i + needle.length, row });
      }
    }
    return out;
  }

  function search(fromTop) {
    hits = collect(input.value.trim());
    at = hits.length ? (fromTop || at < 0 ? 0 : Math.min(at, hits.length - 1)) : -1;
    show();
  }

  function move(d) {
    if (!hits.length) return;
    at = (at + d + hits.length) % hits.length;
    show();
  }

  function show() {
    box.querySelectorAll(".msg.find-current").forEach((r) => r.classList.remove("find-current"));
    if (canMark) { CSS.highlights.delete("nh-find"); CSS.highlights.delete("nh-find-now"); }
    const q = input.value.trim();
    count.textContent = !q ? "" : hits.length ? `${at + 1} of ${hits.length}` : "Not found";
    if (!hits.length) return;
    if (canMark) {
      const range = (h) => { const r = new Range(); r.setStart(h.node, h.start); r.setEnd(h.node, h.end); return r; };
      CSS.highlights.set("nh-find", new Highlight(...hits.map(range)));
      CSS.highlights.set("nh-find-now", new Highlight(range(hits[at])));
    }
    const row = hits[at].row;
    row?.classList.add("find-current");
    // Scroll to the match itself where we can, else to its message.
    const r = document.createRange();
    try { r.setStart(hits[at].node, hits[at].start); r.setEnd(hits[at].node, hits[at].end); } catch { /* the chat changed */ }
    const rect = r.getBoundingClientRect?.();
    if (rect && rect.height && box.getBoundingClientRect) {
      const b = box.getBoundingClientRect();
      if (rect.top < b.top + 40 || rect.bottom > b.bottom - 40) box.scrollTop += rect.top - b.top - b.height / 3;
    } else row?.scrollIntoView?.({ block: "center" });
  }

  function open() {
    if (window.NHShell && NHShell.shown !== "chat") NHShell.go("chat");
    if (!bar) build();
    bar.hidden = false;
    const sel = String(window.getSelection?.() || "").trim();
    if (sel && sel.length < 80 && !sel.includes("\n")) input.value = sel;
    input.focus();
    input.select();
    search(true);
  }
  function close() {
    if (!bar || bar.hidden) return;
    bar.hidden = true;
    hits = [];
    box.querySelectorAll(".msg.find-current").forEach((r) => r.classList.remove("find-current"));
    if (canMark) { CSS.highlights.delete("nh-find"); CSS.highlights.delete("nh-find-now"); }
    document.getElementById("prompt")?.focus();
  }

  document.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "f") return;
    if (document.querySelector(".overlay:not([hidden])")) return;
    // Other pages keep the browser's own find (it isn't taken away from a page being edited).
    if (window.NHShell && NHShell.shown !== "chat") return;
    e.preventDefault();
    open();
  });
  // A new chat or new words: look again (the matches point into the old messages).
  document.addEventListener("nh:rendered", () => { if (bar && !bar.hidden) search(false); });

  window.NHFind = { open, close, get count() { return hits.length; }, get at() { return at; }, get active() { return !!bar && !bar.hidden && at >= 0; } };
})();
