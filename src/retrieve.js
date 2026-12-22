// New Horizon 0.8: the parts of a project's reference files that matter for a question.
// A project's files go with every chat in it. When they are longer than the model can read alongside the
// chat, they are cut into pieces of about 1,200 characters and ranked against the question with BM25 (the
// classic keyword ranking, the same one Ask a folder uses in src-tauri/src/folders.rs), and the best pieces
// that fit are sent, in the files' own order. Short files still go whole.
(() => {
  const STOP = new Set("the and for are but not you all any can had her was one our out has him his how its may new now see two who did get let put say she too use that with have this will your from they them then than what when where which while about into over also just more most some such only other were been being would could should there their these those does done here very each much many like make made".split(" "));
  const PIECE = 1200;
  const cache = new Map(); // file text → pieces (the same files are ranked again with every question)

  const SHORT = new Set("is to of my in on at it be by or as an we me do if so up us am he".split(" "));
  /** A word without its plural ending, so "warranties" finds "warranty" and "files" finds "file". */
  const base = (w) => (w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is") ? w.slice(0, -1) : w);
  const words = (t) => (String(t || "").toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !STOP.has(w) && !SHORT.has(w)).map(base);

  /** Cut text into pieces of about PIECE characters, at paragraph or line ends where it can. */
  function cut(text) {
    if (cache.has(text)) return cache.get(text);
    const out = [];
    let i = 0;
    while (i < text.length) {
      let end = Math.min(text.length, i + PIECE);
      if (end < text.length) {
        const para = text.lastIndexOf("\n\n", end);
        const line = text.lastIndexOf("\n", end);
        const dot = text.lastIndexOf(". ", end);
        const at = [para, line, dot].find((x) => x > i + PIECE * 0.5);
        if (at != null && at > i) end = at + 1;
      }
      out.push({ start: i, text: text.slice(i, end) });
      i = end;
    }
    if (cache.size > 200) cache.clear();
    cache.set(text, out);
    return out;
  }

  /**
   * The parts of `files` ([{name, text}]) for `query`, up to `max` characters, as text for the system
   * message. Returns { text, whole } (whole: everything fit, nothing was left out).
   */
  function pick(files, query, max) {
    const all = files.reduce((t, f) => t + f.text.length + f.name.length + 12, 0);
    if (all <= max) return { text: files.map((f) => `File "${f.name}":\n${f.text}`).join("\n\n"), whole: true };
    const { chosen, total } = rank(files, query, max);
    const parts = [];
    let last = null;
    for (const p of chosen) {
      const head = last && last.fi === p.fi && last.pi === p.pi - 1 ? "" : `File "${p.name}", part from character ${p.start.toLocaleString("en-US")}:\n`;
      parts.push(head ? `${head}${p.text}` : p.text);
      last = p;
    }
    return { text: parts.join("\n\n"), whole: false, shown: chosen.length, total };
  }

  /**
   * The pieces of `docs` ([{name, text}]) that best match `query`, up to `max` characters with their headings,
   * in the docs' own order: [{fi (which doc), pi (which piece), name, start, text, score}]. Pieces that share
   * no word with the query are left out when `matching` is set.
   */
  function rank(files, query, max, matching = false) {
    const pieces = [];
    // `key`: the words of the name that count (a title), when the name also holds labels every file shares.
    files.forEach((f, fi) => cut(f.text).forEach((p, pi) => pieces.push({ fi, pi, name: f.name, ...p, w: words(`${f.key ?? f.name} ${p.text}`) })));
    const q = [...new Set(words(query))];
    // BM25 over the pieces.
    const N = pieces.length;
    const avg = pieces.reduce((t, p) => t + p.w.length, 0) / Math.max(1, N);
    const df = new Map();
    for (const p of pieces) for (const w of new Set(p.w)) df.set(w, (df.get(w) || 0) + 1);
    for (const p of pieces) {
      const tf = new Map();
      for (const w of p.w) tf.set(w, (tf.get(w) || 0) + 1);
      let s = 0;
      for (const w of q) {
        const f = tf.get(w);
        if (!f) continue;
        const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5));
        s += idf * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (p.w.length / (avg || 1)))));
      }
      p.score = s;
    }
    // The best pieces that fit; each file's first piece gets a small bonus (titles, headings, who it's from).
    const ranked = [...pieces].sort((a, b) => (b.score + (b.pi === 0 ? 0.3 : 0)) - (a.score + (a.pi === 0 ? 0.3 : 0)));
    // Each piece costs its text, its heading (when it doesn't follow on from the piece before) and the gap.
    const cost = (p) => p.text.length + 2 + `File "${p.name}", part from character ${p.start.toLocaleString("en-US")}:\n`.length;
    const chosen = [];
    let used = 0;
    for (const p of ranked) {
      if (matching && !(p.score > 0)) continue; // the first-piece bonus can sort a non-matching piece ahead
      if (used + cost(p) > max) continue;
      chosen.push(p);
      used += cost(p);
      if (used > max * 0.97) break;
    }
    chosen.sort((a, b) => a.fi - b.fi || a.pi - b.pi);
    return { chosen, total: N };
  }

  window.NHRetrieve = { pick, rank, words };
})();
