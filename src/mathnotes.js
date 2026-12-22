"use strict";
// 0.8: a chat question that is one of the math problems New Horizon can work out itself (solve this inequality,
// find this limit, expand this binomial, solve this system, the mean of these numbers) carries the answer
// worked out on this computer, for the model to check its own working against. One note at most, and only when
// the problem can be read with confidence; anything else is left to the model.
(() => {
  // Code, not a math question ("Let x be real" and \frac{1}{x} are fine).
  const CODE_LIKE = /```|\b(?:def|function|import|console\.log|print)\s*[\w(]|^\s*(?:let|const|var)\s+\w+\s*=.*;\s*$/m;
  const wrap = (what, said) => `(Worked out on this computer for ${what}, for checking: ${said}. If your own working gives something else, recheck it before you answer.)`;
  const tidy = (t) => t.replace(/[−–]/g, "-").replace(/[·×]/g, "*").replace(/\$+/g, "").replace(/\\le(q)?\b/g, "<=").replace(/\\ge(q)?\b/g, ">=").replace(/\\cdot/g, "*").replace(/\\infty/g, "∞").replace(/\\to/g, "→").trim();
  /** The expression ends where the words start again ("… > 0 and show the sign chart"). */
  const cut = (t) => t.split(/[?]|\.\s|\.$|,\s+(?=[a-z]{2,})|\s(?=(?:and|then|please|show|explain|using|with|by|for)\b)/i)[0].replace(/[.,:;]+$/, "").trim();

  const DETECT = [
    // Limits: "lim x→2 (x^2-4)/(x-2)", "limit of sin(x)/x as x approaches 0", "… as x goes to infinity"
    (t) => {
      if (!window.NHLimit) return "";
      let m = /\blim(?:it)?\s*_?\{?\s*([a-z])\s*(?:→|->|to)\s*([^\s}]+)\s*\}?\s*(?:of\s+)?(.+)/i.exec(t);
      let v, a, f;
      if (m) { v = m[1]; a = m[2]; f = cut(m[3]); }
      else {
        m = /\blimit\s+of\s+(.+?)\s+as\s+([a-z])\s+(?:approaches|goes to|tends to|→|->)\s+(-?\s*(?:∞|infinity|inf\b|[\d./πpi√()+-]+))(?:\s+from\s+the\s+(left|right))?/i.exec(t);
        if (!m) return "";
        f = m[1].trim(); v = m[2]; a = m[3];
        if (m[4]) a += m[4].toLowerCase() === "left" ? "⁻" : "⁺";
      }
      let dir = "both";
      a = a.replace(/[⁻⁺]$|\^[-+]$/, (s) => { dir = /[⁻-]/.test(s) ? "left" : "right"; return ""; });
      if (!f || f.length > 200) return "";
      // A sequence (n → ∞ with cos(2πn), (-1)^n or n!) is read at whole numbers only, which values ever closer
      // on the real line don't do: left to the model.
      if (/^[nkm]$/i.test(v) && /∞|inf/i.test(a) && /sin|cos|tan|\(-1\)|!/.test(f)) return "";
      try {
        const r = NHLimit.limit(f, a, dir);
        if (r.v !== v.toLowerCase() && r.v !== v) return "";
        if (/unclear/.test(r.text)) return "";
        return wrap(`the limit of ${f} as ${v} → ${a}${dir !== "both" ? ` from the ${dir}` : ""} (estimated from values ever closer, not proved)`, r.text + (r.cont ? `; ${r.cont}` : ""));
      } catch { return ""; }
    },
    // Expanding a binomial: "expand (2x - 3)^5"
    (t) => {
      if (!window.NHBinom) return "";
      const m = /\b(?:expand|binomial(?: theorem)?(?: to expand)?|multiply out)\s*:?\s*(\([^()]+\)\s*(?:\^|\*\*)\s*\d+(?![\d./])|\([^()]+\)[⁰¹²³⁴⁵⁶⁷⁸⁹]+(?![\d./]))/i.exec(t);
      if (!m) return "";
      try { return wrap(`${m[1].trim()} expanded`, NHBinom.expand(m[1]).text); } catch { return ""; }
    },
    // A system: two to four linear equations, one per line or joined by "and" / commas
    (t) => {
      if (!window.NHSys || !/\b(system|simultaneous|solve)\b/i.test(t)) return "";
      const pieces = t.split(/\n|;|,\s*(?=[-\d.a-z(]*\s*[a-z]\s*[+\-=])|\band\b/i).map((s) => s.replace(/^[^=]*?:\s*/, "").replace(/^(?:[a-z]{2,}\s+)+/i, "").replace(/[.?!]+$/, "").trim());
      const withEq = pieces.filter((s) => s.includes("="));
      const eqs = withEq.filter((s) => /^[-+\d.\s a-z*/()]+=[-+\d.\s a-z*/()]+$/i.test(s) && /[a-z]/i.test(s) && !/\b[a-z]{2,}\b/i.test(s));
      // Every equation has to be read (one left out changes the answer), and it has to be a real system: two or
      // more unknowns, not separate one-variable exercises.
      if (eqs.length < 2 || eqs.length > 4 || eqs.length !== withEq.length) return "";
      if (new Set(eqs.join(" ").toLowerCase().match(/[a-z]/g)).size < 2) return "";
      try {
        const r = NHSys.solve(eqs.join("\n"));
        const said = r.kind === "one" ? r.vars.map((v) => `${v} = ${r.values[v]}`).join(", ") : r.kind === "none" ? "no solution (the equations contradict each other)" : `infinitely many solutions${r.general.length ? `: ${r.general.join(", ")}, for any ${r.free.join(" and ")}` : ""}`;
        return wrap(`the system ${eqs.join("; ")}`, said);
      } catch { return ""; }
    },
    // An equation or inequality in one variable: "solve x^2 - 4x - 5 > 0", "solve 2^x = 10 for x"
    (t) => {
      if (!window.NHIneq) return "";
      const m = /\bsolve\s*:?\s*(.+)/i.exec(t);
      if (!m) return "";
      const whole = m[1].replace(/\s+for\s+[a-z]\s*[.?!]?\s*$/i, "");
      const q = cut(whole);
      // A condition after it (for x > 0, in the integers, using complex numbers) changes the problem: no note.
      if (/\b(for|with|using|where|in|over|on|if|given|when|such)\b|[=<>≤≥]/i.test(whole.slice(q.length))) return ""; // or a second problem after it
      if (!/[<>=≤≥]/.test(q) || q.length > 150 || /\b(?!(?:sin|cos|tan|sec|csc|cot|log|ln|sqrt|abs|exp|pi)\b)[a-z]{2,}\b/i.test(q)) return "";
      try {
        const r = NHIneq.solve(q);
        if (r.period || r.rounded) return ""; // repeating or rounded answers: left to the model
        return wrap(q, `${r.answer}${r.words ? ` (${r.words})` : ""}`);
      } catch { return ""; }
    },
    // Average rate of change: "average rate of change of f(x) = x^2 - 3x from x = 1 to x = 4"
    (t) => {
      if (!window.NHRoc) return "";
      const m = /average rate of change of\s+(?:f\s*\(\s*x\s*\)\s*=\s*|y\s*=\s*)?(.+?)\s+(?:from|on|over|between)\s+(?:x\s*=\s*)?(-?[\d./]+)\s+(?:to|and)\s+(?:x\s*=\s*)?(-?[\d./]+)(?![\d./])/i.exec(t);
      if (!m || /\b(?!(?:sin|cos|tan|log|ln|sqrt|abs|exp|pi)\b)[a-z]{2,}\b/i.test(m[1])) return "";
      try {
        const r = NHRoc.study(m[1], m[2], m[3]);
        if (r.avg === undefined) return "";
        const line = r.lines.find(([k]) => k === "Average rate of change");
        return wrap(`the average rate of change of ${m[1].trim()} from x = ${m[2]} to x = ${m[3]}`, line[1]);
      } catch { return ""; }
    },
    // Compound interest with every number given: "$1,000 at 5% compounded monthly for 10 years"
    (t, raw) => {
      // Read from the text as typed: money signs are kept (the tidied text drops $ for TeX).
      t = raw.replace(/[−–]/g, "-");
      if (!window.NHGrowth || !/compound/i.test(t) || /how (long|many years)|find the (rate|time|principal)|what (rate|interest rate)|double|triple|grow to|reach/i.test(t)) return "";
      const P = /\$\s?([\d,]+(?:\.\d+)?)/.exec(t), R = /(\d+(?:\.\d+)?)\s?%/.exec(t), Y = /(\d+(?:\.\d+)?)\s+years?/i.exec(t);
      const how = /compounded\s+(annually|yearly|semi-?annually|quarterly|monthly|weekly|daily|continuously)/i.exec(t);
      if (!P || !R || !Y || !how || (t.match(/\$\s?[\d,]+/g) || []).length > 1 || (t.match(/\d+(?:\.\d+)?\s?%/g) || []).length > 1) return "";
      const n = { annually: 1, yearly: 1, semiannually: 2, "semi-annually": 2, quarterly: 4, monthly: 12, weekly: 52, daily: 365 }[how[1].toLowerCase()];
      try {
        const p = Number(P[1].replace(/,/g, "")), r = Number(R[1]) / 100, y = Number(Y[1]);
        const res = n ? NHGrowth.solve("compound", { P: p, r, n, t: y, A: null }) : NHGrowth.solve("continuous", { P: p, r, t: y, A: null });
        const A = res.value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        return wrap(`$${P[1]} at ${R[1]}% compounded ${how[1].toLowerCase()} for ${Y[1]} years`, `the balance is $${A} (${n ? `A = P(1 + r/n)^(nt) with n = ${n}` : "A = Pe^(rt)"}; if the day count differs, like 360 days, the answer changes slightly)`);
      } catch { return ""; }
    },
    // Statistics of a list: "the mean and standard deviation of 4, 8, 15, 16, 23, 42"
    (t) => {
      if (!window.NHStats || !/\b(mean|average|median|mode|standard deviation|variance|quartiles?|iqr|five[- ]number|outliers?)\b/i.test(t)) return "";
      // Weighted data (values with probabilities or frequencies) isn't a plain list.
      if (/probabilit|frequenc|weight|\bP\s*\(|tally|\btimes each\b/i.test(t)) return "";
      const k = /\b(?:of|for|data(?: set)?|numbers|values|list|scores)\b\s*:?\s*(?=-?\d)/i.exec(t);
      if (!k) return "";
      // The list: numbers with commas or spaces between them (a character run, so nothing to backtrack over),
      // and a last one after "and".
      const run = /^[-\d.,\s]*(?:\band\s+-?\d+(?:\.\d+)?)?/.exec(t.slice(k.index + k[0].length, k.index + k[0].length + 4000))[0];
      const nums = run.match(/-?\d+(?:\.\d+)?/g) || [];
      if (nums.length < 4) return "";
      // Only one list: another run of numbers later on (a second data set) means it isn't clear which.
      if (/(?:-?\d+(?:\.\d+)?\s*,\s*){2,}-?\d/.test(t.slice(k.index + k[0].length + run.length))) return "";
      try {
        const d = NHStats.describe(nums.map(Number));
        const f = (x) => String(Number(x.toPrecision(7)));
        return wrap(`the data ${d.sorted.length <= 30 ? d.sorted.join(", ") : `(${d.n} values)`}`, `n = ${d.n}, mean ${f(d.mean)}, median ${f(d.median)}, mode ${d.modes.length ? d.modes.join(", ") : "none"}, range ${f(d.range)}, Q1 ${f(d.q1)} and Q3 ${f(d.q3)} (medians of each half, leaving out the middle value when the count is odd; other quartile rules differ slightly), IQR ${f(d.iqr)}, sample standard deviation ${d.n > 1 ? f(d.sdSample) : "none"}, population standard deviation ${f(d.sdPop)}, outliers by 1.5 × IQR: ${d.outliers.length ? d.outliers.join(", ") : "none"}`);
      } catch { return ""; }
    },
  ];

  function noteFor(text) {
    const t = tidy(String(text || ""));
    if (!t || t.length > 1500 || CODE_LIKE.test(t)) return "";
    for (const d of DETECT) { const n = d(t, String(text)); if (n) return n; }
    return "";
  }

  window.NHMathNotes = { noteFor };
})();
