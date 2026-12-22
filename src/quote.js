// 0.8: "Ask about this". Select words in an answer and a small button appears beside them; it puts the words in
// the message box as a quote, ready for your question about them. Loaded after main.js.
(() => {
  "use strict";
  const box = document.getElementById("messages");
  const promptBox = document.getElementById("prompt");
  if (!box || !promptBox) return;
  let btn = null;
  let picked = "";

  function hide() { if (btn) btn.hidden = true; picked = ""; }
  function show() {
    const sel = window.getSelection?.();
    const text = String(sel || "").trim();
    if (!onChat()) { hide(); return; }
    if (!sel || sel.rangeCount === 0 || text.length < 3 || text.length > 4000) { hide(); return; }
    const range = sel.getRangeAt(0);
    const node = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    // Only inside one answer (not across messages, not in the message box or a code tool).
    const bubble = node?.closest?.(".msg.ai .bubble");
    if (!bubble || !box.contains(bubble)) { hide(); return; }
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quote-btn";
      btn.textContent = "Ask about this";
      btn.hidden = true;
      // mousedown, so the selection is still there when it's read.
      btn.addEventListener("mousedown", (e) => { e.preventDefault(); use(); });
      btn.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); use(); } });
      document.body.appendChild(btn);
    }
    picked = text;
    const r = range.getBoundingClientRect?.();
    const top = r && (r.top || r.bottom) ? r.bottom + window.scrollY + 6 : 0;
    const left = r && (r.left || r.right) ? Math.min(window.innerWidth - 140, Math.max(8, r.left + window.scrollX)) : 0;
    btn.style.top = `${top}px`;
    btn.style.left = `${left}px`;
    btn.hidden = false;
  }

  const onChat = () => !window.NHShell || NHShell.shown === "chat";
  function use() {
    if (!picked || !onChat()) { hide(); return; }
    const quote = picked.split("\n").map((l) => `> ${l}`).join("\n");
    const had = promptBox.value.trim();
    // A /command stays at the start (prompts.js reads it there); the quote goes after it.
    promptBox.value = had.startsWith("/") ? `${had}\n\n${quote}\n\n` : `${quote}\n\n${had}`;
    promptBox.dispatchEvent(new Event("input", { bubbles: true }));
    promptBox.focus();
    promptBox.setSelectionRange(promptBox.value.length, promptBox.value.length);
    window.getSelection?.()?.removeAllRanges?.();
    hide();
  }

  box.addEventListener("mouseup", () => setTimeout(show, 0));
  box.addEventListener("keyup", (e) => { if (e.shiftKey) setTimeout(show, 0); });
  box.addEventListener("scroll", hide, { passive: true });
  document.addEventListener("mousedown", (e) => { if (btn && e.target !== btn) setTimeout(() => { if (!String(window.getSelection?.() || "").trim()) hide(); }, 0); });
  document.addEventListener("nh:rendered", hide);
  // Another section (Ctrl 1-6, Go anywhere): the button doesn't stay over that page.
  document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && /^([1-6]|k)$/i.test(e.key)) hide(); }); // not Ctrl+C
  window.NHRoute?.onChange?.(() => { if (!onChat()) hide(); });

  window.NHQuote = { show, use, hide, get text() { return picked; } };
})();
