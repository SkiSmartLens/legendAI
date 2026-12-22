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
    inverse: { name: "Inverse functions", make() {
      const a = nz(-5, 5), b = ri(-9, 9), x = ri(-6, 6), k = a * x + b;
      return { q: `f(x) = ${coef(a, "x")}${lin(b)}. What is f⁻¹(${k})?`, answers: [x], shown: String(x), how: `f⁻¹(${k}) is the x that makes f(x) = ${k}: solve ${coef(a, "x")}${lin(b)} = ${k}.`, single: true };
    } },
    trig: { name: "Unit circle values", make() {
      // [angle in sixths/quarters of π as text, radians, degrees]
      const angles = [["0", 0], ["π/6", 30], ["π/4", 45], ["π/3", 60], ["π/2", 90], ["2π/3", 120], ["3π/4", 135], ["5π/6", 150], ["π", 180], ["7π/6", 210], ["5π/4", 225], ["4π/3", 240], ["3π/2", 270], ["5π/3", 300], ["7π/4", 315], ["11π/6", 330]];
      const [name, deg] = pick(angles);
      const fn = pick(["sin", "cos", "tan"]);
      const r = (deg * Math.PI) / 180;
      const exact = (v) => { // the exact form of a unit-circle value
        const s = v < 0 ? "-" : "", a = Math.abs(v);
        for (const [n, t] of [[0, "0"], [0.5, "1/2"], [Math.SQRT2 / 2, "√2/2"], [Math.sqrt(3) / 2, "√3/2"], [1, "1"], [Math.sqrt(3) / 3, "√3/3"], [Math.sqrt(3), "√3"]]) if (Math.abs(a - n) < 1e-9) return n === 0 ? "0" : s + t;
        return String(v);
      };
      if (fn === "tan" && (deg === 90 || deg === 270)) return { q: `What is tan(${name})? Write undefined if it has no value.`, answers: [], none: true, shown: "undefined (cos is 0 there)", how: "tan = sin / cos, and cos is 0 at the top and bottom of the circle." };
      const v = fn === "sin" ? Math.sin(r) : fn === "cos" ? Math.cos(r) : Math.tan(r);
      const clean = Math.abs(v) < 1e-12 ? 0 : v;
      return { q: `What is ${fn}(${name})? Give the exact value, like √3/2.`, answers: [clean], shown: exact(clean), how: `${name} is ${deg}°. On the unit circle, cos is the x and sin is the y${fn === "tan" ? ", and tan = sin / cos" : ""}; the reference angle sets the size and the quadrant sets the sign.`, single: true, exact: true };
    } },
    radians: { name: "Degrees and radians", make() {
      const deg = pick([30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330, 360, -45, -90, 720]);
      const r = (deg * Math.PI) / 180;
      const g = gcd(Math.abs(deg), 180), n = deg / g, d = 180 / g;
      const name = `${n === 1 ? "" : n === -1 ? "-" : n}π${d === 1 ? "" : `/${d}`}`;
      if (Math.random() < 0.5) return { q: `Write ${deg}° in radians (with π, like 2π/3).`, answers: [r], shown: name, how: "Multiply by π/180.", single: true, exact: true };
      return { q: `Write ${name} radians in degrees.`, answers: [deg], shown: `${deg}°`, how: "Multiply by 180/π.", single: true };
    } },
    domain: { name: "Domains", make() {
      const a = ri(-8, 8);
      if (Math.random() < 0.5) return { q: `f(x) = sqrt(x${lin(-a)}). Its domain is x ≥ what number?`, answers: [a], shown: `x ≥ ${a}`, how: "What's under a square root can't be negative: set it ≥ 0.", single: true };
      return { q: `f(x) = 1/(x${lin(-a)}). Which x value is left out of its domain?`, answers: [a], shown: `x ≠ ${a}`, how: "A fraction can't have 0 on the bottom.", single: true };
    } },
    remainder: { name: "Remainder Theorem", make() {
      const a = nz(-3, 3), b = ri(-6, 6), c = ri(-9, 9), d = ri(-9, 9), k = nz(-4, 4);
      const v = a * k ** 3 + b * k * k + c * k + d;
      return { q: `f(x) = ${coef(a, "x^3")}${plusTerm(b, "x^2")}${plusTerm(c, "x")}${lin(d)}. What is the remainder when f(x) is divided by x${lin(-k)}?`, answers: [v], shown: String(v), how: `By the Remainder Theorem it's f(${k}): put ${k} in for x (or use synthetic division with ${k}).`, single: true };
    } },
    ratzeros: { name: "Rational zeros", make() {
      const rs = new Set(); while (rs.size < 3) rs.add(nz(-5, 5)); // no zero at 0: the last number then gives no candidates
      const [p, q, r] = [...rs].sort((x, y) => x - y);
      // (x - p)(x - q)(x - r) = x^3 - (p+q+r)x^2 + (pq+pr+qr)x - pqr
      const b = -(p + q + r), c = p * q + p * r + q * r, d = -p * q * r;
      return { q: `Find all the zeros of f(x) = x^3${plusTerm(b, "x^2")}${plusTerm(c, "x")}${lin(d)}. (They're integers.)`, answers: [p, q, r], shown: `x = ${p}, ${q} and ${r}`, how: "Try the factors of the last number (±p) in f until one gives 0, divide it out with synthetic division, then factor the quadratic left." };
    } },
    arithmetic: { name: "Arithmetic sequences", make() {
      const a1 = ri(-10, 12), d = nz(-6, 7), n = ri(8, 30);
      const seq = [0, 1, 2, 3].map((i) => a1 + i * d).join(", ");
      if (Math.random() < 0.5) return { q: `An arithmetic sequence starts ${seq}, … What is term ${n}?`, answers: [a1 + (n - 1) * d], shown: String(a1 + (n - 1) * d), how: `aₙ = a₁ + (n - 1)d with a₁ = ${a1} and d = ${d}.`, single: true };
      const sum = (n * (2 * a1 + (n - 1) * d)) / 2;
      return { q: `An arithmetic sequence starts ${seq}, … What is the sum of the first ${n} terms?`, answers: [sum], shown: String(sum), how: `Sₙ = n/2 · (2a₁ + (n - 1)d) with a₁ = ${a1} and d = ${d}.`, single: true };
    } },
    geometric: { name: "Geometric sequences", make() {
      const a1 = nz(-5, 5), r = pick([2, 3, -2, -3, 2, 3]), n = ri(5, 8);
      const seq = [0, 1, 2].map((i) => a1 * r ** i).join(", ");
      if (Math.random() < 0.5) return { q: `A geometric sequence starts ${seq}, … What is term ${n}?`, answers: [a1 * r ** (n - 1)], shown: String(a1 * r ** (n - 1)), how: `aₙ = a₁ · r^(n - 1) with a₁ = ${a1} and r = ${r}.`, single: true };
      const sum = (a1 * (1 - r ** n)) / (1 - r);
      return { q: `A geometric sequence starts ${seq}, … What is the sum of the first ${n} terms?`, answers: [sum], shown: String(sum), how: `Sₙ = a₁(1 - rⁿ)/(1 - r) with a₁ = ${a1} and r = ${r}.`, single: true };
    } },
    limit: { name: "Limits", make() {
      // A hole: (x - r)(x - s2)/(x - r), multiplied out on top, as x → r.
      const r = nz(-6, 6), s2 = nz(-7, 7);
      const b = -(r + s2), c = r * s2; // (x − r)(x − s2)
      return { q: `What is the limit of (x^2${plusTerm(b, "x")}${lin(c)})/(x${lin(-r)}) as x → ${r}?`, answers: [r - s2], shown: String(r - s2), how: `Factor the top as (x${lin(-r)})(x${lin(-s2)}), cancel x${lin(-r)}, then put ${r} in for x.`, single: true };
    } },
    binomial: { name: "Binomial theorem", make() {
      const n = ri(4, 7), k = ri(1, n - 1), a = pick([1, 2, 3]), b = nz(-3, 3);
      let C = 1; for (let i = 1; i <= k; i++) C = (C * (n - k + i)) / i;
      const v = C * a ** (n - k) * b ** k;
      return { q: `In the expansion of (${coef(a, "x")}${lin(b)})^${n}, what is the coefficient of ${n - k === 1 ? "x" : `x^${n - k}`}?`, answers: [v], shown: String(v), how: `The term with ${n - k === 1 ? "x" : `x^${n - k}`} is C(${n}, ${k})·${a === 1 ? "x" : `(${a}x)`}${n - k === 1 ? "" : `^${n - k}`}·(${b})${k === 1 ? "" : `^${k}`}: C(${n}, ${k}) = ${C}.`, single: true };
    } },
    avgrate: { name: "Average rate of change", make() {
      const a = nz(-3, 3), b = ri(-5, 5), c = ri(-6, 6), x1 = ri(-4, 2), x2 = x1 + ri(1, 4);
      const f = (x) => a * x * x + b * x + c, m = (f(x2) - f(x1)) / (x2 - x1);
      return { q: `f(x) = ${coef(a, "x^2")}${plusTerm(b, "x")}${lin(c)}. What is the average rate of change from x = ${x1} to x = ${x2}?`, answers: [m], shown: frac(f(x2) - f(x1), x2 - x1), how: `(f(${x2}) - f(${x1}))/(${x2} - ${x1 < 0 ? `(${x1})` : x1}) = (${f(x2)} - ${f(x1) < 0 ? `(${f(x1)})` : f(x1)})/${x2 - x1}.`, single: true };
    } },
  };

  /** Reads an answer: "x = 3 or x = -2", "3, -2", "2/3", "none" → {values: [numbers], none} or null. */
  function readAnswer(text) {
    const s = String(text || "").trim().toLowerCase();
    if (!s) return null;
    if (/^(none|no solution|no asymptote|there (is|are) none|dne|∅|no|undefined|undef)\.?$/.test(s)) return { values: [], none: true };
    const parts = s.replace(/°|\bdeg(?:rees?)?\b|\brad(?:ians?)?\b/g, "").replace(/(\d),(?=\d{3}(?!\d))/g, "$1").replace(/\b(?:lim|limit|[a-z][_\d₀-₉]*)\s*(?:=|≥|>=|≠|!=)\s*/g, "").replace(/\b(?:or|and)\b/g, ",").split(/[,;]/).map((p) => p.trim()).filter(Boolean);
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
    if (hits === want.length && got.length === want.length) {
      // "Give the exact value": 0.866 is the right size but not exact (√3/2 is).
      if (prob.exact && /\d\.\d/.test(String(text)) && !want.every((w) => Number.isInteger(w))) return "decimal";
      return "right";
    }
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
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); }); // a drag that ends outside doesn't close it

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
      if (m === "decimal") { out.textContent = "That's the right size, but write it exactly (with √ or π), not as a decimal."; out.className = "drill-out"; return; }
      if (m === "unread") { out.textContent = "New Horizon couldn't read that answer. Write a number (like -3, 2/3 or sqrt(2)), two with a comma, or none."; out.className = "drill-out"; return; }
      tries++;
      foot.replaceChildren();
      if (m === "right") {
        if (tries === 1) { right++; streak++; done++; window.NHWeek?.log("drill", true); } // a retry was counted at its first try
        out.textContent = `Right: ${prob.shown}.${tries > 1 ? "" : streak >= 3 ? ` That's ${streak} in a row.` : ""} Press Enter for the next one.`;
        out.className = "drill-out right";
        showScore();
        return;
      }
      out.textContent = m === "partial" ? `That's part of it: there ${prob.answers.length === 2 ? "are two answers" : "is more"}. ${prob.how}` : `Not quite. ${prob.how}`;
      out.className = "drill-out wrong";
      if (tries === 1) { done++; streak = 0; showScore(); window.NHWeek?.log("drill", false); }
      const show = el("button", "btn-outline small", "Show the answer"); show.type = "button";
      show.onclick = () => { out.textContent = `The answer: ${prob.shown}. ${prob.how}`; show.remove(); };
      foot.append(show);
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask for a hint"); ask.type = "button";
        ask.onclick = () => {
          const said = box.value.trim();
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `I'm practicing this problem: ${prob.q}\nMy answer was ${said}, which isn't right. Give me a hint about where I went wrong, but don't tell me the answer.`;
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
