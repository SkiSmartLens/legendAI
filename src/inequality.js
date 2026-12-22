// Solve an inequality (Go anywhere), like (x - 1)(x + 2)/(x - 3) >= 0 or x^2 > 4x + 5: on this computer and
// without a model. Everything is moved to one side, f(x) = left - right, and Study a function (funcstudy.js)
// finds where f is zero or undefined (zeros, holes, vertical asymptotes, the ends of its domain). Those
// points cut the line into pieces; one test point in each piece gives its sign. The answer comes as interval
// notation with the sign chart it came from. Found numerically between -60 and 60, as Study a function is.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const OPS = { "<": (y) => y < 0, ">": (y) => y > 0, "<=": (y) => y <= 0, ">=": (y) => y >= 0, "=": (y) => y === 0 };
  const ZERO = 1e-9;

  /** Text as written ("a ≥ b", "a => b") -> { left, op, right } or an Error's message. */
  function split(src) {
    const s = String(src || "").replace(/<\s+=/g, "<=").replace(/>\s+=/g, ">=").replace(/≤|≦|=<|⩽/g, "<=").replace(/≥|≧|=>|⩾/g, ">=").replace(/−/g, "-").trim();
    // An equation (x^2 = 4x + 5) is solved the same way: where the difference is 0.
    if (!/[<>]/.test(s) && (s.match(/=/g) || []).length > 1) throw new Error("Write one equation with a single = sign.");
    const eq = !/[<>]/.test(s) && /^([^=]+)=([^=]+)$/.exec(s);
    if (eq) return { left: eq[1].trim(), op: "=", right: eq[2].trim() };
    const m = /^(.+?)(<=|>=|<|>)(.+)$/.exec(s);
    if (!m) throw new Error("Write an equation or an inequality with =, <, >, ≤ or ≥, like x^2 - 4 > 0.");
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
    const raw = (x) => { const y = p.f({ [v]: x }); return Number.isFinite(y) ? y : NaN; };
    const f = (x) => { const y = raw(x); return Number.isFinite(y) ? (Math.abs(y) < ZERO ? 0 : y) : NaN; };
    const sat = OPS[op];
    // Both sides the same for every x (2(x + 3) >= 2x + 6): every x where it's defined, or none.
    const probes = [-7.31, -2.17, -0.53, 0.77, 1.93, 4.41, 9.6].map(f).filter((y) => !Number.isNaN(y));
    const same = probes.length >= 4 && probes.every((y) => y === 0);
    // The points where the sign can change.
    const cuts = [];
    const add = (x, why, closed) => {
      if (!Number.isFinite(x)) return;
      const c = cuts.find((q) => Math.abs(q.x - x) < 1e-6);
      if (c) { if (!c.why.includes(why)) c.why.push(why); if (closed !== undefined) c.closed = closed; }
      else cuts.push({ x, why: [why], closed });
    };
    // A "zero" where the difference is exactly 0 on both sides too isn't one: the two sides only agree to the
    // last digit there (2^x + 3 = 3 far to the left, e^x = 0 past -745).
    const pl = NHMath.parse(left), pr = right === "0" ? null : NHMath.parse(right);
    const size = (x) => Math.abs(pl.f({ [v]: x })) + (pr ? Math.abs(pr.f({ [v]: x })) : 0);
    const flat = (x) => { const y = raw(x); return y === 0 || Math.abs(y) <= 1e-10 * size(x); };
    const plateau = (x) => { const d = 1e-3 * (1 + Math.abs(x)); return flat(x - d) && flat(x + d); };
    if (!same) for (const z of st.zeros || []) if (!plateau(z)) add(z, "zero");
    for (const q of st.poles || []) add(q, "asymptote");
    for (const h of st.holes || []) add(h[0], "hole");
    for (const s of st.stretches || []) for (const e of [s.lo, s.hi]) if (e) add(e.x, e.grows ? "asymptote" : "end", e.closed);
    // Holes and asymptotes off Study's grid (x = -1/3): undefined at a simple fraction, defined just beside it.
    for (const d of [7, 9, 11, 12]) for (let k = -60 * d; k <= 60 * d; k++) {
      const x = k / d;
      if (Number.isNaN(f(x)) && !Number.isNaN(f(x - 1e-7)) && !Number.isNaN(f(x + 1e-7)) && !cuts.some((q) => Math.abs(q.x - x) < 1e-6)) {
        const big = Math.abs(f(x - 1e-7)) > 1e5 || Math.abs(f(x + 1e-7)) > 1e5;
        add(x, big ? "asymptote" : "hole");
      }
    }
    // Past ±60, where Study doesn't look: a sign change or an end of the domain further out (x > 100).
    // Out from ±60 in steps of 5% to a million, on the values as they are (not rounded to 0): every sign
    // change (x = 70 and x = 90), an exact zero on a step, or where the domain ends.
    // Far out, a value too big for a number (3^(x+1) past x = 645) still has a sign: it isn't the end of the domain.
    const big = (x) => { const y = p.f({ [v]: x }); return y === Infinity ? Number.MAX_VALUE : y === -Infinity ? -Number.MAX_VALUE : Number.isFinite(y) ? y : NaN; };
    const far = (from, dir) => {
      const xs = [];
      for (let t = Math.max(dir * from, 60); t <= 1e6; t = t * 1.05 + 0.5) xs.push(dir * t);
      xs.push(dir * 1e6);
      let found = 0;
      for (let i = 0; i + 1 < xs.length && found < 20; i++) {
        let a = xs[i], b = xs[i + 1];
        const fa = big(a), fb = big(b);
        const nanA = Number.isNaN(fa), nanB = Number.isNaN(fb);
        if (nanA && nanB) continue;
        if (i === 0 && fa === 0 && !plateau(a)) { add(a, "zero"); found++; } // right on the first step (x = -60)
        if (fb === 0) { if (plateau(b)) return; add(b, "zero"); found++; continue; } // a step right on a zero (x = 100)
        // A sign change between two defined points: a zero, or an asymptote where the values blow up. Values
        // that overflow on both sides (0 · e^800) can only be a zero of a factor.
        const signChange = (lo, hi, flo) => {
          for (let k = 0; k < 200; k++) { const m = (lo + hi) / 2, fm = big(m); if (Number.isNaN(fm)) break; if (Math.sign(fm) === Math.sign(flo)) { lo = m; flo = fm; } else hi = m; }
          const x = snapX((lo + hi) / 2), y = raw(x), yl = big(lo), yh = big(hi);
          const overflow = Math.abs(yl) === Number.MAX_VALUE && Math.abs(yh) === Number.MAX_VALUE;
          const zero = overflow || (!Number.isNaN(y) && Math.abs(y) <= Math.max(1e-6 * (1 + Math.abs(x)), 1e-9 * size(x)));
          add(x, zero ? "zero" : "asymptote");
          found++;
        };
        if (nanA !== nanB) { // the domain ends between them, or the values get too big to work out (∞ − ∞)
          const a0 = a, b0 = b;
          for (let k = 0; k < 100; k++) { const m = (a + b) / 2; if (Number.isNaN(big(m)) === nanA) a = m; else b = m; }
          const inside = nanA ? b : a, from = nanA ? b0 : a0;
          // Overflow, not the end of the domain, when the values are still huge a little way back in (at the true
          // end of ln(100 - x) they are small a little way back).
          if (!(size(inside + (from - inside) * 1e-3) > 1e250)) add(snapX(inside), "end", !Number.isNaN(big(snapX(inside))));
          // A zero in the same step as the end (ln(100 - x) < 0: 99 and 100).
          const fFrom = big(from), fIn = big(inside);
          if (fFrom !== 0 && fIn !== 0 && !Number.isNaN(fIn) && Math.sign(fFrom) !== Math.sign(fIn)) signChange(Math.min(from, inside), Math.max(from, inside), big(Math.min(from, inside)));
          return;
        }
        if (fa !== 0 && Math.sign(fa) !== Math.sign(fb)) signChange(a, b, fa);
      }
    };
    const snapX = (x) => { const r = Math.round(x * 840) / 840; return Math.abs(r - x) < 1e-6 * (1 + Math.abs(x)) ? r : x; };
    cuts.sort((a, b) => a.x - b.x);
    // Zeros that repeat at a fixed step (sin, tan): a pattern of up to 4 that comes back every period.
    let period = null;
    {
      const z = (st.zeros || []).slice().sort((a, b) => a - b);
      if (!same && z.length >= 8) for (let k = 1; k <= 4 && !period; k++) {
        const P = z[k] - z[0];
        if (P > 1e-6 && z.every((x, i) => i + k >= z.length || Math.abs(z[i + k] - x - P) < 1e-6 * (1 + P))) period = { P, base: [] };
      }
      if (period) {
        const P = period.P, seen = [];
        for (const x of z) { let r = ((x % P) + P) % P; if (Math.abs(r - P) < 1e-6) r = 0; if (!seen.some((q) => Math.abs(q - r) < 1e-6)) seen.push(r); }
        period.base = seen.sort((a, b) => a - b);
      }
    }
    if (!period) {
      far(cuts.length ? Math.floor(cuts[0].x) - 1 : 0, -1);
      far(cuts.length ? Math.ceil(cuts[cuts.length - 1].x) + 1 : 0, 1);
    }
    cuts.sort((a, b) => a.x - b.x);
    // The pieces between them, each with one test point.
    const pieces = [];
    const bounds = [-Infinity, ...cuts.map((c) => c.x), Infinity];
    for (let i = 0; i + 1 < bounds.length; i++) {
      const lo = bounds[i], hi = bounds[i + 1];
      const test = lo === -Infinity && hi === Infinity ? 0 : lo === -Infinity ? Math.floor(hi) - 1 : hi === Infinity ? Math.ceil(lo) + 1
        : Number.isInteger(Math.round((lo + hi) / 2)) && Math.round((lo + hi) / 2) > lo && Math.round((lo + hi) / 2) < hi ? Math.round((lo + hi) / 2) : (lo + hi) / 2;
      // A test point where the value is too big to work out (e^(2x) − e^x at 355) moves toward the piece's
      // near end, where it can be.
      let value = f(test);
      if (Number.isNaN(value) && !Number.isNaN(big(test))) value = big(test);
      if (Number.isNaN(value)) for (const t of [0.1, 0.01, 0.001, 0.9, 0.99]) {
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) break;
        const y = big(lo + (hi - lo) * t);
        if (!Number.isNaN(y)) { value = y === 0 ? 0 : y; break; }
      }
      // For =, a whole piece is a solution only when both sides are the same everywhere (not just close: 2^x + 3 = 3).
      const yes = op === "=" ? same && !Number.isNaN(value) : !Number.isNaN(value) && sat(value);
      pieces.push({ lo, hi, test, value, sign: Number.isNaN(value) ? "undefined" : value > 0 ? "+" : value < 0 ? "−" : "0", yes });
    }
    // Each point: an asymptote or a hole is never in the answer; a zero is exactly 0; an end of the domain is in
    // it only when closed (a rounded √2 can fall just outside: then the value just inside decides).
    const points = cuts.map((c) => {
      let value = f(c.x);
      const out = c.why.includes("asymptote") || c.why.includes("hole");
      if (c.why.includes("zero")) value = 0;
      else if (c.why.includes("end") && Number.isNaN(value)) {
        const inside = [c.x - 1e-12 * (1 + Math.abs(c.x)), c.x + 1e-12 * (1 + Math.abs(c.x))].map(f).find((y) => !Number.isNaN(y));
        if (inside !== undefined && Math.abs(inside) < 1e-4) value = 0;
      } else if (c.why.includes("end") && c.closed === false && Math.abs(value) > 1e6) value = NaN;
      if (!Number.isNaN(value) && Math.abs(value) < 1e-7 && c.why.includes("end")) value = 0;
      return { x: c.x, value, why: c.why, yes: !out && !Number.isNaN(value) && sat(value) };
    });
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
    const base = window.NHFunc.nice || ((x) => String(+x.toPrecision(4)));
    let rounded = false;
    // k√n (10√10) and (a ± √b)/c (golden-ratio zeros), past what Study's own nice() writes.
    // Exponents and logs (2^x = 10, e^(2x) = 5, ln(x) = 2): an answer like log₂ 10, (ln 5)/2 or e², when the
    // variable sits in an exponent or a log.
    const explog = /\b(ln|log|exp)\s*\(/.test(text) || /\b(ln|log)\b/.test(text) || new RegExp(`\\^\\s*\\(?-?[\\d.]*\\*?${v}\\b`).test(text);
    const SUB = "₀₁₂₃₄₅₆₇₈₉";
    const logCache = new Map();
    const logForm = (x) => {
      if (logCache.has(x)) return logCache.get(x);
      let found = null;
      const near = (a, b) => Math.abs(a - b) < 1e-9 * (1 + Math.abs(b));
      const isPow = (n, b) => { let m = b; while (m < n) m *= b; return m === n; };
      // e to a simple power: e², e^(1/2), 1/e.
      for (let d = 1; d <= 3 && !found; d++) for (let k = -12; k <= 12 && !found; k++) {
        if (!k || (d > 1 && k % d === 0)) continue;
        if (near(x, Math.exp(k / d))) found = k === 1 && d === 1 ? "e" : k === -1 && d === 1 ? "1/e" : d === 1 && k > 0 ? `e${String(k).replace(/\d/g, (c) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[c])}` : `e^(${d === 1 ? k : `${k}/${d}`})`;
      }
      // 10 to a fraction (log(x) = 2.5 gives 10^(5/2)); whole powers are already plain numbers.
      for (let d = 2; d <= 3 && !found; d++) for (let k = -12; k <= 12 && !found; k++) if (k % d && near(x, 10 ** (k / d))) found = `10^(${k}/${d})`;
      // (log_b n)/k + a and (ln n)/k + a, the simplest first: n = b^y is worked out, not searched for.
      const tryBase = (y, b) => {
        const lb = b === "e" ? 1 : Math.log(b);
        for (const sg of [1, -1]) {
          const n = Math.round(Math.exp(sg * y * lb));
          if (n < 2 || n > 1000 || (b !== "e" && isPow(n, b))) continue;
          if (near(y, (sg * Math.log(n)) / lb)) return `${sg < 0 ? "-" : ""}${b === "e" ? "ln" : b === 10 ? "log" : `log${String(b).replace(/\d/g, (c) => SUB[c])}`} ${n}`;
        }
        return null;
      };
      for (const b of [2, 3, 5, 6, 7, 10, "e"]) {
        if (found) break;
        outer: for (const k of [1, 2, 3]) for (let a = 0; a <= 6; a++) for (const sa of a ? [1, -1] : [1]) {
          const core = tryBase((x - sa * a) * k, b);
          if (!core) continue;
          const body = k === 1 ? core : `(${core})/${k}`;
          found = a ? `${body} ${sa > 0 ? "+" : "-"} ${a}` : body;
          break outer;
        }
      }
      logCache.set(x, found);
      return found;
    };
    const nice = (x) => {
      const t = base(x);
      if (!/\./.test(t)) return t;
      if (explog) { const lf = logForm(x); if (lf) return lf; }
      for (let k = 12; k >= 2; k--) { /* the biggest k first: 10√10, not 5√40 */ const q = (x / k) * (x / k), n = Math.round(q); if (n > 1 && n <= 200 && Math.abs(q - n) < 1e-7 * q && !Number.isInteger(Math.sqrt(n))) return `${x < 0 ? "-" : ""}${k}√${n}`; }
      for (const c of [2, 3, 4, 6]) for (let a = -12; a <= 12; a++) {
        const r = c * x - a, q = r * r, b = Math.round(q);
        if (b > 1 && b <= 300 && Math.abs(q - b) < 1e-7 * (1 + q) && !Number.isInteger(Math.sqrt(b))) return a ? `(${a} ${r < 0 ? "-" : "+"} √${b})/${c}` : `${r < 0 ? "-" : ""}√${b}/${c}`;
      }
      rounded = true;
      return t;
    };
    const end = (x) => (x === -Infinity ? "-∞" : x === Infinity ? "∞" : nice(x));
    const single = runs.every((r) => r.lo === r.hi);
    const parts = runs.map((r) => r.lo === r.hi ? `{${nice(r.lo)}}` : `${r.loIn ? "[" : "("}${end(r.lo)}, ${end(r.hi)}${r.hiIn ? "]" : ")"}`);
    let answer = !runs.length ? "no solution" : runs.length === 1 && runs[0].lo === -Infinity && runs[0].hi === Infinity ? "all real numbers"
      : single ? `{${runs.map((r) => nice(r.lo)).join(", ")}}` : parts.join(" ∪ ");
    // A repeating equation: its general form (x = π/6 + 2πk), since the list only covers -60 to 60.
    let general = null;
    if (period && op === "=" && period.base.length) {
      const P = nice(period.P);
      const step = /^[\d.]+$/.test(P) || P === "π" || /^\d+π$/.test(P) ? `${P === "1" ? "" : P}k` : `(${P})k`;
      general = period.base.map((b) => `${v} = ${Math.abs(b) < 1e-9 ? "" : nice(b) + " + "}${step}`).join(" or ") + ", for any integer k";
      answer = general;
    }
    const words = runs.map((r) => {
      if (r.lo === r.hi) return `${v} = ${nice(r.lo)}`;
      if (r.lo === -Infinity && r.hi === Infinity) return "every real number";
      if (r.lo === -Infinity) return `${v} ${r.hiIn ? "≤" : "<"} ${nice(r.hi)}`;
      if (r.hi === Infinity) return `${v} ${r.loIn ? "≥" : ">"} ${nice(r.lo)}`;
      return `${nice(r.lo)} ${r.loIn ? "≤" : "<"} ${v} ${r.hiIn ? "≤" : "<"} ${nice(r.hi)}`;
    }).join(" or ");
    return { v, op, left, right, text, pieces, points, runs, answer, words: general ? "" : words, rounded, same, nice, period: period ? nice(period.P) : null };
  }

  /** The answer on a number line: shaded stretches, filled dots for included ends, open ones for left out. */
  function numberLine(r) {
    if (r.period || !r.runs.length || r.runs.length > 8) return null;
    const ends = [];
    for (const u of r.runs) for (const x of [u.lo, u.hi]) if (Number.isFinite(x)) ends.push(x);
    if (!ends.length) ends.push(0);
    let lo = Math.min(...ends), hi = Math.max(...ends);
    const pad = Math.max(1, (hi - lo) * 0.2);
    lo -= pad; hi += pad;
    const W = 560, H = 64, L = 20, Rt = W - 20, Y = 30;
    const sx = (x) => L + ((Math.max(lo, Math.min(hi, x)) - lo) / (hi - lo)) * (Rt - L);
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("class", "ineq-line");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `Number line: ${r.answer}`);
    const mk = (tag, attrs, text) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (text != null) n.textContent = text; svg.appendChild(n); return n; };
    mk("line", { x1: L - 12, y1: Y, x2: Rt + 12, y2: Y, class: "nl-axis" });
    mk("path", { d: `M${L - 12} ${Y} l7 -5 v10 z M${Rt + 12} ${Y} l-7 -5 v10 z`, class: "nl-arrow" });
    for (const u of r.runs) {
      const a = Number.isFinite(u.lo) ? sx(u.lo) : L - 12, b = Number.isFinite(u.hi) ? sx(u.hi) : Rt + 12;
      if (u.lo !== u.hi) mk("line", { x1: a, y1: Y, x2: b, y2: Y, class: "nl-on" });
    }
    // Each end once (x ≠ 2 ends two stretches), and a label that would sit on the one before goes above the line.
    const drawn = new Set(), labels = [];
    const dot = (x, filled) => {
      const t = r.nice(x);
      if (drawn.has(t)) return;
      drawn.add(t);
      mk("circle", { cx: sx(x), cy: Y, r: 5.5, class: filled ? "nl-dot" : "nl-open" });
      const need = 30 + t.length * 3;
      const free = (row) => !labels.some((q) => q.row === row && Math.abs(q.x - sx(x)) < need);
      const row = free(0) ? 0 : free(1) ? 1 : null; // below the line, else above it, else no label (the dot still shows)
      if (row !== null) { mk("text", { x: sx(x), y: row ? Y - 12 : Y + 24, class: "nl-label", "text-anchor": "middle" }, t); labels.push({ x: sx(x), row }); }
    };
    for (const u of r.runs) {
      if (Number.isFinite(u.lo)) dot(u.lo, u.loIn);
      if (Number.isFinite(u.hi) && u.hi !== u.lo) dot(u.hi, u.hiIn);
    }
    return svg;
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
    const t = el("h2", null, "Solve an equation or inequality"); t.id = "ineq-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    const box = el("input", "text-in");
    box.type = "text"; box.spellcheck = false; box.autocomplete = "off";
    box.placeholder = "Like (x - 1)(x + 2)/(x - 3) >= 0, x^2 > 4x + 5 or 2^x = 8";
    box.setAttribute("aria-label", "Equation or inequality");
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
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); }); // a drag that ends outside doesn't close it
    box.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });

    go.onclick = () => {
      try { localStorage.setItem("nh-ineq", box.value.slice(0, 500)); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let r;
      const asked = box.value.trim();
      try { r = solve(asked); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't solve it: ${e?.message || e}`)); return; }
      const ans = el("p", "ineq-answer");
      ans.append(el("strong", null, "Answer: "), document.createTextNode(r.answer));
      out.append(ans);
      if (r.words && r.answer !== "no solution" && r.answer !== "all real numbers") out.append(el("p", "ineq-words", `That is, ${r.words}.`));
      // The answer on a number line.
      const line = numberLine(r);
      if (line) out.append(line);
      // The sign chart: each piece with its test point, and the points between them.
      if (r.rounded) out.append(el("p", "msg-line", "Some endpoints are rounded decimals: the exact values are the zeros of the expression."));
      if (r.same) out.append(el("p", "msg-line", "Both sides are equal for every x where they're defined."));
      if (r.period && r.op !== "=") out.append(el("p", "msg-line", `The pattern repeats every ${r.period}; the answer lists it between -60 and 60.`));
      const tbl = el("table", "ineq-chart");
      const cap = el("caption", null, `Sign of ${r.text === r.left ? r.left : `${r.left} - (${r.right})`}`);
      tbl.append(cap);
      const head = el("tr"), signs = el("tr"), tests = el("tr");
      head.append(el("th", null, "Where")); signs.append(el("th", null, "Sign")); tests.append(el("th", null, "Test"));
      const end = (x) => (x === -Infinity ? "-∞" : x === Infinity ? "∞" : r.nice(x));
      // A wave has dozens of pieces: the chart shows the first 15 (the answer has them all).
      const SHOW = 15;
      r.pieces.slice(0, SHOW).forEach((pc, i) => {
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
      if (r.pieces.length > SHOW) out.append(el("p", "msg-line", `The chart shows the first ${SHOW} of ${r.pieces.length} pieces.`));
      out.append(el("p", "msg-line", `Shaded: where ${r.left} ${r.op.replace("<=", "≤").replace(">=", "≥")} ${r.right}. Found numerically (closely between -60 and 60, and checked out to a million), so check a surprising answer by hand.`));
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to solve it"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me how to solve ${asked} by hand, step by step${r.op === "=" ? "" : ": move everything to one side, find the critical points, make a sign chart, and write the answer in interval notation"}. (My computer got ${r.answer}.)`;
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
