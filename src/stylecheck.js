"use strict";
// 0.8: Style (canvas): an offline look at English writing, worked out here without a model. It points out
// wordy phrases (with the shorter way), filler words, maybe-passive verbs, very long sentences, a word used
// again close by, and sentences in a row that start the same way. Picking one selects it in the canvas, so it
// can be changed by hand or with Change. No lookbehind (older Mac web views don't have it).
(() => {
  const text = document.getElementById("canvas-text");
  const btn = document.getElementById("canvas-style");
  if (!text || !btn) return;

  // [phrase, shorter] : matched as whole words, any case.
  const WORDY = [
    ["in order to", "to"], ["due to the fact that", "because"], ["owing to the fact that", "because"],
    ["in spite of the fact that", "although"], ["despite the fact that", "although"], ["at this point in time", "now"],
    ["at the present time", "now"], ["in today's society", "today"], ["in this day and age", "today"],
    ["for the purpose of", "to, or for"], ["has the ability to", "can"], ["have the ability to", "can"],
    ["is able to", "can"], ["are able to", "can"], ["in the event that", "if"], ["prior to", "before"],
    ["subsequent to", "after"], ["with regard to", "about"], ["with regards to", "about"], ["in regard to", "about"],
    ["in relation to", "about"], ["each and every", "each"], ["first and foremost", "first"],
    ["it is important to note that", "(cut it)"], ["it should be noted that", "(cut it)"], ["needless to say", "(cut it)"],
    ["the reason why is because", "because"], ["the reason is because", "the reason is that"],
    ["a large number of", "many"], ["a majority of", "most"], ["the majority of", "most"], ["a lot of", "many, or much"],
    ["in close proximity to", "near"], ["on a daily basis", "daily"], ["until such time as", "until"],
    ["whether or not", "whether"], ["in the process of", "(cut it)"], ["as a matter of fact", "in fact"],
    ["at all times", "always"], ["in my opinion", "(cut it: it's your essay)"], ["i think that", "(cut it, or state it)"],
    ["all throughout", "throughout"], ["end result", "result"], ["past history", "history"], ["free gift", "gift"],
    ["completely finished", "finished"], ["basic fundamentals", "fundamentals"], ["future plans", "plans"],
    ["close proximity", "near"], ["make a decision", "decide"], ["come to the conclusion", "conclude"],
    ["give consideration to", "consider"], ["take into consideration", "consider"], ["conduct an investigation", "investigate"],
  ];
  const FILLER = ["very", "really", "just", "basically", "actually", "literally", "quite", "totally", "extremely", "definitely", "somewhat", "rather", "stuff", "things", "thing", "kind of", "sort of"];
  // Past participles that don't end in -ed/-en.
  const IRREGULAR = "made said told found thought brought bought caught taught sought held kept left lost meant met paid put read run sent set shut sold spent built felt fed fought hung heard hit hurt known led lit sung slung spun stuck struck stung swung won wound bound ground understood stood sat shot spread split upset done gone seen sung begun drunk swum rung sunk shrunk thrown grown blown drawn flown worn torn born borne sworn shown sewn sown mown".split(" ");
  const NOT_PARTICIPLE = new Set("open even often seven eleven heaven garden kitchen children women men chicken golden wooden listen happen hidden sudden ten then when been need indeed seed speed feed bed red shed wed bleed breed creed greed weed proud ahead instead".split(" ").concat(
    // Read as describing words after "is" more often than as passive verbs.
    ("seventeen thirteen fourteen fifteen sixteen eighteen nineteen hundred kindergarten citizen oxygen token " +
    "interested excited worried tired bored married supposed used located based related concerned involved pleased surprised scared confused amazed determined prepared qualified satisfied").split(" ")));
  // Common words left out of "used again close by".
  const COMMON = new Set("about above after again against because been before being below between both could does doing down during each from further have having here hers herself himself into itself just more most myself once only other ours ourselves over same should some such than that their theirs them themselves then there these they this those through under until very were what when where which while whom why will with would your yours yourself yourselves also many much like make made said even well still into upon onto every another people because there these things thing".split(" "));

  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const WORD = "[A-Za-z\\u00C0-\\u024F'’]";

  /** The findings in English writing: [{kind, start, end, name, tip}], in text order. */
  // The heading of a list of sources (Works Cited, Work Cited, References, Bibliography, Sources).
  const SOURCES = /^(?:#{1,6}\s*)?(works? cited|works consulted|references|bibliography|sources)\s*:?$/i;
  /** A name or title for matching and ordering: accents off, apostrophes and spaces out (O'Brien = obrien). */
  const fold = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’\s-]/g, "").toLowerCase();
  function check(t) {
    const out = [];
    const add = (kind, start, end, tip) => out.push({ kind, start, end, name: t.slice(start, end), tip });
    // Lines that aren't prose (headings, code, quotes and lists of sources) are left alone.
    const skip = [];
    { let at = 0; let fence = false; let sources = false;
      for (const line of t.split("\n")) {
        const s = line.trim();
        if (/^```/.test(s)) fence = !fence;
        // A list of sources: its heading and everything under it, up to the next heading.
        if (SOURCES.test(s)) sources = true;
        else if (/^#{1,6}\s/.test(s)) sources = false;
        if (sources || fence || /^```/.test(s) || /^#{1,6}\s/.test(s) || /^>/.test(s)) skip.push([at, at + line.length]);
        at += line.length + 1;
      }
    }
    // Quoted words are the source's, not the writer's: no style notes inside them. Quotes are checked below.
    const quotes = [];
    { const re = /["“]([^"”\n]{12,}?)["”]/g; let m;
      while ((m = re.exec(t))) { quotes.push({ start: m.index, end: m.index + m[0].length, body: m[1] }); }
    }
    const inQuote = (i) => quotes.some((q) => i > q.start && i < q.end - 1);
    const skipped = (i) => inQuote(i) || skip.some(([a, b]) => i >= a && i <= b);
    const words = (re, kind, tip) => {
      let m;
      while ((m = re.exec(t))) {
        const lead = m[1] ? m[1].length : 0;
        const start = m.index + lead;
        const end = m.index + m[0].length;
        if (!skipped(start)) add(kind, start, end, typeof tip === "function" ? tip(m) : tip);
        if (re.lastIndex === m.index) re.lastIndex++;
      }
    };
    for (const [p, short] of WORDY) {
      const re = new RegExp(`(^|[^A-Za-z'’])${esc(p).replace(/'/g, "['’]").replace(/ /g, "\\s+")}(?=$|[^A-Za-z'’])`, "gi");
      words(re, "wordy", short.startsWith("(") ? short.slice(1, -1).replace(/^cut it/, "Cut it") : `Shorter: “${short}”`);
    }
    for (const f of FILLER) {
      // Not "rather than" (a comparison, not a hedge).
      const after = f === "rather" ? "(?!\\s+than\\b)" : "";
      const re = new RegExp(`(^|[^A-Za-z'’])${esc(f).replace(/ /g, "\\s+")}${after}(?=$|[^A-Za-z'’])`, "gi");
      words(re, "filler", f === "stuff" || f === "things" || f === "thing" ? "Vague: name what you mean" : "Often adds nothing: try it without");
    }
    // Maybe passive: a form of "be", an optional -ly word, then a past participle (and often "by ...").
    {
      const be = "(?:am|is|are|was|were|be|been|being|isn['’]t|aren['’]t|wasn['’]t|weren['’]t)";
      const re = new RegExp(`(^|[^A-Za-z'’])${be}\\s+(?:[A-Za-z]+ly\\s+)?(${WORD}+)(?=$|[^A-Za-z'’])`, "gi");
      let m;
      while ((m = re.exec(t))) {
        const w = m[2].toLowerCase();
        const part = (/[a-z]{2,}(?:ed|en)$/.test(w) && !NOT_PARTICIPLE.has(w)) || IRREGULAR.includes(w);
        const start = m.index + m[1].length;
        if (part && !skipped(start)) {
          const by = /^\s+by\s/i.test(t.slice(m.index + m[0].length, m.index + m[0].length + 5));
          add("passive", start, m.index + m[0].length, by ? "Passive: say who does it first (“…by X” → “X …”)" : "Maybe passive: who does it? Say so if it matters");
        }
        if (re.lastIndex === m.index) re.lastIndex++;
      }
    }
    // Sentences: very long ones, and three or more in a row that start with the same word.
    {
      const re = /[^.!?\n]+(?:[.!?]+["'”’)\]]*|$)/g;
      let m, firsts = [];
      while ((m = re.exec(t))) {
        if (!m[0].trim()) { if (re.lastIndex === m.index) re.lastIndex++; continue; }
        const start = m.index + (m[0].length - m[0].trimStart().length);
        const body = m[0].trim();
        if (skipped(start) || !/[A-Za-z]/.test(body)) { firsts = []; continue; }
        const n = (body.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
        if (n > 40) add("long", start, start + body.length, `A ${n}-word sentence: maybe split it`);
        const first = (body.match(/^[\p{L}'’]+/u) || [""])[0].toLowerCase();
        if (first && firsts.length && firsts[firsts.length - 1].w === first) firsts.push({ w: first, start, end: start + first.length });
        else firsts = first ? [{ w: first, start, end: start + first.length }] : [];
        if (firsts.length === 3 && first !== "i") add("starts", firsts[2].start, firsts[2].end, `Three sentences in a row start with “${body.match(/^[\p{L}'’]+/u)[0]}”`);
      }
    }
    // A longer word used again within about 15 words (not counting common ones).
    {
      const re = /[\p{L}][\p{L}'’-]*/gu;
      const seen = new Map(); // word -> word number last seen
      let m, k = 0;
      while ((m = re.exec(t))) {
        k++;
        const w = m[0].toLowerCase().replace(/['’]s$/, "");
        if (w.length < 5 || COMMON.has(w) || skipped(m.index)) continue;
        const stem = w.replace(/(?:ing|ed|es|s)$/, "");
        const last = seen.get(stem);
        if (last != null && k - last <= 15) add("repeat", m.index, m.index + m[0].length, `“${m[0]}” again, ${k - last} words after the last one`);
        seen.set(stem, k);
      }
    }
    // Contractions read as informal in an essay (only noted once there's a lot of writing).
    if ((t.match(/\s+/g) || []).length > 150) {
      words(/(^|[^A-Za-z'’])(?:don|doesn|didn|can|couldn|won|wouldn|shouldn|isn|aren|wasn|weren|it|that|there|they|we|you)['’](?:t|s|re|ll|ve|d)(?=$|[^A-Za-z])/gi, "informal", "A contraction: write it out in a formal essay");
    }
    // Quotes in an essay that cites its sources: each needs a citation after it, and a quote that is a whole
    // sentence on its own (a "dropped" quote) needs the writer's own words to bring it in.
    {
      const cites = /\([^()\n]{0,60}\d[^()\n]{0,10}\)|\([A-Z][A-Za-z.'’ -]{1,40}\)/;
      const essay = skip.some(([a]) => SOURCES.test(t.slice(a, t.indexOf("\n", a) < 0 ? undefined : t.indexOf("\n", a)).trim()))
        || quotes.some((q) => cites.test(t.slice(q.end, q.end + 40)));
      for (const q of quotes) {
        if (skipped(q.start)) continue;
        const words = q.body.trim().split(/\s+/).length;
        if (essay && words >= 4 && !new RegExp(`^[\\s,.;:!?]*(?:${cites.source})`).test(t.slice(q.end, q.end + 70))) add("cite", q.start, q.end, "No citation after this quote: add one, like (Author page)");
        // Dropped: the quote starts a sentence and the sentence ends with it (and its citation).
        const starts = q.start === 0 || /(?:[.!?]["”)]?\s+|\n\s*)$/.test(t.slice(Math.max(0, q.start - 4), q.start));
        const ends = /^\s*(?:\([^()\n]*\))?\s*[.!?]/.test(t.slice(q.end, q.end + 70)) || (/[.!?]$/.test(q.body) && /^\s*(?:$|\n|[A-Z])/.test(t.slice(q.end, q.end + 3)));
        if (essay && words >= 4 && starts && ends) add("dropped", q.start, q.end, "A quote on its own: bring it in with your own words (As Fitzgerald writes, …)");
      }
    }
    // Works Cited against the essay: each (Author page) has an entry, each entry is cited, and the list is
    // in alphabetical order (by the first word, leaving out A, An and The, as MLA does).
    {
      const lines = [];
      let at = 0, inList = false;
      for (const line of t.split("\n")) {
        const s = line.trim();
        if (SOURCES.test(s)) inList = true;
        // The list ends at a heading: a Markdown one, or a short line of its own like "Appendix" or "Notes".
        else if (inList && (/^#{1,6}\s/.test(s) || (/^[A-Z][A-Za-z ]{2,30}:?$/.test(s) && s.split(/\s+/).length <= 3 && !/[.,]/.test(s)))) inList = false;
        else if (inList && s) {
          const item = { start: at + line.indexOf(s), end: at + line.indexOf(s) + s.length, text: s };
          // A wrapped entry's next line (indented, or starting with vol., pp., a link or a small letter) joins it.
          const prev = lines[lines.length - 1];
          if (prev && (/^\s/.test(line) || /^(vol\.|pp?\.|no\.|https?:|doi|www\.|[a-z])/.test(s))) { prev.end = item.end; prev.text += " " + s; }
          else lines.push(item);
        }
        at += line.length + 1;
      }
      // "---." (or "———.") is the author of the entry above it, again.
      const again = /^[-—–]{2,}\.?/;
      const authorOf = (e) => e.replace(/^[*•\d.)\s]+/, "").replace(/^["“'‘]+/, "").replace(/^(the|a|an)\s+/i, "").split(/\.(\s|$)/)[0];
      const keyOf = (e) => (fold(authorOf(e).split(/[\s,]/)[0]) || "").replace(/[^\p{L}\d]/gu, "");
      const entries = [];
      for (const l of lines) {
        if (!/\p{L}{2}/u.test(l.text) || l.text.length <= 12) continue;
        const prev = entries[entries.length - 1];
        if (again.test(l.text) && prev) entries.push({ ...l, key: prev.key, order: prev.order, same: true });
        else entries.push({ ...l, key: keyOf(l.text), order: fold(authorOf(l.text)) });
      }
      if (entries.length) {
        for (let i = 1; i < entries.length; i++) {
          if (entries[i].same) continue;
          if (entries[i].order && entries[i - 1].order && entries[i].order.localeCompare(entries[i - 1].order, undefined, { sensitivity: "base" }) < 0) {
            add("sources", entries[i].start, entries[i].end, `Out of order: Works Cited goes in alphabetical order, so this comes before "${entries[i - 1].text.slice(0, 30)}…"`);
            break;
          }
        }
        const body = t.slice(0, t.lastIndexOf("\n", entries[0].start) + 1);
        const keys = new Set(entries.map((e) => e.key));
        const named = new Set();
        // (Author page): with a page or line number, so (WHO), (Nick) and (April 1925) aren't taken for citations.
        const re = /\((\p{Lu}[\p{L}'’-]+)(?:\s+(?:and|&)\s+\p{Lu}[\p{L}'’-]+|\s+et al\.?)?(?:,\s*[^()\d\n]{1,40})?,?\s*(\d[\d\-–, ]*)?\)/gu;
        let m, cited = 0;
        while ((m = re.exec(body))) {
          const k = fold(m[1]);
          named.add(k);
          if (!m[2]) continue;
          cited++;
          if (!keys.has(k) && !/^(i|ii|iii|iv|v|vi|see|qtd|ibid|fig|figure|table|ch|chapter|par|para|line|lines|act|scene)$/i.test(k)) {
            add("sources", m.index, m.index + m[0].length, `No Works Cited entry starts with ${m[1]}: add one, or spell the name as the entry does`);
          }
        }
        // Entries never cited: only once there's an essay above the list that cites something.
        const essayWords = (body.match(/\S+/g) || []).length;
        if (essayWords >= 100 || cited) for (const e of entries) {
          if (!e.key || named.has(e.key)) continue;
          // Named in a signal phrase (As Fitzgerald writes, … (45)) counts as cited.
          if (fold(body.replace(/[^\p{L}\s]/gu, " ")).length && (" " + body.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’-]/g, "").toLowerCase().replace(/[^\p{L}\d]+/gu, " ") + " ").includes(" " + e.key + " ")) continue;
          add("sources", e.start, e.end, "Not cited in the essay: cite it where you use it, or take it off the list");
        }
      }
    }
    for (let i = out.length - 1; i >= 0; i--) {
      const f = out[i];
      if (f.kind === "filler" && /^(kind|sort)\s+of$/i.test(f.name) && /\b(a|an|the|this|that|what|which|one|any|every|each|some|same|new|different|other|his|her|their|its|our|my|your)\s+$/i.test(t.slice(Math.max(0, f.start - 20), f.start))) out.splice(i, 1);
    }
    out.sort((a, b) => a.start - b.start || b.end - a.end);
    // Where two findings overlap, the first (and longer) one is kept.
    const kept = [];
    for (const f of out) if (!kept.length || f.start >= kept[kept.length - 1].end || f.kind !== kept[kept.length - 1].kind) kept.push(f);
    return kept;
  }

  const LABEL = { wordy: "Wordy", filler: "Filler", passive: "Passive", long: "Long sentence", repeat: "Used again", starts: "Same start", informal: "Informal", cite: "Citation", dropped: "Dropped quote", sources: "Works Cited" };

  function open() {
    const t = text.value;
    if (!/[A-Za-z]{2,}/.test(t)) { if (typeof canvasNote === "function") canvasNote("There's no English writing to look at yet."); return; }
    const found = check(t);
    if (!found.length) { if (typeof canvasNote === "function") canvasNote("Style: nothing to point out. Wordy phrases, filler words, passive verbs, long sentences and repeats were looked for."); return; }
    const counts = {};
    for (const f of found) counts[f.kind] = (counts[f.kind] || 0) + 1;
    const summary = Object.entries(counts).map(([k, n]) => `${n} ${LABEL[k].toLowerCase()}`).join(", ");
    const items = found.slice(0, 80).map((f) => {
      const shown = f.name.replace(/\s+/g, " ");
      return { name: `${LABEL[f.kind]}: ${shown.length > 70 ? shown.slice(0, 69).replace(/\s+\S*$/, "") + "…" : shown}`, sub: f.tip, run: () => go(f) };
    });
    NHShell.popMenu(btn, items, `Style: ${summary}`);
    if (typeof canvasNote === "function") canvasNote(`Style: ${summary}${found.length > 80 ? " (the first 80 are listed)" : ""}. These are suggestions, not rules.`);
  }
  function go(f) {
    // The text may have changed since the list was made: find the same words again, nearest first.
    let start = f.start;
    if (text.value.slice(f.start, f.end) !== f.name) {
      // The copy nearest to where it was (a common word like "very" can be there more than once).
      let near = -1;
      for (let i = text.value.indexOf(f.name); i >= 0; i = text.value.indexOf(f.name, i + 1)) {
        if (near < 0 || Math.abs(i - f.start) < Math.abs(near - f.start)) near = i;
        if (i > f.start + 2000) break;
      }
      if (near < 0) { if (typeof canvasNote === "function") canvasNote("That part has changed since the list was made."); return; }
      start = near;
    }
    text.focus();
    text.setSelectionRange(start, start + f.name.length);
    const line = text.value.slice(0, start).split("\n").length;
    const lines = text.value.split("\n").length || 1;
    text.scrollTop = Math.max(0, (text.scrollHeight * (line - 1)) / lines - 40);
  }

  btn.onclick = open;
  window.NHStyle = { check, open };
})();
