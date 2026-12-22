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
      // The full stop of "Dr.", "Ch.", an initial or a decimal doesn't end a sentence: it stands in as "\u2024"
      // (same length) while splitting.
      const masked = body.replace(/\b(Mr|Mrs|Ms|Dr|St|Jr|Sr|Prof|Ch|ch|Vol|vol|No|pp|p|vs|etc|e\.g|i\.e|[A-Z])\./g, (m) => m.slice(0, -1) + "\u2024").replace(/(\d)\.(\d)/g, "$1\u2024$2");
      const sents = (masked.match(/[^.!?]+(?:[.!?]+["'”’)\]]*|$)/g) || []).filter((s) => /[\p{L}\p{N}]/u.test(s));
      const clean = (s) => (s || masked).replace(/\u2024/g, ".").replace(/\s+/g, " ").trim();
      const lastAt = sents.length ? masked.lastIndexOf(sents[sents.length - 1]) : 0;
      const lead = sents.length ? sents[sents.length - 1].length - sents[sents.length - 1].trimStart().length : 0;
      out.push({ kind: "para", start, words, sentences: sents.length, first: clean(sents[0]), last: clean(sents[sents.length - 1]), lastStart: start + Math.max(0, lastAt) + lead, body });
    }
    return out;
  }

  // Words that carry the idea (not "the", "however", "this"), cut to a rough stem so argue/argues/argued,
  // society/societies and war/wars match.
  const stem = (w) => w.replace(/^['’-]+|['’-]+$/g, "").replace(/['’]s$/, "").replace(/ies$/, "y").replace(/(s|x|z|ch|sh)es$/, "$1").replace(/([^s])s$/, "$1")
    .replace(/(.{3})(ing|ed)$/, "$1").replace(/([^i])ly$/, "$1").replace(/(.{3})e$/, "$1").slice(0, 7);
  const STOP = new Set(("the and for are was has had not you his her its our who how why can did one two all any may own too out see use get way yet nor " +
    "about above after again also although among another because been before being below between both but could does doing during each either even every first from further " +
    "have having here however into itself just many might more most much must never next once only other ought over same should since some such than that their them then " +
    "there these they this those though through thus under until upon very were what when where whether which while whom whose will with within without would your " +
    "essay paper paragraph show example finally conclusion argue author reader text book novel story writer use make").split(" ").map(stem));
  const keys = (s) => new Set((s.toLowerCase().match(/\p{L}[\p{L}'’-]{2,}/gu) || []).map(stem).filter((w) => w.length >= 3 && !STOP.has(w)));
  /** For an essay (an introduction, body paragraphs, a conclusion), from parts(): its thesis (the introduction's
   *  last sentence), the body paragraphs whose topic sentence shares no idea word with it, and whether the
   *  conclusion comes back to it. A heading block (name, class, date), a title and a Works Cited list are left
   *  out; writing in sections (two or more headings) isn't checked. */
  function thesisLinks(list) {
    if (list.filter((p) => p.kind === "heading").length >= 2) return null;
    let paras = list.filter((p) => p.kind === "para");
    const cite = paras.findIndex((p) => /^(works cited|works consulted|references|bibliography|sources|citations|notes)\b/i.test(p.body));
    if (cite >= 0) paras = paras.slice(0, cite);
    const shortLines = (p) => p.body.includes("\n") && p.body.split("\n").every((l) => l.trim().split(/\s+/).length <= 8);
    while (paras.length && (!/[.!?]/.test(paras[0].body) || shortLines(paras[0]) || paras[0].sentences < 2)) paras = paras.slice(1);
    if (paras.length < 4) return null;
    const thesis = paras[0].last, tk = keys(thesis);
    if (tk.size < 2 || thesis.split(/\s+/).length < 6) return null;
    const share = (s) => [...keys(s)].some((w) => tk.has(w));
    const off = new Set();
    for (const p of paras.slice(1, -1)) if (!share(p.first)) off.add(p);
    const end = paras[paras.length - 1];
    return { thesis, at: paras[0].lastStart, off, end, endOff: !share(end.body) };
  }

  function open() {
    const list = parts(text.value);
    const paras = list.filter((p) => p.kind === "para");
    if (!paras.length) { if (typeof canvasNote === "function") canvasNote("There are no paragraphs to outline yet."); return; }
    let n = 0;
    const links = thesisLinks(list);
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
    // The thesis comes first: the paragraphs below are checked against it.
    if (links) {
      const t = links.thesis.length > 90 ? links.thesis.slice(0, 89).replace(/\s+\S*$/, "") + "…" : links.thesis;
      shown.unshift({ name: `Thesis: ${t}`, sub: "The introduction's last sentence. Each body paragraph's first sentence is checked against it.", run: () => go({ start: links.at }) });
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
