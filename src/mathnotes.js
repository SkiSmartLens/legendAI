"use strict";
// 0.8: a chat question that is one of the math problems New Horizon can work out itself (solve this inequality,
// find this limit, expand this binomial, solve this system, the mean of these numbers) carries the answer
// worked out on this computer, for the model to check its own working against. One note at most, and only when
// the problem can be read with confidence; anything else is left to the model.
(() => {
  const CODE_LIKE = /```|\b(?:def|function|return|print|const|let|var|import)\b|[{};]\s*$/m;
  const wrap = (what, said) => `(Worked out on this computer for ${what}, for checking: ${said}. If your own working gives something else, recheck it before you answer.)`;
  const tidy = (t) => t.replace(/\$+/g, "").replace(/\\le(q)?\b/g, "<=").replace(/\\ge(q)?\b/g, ">=").replace(/\\cdot/g, "*").replace(/\\infty/g, "∞").replace(/\\to/g, "→").trim();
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
      const m = /\b(?:expand|binomial(?: theorem)?(?: to expand)?|multiply out)\s*:?\s*(\([^()]+\)\s*(?:\^|\*\*)\s*\d+|\([^()]+\)[⁰¹²³⁴⁵⁶⁷⁸⁹]+)/i.exec(t);
      if (!m) return "";
      try { return wrap(`${m[1].trim()} expanded`, NHBinom.expand(m[1]).text); } catch { return ""; }
    },
    // A system: two to four linear equations, one per line or joined by "and" / commas
    (t) => {
      if (!window.NHSys || !/\b(system|simultaneous|solve)\b/i.test(t)) return "";
      const eqs = t.split(/\n|;|,\s*(?=[-\d.a-z(]*\s*[a-z]\s*[+\-=])|\band\b/i).map((s) => s.replace(/^[^=]*?:\s*/, "").replace(/^(?:[a-z]{2,}\s+)+/i, "").replace(/[.?!]+$/, "").trim()).filter((s) => /^[-+\d.\s a-z*/()]+=[-+\d.\s a-z*/()]+$/i.test(s) && /[a-z]/i.test(s) && !/\b[a-z]{2,}\b/i.test(s));
      if (eqs.length < 2 || eqs.length > 4) return "";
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
      const q = cut(m[1].replace(/\s+for\s+[a-z]\b.*$/i, ""));
      if (!/[<>=≤≥]/.test(q) || q.length > 150 || /\b(?!sin|cos|tan|sec|csc|cot|log|ln|sqrt|abs|exp|pi)[a-z]{2,}\b/i.test(q)) return "";
      try {
        const r = NHIneq.solve(q);
        if (r.period || r.rounded === undefined) return "";
        return wrap(q, `${r.answer}${r.words ? ` (${r.words})` : ""}`);
      } catch { return ""; }
    },
    // Statistics of a list: "the mean and standard deviation of 4, 8, 15, 16, 23, 42"
    (t) => {
      if (!window.NHStats || !/\b(mean|average|median|mode|standard deviation|variance|quartiles?|iqr|five[- ]number|outliers?|range)\b/i.test(t)) return "";
      const m = /(?:of|for|data(?: set)?|numbers|values|list)\s*:?\s*((?:-?\d+(?:\.\d+)?\s*(?:,|\s)\s*){3,}-?\d+(?:\.\d+)?)/i.exec(t);
      if (!m) return "";
      try {
        const d = NHStats.describe(m[1]);
        const f = (x) => String(Number(x.toPrecision(7)));
        return wrap(`the data ${d.sorted.length <= 30 ? d.sorted.join(", ") : `(${d.n} values)`}`, `n = ${d.n}, mean ${f(d.mean)}, median ${f(d.median)}, mode ${d.modes.length ? d.modes.join(", ") : "none"}, range ${f(d.range)}, Q1 ${f(d.q1)} and Q3 ${f(d.q3)} (medians of each half, leaving out the middle value when the count is odd; other quartile rules differ slightly), IQR ${f(d.iqr)}, sample standard deviation ${d.n > 1 ? f(d.sdSample) : "none"}, population standard deviation ${f(d.sdPop)}, outliers by 1.5 × IQR: ${d.outliers.length ? d.outliers.join(", ") : "none"}`);
      } catch { return ""; }
    },
  ];

  function noteFor(text) {
    const t = tidy(String(text || ""));
    if (!t || t.length > 1500 || CODE_LIKE.test(t)) return "";
    for (const d of DETECT) { const n = d(t); if (n) return n; }
    return "";
  }

  window.NHMathNotes = { noteFor };
})();
