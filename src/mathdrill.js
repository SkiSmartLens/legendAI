"use strict";
// 0.8: Math practice. Precalculus problems made up on this computer (a new one each time, with whole-number or
// simple answers), answered in a box and checked here, without a model: equations, quadratics, functions,
// asymptotes, exponents and logs. A wrong answer can be tried again, shown, or taken to the chat for a hint.
// Go anywhere → "Math practice". Answers are read with NHMath.parse (mathcheck.js), so 2/3, sqrt(2) and -1.5 work.
(() => {
  const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const nz = (a, b) => { let v = 0; while (!v) v = ri(a, b); return v; };
  const pick = (l) => l[Math.floor(Math.random() * l.length)];
  // A term with its sign for writing out: coef(3, "x") "3x", coef(-1, "x") "-x"; lin(-2) " - 2".
  const coef = (c, v) => (c === 1 ? v : c === -1 ? `-${v}` : `${c}${v}`);
  const lin = (c) => (c === 0 ? "" : c > 0 ? ` + ${c}` : ` - ${-c}`);
  const plusTerm = (c, v) => (c === 0 ? "" : c > 0 ? ` + ${c === 1 ? v : c + v}` : ` - ${c === -1 ? v : -c + v}`);
  const frac = (n, d) => { const g = gcd(Math.abs(n), Math.abs(d)) || 1; n /= g; d /= g; if (d < 0) { n = -n; d = -d; } return d === 1 ? String(n) : `${n}/${d}`; };
  function gcd(a, b) { return b ? gcd(b, a % b) : a; }

  // Each kind makes {q, answers: [numbers], none?: bool, shown: "x = 3", hint, how}.
  const KINDS = {
    linear: { name: "Linear equations", make() {
      const x = ri(-9, 9), a = nz(-6, 6); let c = nz(-6, 6); while (c === a) c = nz(-6, 6);
      const b = ri(-12, 12), d = a * x + b - c * x;
      return { q: `Solve for x: ${coef(a, "x")}${lin(b)} = ${coef(c, "x")}${lin(d)}`, answers: [x], shown: `x = ${x}`, how: "Get the x terms on one side and the numbers on the other, then divide." };
    } },
    quadratic: { name: "Quadratics by factoring", make() {
      const a = pick([1, 1, 1, 2]); let r1 = ri(-8, 8), r2 = ri(-8, 8);
      if (a === 2) r2 = pick([-5, -3, -1, 1, 3, 5]) / 2;
      // a(x - r1)(x - r2) = a x^2 - a(r1 + r2) x + a r1 r2
      const b = -a * (r1 + r2), c = a * r1 * r2;
      const sols = [...new Set([r1, r2])].sort((p, q) => p - q);
      return { q: `Solve for x: ${coef(a, "x^2")}${plusTerm(b, "x")}${lin(c)} = 0`, answers: sols, shown: sols.map((s) => `x = ${Number.isInteger(s) ? s : frac(s * 2, 2)}`).join(" or "), how: "Factor it (or use the quadratic formula), then set each factor to 0." };
    } },
    evaluate: { name: "Evaluating functions", make() {
      const a = nz(-4, 4), b = ri(-9, 9), c = ri(-9, 9), k = ri(-5, 5);
      const v = a * k * k + b * k + c;
      return { q: `f(x) = ${coef(a, "x^2")}${plusTerm(b, "x")}${lin(c)}. What is f(${k})?`, answers: [v], shown: String(v), how: `Put ${k} in for every x, with brackets: (${k})^2 first.`, single: true };
    } },
    compose: { name: "Composing functions", make() {
      const a = nz(-4, 4), b = ri(-6, 6), c = nz(-3, 3), k = ri(-4, 4);
      const g = c * k * k, v = a * g + b;
      return { q: `f(x) = ${coef(a, "x")}${lin(b)} and g(x) = ${coef(c, "x^2")}. What is f(g(${k}))?`, answers: [v], shown: String(v), how: `Work from the inside: g(${k}) first, then put that into f.`, single: true };
    } },
    vertical: { name: "Vertical asymptotes", make() {
      let r1 = ri(-7, 7), r2 = ri(-7, 7); while (r2 === r1) r2 = ri(-7, 7);
      let z = ri(-7, 7); while (z === r1 || z === r2) z = ri(-7, 7);
      const b = -(r1 + r2), c = r1 * r2;
      const sols = [r1, r2].sort((p, q) => p - q);
      return { q: `Where are the vertical asymptotes of f(x) = (x${lin(-z)})/(x^2${plusTerm(b, "x")}${lin(c)})? Give the x values.`, answers: sols, shown: sols.map((s) => `x = ${s}`).join(" and "), how: "Factor the bottom. Where it's 0 and the top isn't, there's a vertical asymptote." };
    } },
    holes: { name: "Holes and asymptotes", make() {
      let h = ri(-6, 6), p = ri(-6, 6); while (p === h) p = ri(-6, 6);
      let z = ri(-6, 6); while (z === h || z === p) z = ri(-6, 6);
      // (x - h)(x - z) / ((x - h)(x - p)): a hole at x = h, a vertical asymptote at x = p
      const top = `(x${lin(-h)})(x${lin(-z)})`, bottom = `(x${lin(-h)})(x${lin(-p)})`;
      return { q: `f(x) = (${top})/(${bottom}). Where is its hole? Give the x value.`, answers: [h], shown: `x = ${h} (and a vertical asymptote at x = ${p})`, how: "A factor that cancels from the top and the bottom leaves a hole, not an asymptote.", single: true };
    } },
    horizontal: { name: "Horizontal asymptotes", make() {
      const kind = pick(["same", "same", "lower", "higher"]);
      const a = nz(-6, 6), d = nz(-5, 5), b = ri(-9, 9), e = ri(-9, 9);
      if (kind === "same") return { q: `What is the horizontal asymptote of f(x) = (${coef(a, "x^2")}${lin(b)})/(${coef(d, "x^2")}${lin(e)})? Give y.`, answers: [a / d], shown: `y = ${frac(a, d)}`, how: "Same highest power on top and bottom: y is the ratio of their leading numbers.", single: true };
      if (kind === "lower") return { q: `What is the horizontal asymptote of f(x) = (${coef(a, "x")}${lin(b)})/(${coef(d, "x^2")}${lin(e)})? Give y.`, answers: [0], shown: "y = 0", how: "A lower power on top than on the bottom: the fraction goes to 0.", single: true };
      return { q: `What is the horizontal asymptote of f(x) = (${coef(a, "x^3")}${lin(b)})/(${coef(d, "x^2")}${lin(e)})? Write none if there isn't one.`, answers: [], none: true, shown: "none (the top's power is higher)", how: "A higher power on top: it grows without end, so there's no horizontal asymptote." };
    } },
    exponent: { name: "Exponential equations", make() {
      const base = pick([2, 3, 5]), x = ri(-4, 6), k = ri(-3, 3), m = x + k;
      const rhs = m >= 0 ? String(base ** m) : `1/${base ** -m}`;
      return { q: `Solve for x: ${base}^${k ? `(x${lin(k)})` : "x"} = ${rhs}`, answers: [x], shown: `x = ${x}`, how: `Write ${rhs} as a power of ${base}, then set the exponents equal.`, single: true };
    } },
    logs: { name: "Logarithms", make() {
      const base = pick([2, 3, 10]), n = base === 10 ? ri(0, 3) : ri(0, 4), a = ri(-5, 5);
      const x = base ** n + a;
      const q = base === 10 ? `Solve for x: log(x${lin(-a)}) = ${n}` : `Solve for x: log_${base}(x${lin(-a)}) = ${n}`;
      return { q, answers: [x], shown: `x = ${x}`, how: `Rewrite it as a power: x${lin(-a)} = ${base}^${n}.`, single: true };
    } },
    domain: { name: "Domains", make() {
      const a = ri(-8, 8);
      if (Math.random() < 0.5) return { q: `f(x) = sqrt(x${lin(-a)}). Its domain is x ≥ what number?`, answers: [a], shown: `x ≥ ${a}`, how: "What's under a square root can't be negative: set it ≥ 0.", single: true };
      return { q: `f(x) = 1/(x${lin(-a)}). Which x value is left out of its domain?`, answers: [a], shown: `x ≠ ${a}`, how: "A fraction can't have 0 on the bottom.", single: true };
    } },
  };

  /** Reads an answer: "x = 3 or x = -2", "3, -2", "2/3", "none" → {values: [numbers], none} or null. */
  function readAnswer(text) {
    const s = String(text || "").trim().toLowerCase();
    if (!s) return null;
    if (/^(none|no solution|no asymptote|there (is|are) none|dne|∅|no)\.?$/.test(s)) return { values: [], none: true };
    const parts = s.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").replace(/\b[a-z]\s*(?:=|≥|>=|≠|!=)\s*/g, "").replace(/\b(?:or|and)\b/g, ",").split(/[,;]/).map((p) => p.trim()).filter(Boolean);
    const values = [];
    for (const p of parts) {
      try {
        const r = NHMath.parse(p);
        if (r.vars.filter((v) => v !== "pi" && v !== "e").length) return null;
        const v = r.f({});
        if (!Number.isFinite(v)) return null;
        values.push(v);
      } catch { return null; }
    }
    return values.length ? { values, none: false } : null;
  }
  const close = (a, b) => Math.abs(a - b) < 1e-6 * (1 + Math.abs(a));
  /** right | wrong | partial (some of the answers) | unread. */
  function mark(prob, text) {
    const a = readAnswer(text);
    if (!a) return "unread";
    if (prob.none) return a.none ? "right" : "wrong";
    if (a.none) return "wrong";
    const want = prob.answers;
    const got = a.values.filter((v, i) => a.values.findIndex((w) => close(v, w)) === i);
    const hits = got.filter((v) => want.some((w) => close(v, w))).length;
    if (hits === want.length && got.length === want.length) return "right";
    if (hits && got.length < want.length && hits === got.length) return "partial";
    return "wrong";
  }

  // ---------------- the panel ----------------
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  function open(kind) {
    const already = document.querySelector(".drill-panel");
    if (already) { already.querySelector("input")?.focus(); return null; }
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel drill-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "drill-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Math practice"); t.id = "drill-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    const sel = el("select", "text-in drill-kind");
    sel.setAttribute("aria-label", "Kind of problem");
    sel.append(new Option("Mixed", "mixed"));
    for (const [k, v] of Object.entries(KINDS)) sel.append(new Option(v.name, k));
    let saved = "mixed";
    try { saved = localStorage.getItem("nh-drill-kind") || "mixed"; } catch { /* none */ }
    sel.value = kind && (kind === "mixed" || KINDS[kind]) ? kind : KINDS[saved] ? saved : "mixed";
    const score = el("span", "drill-score");
    const top = el("div", "btn-row"); top.append(sel, score);
    const q = el("p", "drill-q");
    q.setAttribute("aria-live", "polite");
    const box = el("input", "text-in");
    box.type = "text"; box.spellcheck = false; box.autocomplete = "off";
    box.placeholder = "Your answer, like x = 3 or 2/3 (two answers: 3, -2)";
    box.setAttribute("aria-label", "Your answer");
    const row = el("div", "btn-row");
    const check = el("button", "btn-primary small", "Check"); check.type = "button";
    const next = el("button", "btn-outline small", "New problem"); next.type = "button";
    row.append(check, next);
    const out = el("p", "drill-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Problems made up and checked on this computer, without a model."), top, q, box, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key === "Escape") { e.preventDefault(); closeIt(); } };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    o.addEventListener("click", (e) => { if (e.target === o) closeIt(); });

    let prob = null, tries = 0, right = 0, done = 0, streak = 0;
    const showScore = () => { score.textContent = done ? `${right} of ${done} right${streak >= 3 ? ` · ${streak} in a row` : ""}` : ""; };
    function fresh() {
      const k = sel.value === "mixed" ? pick(Object.keys(KINDS)) : sel.value;
      prob = { ...KINDS[k].make(), kind: k };
      tries = 0;
      q.textContent = prob.q;
      box.value = "";
      out.textContent = "";
      out.className = "drill-out";
      foot.replaceChildren();
      box.focus();
    }
    sel.onchange = () => { try { localStorage.setItem("nh-drill-kind", sel.value); } catch { /* full */ } fresh(); };
    next.onclick = fresh;
    box.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); (out.classList.contains("right") ? next : check).click(); } });
    check.onclick = () => {
      if (!prob || out.classList.contains("right")) return;
      const m = mark(prob, box.value);
      if (m === "unread") { out.textContent = "New Horizon couldn't read that answer. Write a number (like -3, 2/3 or sqrt(2)), two with a comma, or none."; out.className = "drill-out"; return; }
      tries++;
      foot.replaceChildren();
      if (m === "right") {
        if (tries === 1) { right++; streak++; done++; } // a retry was counted at its first try
        out.textContent = `Right: ${prob.shown}.${tries > 1 ? "" : streak >= 3 ? ` That's ${streak} in a row.` : ""} Press Enter for the next one.`;
        out.className = "drill-out right";
        showScore();
        return;
      }
      out.textContent = m === "partial" ? `That's part of it: there ${prob.answers.length === 2 ? "are two answers" : "is more"}. ${prob.how}` : `Not quite. ${prob.how}`;
      out.className = "drill-out wrong";
      if (tries === 1) { done++; streak = 0; showScore(); }
      const show = el("button", "btn-outline small", "Show the answer"); show.type = "button";
      show.onclick = () => { out.textContent = `The answer: ${prob.shown}. ${prob.how}`; show.remove(); };
      foot.append(show);
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask for a hint"); ask.type = "button";
        ask.onclick = () => {
          const said = box.value.trim();
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = `I'm practicing this problem: ${prob.q}\nMy answer was ${said}, which isn't right. Give me a hint about where I went wrong, but don't tell me the answer.`;
          els.prompt.dispatchEvent(new Event("input"));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    fresh();
    return { sel, box, check, next, out, q, get problem() { return prob; }, close: closeIt };
  }

  window.NHDrill = { KINDS, readAnswer, mark, open };
})();
