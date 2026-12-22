"use strict";
// 0.8: Outline (canvas): the writing's shape at a glance, worked out here without a model. Each heading and
// each paragraph's first sentence (its topic sentence), with its length; very long and one-sentence
// paragraphs are pointed out. Picking one puts the cursor at its start in the canvas.
(() => {
  const text = document.getElementById("canvas-text");
  const btn = document.getElementById("canvas-outline");
  if (!text || !btn) return;

  /** The writing's parts: [{kind: "heading"|"para", start, words, sentences, first, level}]. */
  function parts(t) {
    const out = [];
    const re = /[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g; // a paragraph: lines up to a blank line
    let m;
    while ((m = re.exec(t))) {
      const block = m[0];
      const start = m.index + (block.length - block.trimStart().length);
      const body = block.trim();
      if (!body) continue;
      const h = body.match(/^(#{1,6})\s+(.+)$/);
      if (h && !body.includes("\n")) { out.push({ kind: "heading", start, level: h[1].length, first: h[2].trim(), words: 0, sentences: 0 }); continue; }
      // A short line on its own with no full stop, before a paragraph, reads as a title too.
      if (!body.includes("\n") && body.length < 70 && !/[.!?:;,]$/.test(body) && body.split(/\s+/).length <= 10 && out.length === 0) {
        out.push({ kind: "heading", start, level: 1, first: body, words: 0, sentences: 0 });
        continue;
      }
      const words = (body.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
      // Sentences: up to . ! or ? and any closing quote (no lookbehind: older Mac web views don't have it).
      const sents = (body.match(/[^.!?]+(?:[.!?]+["'”’)\]]*|$)/g) || []).filter((s) => /[\p{L}\p{N}]/u.test(s));
      out.push({ kind: "para", start, words, sentences: sents.length, first: (sents[0] || body).replace(/\s+/g, " ").trim() });
    }
    return out;
  }

  function open() {
    const list = parts(text.value);
    const paras = list.filter((p) => p.kind === "para");
    if (!paras.length) { if (typeof canvasNote === "function") canvasNote("There are no paragraphs to outline yet."); return; }
    let n = 0;
    const items = list.map((p) => {
      if (p.kind === "heading") return { name: `${"  ".repeat(Math.max(0, p.level - 1))}${p.first}`, sub: "Heading", run: () => go(p) };
      n++;
      const notes = [];
      if (p.words > 220) notes.push("long: maybe two paragraphs");
      else if (p.sentences === 1 && p.words > 0 && paras.length > 1) notes.push("one sentence");
      const first = p.first.length > 90 ? p.first.slice(0, 89).replace(/\s+\S*$/, "") + "…" : p.first;
      return { name: `${n}. ${first}`, sub: `${p.words} words${notes.length ? " · " + notes.join(", ") : ""}`, run: () => go(p) };
    });
    const total = paras.reduce((t, p) => t + p.words, 0);
    NHShell.popMenu(btn, items.slice(0, 60), `Outline: ${paras.length} paragraph${paras.length > 1 ? "s" : ""}, ${total} words`);
  }
  function go(p) {
    text.focus();
    text.setSelectionRange(p.start, p.start);
    const line = text.value.slice(0, p.start).split("\n").length;
    const lines = text.value.split("\n").length || 1;
    text.scrollTop = Math.max(0, (text.scrollHeight * (line - 1)) / lines - 20);
  }

  btn.onclick = open;
  window.NHOutline = { parts, open };
})();
