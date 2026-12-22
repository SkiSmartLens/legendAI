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
      out.push({ kind: "para", start, words, sentences: sents.length, first: (sents[0] || body).replace(/\s+/g, " ").trim(), last: (sents[sents.length - 1] || body).replace(/\s+/g, " ").trim(), body });
    }
    return out;
  }

  // Words that carry the idea (not "the", "however", "this"), cut to a rough stem so argue/argues/argued match.
  const STOP = new Set("about above after again also although among another because been before being below between both but could does doing during each either even every first from further have having here however into itself just many might more most much must never next once only other ought over same should since some such than that their them then there these they this those though through thus under until upon very were what when where whether which while whom whose will with within without would your essay paper paragraph shows show also example finally conclusion".split(" "));
  const keys = (s) => new Set((s.toLowerCase().match(/[a-z][a-z'’-]{3,}/g) || []).filter((w) => !STOP.has(w)).map((w) => w.replace(/['’]s$/, "").replace(/(ing|ed|ly)$/, "").replace(/(s|x|z|ch|sh)es$/, "$1").replace(/([^s])s$/, "$1").replace(/e$/, "").slice(0, 7)));
  /** For an essay (an introduction, body paragraphs, a conclusion): its thesis (the introduction's last
   *  sentence), and the paragraphs whose topic sentence shares no idea word with it. */
  function thesisLinks(paras) {
    if (paras.length < 4) return null;
    const thesis = paras[0].last, tk = keys(thesis);
    if (tk.size < 2 || thesis.split(/\s+/).length < 6) return null;
    const share = (s) => [...keys(s)].some((w) => tk.has(w));
    const off = new Set();
    for (const p of paras.slice(1, -1)) if (!share(p.first)) off.add(p);
    const end = paras[paras.length - 1];
    const endOff = !share(end.body);
    return { thesis, off, end, endOff };
  }

  function open() {
    const list = parts(text.value);
    const paras = list.filter((p) => p.kind === "para");
    if (!paras.length) { if (typeof canvasNote === "function") canvasNote("There are no paragraphs to outline yet."); return; }
    let n = 0;
    const links = thesisLinks(paras);
    const items = list.map((p) => {
      if (p.kind === "heading") return { name: `${"  ".repeat(Math.max(0, p.level - 1))}${p.first}`, sub: "Heading", run: () => go(p) };
      n++;
      const notes = [];
      if (p.words > 220) notes.push("long: maybe two paragraphs");
      else if (p.sentences === 1 && p.words > 0 && paras.length > 1) notes.push("one sentence");
      if (links?.off.has(p)) notes.push("its first sentence doesn't share an idea word with the thesis");
      if (links && p === links.end && links.endOff) notes.push("doesn't come back to the thesis");
      const first = p.first.length > 90 ? p.first.slice(0, 89).replace(/\s+\S*$/, "") + "…" : p.first;
      return { name: `${n}. ${first}`, sub: `${p.words} words${notes.length ? " · " + notes.join(", ") : ""}`, run: () => go(p) };
    });
    const shown = items.slice(0, links ? 59 : 60);
    if (links) {
      const t = links.thesis.length > 90 ? links.thesis.slice(0, 89).replace(/\s+\S*$/, "") + "…" : links.thesis;
      shown.push({ name: `Thesis: ${t}`, sub: "The introduction's last sentence. Each body paragraph's first sentence is checked against it.", run: () => go(paras[0]) });
    }
    const total = paras.reduce((t, p) => t + p.words, 0);
    NHShell.popMenu(btn, shown, `Outline: ${paras.length} paragraph${paras.length > 1 ? "s" : ""}, ${total} words`);
  }
  function go(p) {
    text.focus();
    text.setSelectionRange(p.start, p.start);
    const line = text.value.slice(0, p.start).split("\n").length;
    const lines = text.value.split("\n").length || 1;
    text.scrollTop = Math.max(0, (text.scrollHeight * (line - 1)) / lines - 20);
  }

  btn.onclick = open;
  window.NHOutline = { parts, open, thesisLinks };
})();
