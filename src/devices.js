// Literary devices (Go anywhere): paste a poem or a passage and New Horizon points out devices it can find by
// their pattern, on this computer and without a model: similes, alliteration, anaphora (lines or sentences
// that start the same way), repetition, rhetorical questions, and onomatopoeia from a short list. They are
// places to look, not an analysis: what each one does in the text is the student's to say. "Ask about them"
// takes the passage to the chat.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const SMALL = new Set("a an the and or but nor so yet of in on at to for from by with as is are was were be been it its i you he she we they my your his her our their this that these those not no if then than when while all have has had will would could should there what which into onto over just only also very more most some such like shall said because about just even".split(" "));
  const SOUNDS = new Set("buzz hiss bang boom crash pop sizzle splash whoosh thud clang clatter crackle drip gurgle hum murmur rustle screech slurp snap thump tick tock whisper whir zoom moo oink woof meow chirp tweet quack roar growl howl purr ding dong knock creak squeak splat plop fizz honk beep jingle twang whack smack bam".split(" "));
  const sentencesOf = (t) => t.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+["”’]?|[^.!?]+$/g) || [];

  /** Everything found: [{ kind, text, note }]. */
  function find(src) {
    const t = String(src || "").replace(/\r/g, "");
    const out = [];
    const add = (kind, text, note) => { if (!out.some((f) => f.kind === kind && f.text === text)) out.push({ kind, text: text.trim(), note }); };
    // Similes: like / as … as, comparing two things.
    const FIXED = /\bas (?:well|soon|long|much|far|many|often|good|little|few|early|late|quickly|fast) as\b/i;
    const COLORS = "black|white|red|blue|green|cold|hot|cool|light|heavy|quiet|silent|still|soft|hard|sharp|smooth|sweet|bright|dark|busy|brave|proud|free|tall|old|big|small|fast|slow|clear|pale|thin|wise|strong|tough|stubborn|happy|gentle|fresh";
    for (const s0 of sentencesOf(t.replace(/\n+/g, ". "))) {
      const s = s0.trim();
      if (s.split(/\s+/).length < 3) continue;
      const likeAt = /\blike\s+(?!to\b)[A-Za-z]/i.exec(s);
      // "like" as a verb: after I/you/we/they/do/don't/would/'d, or "seems like a good idea", "like a lot".
      const verb = likeAt && (/\b(?:i|you|we|they|do|don'?t|does|doesn'?t|did|didn'?t|would|should|could|might|'d|really|also|just)\s+like\b/i.test(s) ||
        /\b(?:seems?|seemed|looks?|looked|feels?|felt|sounds?|sounded)\s+like\s+(?:a good|a great|a bad|an? (?:idea|plan)|a lot|i|you|we|they|it|he|she)\b/i.test(s) || /\blike\s+(?:a lot|this|that|these|those)\b/i.test(s));
      const asAs = /\bas \w+ as\b/i.test(s) && !FIXED.test(s);
      const bare = new RegExp(`\\b(?:${COLORS}) as (?:an? |the )?\\w+`, "i").test(s) && !/\bas (?:well|soon|long|much|far|if|though)\b/i.test(s);
      if ((likeAt && !verb) || asAs || bare) add("Simile", s.length > 140 ? s.slice(0, 137) + "…" : s, "A comparison using like or as.");
    }
    // Alliteration: three or more words close together starting with the same consonant (small words skipped).
    const words = [...t.matchAll(/[A-Za-z][A-Za-z'’-]*/g)].map((m) => ({ w: m[0], i: m.index }));
    for (let i = 0; i < words.length; i++) {
      const first = (w) => { const s = w.toLowerCase(); return s.startsWith("ph") ? "f" : s.startsWith("kn") ? "n" : s.startsWith("wr") ? "r" : s.startsWith("c") && /^c[eiy]/.test(s) ? "s" : s.startsWith("c") ? "k" : s[0]; };
      const w0 = words[i];
      if (SMALL.has(w0.w.toLowerCase()) || /[aeiou]/i.test(w0.w[0])) continue;
      const letter = first(w0.w);
      const run = [w0];
      for (let j = i + 1, gap = 0; j < words.length && gap <= 1; j++) {
        if (/\n\n|[.!?;]/.test(t.slice(words[j - 1].i + words[j - 1].w.length, words[j].i))) break; // not across sentences
        if (SMALL.has(words[j].w.toLowerCase())) { gap++; continue; }
        if (first(words[j].w) === letter && !/[aeiou]/i.test(words[j].w[0])) { run.push(words[j]); gap = 0; } else break;
      }
      if (run.length >= 3 && new Set(run.map((r) => r.w.toLowerCase())).size >= 2) {
        add("Alliteration", t.slice(run[0].i, run[run.length - 1].i + run[run.length - 1].w.length), `Words close together that start with the same "${letter}" sound.`);
        i = words.indexOf(run[run.length - 1]);
      }
    }
    // Anaphora: two or more lines (or sentences) in a row that start with the same words.
    const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
    const start = (s) => s.toLowerCase().replace(/[^a-z' ]/g, "").split(/\s+/).filter(Boolean).slice(0, 3);
    const OPEN = ["the", "a", "an", "and", "i", "it", "he", "she", "they", "we", "you", "as", "but", "so", "in", "on", "this"];
    const runOf = (units, what) => {
      for (let i = 0; i + 1 < units.length; i++) {
        const a = start(units[i]), b = start(units[i + 1]);
        let n = 0;
        while (n < 3 && a[n] && a[n] === b[n]) n++;
        // One shared word counts when it isn't a common opener; else two or more ("we will", "this is").
        if (!n || (n === 1 && OPEN.includes(a[0]))) continue;
        const head = a.slice(0, n);
        let j = i + 1;
        while (j + 1 < units.length && head.every((wd, k) => start(units[j + 1])[k] === wd)) j++;
        add("Anaphora", units.slice(i, j + 1).map((u) => (u.length > 60 ? u.slice(0, 57) + "…" : u)).join(" / "), `${j - i + 1} ${what} in a row start with "${head.join(" ")}".`);
        i = j;
      }
    };
    if (lines.length >= 3) runOf(lines, "lines");
    for (const l of lines.length ? lines : [t]) runOf(sentencesOf(l).map((s) => s.trim()).filter(Boolean), "sentences");
    // Repetition: a word or phrase (not a small word) used 3 or more times.
    const counts = new Map();
    for (const { w } of words) { const k = w.toLowerCase(); if (k.length >= 4 && !SMALL.has(k)) counts.set(k, (counts.get(k) || 0) + 1); }
    const total = words.length || 1;
    for (const [k, n] of [...counts].sort((p, q) => q[1] - p[1]).slice(0, 5)) {
      if (n >= 3 && n / total >= 0.02) add("Repetition", k, `Used ${n} times.`);
    }
    // Rhetorical questions: questions in a passage that isn't a list of questions to answer.
    const qs = sentencesOf(t).filter((s) => /\?\s*["”]?$/.test(s.trim()));
    if (qs.length && qs.length <= Math.max(3, sentencesOf(t).length / 3)) for (const q of qs.slice(0, 5)) add("Question (rhetorical?)", q.trim(), "A question in the text: check whether it expects an answer.");
    // Onomatopoeia from a short list of sound words.
    const sound = (w) => {
      const s = w.toLowerCase();
      if (SOUNDS.has(s)) return true;
      for (const end of ["ing", "ed", "es", "s"]) {
        if (!s.endsWith(end)) continue;
        const stem = s.slice(0, -end.length);
        // crackl+e, popp -> pop, hiss+es
        if (SOUNDS.has(stem) || SOUNDS.has(stem + "e") || (/(.)\1$/.test(stem) && SOUNDS.has(stem.slice(0, -1)))) return true;
      }
      return false;
    };
    for (const { w } of words) if (sound(w)) add("Onomatopoeia", w, "A word that sounds like what it names.");
    return out;
  }

  function open(initial = "") {
    if (document.querySelector(".devices-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel wide devices-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "devices-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Find literary devices"); ti.id = "devices-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    const box = el("textarea", "text-in devices-text");
    box.rows = 8; box.placeholder = "Paste a poem or a passage";
    box.setAttribute("aria-label", "Poem or passage");
    box.value = initial;
    const go = el("button", "btn-primary small", "Find them"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "devices-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Found by their patterns on this computer, without a model. They're places to look: what each one does is yours to say."), box, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); }); // a selection dragged out doesn't close it
    go.onclick = () => {
      out.replaceChildren(); foot.replaceChildren();
      if (!/[A-Za-z]{3}/.test(box.value)) { out.append(el("p", "msg-line", "Paste some writing first.")); return; }
      const found = find(box.value);
      if (!found.length) out.append(el("p", "msg-line", "None of the devices this looks for (similes, alliteration, anaphora, repetition, questions, sound words) turned up. Metaphor, imagery and tone need a reader: ask in the chat."));
      const groups = new Map();
      for (const f of found) { if (!groups.has(f.kind)) groups.set(f.kind, []); groups.get(f.kind).push(f); }
      for (const [kind, list] of groups) {
        out.append(el("h3", "devices-kind", `${kind} (${list.length})`));
        const ul = el("ul", "devices-list");
        for (const f of list.slice(0, 8)) { const li = el("li"); li.append(el("q", null, f.text), document.createTextNode(" " + f.note)); ul.append(li); }
        out.append(ul);
      }
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask about them"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Help me analyze the literary devices in this passage, and what effect each one has. Don't write my analysis for me: ask me questions and point me to lines.\n\n${box.value.trim()}`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    box.focus();
    if (initial) go.click();
    return { box, go, out, close: closeIt };
  }

  window.NHDevices = { find, open };
})();
