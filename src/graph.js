// New Horizon 0.8: graphs of math functions in answers.
// An answer that holds a ```graph block (one equation per line, like "y = x^2 - 3x + 2") shows a drawn
// graph instead of the code: axes, grid, each function in its own colour, points, and the values under the
// pointer. The equations are read by a small parser of our own (numbers, x, + - * / ^, brackets, the usual
// functions); nothing in them is run as code. chat.js calls NHGraph.block() for such code blocks.
(() => {
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const FN = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
    arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
    sec: (v) => 1 / Math.cos(v), csc: (v) => 1 / Math.sin(v), cot: (v) => 1 / Math.tan(v),
    sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, ln: Math.log, log: Math.log10, log10: Math.log10, log2: Math.log2,
    exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign,
  };
  const CONST = { pi: Math.PI, e: Math.E, π: Math.PI };

  /** Light clean-up of what models write: LaTeX bits, ×, ², unicode minus, "y =" and "f(x) =". */
  function tidy(src) {
    let s = String(src).trim()
      .replace(/^\$+|\$+$/g, "")
      .replace(/\\left|\\right|\\cdot|\\times/g, (m) => (m === "\\cdot" || m === "\\times" ? "*" : ""))
      .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "(($1)/($2))")
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, "sqrt($1)")
      .replace(/\\(pi|sin|cos|tan|ln|log|exp|sqrt|arcsin|arccos|arctan|sec|csc|cot)/g, "$1")
      .replace(/[{}]/g, (b) => (b === "{" ? "(" : ")"))
      .replace(/[×·]/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-")
      .replace(/²/g, "^2").replace(/³/g, "^3").replace(/\*\*/g, "^");
    return s;
  }

  /** "y = …", "f(x) = …", or a bare expression in x -> { label, fn } or null. With letters like a, b, c
   *  (y = a(x - h)^2 + k), only after "y =" or "f(x) =": those become sliders, at `vals` or 1. */
  function parseEquation(line, vals, noSliders) {
    let s = tidy(line);
    let label = "";
    const m = /^\s*([a-zA-Z]\w{0,3}\s*\(\s*x\s*\)|y)\s*=\s*(.+)$/.exec(s);
    if (m) { label = m[1].replace(/\s+/g, ""); s = m[2]; }
    else if (/=/.test(s)) return null; // x = 3, x^2 + y^2 = 1: not a function of x
    let fn = compile(s), names = [];
    if (!fn && label && !noSliders) {
      const found = letters(s, null);
      // Only with x in it: y = 5t^2 is a function of t, not of x with a slider t.
      if (found && found.hasX && found.names.length && found.names.length <= 4) {
        const v = {};
        for (const n of found.names) v[n] = Number.isFinite(vals?.[n]) ? vals[n] : 1;
        const put = letters(s, v);
        fn = put && compile(put.text);
        if (fn) names = found.names;
      }
    }
    return fn ? { label: label || "y", text: s.trim(), fn, names } : null;
  }

  /** The slider letters in an expression ("a(x - h)^2 + k" -> a, h, k): one letter on its own or before x
   *  ("ax"), not a function or a constant. With `vals`, the text with each letter put in as its value.
   *  null if a run of letters can't be read that way ("vertex"). */
  function letters(src, vals) {
    const names = [];
    let out = "", last = 0, m, hasX = false;
    const re = /[a-zA-Z]+/g;
    const known = Object.keys(FN).concat(Object.keys(CONST));
    while ((m = re.exec(src))) {
      out += src.slice(last, m.index);
      last = re.lastIndex;
      const run = m[0];
      let r = run, piece = "";
      while (r) {
        const name = known.filter((n) => r.toLowerCase().startsWith(n)).sort((a, b) => b.length - a.length)[0];
        if (name) { piece += r.slice(0, name.length); r = r.slice(name.length); continue; }
        const c = r[0];
        r = r.slice(1);
        if (c === "x" || c === "X") { piece += "x"; hasX = true; continue; }
        // A slider letter stands alone or right before x (ax, bx): a longer word is no equation.
        if (c === "y" || c === "Y" || !(run.length === 1 || (run.length === 2 && /x/i.test(run[1])))) return null;
        if (!names.includes(c)) names.push(c);
        if (!vals) { piece += c; continue; }
        // Brackets only where the number needs them: a minus, or a digit next to it (2a, a2).
        const v = vals[c], next = src[re.lastIndex - r.length] || "";
        const prev = (out + piece).slice(-1);
        // Never as 5e-8: the reader takes e for 2.718….
        let t = typeof v === "number" ? String(v) : String(v);
        if (typeof v === "number" && /e/i.test(t)) t = v.toFixed(20).replace(/\.?0+$/, "");
        piece += (typeof v === "number" && v < 0) || /[\d.]/.test(prev) || (!r && /[\d.]/.test(next)) ? `(${t})` : t;
      }
      out += piece;
    }
    return { text: out + src.slice(last), names, hasX };
  }

  /** A tiny Pratt parser: returns (x) => number, or null if the text isn't an expression in x. */
  function compile(src) {
    const toks = [];
    // No 2e+1 numbers: in a math class 2e+1 is 2 times e, plus 1 (and 3e-2x is 3e - 2x).
    const re = /\s*(log(?:10|2)(?=\s*\()|\d+\.?\d*|\.\d+|[a-zA-Zπ]+|[-+*/^(),|!])/y; // log10(x), log2(x)
    let at = 0;
    while (at < src.length) {
      re.lastIndex = at;
      const m = re.exec(src);
      if (!m) { if (/^\s*$/.test(src.slice(at))) break; return null; }
      toks.push(m[1]);
      at = re.lastIndex;
    }
    if (!toks.length || toks.length > 400) return null;
    // Split letter runs: "2x", "xsin" -> known names and single letters ("sinx" -> sin x).
    const words = [];
    for (const t of toks) {
      if (!/^[a-zA-Zπ]+$/.test(t)) { words.push(t); continue; }
      let r = t;
      while (r) {
        const name = Object.keys(FN).concat(Object.keys(CONST)).filter((n) => r.toLowerCase().startsWith(n)).sort((a, b) => b.length - a.length)[0];
        if (name) { words.push(name); r = r.slice(name.length); }
        else if (r[0] === "x" || r[0] === "X") { words.push("x"); r = r.slice(1); }
        else return null; // an unknown letter (y, t, a…): not something we can draw
      }
    }
    // Implicit multiplication ("*i"): 2x, 3(x+1), x(x-1), (x+1)(x-1), 2sin(x), x pi, 2|x-3|.
    // A | opens an absolute value unless it comes right after a value inside one ("|(" and "|)" below).
    const t2 = [];
    const ends = (w) => w && (/^[\d.]/.test(w) || w === "x" || w === ")" || w === "|)" || w in CONST || w === "!");
    const starts = (w) => w && (/^[\d.]/.test(w) || w === "x" || w === "(" || w === "|(" || w in CONST || w in FN);
    let absDepth = 0;
    for (let w of words) {
      if (w === "|") {
        if (absDepth > 0 && ends(t2[t2.length - 1])) { w = "|)"; absDepth--; } else { w = "|("; absDepth++; }
      }
      const powerOfFn = t2[t2.length - 2] === "^" && t2[t2.length - 3] in FN; // sin^2(x): no * before the bracket
      if (ends(t2[t2.length - 1]) && starts(w) && !powerOfFn) t2.push("*i");
      t2.push(w);
    }
    let i = 0;
    const peek = () => t2[i];
    const PREC = { "+": 1, "-": 1, "*": 2, "*i": 2, "/": 2, "^": 4 };
    function primary() {
      const w = t2[i++];
      if (w === undefined) throw 0;
      if (/^[\d.]/.test(w)) { const v = Number(w); if (!Number.isFinite(v)) throw 0; return () => v; }
      if (w === "x") return (x) => x;
      if (w in CONST) { const v = CONST[w]; return () => v; }
      if (w === "-") { const a = expr(3); return (x) => -a(x); }
      if (w === "+") return expr(3);
      if (w === "(") { const a = expr(0); if (t2[i++] !== ")") throw 0; return a; }
      if (w === "|(") { const a = expr(0); if (t2[i++] !== "|)") throw 0; return (x) => Math.abs(a(x)); }
      if (w in FN) {
        const f = FN[w];
        let power = null; // sin^2(x)
        if (peek() === "^" && /^[\d.]/.test(t2[i + 1] || "")) { power = Number(t2[i + 1]); i += 2; }
        // sin(x), or without brackets: sin x, sin 2x (one term: 2x, but not the cos in "sin x cos x").
        let a = peek() === "(" ? primary() : expr(3);
        if (t2[i - 1] !== ")") {
          while (peek() === "*i" && !(t2[i + 1] in FN)) { i++; const l = a, b = expr(3); a = (x) => l(x) * b(x); }
        }
        return power === null ? (x) => f(a(x)) : (x) => Math.pow(f(a(x)), power);
      }
      throw 0;
    }
    function postfix(a) {
      while (peek() === "!") { i++; const inner = a; a = (x) => gamma(inner(x) + 1); }
      return a;
    }
    function expr(min) {
      let left = postfix(primary());
      for (;;) {
        const op = peek();
        if (!(op in PREC) || PREC[op] < min) return left;
        i++;
        // ^ binds to the right and above unary minus: -x^2 is -(x^2), 2^-x works.
        const right = op === "^" ? expr(4) : expr(PREC[op] + 1);
        const l = left;
        left = op === "+" ? (x) => l(x) + right(x) : op === "-" ? (x) => l(x) - right(x)
          : op === "*" || op === "*i" ? (x) => l(x) * right(x) : op === "/" ? (x) => l(x) / right(x) : (x) => powReal(l(x), right(x));
      }
    }
    try {
      const f = expr(0);
      if (i !== t2.length) return null;
      return f;
    } catch { return null; }
  }
  /** x^(1/3) of a negative number is real (the cube root), as students expect. */
  function powReal(a, b) {
    if (a < 0 && !Number.isInteger(b)) {
      for (const q of [3, 5, 7]) {
        const p = Math.round(b * q);
        if (Math.abs(b * q - p) < 1e-9) return (p % 2 ? -1 : 1) * Math.pow(-a, b);
      }
    }
    return Math.pow(a, b);
  }
  function gamma(z) { // for n!; Lanczos
    if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
    const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    z -= 1;
    let a = c[0];
    const t = z + g + 0.5;
    for (let k = 1; k < 9; k++) a += c[k] / (z + k);
    return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * a;
  }

  /** The block's text -> { eqs, points, xr, yr, skipped }. */
  function read(body, over, opts) {
    const eqs = [], points = [], skipped = [];
    let xr = null, yr = null;
    const params = {}; // slider letter -> { v, lo, hi }
    const lines = String(body).split(/\n|;/).map((raw) => raw.replace(/#.*$|\/\/.*$/, "").trim()).filter(Boolean);
    const rest = [];
    // A number, a fraction or the like (1/2, -3/4, .5, pi/2), with no x in it.
    const numOf = (t) => { const f = compile(tidy(t)); const v = f ? f(NaN) : NaN; return Number.isFinite(v) ? v : NaN; };
    for (const line of lines) {
      const set = opts?.sliders === false ? null : /^([a-wzA-WZ])\s*=\s*([^=]+)$/.exec(line);
      const span = opts?.sliders === false ? null : /^([a-wzA-WZ])\s*(?:from|:|in|range)\s*\[?\s*([^=]+?)\s*(?:to|\.\.|,|…)\s*([^=]+?)\s*\]?$/i.exec(line);
      if (set && set[1] !== "e" && Number.isFinite(numOf(set[2]))) { (params[set[1]] ||= {}).v = numOf(set[2]); continue; }
      if (span && span[1] !== "e" && numOf(span[3]) > numOf(span[2])) { Object.assign(params[span[1]] ||= {}, { lo: numOf(span[2]), hi: numOf(span[3]) }); continue; }
      rest.push(line);
    }
    const vals = {};
    for (const [k, p] of Object.entries(params)) {
      if (Number.isFinite(p.v)) vals[k] = p.v;
      else if (Number.isFinite(p.lo)) vals[k] = p.lo <= 1 && 1 <= p.hi ? 1 : p.lo; // a range alone: start inside it
    }
    Object.assign(vals, over || {});
    for (const line of rest) {
      const range = /^(x|y)\s*(?:from|:|in|range|=)?\s*\[?\s*([^=]+?)\s*(?:to|\.\.|,|…)\s*([^=]+?)\s*\]?$/i.exec(line);
      const bound = (t) => { const f = compile(tidy(t)); const v = f ? f(NaN) : NaN; return v; }; // NaN in: a bound with x in it is no bound
      if (range && Number.isFinite(bound(range[2])) && Number.isFinite(bound(range[3]))) {
        const a = bound(range[2]), b = bound(range[3]);
        if (Number.isFinite(a) && Number.isFinite(b) && b > a && b - a < 1e7) (range[1].toLowerCase() === "x" ? (xr = [a, b]) : (yr = [a, b]));
        continue;
      }
      const pt = /^(?:points?\s*:?\s*)?((?:\(\s*-?[\d.]+\s*,\s*-?[\d.]+\s*\)\s*,?\s*)+)$/i.exec(line);
      if (pt) {
        for (const p of pt[1].matchAll(/\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/g)) if (points.length < 20) points.push([Number(p[1]), Number(p[2])]);
        continue;
      }
      const eq = eqs.length < 6 ? parseEquation(line, vals, opts?.sliders === false) : null;
      if (eq) eqs.push(eq); else skipped.push(line);
    }
    // The sliders: every letter an equation uses, at its value (or 1), over its range (or around it).
    const sliders = [];
    for (const e of eqs) for (const n of e.names || []) {
      if (sliders.some((s) => s.name === n)) continue;
      const p = params[n] || {};
      const v = Number.isFinite(vals[n]) ? vals[n] : 1;
      let lo = Number.isFinite(p.lo) ? p.lo : Math.min(-10, -2 * Math.abs(v)), hi = Number.isFinite(p.hi) ? p.hi : Math.max(10, 2 * Math.abs(v));
      if (v < lo) lo = v; if (v > hi) hi = v;
      let step = Number((nice(hi - lo) / 20).toPrecision(2));
      // The value has to be on the slider's steps: a finer step where it isn't (0.25 on steps of 0.1).
      for (let i = 0; i < 4 && Math.abs((v - lo) / step - Math.round((v - lo) / step)) > 1e-6; i++) step = Number((step / (i % 2 ? 2 : 5)).toPrecision(2));
      if (Math.abs((v - lo) / step - Math.round((v - lo) / step)) > 1e-6) lo = Number((v - Math.ceil((v - lo) / step) * step).toPrecision(12));
      sliders.push({ name: n, v, lo, hi, step });
    }
    return { eqs, points, xr, yr, skipped, sliders };
  }

  /** An equation's text with the sliders' values put in (what Study and the values under the pointer use). */
  const withValues = (e, vals) => (e.names?.length ? letters(e.text, vals)?.text || e.text : e.text);

  const nice = (span) => { // grid step: 1, 2 or 5 times a power of ten, about 8 lines across
    const raw = span / 8, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
    return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
  };
  const num = (v) => {
    if (Math.abs(v) < 1e-10) return "0";
    const a = Math.abs(v);
    return a >= 1e5 || a < 1e-3 ? v.toExponential(1) : String(Number(v.toPrecision(4)));
  };

  const W = 560, H = 360, PAD = 34;
  let graphs = 0; // each graph's clip area has an id of its own
  const COLORS = ["#4f8cff", "#e8590c", "#2f9e44", "#ae3ec9", "#f08c00", "#e64980"];

  /** Pick the x range: around where things happen (zeros, turning points, crossings, the points given,
   *  and x = 0), or -10 to 10 when that's spread wide (waves, many features). */
  function autoX(eqs, points) {
    const feats = [0], a = -10, b = 10, N = 400;
    for (const p of points) feats.push(p[0]);
    const xs = Array.from({ length: N + 1 }, (_, k) => a + (b - a) * k / N);
    const vals = eqs.map((e) => xs.map((x) => e.fn(x)));
    const signFlips = (v) => { for (let k = 1; k <= N; k++) if (Number.isFinite(v[k]) && Number.isFinite(v[k - 1]) && (v[k] === 0 || v[k] * v[k - 1] < 0)) feats.push(xs[k]); };
    for (const v of vals) {
      signFlips(v);
      for (let k = 1; k < N; k++) {
        const d1 = v[k] - v[k - 1], d2 = v[k + 1] - v[k];
        if (Number.isFinite(d1) && Number.isFinite(d2) && d1 * d2 < 0) feats.push(xs[k]);
      }
    }
    for (let p = 0; p < vals.length; p++) for (let q = p + 1; q < vals.length; q++) signFlips(vals[p].map((y, k) => y - vals[q][k]));
    // Wide spreads fall back to -10..10, widened to keep every point the answer listed in view.
    const wide = () => {
      const px = points.map((p) => p[0]).filter(Number.isFinite);
      if (!px.length) return [a, b];
      const lo2 = Math.min(a, ...px), hi2 = Math.max(b, ...px);
      if (lo2 === a && hi2 === b) return [a, b];
      const pad = (hi2 - lo2) * 0.08, st = nice(hi2 - lo2 + 2 * pad);
      return [Math.floor((lo2 - pad) / st) * st, Math.ceil((hi2 + pad) / st) * st];
    };
    if (feats.length > 30) return wide();
    const lo = Math.min(...feats), hi = Math.max(...feats);
    if (hi - lo > 12) return wide();
    const mid = (lo + hi) / 2, span = Math.max(8, (hi - lo) * 1.8), step = nice(span);
    return [Math.floor((mid - span / 2) / step) * step, Math.ceil((mid + span / 2) / step) * step];
  }

  /** Pick the y range: from what's drawn, ignoring the wild values near asymptotes. */
  function autoY(eqs, xr, points) {
    const vals = [];
    for (const e of eqs) for (let k = 0; k <= 200; k++) {
      const x = xr[0] + (xr[1] - xr[0]) * k / 200, y = e.fn(x);
      if (Number.isFinite(y)) vals.push(y);
    }
    for (const p of points) vals.push(p[1]);
    if (!vals.length) return [-10, 10];
    vals.sort((a, b) => a - b);
    let lo = vals[Math.floor(vals.length * 0.03)], hi = vals[Math.ceil(vals.length * 0.97) - 1];
    if (hi - lo < Math.max(1e-9, Math.abs(hi) * 1e-9)) { const w = Math.max(1, Math.abs(hi) * 0.1); lo -= w; hi += w; }
    const pad = (hi - lo) * 0.12;
    lo -= pad; hi += pad;
    if (lo > 0 && lo < (hi - lo) * 0.6) lo = -(hi - lo) * 0.06; // keep the x axis in view when it's close
    if (hi < 0 && -hi < (hi - lo) * 0.6) hi = (hi - lo) * 0.06;
    return [lo, hi];
  }

  /** The graph as SVG markup (all numbers and escaped text). */
  function svg(g) {
    const xr = g.xr || autoX(g.eqs, g.points);
    const yr = g.yr || autoY(g.eqs, xr, g.points);
    const sx = (x) => PAD + (x - xr[0]) / (xr[1] - xr[0]) * (W - PAD - 10);
    const sy = (y) => 10 + (yr[1] - y) / (yr[1] - yr[0]) * (H - PAD - 10);
    let out = `<svg class="nh-graph-svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc("Graph of " + g.eqs.map((e) => e.label + " = " + e.text).join(", "))}" data-x0="${xr[0]}" data-x1="${xr[1]}" data-y0="${yr[0]}" data-y1="${yr[1]}">`;
    out += `<rect x="${PAD}" y="10" width="${W - PAD - 10}" height="${H - PAD - 10}" class="g-bg" fill="none"/>`;
    const gx = nice(xr[1] - xr[0]), gy = nice(yr[1] - yr[0]);
    // (At most 60 lines each way: a range too narrow for its size can't make the loop run on.)
    for (let v = Math.ceil(xr[0] / gx) * gx, n = 0; v <= xr[1] + 1e-9 && n < 60; v += gx, n++) {
      const X = sx(v).toFixed(1);
      out += `<line x1="${X}" y1="10" x2="${X}" y2="${H - PAD}" class="${Math.abs(v) < gx / 2 ? "g-axis" : "g-grid"}" stroke="#8a94a6" stroke-opacity="${Math.abs(v) < gx / 2 ? 1 : 0.3}"/>`;
      out += `<text x="${X}" y="${H - PAD + 15}" class="g-tick" fill="#8a94a6" font-size="11" text-anchor="middle">${num(v)}</text>`;
    }
    for (let v = Math.ceil(yr[0] / gy) * gy, n = 0; v <= yr[1] + 1e-9 && n < 60; v += gy, n++) {
      const Y = sy(v).toFixed(1);
      out += `<line x1="${PAD}" y1="${Y}" x2="${W - 10}" y2="${Y}" class="${Math.abs(v) < gy / 2 ? "g-axis" : "g-grid"}" stroke="#8a94a6" stroke-opacity="${Math.abs(v) < gy / 2 ? 1 : 0.3}"/>`;
      out += `<text x="${PAD - 5}" y="${(+Y + 4).toFixed(1)}" class="g-tick" fill="#8a94a6" font-size="11" text-anchor="end">${num(v)}</text>`;
    }
    const clip = "gclip" + (++graphs);
    out += `<clipPath id="${clip}"><rect x="${PAD}" y="10" width="${W - PAD - 10}" height="${H - PAD - 10}"/></clipPath><g clip-path="url(#${clip})">`;
    const span = yr[1] - yr[0];
    g.eqs.forEach((e, n) => {
      let d = "", pen = false, lastY = null;
      const steps = 600;
      for (let k = 0; k <= steps; k++) {
        const x = xr[0] + (xr[1] - xr[0]) * k / steps, y = e.fn(x);
        // Break the line where the function isn't defined or jumps (asymptotes, floor steps).
        if (!Number.isFinite(y)) { pen = false; lastY = null; continue; }
        if (lastY !== null && Math.abs(y - lastY) > span * 0.5 && (Math.max(y, lastY) > yr[1] || Math.min(y, lastY) < yr[0])) pen = false;
        const Y = Math.max(-H * 4, Math.min(H * 5, sy(y)));
        d += `${pen ? "L" : "M"}${sx(x).toFixed(1)} ${Y.toFixed(1)}`;
        pen = true;
        lastY = y;
      }
      out += `<path d="${d}" class="g-line" fill="none" stroke-width="2.2" stroke="${COLORS[n % COLORS.length]}" data-n="${n}"/>`;
    });
    out += "</g>";
    for (const [x, y] of g.points) {
      if (x < xr[0] || x > xr[1] || y < yr[0] || y > yr[1]) continue;
      out += `<circle cx="${sx(x).toFixed(1)}" cy="${sy(y).toFixed(1)}" r="4" class="g-point"/>`;
      out += `<text x="${(sx(x) + 7).toFixed(1)}" y="${(sy(y) - 7).toFixed(1)}" class="g-label" font-size="11">(${num(x)}, ${num(y)})</text>`;
    }
    out += `<g class="g-hover" visibility="hidden"><line class="g-hover-line" stroke="#8a94a6" stroke-dasharray="3 3" x1="0" y1="10" x2="0" y2="${H - PAD}"/></g>`;
    return out + "</svg>";
  }

  /** What chat.js shows for a ```graph block: the graph, a key, and the equations it couldn't read. */
  function block(body, opts) {
    const g = read(body, null, opts);
    if (!g.eqs.length && !g.points.length) return null;
    const vals = Object.fromEntries(g.sliders.map((s) => [s.name, s.v]));
    // "Study" opens Study a function on it (funcstudy.js; shown only where that is loaded).
    const key = g.eqs.map((e, n) => `<span class="g-key"><i style="background:${COLORS[n % COLORS.length]}"></i>${esc(e.label)} = ${esc(e.text)}<button type="button" class="g-study" data-n="${n}" data-eq="${esc(withValues(e, vals))}" title="Domain, zeros, asymptotes and turning points">Study</button></span>`).join("");
    const skipped = g.skipped.length ? `<span class="g-skipped">Not drawn: ${esc(g.skipped.slice(0, 3).join("; "))}</span>` : "";
    // Sliders: drag a, h, k to see what each one does to the graph (the axes stay put).
    const sliders = g.sliders.map((s) =>
      `<label class="g-slider"><span>${esc(s.name)}</span><input type="range" data-p="${esc(s.name)}" min="${s.lo}" max="${s.hi}" step="${s.step}" value="${s.v}" aria-label="${esc(s.name)}"><output>${num(s.v)}</output></label>`).join("");
    const src = g.sliders.length ? ` data-src="${esc(body)}"` : "";
    return `<figure class="nh-graph"${src} data-eqs="${esc(JSON.stringify(g.eqs.map((e) => withValues(e, vals))))}">${svg(g)}<figcaption>${sliders ? `<span class="g-sliders">${sliders}</span>` : ""}${key}<span class="g-read" aria-live="off"></span>${g.eqs.length ? '<button type="button" class="g-table-btn" aria-expanded="false">Table of values</button>' : ""}${skipped}</figcaption></figure>`;
  }

  /** A table of values for the graph's functions: x at the grid's steps across what's shown (up to 21 rows). */
  function table(fig) {
    const s = fig.querySelector(".nh-graph-svg");
    let texts = [];
    try { texts = JSON.parse(fig.getAttribute("data-eqs") || "[]"); } catch { /* none */ }
    const fns = texts.map((t) => compile(String(t)));
    const x0 = +s.dataset.x0, x1 = +s.dataset.x1;
    let step = nice(x1 - x0);
    while ((x1 - x0) / step > 20) step *= 2;
    while ((x1 - x0) / step < 8) step /= 2;
    const labels = [...fig.querySelectorAll(".g-key")].map((k) => k.firstChild?.nextSibling?.textContent || "y");
    let rows = "";
    // Each row's x worked out on its own (adding 0.1 again and again drifts: 0.7999999999999999).
    const first = Math.ceil(x0 / step - 1e-9);
    const cell = (v) => {
      if (Math.abs(v) < 1e-10) return "0";
      const a = Math.abs(v);
      return a >= 1e12 || a < 1e-6 ? v.toExponential(4) : String(Number(v.toPrecision(10)));
    };
    for (let n = 0; n < 21; n++) {
      const xv = Number(((first + n) * step).toPrecision(12));
      if (xv > x1 + 1e-9) break;
      rows += `<tr><th scope="row">${esc(cell(xv))}</th>${fns.map((f) => { const y = f ? f(xv) : NaN; return `<td>${Number.isFinite(y) ? esc(cell(y)) : "undefined"}</td>`; }).join("")}</tr>`;
    }
    const head = `<tr><th scope="col">x</th>${texts.map((t, i) => `<th scope="col">${esc(texts.length > 1 ? (labels[i] || "y").slice(0, 30) : (labels[i] || "y").split(" = ")[0])}</th>`).join("")}</tr>`;
    return `<table class="g-table"><caption class="sr-only">Table of values</caption><thead>${head}</thead><tbody>${rows}</tbody></table>`;
  }
  document.addEventListener("click", (ev) => {
    const b = ev.target?.closest?.(".g-table-btn");
    if (!b) return;
    const fig = b.closest(".nh-graph");
    const was = fig.querySelector(".g-table-wrap");
    if (was) { was.remove(); b.setAttribute("aria-expanded", "false"); b.textContent = "Table of values"; return; }
    const w = document.createElement("div");
    w.className = "g-table-wrap";
    w.innerHTML = table(fig);
    fig.appendChild(w);
    b.setAttribute("aria-expanded", "true");
    b.textContent = "Hide the table";
  });

  // A slider moved: draw the graph again with its value, on the same axes.
  document.addEventListener("input", (ev) => {
    const inp = ev.target;
    if (!inp?.matches?.(".g-slider input")) return;
    const fig = inp.closest(".nh-graph");
    const old = fig?.querySelector(".nh-graph-svg");
    if (!old) return;
    const vals = {};
    for (const i of fig.querySelectorAll(".g-slider input")) {
      vals[i.dataset.p] = Number(i.value);
      const o = i.parentElement.querySelector("output");
      if (o) o.textContent = num(Number(i.value));
    }
    const g = read(fig.dataset.src || "", vals);
    g.xr = [+old.dataset.x0, +old.dataset.x1];
    g.yr = [+old.dataset.y0, +old.dataset.y1];
    const t = document.createElement("template");
    t.innerHTML = svg(g);
    old.replaceWith(t.content.firstChild);
    fig.setAttribute("data-eqs", JSON.stringify(g.eqs.map((e) => withValues(e, vals))));
    fig.querySelectorAll(".g-study").forEach((b) => { const e = g.eqs[+b.dataset.n]; if (e) b.dataset.eq = withValues(e, vals); });
    const open = fig.querySelector(".g-table-wrap");
    if (open) open.innerHTML = table(fig);
  });

  // The values under the pointer: one listener for every graph on the page.
  const fnCache = new Map();
  function fnsOf(fig) {
    const k = fig.getAttribute("data-eqs") || "[]";
    if (!fnCache.has(k)) {
      let list = [];
      try { list = JSON.parse(k).map((t) => compile(String(t))); } catch { /* none */ }
      if (fnCache.size > 50) fnCache.clear();
      fnCache.set(k, list);
    }
    return fnCache.get(k);
  }
  let shown = null; // the hover marks now showing
  document.addEventListener("mousemove", (ev) => {
    const s = ev.target?.closest?.(".nh-graph-svg");
    if (shown && (!s || !s.contains(shown))) { shown.setAttribute("visibility", "hidden"); shown = null; }
    if (!s) return;
    const fig = s.closest(".nh-graph"), box = s.getBoundingClientRect();
    if (!box.width) return;
    const px = (ev.clientX - box.left) / box.width * W;
    const x0 = +s.dataset.x0, x1 = +s.dataset.x1, y0 = +s.dataset.y0, y1 = +s.dataset.y1;
    if (px < PAD || px > W - 10) return;
    const x = x0 + (px - PAD) / (W - PAD - 10) * (x1 - x0);
    const hover = s.querySelector(".g-hover");
    hover.setAttribute("visibility", "visible");
    shown = hover;
    hover.querySelector("line").setAttribute("x1", px.toFixed(1));
    hover.querySelector("line").setAttribute("x2", px.toFixed(1));
    hover.querySelectorAll("circle").forEach((c) => c.remove());
    const parts = [`x = ${num(x)}`];
    fnsOf(fig).forEach((f, n) => {
      const y = f ? f(x) : NaN;
      parts.push(Number.isFinite(y) ? num(y) : "–"); // keeps each value in its function's place
      if (!Number.isFinite(y)) return;
      if (y < y0 || y > y1) return;
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", px.toFixed(1));
      c.setAttribute("cy", (10 + (y1 - y) / (y1 - y0) * (H - PAD - 10)).toFixed(1));
      c.setAttribute("r", "3.5");
      c.setAttribute("fill", COLORS[n % COLORS.length]);
      hover.appendChild(c);
    });
    const r = fig.querySelector(".g-read");
    if (r) r.textContent = parts.length > 1 ? parts[0] + ": " + parts.slice(1).join(", ") : parts[0];
  }, { passive: true });

  window.NHGraph = { block, read, compile, parseEquation, letters };
})();
