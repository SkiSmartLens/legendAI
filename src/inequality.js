// Solve an inequality (Go anywhere), like (x - 1)(x + 2)/(x - 3) >= 0 or x^2 > 4x + 5: on this computer and
// without a model. Everything is moved to one side, f(x) = left - right, and Study a function (funcstudy.js)
// finds where f is zero or undefined (zeros, holes, vertical asymptotes, the ends of its domain). Those
// points cut the line into pieces; one test point in each piece gives its sign. The answer comes as interval
// notation with the sign chart it came from. Found numerically between -60 and 60, as Study a function is.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const OPS = { "<": (y) => y < 0, ">": (y) => y > 0, "<=": (y) => y <= 0, ">=": (y) => y >= 0 };
  const ZERO = 1e-9;

  /** Text as written ("a ≥ b", "a => b") -> { left, op, right } or an Error's message. */
  function split(src) {
    const s = String(src || "").replace(/≤|=<|⩽/g, "<=").replace(/≥|=>|⩾/g, ">=").replace(/−/g, "-").trim();
    const m = /^(.+?)(<=|>=|<|>)(.+)$/.exec(s);
    if (!m) throw new Error("Write an inequality with <, >, ≤ or ≥, like x^2 - 4 > 0.");
    if (/[<>]/.test(m[3])) throw new Error("Write one inequality at a time (for -2 < x < 3, solve each part).");
    if (/=/.test(m[1]) || /=/.test(m[3])) throw new Error("Write one inequality, with no = sign besides ≤ or ≥.");
    return { left: m[1].trim(), op: m[2], right: m[3].trim() };
  }

  /** Solve it: { v, op, pieces: [{ lo, hi, test, value, sign, yes }], points: [{ x, value, yes, why }], answer, words } */
  function solve(src) {
    const { left, op, right } = split(src);
    const text = right === "0" ? left : `(${left}) - (${right})`;
    const st = window.NHFunc.study(text);
    const p = NHMath.parse(text);
    const vars = p.vars.filter((v) => v !== "pi" && v !== "e");
    const v = st.v || vars[0] || "x";
    const f = (x) => { const y = p.f({ [v]: x }); return Number.isFinite(y) ? (Math.abs(y) < ZERO ? 0 : y) : NaN; };
    const sat = OPS[op];
    // The points where the sign can change.
    const cuts = [];
    const add = (x, why) => { if (!Number.isFinite(x)) return; const c = cuts.find((q) => Math.abs(q.x - x) < 1e-6); if (c) { if (!c.why.includes(why)) c.why.push(why); } else cuts.push({ x, why: [why] }); };
    for (const z of st.zeros || []) add(z, "zero");
    for (const q of st.poles || []) add(q, "asymptote");
    for (const h of st.holes || []) add(h[0], "hole");
    for (const s of st.stretches || []) for (const e of [s.lo, s.hi]) if (e) add(e.x, "end");
    cuts.sort((a, b) => a.x - b.x);
    // The pieces between them, each with one test point.
    const pieces = [];
    const bounds = [-Infinity, ...cuts.map((c) => c.x), Infinity];
    for (let i = 0; i + 1 < bounds.length; i++) {
      const lo = bounds[i], hi = bounds[i + 1];
      const test = lo === -Infinity && hi === Infinity ? 0 : lo === -Infinity ? Math.floor(hi) - 1 : hi === Infinity ? Math.ceil(lo) + 1
        : Number.isInteger(Math.round((lo + hi) / 2)) && Math.round((lo + hi) / 2) > lo && Math.round((lo + hi) / 2) < hi ? Math.round((lo + hi) / 2) : (lo + hi) / 2;
      const value = f(test);
      pieces.push({ lo, hi, test, value, sign: Number.isNaN(value) ? "undefined" : value > 0 ? "+" : value < 0 ? "−" : "0", yes: !Number.isNaN(value) && sat(value) });
    }
    const points = cuts.map((c) => { const value = f(c.x); return { x: c.x, value, why: c.why, yes: !Number.isNaN(value) && sat(value) }; });
    // Join what's true, in order: piece, point, piece, point, …
    const runs = [];
    let cur = null;
    const close = () => { if (cur) runs.push(cur); cur = null; };
    for (let i = 0; i < pieces.length; i++) {
      const pc = pieces[i];
      if (pc.yes) { if (!cur) cur = { lo: pc.lo, loIn: false, hi: pc.hi, hiIn: false }; else { cur.hi = pc.hi; cur.hiIn = false; } }
      else close();
      const pt = points[i];
      if (!pt) continue;
      if (pt.yes) { if (cur) { cur.hi = pt.x; cur.hiIn = true; } else cur = { lo: pt.x, loIn: true, hi: pt.x, hiIn: true }; }
      else close();
    }
    close();
    const nice = window.NHFunc.nice || ((x) => String(+x.toPrecision(4)));
    const end = (x) => (x === -Infinity ? "-∞" : x === Infinity ? "∞" : nice(x));
    const parts = runs.map((r) => r.lo === r.hi ? `{${nice(r.lo)}}` : `${r.loIn ? "[" : "("}${end(r.lo)}, ${end(r.hi)}${r.hiIn ? "]" : ")"}`);
    const answer = !runs.length ? "no solution" : runs.length === 1 && runs[0].lo === -Infinity && runs[0].hi === Infinity ? "all real numbers" : parts.join(" ∪ ");
    const words = runs.map((r) => {
      if (r.lo === r.hi) return `${v} = ${nice(r.lo)}`;
      if (r.lo === -Infinity && r.hi === Infinity) return "every real number";
      if (r.lo === -Infinity) return `${v} ${r.hiIn ? "≤" : "<"} ${nice(r.hi)}`;
      if (r.hi === Infinity) return `${v} ${r.loIn ? "≥" : ">"} ${nice(r.lo)}`;
      return `${nice(r.lo)} ${r.loIn ? "≤" : "<"} ${v} ${r.hiIn ? "≤" : "<"} ${nice(r.hi)}`;
    }).join(" or ");
    const far = cuts.some((c) => Math.abs(c.x) >= 59.99);
    return { v, op, left, right, text, pieces, points, runs, answer, words, far, nice };
  }

  function open(initial = "") {
    if (document.querySelector(".ineq-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel ineq-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "ineq-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Solve an inequality"); t.id = "ineq-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    const box = el("input", "text-in");
    box.type = "text"; box.spellcheck = false; box.autocomplete = "off";
    box.placeholder = "Like (x - 1)(x + 2)/(x - 3) >= 0 or x^2 > 4x + 5";
    box.setAttribute("aria-label", "Inequality");
    try { box.value = initial || localStorage.getItem("nh-ineq") || ""; } catch { box.value = initial || ""; }
    const go = el("button", "btn-primary small", "Solve"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "ineq-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Moves everything to one side, finds where it's zero or undefined, and tests the sign in between. On this computer, without a model."), box, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeIt(); } };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    o.addEventListener("click", (e) => { if (e.target === o) closeIt(); });
    box.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });

    go.onclick = () => {
      try { localStorage.setItem("nh-ineq", box.value.slice(0, 500)); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let r;
      try { r = solve(box.value); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't solve it: ${e?.message || e}`)); return; }
      const ans = el("p", "ineq-answer");
      ans.append(el("strong", null, "Answer: "), document.createTextNode(r.answer));
      out.append(ans);
      if (r.words && r.answer !== "no solution" && r.answer !== "all real numbers") out.append(el("p", "ineq-words", `That is, ${r.words}.`));
      // The sign chart: each piece with its test point, and the points between them.
      const tbl = el("table", "ineq-chart");
      const cap = el("caption", null, `Sign of ${r.text === r.left ? r.left : `${r.left} - (${r.right})`}`);
      tbl.append(cap);
      const head = el("tr"), signs = el("tr"), tests = el("tr");
      head.append(el("th", null, "Where")); signs.append(el("th", null, "Sign")); tests.append(el("th", null, "Test"));
      const end = (x) => (x === -Infinity ? "-∞" : x === Infinity ? "∞" : r.nice(x));
      r.pieces.forEach((pc, i) => {
        head.append(el("th", pc.yes ? "yes" : null, `(${end(pc.lo)}, ${end(pc.hi)})`));
        signs.append(el("td", pc.yes ? "yes" : null, pc.sign));
        tests.append(el("td", null, `${r.v} = ${r.nice(pc.test)}`));
        const pt = r.points[i];
        if (!pt) return;
        const what = pt.why.includes("asymptote") ? "asymptote" : pt.why.includes("hole") ? "hole" : Number.isNaN(pt.value) ? "undefined" : pt.why.includes("zero") ? "0" : r.nice(pt.value);
        head.append(el("th", pt.yes ? "yes point" : "point", `${r.v} = ${r.nice(pt.x)}`));
        signs.append(el("td", pt.yes ? "yes point" : "point", what));
        tests.append(el("td", "point", pt.yes ? "included" : "left out"));
      });
      const wrap = el("div", "ineq-chart-wrap");
      tbl.append(head, signs, tests);
      wrap.append(tbl);
      out.append(wrap);
      out.append(el("p", "msg-line", `Shaded: where ${r.left} ${r.op.replace("<=", "≤").replace(">=", "≥")} ${r.right}. Found numerically between -60 and 60${r.far ? " (a point out there may be the end of that search, not of the answer)" : ""}, so check a surprising answer by hand.`));
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to solve it"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          els.prompt.value = `Show me how to solve ${box.value.trim()} by hand, step by step: move everything to one side, find the critical points, make a sign chart, and write the answer in interval notation. (My computer got ${r.answer}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    box.focus();
    if (box.value) go.click();
    return { box, go, out, close: closeIt };
  }

  window.NHIneq = { solve, open, split };
})();
