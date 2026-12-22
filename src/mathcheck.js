// New Horizon 0.8: Check my math steps. Type your work one step a line (2(x + 3) = 10, then 2x + 6 = 10, then
// x = 2) and New Horizon checks, on this computer and without a model, that each line means the same as the
// one before: expressions are compared at random numbers, and an equation's solutions are found numerically
// and compared, so a lost or an extra solution is caught (dividing by x, squaring both sides). It points at the
// first step that changes the answer; "Ask why" asks the model for a hint about that step, not the answer.
// Go anywhere → "Check my math steps".
(() => {
  "use strict";
  const FUNCS = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan, sec: (x) => 1 / Math.cos(x), csc: (x) => 1 / Math.sin(x), cot: (x) => 1 / Math.tan(x),
    asin: Math.asin, acos: Math.acos, atan: Math.atan, arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
    sqrt: Math.sqrt, cbrt: Math.cbrt, ln: Math.log, log: Math.log10, exp: Math.exp, abs: Math.abs,
  };
  const NAMES = Object.keys(FUNCS).sort((a, b) => b.length - a.length);

  /** Plain ASCII for the parser: × ÷ − √ ² π and friends. */
  function tidy(s) {
    return String(s)
      .replace(/[×·∙⋅]/g, "*").replace(/÷/g, "/").replace(/[−–—]/g, "-")
      .replace(/²/g, "^2").replace(/³/g, "^3").replace(/⁴/g, "^4")
      .replace(/π/g, "pi").replace(/√/g, "sqrt").replace(/∛/g, "cbrt")
      .replace(/\*\*/g, "^").replace(/\+\/-|\+-/g, "±")
      .replace(/(\d),(?=\d{3}(?!\d))/g, "$1") // 1,000 is a thousand, not two answers
      .replace(/\s+/g, " ").trim();
  }

  function tokens(s) {
    const out = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === " ") { i++; continue; }
      const num = s.slice(i).match(/^(\d+\.?\d*|\.\d+)/);
      if (num) { out.push({ t: "n", v: parseFloat(num[1]) }); i += num[1].length; continue; }
      if (/[a-z]/i.test(c)) {
        const word = s.slice(i).match(/^[a-z]+/i)[0];
        let w = word.toLowerCase(), k = 0;
        // A word is functions, pi and single-letter variables run together: "sinx" → sin x, "2xy" → x y.
        while (k < w.length) {
          const rest = w.slice(k);
          const f = NAMES.find((n) => rest.startsWith(n));
          if (f) {
            // log_2(8) or log2(8): a log with its base
            if (f === "log" && k + 3 === w.length) {
              const b = s.slice(i + word.length).match(/^_?(\d+\.?\d*)/);
              if (b) { out.push({ t: "f", v: "log", base: parseFloat(b[1]) }); i += b[0].length; k += 3; continue; }
            }
            out.push({ t: "f", v: f }); k += f.length; continue;
          }
          if (rest.startsWith("pi")) { out.push({ t: "n", v: Math.PI }); k += 2; continue; }
          if (rest[0] === "e") { out.push({ t: "n", v: Math.E }); k += 1; continue; } // e is always 2.718…
          out.push({ t: "v", v: word[k] }); k += 1;
        }
        i += word.length;
        continue;
      }
      if ("+-*/^()|!".includes(c)) { out.push({ t: c }); i++; continue; }
      if (c === "[" || c === "{") { out.push({ t: "(" }); i++; continue; }
      if (c === "]" || c === "}") { out.push({ t: ")" }); i++; continue; }
      throw new Error(`"${c}" isn't something New Horizon can read here`);
    }
    return out;
  }

  /** a^b, with the real odd root of a negative number: (-8)^(1/3) = -2, (-8)^(2/3) = 4 (as graph.js draws it). */
  function powReal(a, b) {
    if (a >= 0 || Number.isInteger(b)) return Math.pow(a, b);
    for (const q of [3, 5, 7, 9]) {
      const p = Math.round(b * q);
      if (Math.abs(b * q - p) < 1e-9) return (p % 2 ? -1 : 1) * Math.pow(-a, b);
    }
    return NaN;
  }
  /** "2(x + 3)^2 - ln x" → a function of {x: …}, and the variables it uses. */
  function parse(src) {
    const toks = tokens(tidy(src));
    let p = 0;
    const vars = new Set();
    const peek = () => toks[p];
    const take = (t) => { if (toks[p]?.t !== t) throw new Error(`expected ${t}`); return toks[p++]; };
    const startsPrimary = (k) => k && (k.t === "n" || k.t === "v" || k.t === "f" || k.t === "(" || k.t === "|");
    function expr() {
      let a = term();
      while (peek() && (peek().t === "+" || peek().t === "-")) {
        const op = toks[p++].t, b = term(), l = a;
        a = op === "+" ? (s) => l(s) + b(s) : (s) => l(s) - b(s);
      }
      return a;
    }
    function term() {
      let a = unary();
      for (;;) {
        const k = peek();
        if (k && (k.t === "*" || k.t === "/")) {
          p++;
          const b = unary(), l = a;
          a = k.t === "*" ? (s) => l(s) * b(s) : (s) => l(s) / b(s);
        } else if (startsPrimary(k) && !(k.t === "|" && absDepth > 0)) {
          const b = power(), l = a; // 2x, 3(x + 1), (x + 1)(x - 1)
          a = (s) => l(s) * b(s);
        } else return a;
      }
    }
    function unary() {
      const k = peek();
      if (k && k.t === "-") { p++; const a = unary(); return (s) => -a(s); }
      if (k && k.t === "+") { p++; return unary(); }
      return power();
    }
    function power() {
      const a = postfix();
      if (peek()?.t === "^") { p++; const b = unary(); return (s) => powReal(a(s), b(s)); }
      return a;
    }
    function postfix() {
      let a = primary();
      while (peek()?.t === "!") {
        p++;
        const l = a;
        a = (s) => { const n = l(s); if (!(n >= 0 && n <= 170 && Number.isInteger(n))) return NaN; let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
      }
      return a;
    }
    let absDepth = 0;
    function primary() {
      const k = toks[p++];
      if (!k) throw new Error("the line ends too soon");
      if (k.t === "n") return () => k.v;
      if (k.t === "v") { vars.add(k.v); return (s) => s[k.v]; }
      if (k.t === "(") { const a = expr(); take(")"); return a; }
      if (k.t === "|") { absDepth++; const a = expr(); absDepth--; take("|"); return (s) => Math.abs(a(s)); }
      if (k.t === "f") {
        let fn = FUNCS[k.v];
        // sin^-1 x is arcsin x (precalculus notation), not 1/sin x
        if (peek()?.t === "^" && toks[p + 1]?.t === "-" && toks[p + 2]?.t === "n" && toks[p + 2].v === 1 && FUNCS["a" + k.v] && /^(sin|cos|tan)$/.test(k.v)) {
          p += 3;
          fn = FUNCS["a" + k.v];
        }
        // sin^2 x, sin(x), sin x
        let pow = null;
        if (peek()?.t === "^") { p++; const e = unary(); pow = e; }
        let arg;
        if (peek()?.t === "(") arg = primary();
        else {
          // sin 2x, ln 3x: the argument runs on through numbers and letters (sin x cos x stops at cos)
          arg = power();
          while (peek() && (peek().t === "v" || peek().t === "n")) { const l = arg, r = power(); arg = (s) => l(s) * r(s); }
        }
        const base = k.base;
        const g = base ? (s) => Math.log(arg(s)) / Math.log(base) : (s) => fn(arg(s));
        return pow ? (s) => Math.pow(g(s), pow(s)) : g;
      }
      throw new Error("something is missing before this");
    }
    const f = expr();
    if (p < toks.length) throw new Error("there's more here than New Horizon could read");
    return { f, vars: [...vars].sort() };
  }

  /** "a = b = c" → [a, b, c]; <=, >= and == aren't equals signs (a line with them isn't read). */
  function splitEquals(t) {
    if (/[<>!]=|==|[<>≤≥≠]/.test(t)) throw new Error("New Horizon checks = only, not < or >");
    return t.split("=");
  }

  // ---- reading a line ----
  const LEAD = /^(?:step\s*\d+\s*[:.)]?|\d+\s*[.)]\s+|[*•]\s+|(?:so|then|therefore|thus|hence)\b[,:]?|[∴⇒→]|=>|->)\s*/i;
  /** A word that is writing, not math: three or more letters that aren't functions run together ("both", "add"). */
  function isProse(word) {
    let w = word.toLowerCase(), single = 0;
    if (w === "and" || w === "or") return false;
    while (w) {
      const f = NAMES.find((n) => w.startsWith(n)) || (w.startsWith("pi") ? "pi" : null);
      if (f) { w = w.slice(f.length); continue; }
      single++;
      w = w.slice(1);
    }
    return single >= 3;
  }
  /** "3x = 15 (add 4 to both sides)", "x = 5 is the answer" → the math part. */
  function dropWords(s) {
    const m = [...s.matchAll(/[a-z]+/gi)].find((x) => isProse(x[0]));
    if (!m) return s;
    let cut = s.slice(0, m.index);
    const open = cut.lastIndexOf("("), shut = cut.lastIndexOf(")");
    if (open > shut) cut = cut.slice(0, open); // the note was in brackets
    cut = cut.replace(/[\s,;:(-]+$/, "");
    // "x = 5 is the answer": short words just before the note go too ("is", "so"), not ln or pi
    for (let m2; (m2 = cut.match(/\s([a-z]{2})\s*$/i)) && !["ln", "pi"].includes(m2[1].toLowerCase());) cut = cut.slice(0, m2.index);
    return cut.trim();
  }
  /** One line of work → {kind: "expr"|"eq"|"roots"|"chain", …}, or {kind: "unread", why}. */
  function readLine(raw) {
    let s = String(raw).trim();
    for (let i = 0; i < 3; i++) s = s.replace(LEAD, "").trim();
    const before = tidy(s);
    s = dropWords(before);
    s = s.replace(/[.;]+$/, "").trim();
    if (!s) return before.includes("=") ? { kind: "unread", why: "it reads as words" } : null;
    const attempt = (t) => {
      // x - 1 = 3 or x - 1 = -3: every part an equation in the same letter → all their solutions together
      const either = t.split(/\s+(?:or|and)\s+/i);
      if (either.length > 1 && either.every((x) => x.includes("=")) && !/^[a-z]\s*=\s*[^=]*$/i.test(either[1])) {
        const each = either.map(attempt);
        const sols = each.map((l) => (l && (l.kind === "eq" || l.kind === "roots") ? solutions(l) : null));
        if (sols.every((x) => x && !x.all && x.v === sols[0].v)) return { kind: "roots", vars: [sols[0].v], values: sols.flatMap((x) => x.set) };
        throw new Error("each part of an \"or\" should be an equation in the same letter");
      }
      const cont = /^=/.test(t); // "= 2x + 6": the expression before goes on
      const body = cont ? t.slice(1) : t;
      const parts = splitEquals(body).map((x) => x.trim());
      if (parts.some((x) => !x)) throw new Error("one side of = is empty");
      // x = 2 or x = -3 | x = 2, -3 | x = ±2
      const sol = body.match(/^([a-z])\s*=\s*(.+)$/i);
      // x = 2 | x = 2 or x = -3 | x = 2, -3 | x = ±4 | x = (6 ± sqrt(20))/2: answers given as numbers
      if (!cont && sol && !sol[2].includes("=") || (!cont && sol && /\bor\b|\band\b|,/.test(sol[2]))) {
        const v = sol[1];
        const vals = [], decs = [];
        let numbers = true;
        for (let piece of sol[2].split(/\s*(?:\bor\b|\band\b|,)\s*/i)) {
          piece = piece.replace(new RegExp(`^${v}\\s*=`, "i"), "").trim();
          // how many decimals were typed (x = 0.33): a rounded answer is compared at that many places
          const typed = piece.replace(/^[±+-]/, "").match(/^\d*\.(\d+)$/);
          const options = piece.includes("±") ? [piece.replace("±", "+"), piece.replace("±", "-")] : [piece];
          for (const o of options) {
            const e = parse(o);
            if (e.vars.length) { numbers = false; break; }
            vals.push(e.f({}));
            decs.push(typed ? typed[1].length : null);
          }
          if (!numbers) break;
        }
        if (numbers && vals.length && vals.every(Number.isFinite)) return { kind: "roots", vars: [v], values: vals, decs };
      }
      const exprs = parts.map(parse);
      const vars = [...new Set(exprs.flatMap((e) => e.vars))].sort();
      if (cont) return { kind: "chain", cont: true, exprs, vars };
      if (parts.length === 1) return { kind: "expr", exprs, vars };
      if (parts.length === 2) return { kind: "eq", f: (s) => exprs[0].f(s) - exprs[1].f(s), exprs, vars };
      return { kind: "chain", exprs, vars };
    };
    try { return attempt(s); } catch (err) {
      // "2x = 4 (subtract 6 from both sides)": leave a note in words off the end
      const bare = s.replace(/\s*\((?=[^()]*[a-z]{3,})[^()]*\)\s*$/i, "").replace(/\s+(?:because|since|by|using)\b.*$/i, "").trim();
      if (bare && bare !== s) { try { return attempt(bare); } catch { /* below */ } }
      return { kind: "unread", why: String(err.message || err) };
    }
  }

  // ---- comparing ----
  const rand = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const close = (a, b) => Math.abs(a - b) <= 1e-7 * (1 + Math.abs(a) + Math.abs(b));
  /** Points to try: each variable a few ways (whole numbers, fractions, negatives), skipping where either side has no value. */
  function points(vars, n = 24) {
    const r = rand(12345), out = [];
    for (let i = 0; i < n; i++) {
      const s = {};
      for (const v of vars) s[v] = i < 6 ? [0.5, 1.7, -2.3, 3.1, -0.6, 2.9][i] + 0.13 * vars.indexOf(v) : (r() * 12 - 6);
      out.push(s);
    }
    return out;
  }
  /** Do these two give the same number everywhere both have one? true | false | null (couldn't tell). */
  function same(f, g, vars) {
    let tried = 0;
    for (const s of points(vars)) {
      const a = f(s), b = g(s);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      tried++;
      if (!close(a, b)) return false;
    }
    return tried >= 4 ? true : null;
  }
  /** Is g a constant (non-zero) multiple of f? Moving terms across or multiplying both sides keeps this. */
  function proportional(f, g, vars) {
    let k = null, tried = 0;
    for (const s of points(vars)) {
      const a = f(s), b = g(s);
      // One has a value where the other has none (log(x) + log(x - 2) and log(x(x - 2))): the solutions may differ.
      if (Number.isFinite(a) !== Number.isFinite(b)) return false;
      if (!Number.isFinite(a) || Math.abs(a) < 1e-9) continue;
      const r = b / a;
      if (k === null) k = r; else if (!close(k, r)) return false;
      tried++;
    }
    return tried >= 4 && k !== null && Math.abs(k) > 1e-12 ? true : null;
  }

  const RANGE = 60, STEPS = 12000;
  /** Solutions of f(v) = 0 between -60 and 60: where f changes sign (not at a jump), or touches 0. */
  function solve(f) {
    const at = (x) => { const y = f(x); return Number.isFinite(y) ? y : NaN; };
    const xs = [], ys = [];
    for (let i = 0; i <= STEPS; i++) { const x = -RANGE + (2 * RANGE * i) / STEPS + 1e-9; xs.push(x); ys.push(at(x)); }
    const scale = (i) => { let m = 0; for (let j = Math.max(0, i - 40); j <= Math.min(STEPS, i + 40); j++) if (Number.isFinite(ys[j])) m = Math.max(m, Math.abs(ys[j])); return m; };
    const isZero = (x, i) => { const y = at(x); return Number.isFinite(y) && Math.abs(y) <= 1e-7 * (1 + scale(i)); };
    // A point where the line has no value though it does all around ((x^2 - 4)/(x - 2) at 2): not a solution.
    const hole = (x) => { const r = Math.round(x * 6) / 6; return Math.abs(r - x) < 1e-6 && !Number.isFinite(f(r)); };
    const roots = [];
    const add = (x) => { if (!roots.some((r) => Math.abs(r - x) < 1e-5 * (1 + Math.abs(x)))) roots.push(x); };
    for (let i = 0; i < STEPS; i++) {
      const a = ys[i], b = ys[i + 1];
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (a === 0) { if (!hole(xs[i])) add(xs[i]); continue; }
      if (a * b < 0) {
        let lo = xs[i], hi = xs[i + 1], flo = a;
        for (let k = 0; k < 80; k++) { const m = (lo + hi) / 2, fm = at(m); if (!Number.isFinite(fm)) break; if (flo * fm <= 0) hi = m; else { lo = m; flo = fm; } }
        const m = (lo + hi) / 2;
        if (isZero(m, i) && !hole(m)) add(m); // a sign change at a jump (1/x at 0) isn't a solution
      } else if (i > 0 && Number.isFinite(ys[i - 1]) && Math.abs(a) <= Math.abs(ys[i - 1]) && Math.abs(a) <= Math.abs(b) && Math.abs(a) < 1e-2 * (1 + scale(i))) {
        // touches 0 without crossing ((x - 2)^2 = 0): the smallest |f| near here
        let lo = xs[i - 1], hi = xs[i + 1];
        for (let k = 0; k < 100; k++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (Math.abs(at(m1)) < Math.abs(at(m2))) hi = m2; else lo = m1; }
        const m = (lo + hi) / 2;
        if (isZero(m, i) && !hole(m)) add(m);
      }
    }
    return roots.sort((x, y) => x - y);
  }
  const nice = (x) => { const r = Math.round(x); if (Math.abs(x - r) < 1e-6) return String(r); for (const d of [2, 3, 4, 5, 6, 8]) { const n = Math.round(x * d); if (Math.abs(x * d - n) < 1e-6) return `${n}/${d}`; } return String(+x.toPrecision(5)); };

  /** The solution set of a line in one variable, or null if it isn't one. */
  function solutions(line) {
    if (!("_sol" in line)) line._sol = solutionsNow(line);
    return line._sol;
  }
  function solutionsNow(line) {
    if (line.kind === "roots") return { v: line.vars[0], set: [...new Set(line.values.map((x) => +x.toPrecision(12)))].sort((a, b) => a - b), all: false };
    if (line.kind !== "eq" || line.vars.length !== 1) return null;
    const v = line.vars[0];
    const f = (x) => line.f({ [v]: x });
    if (same(line.exprs[0].f, line.exprs[1].f, line.vars)) return { v, set: [], all: true };
    return { v, set: solve(f), all: false };
  }
  /** How line b follows from line a: {status: "ok"|"wrong"|"unknown", note}. */
  function compare(a, b) {
    // expressions: the last thing written before, against the first thing now
    const lastExpr = (l) => (l.kind === "expr" || l.kind === "chain" ? l.exprs[l.exprs.length - 1] : null);
    if (b.kind === "chain" || (b.kind === "expr" && lastExpr(a))) {
      const prev = b.cont || b.kind === "expr" ? lastExpr(a) : null;
      const list = prev ? [prev, ...b.exprs] : b.exprs;
      if (list.length < 2) return { status: "unknown", note: "" };
      const vars = [...new Set(list.flatMap((e) => e.vars))].sort();
      for (let i = 1; i < list.length; i++) {
        const r = same(list[i - 1].f, list[i].f, vars);
        if (r === false) return { status: "wrong", note: i === 1 && prev ? "This isn't equal to the line before." : "The two sides of this = aren't equal." };
        if (r === null) return { status: "unknown", note: "New Horizon couldn't try numbers here." };
      }
      return { status: "ok", note: "" };
    }
    const eqLike = (l) => l.kind === "eq" || l.kind === "roots";
    if (!eqLike(a) || !eqLike(b)) return { status: "unknown", note: "A new part of the work starts here." };
    // Same equation moved around or multiplied through: one is a constant multiple of the other. In one letter
    // the solutions are compared anyway, which also catches a point where one has no value ((x^2 - 4)/(x - 2)).
    if (a.kind === "eq" && b.kind === "eq" && [...new Set([...a.vars, ...b.vars])].length > 1) {
      const vars = [...new Set([...a.vars, ...b.vars])].sort();
      if (proportional(a.f, b.f, vars)) return { status: "ok", note: "" };
    }
    const sa = solutions(a), sb = solutions(b);
    if (!sa || !sb) return { status: "unknown", note: "New Horizon checks equations in one letter only." };
    if (sa.v !== sb.v) return { status: "unknown", note: "" };
    const v = sa.v;
    const list = (xs) => xs.slice(0, 4).map((x) => `${v} = ${nice(x)}`).join(" and ") + (xs.length > 4 ? ` and ${xs.length - 4} more` : "");
    if (sa.all && sb.all) return { status: "ok", note: "" };
    if (sa.all !== sb.all) return { status: "wrong", note: sa.all ? `The line before is true for every ${v}, and this one isn't.` : `This is true for every ${v}, and the line before isn't.` };
    const has = (xs, x) => xs.some((y) => Math.abs(y - x) < 1e-5 * (1 + Math.abs(x)));
    // A listed answer outside -60..60 (x = ±70) is checked in the other line itself.
    const solves = (l, x) => {
      if (l.kind === "roots") return has(l.values, x);
      // at the nearby simple number when there is one (2, not 1.9999999999999996), where a gap shows
      const snap = Math.round(x * 6) / 6;
      if (Math.abs(snap - x) < 1e-6) x = snap;
      const y = l.f({ [v]: x });
      if (!Number.isFinite(y)) return false;
      const near = Math.max(Math.abs(l.f({ [v]: x + 0.5 })) || 0, Math.abs(l.f({ [v]: x - 0.5 })) || 0);
      return Math.abs(y) <= 1e-7 * (1 + near);
    };
    let lost = sa.set.filter((x) => !has(sb.set, x) && !solves(b, x)), extra = sb.set.filter((x) => !has(sa.set, x) && !solves(a, x));
    // x = 0.33 for 1/3: a rounded answer matches when each typed value rounds the true one at its own places.
    if (b.kind === "roots" && lost.length && lost.length === extra.length && (b.decs || []).some((d) => d != null)) {
      const placesOf = (x) => { const i = b.values.findIndex((y) => Math.abs(y - x) < 1e-12); return i >= 0 ? b.decs[i] : null; };
      const left = [...lost];
      const matched = extra.every((x) => {
        const d = placesOf(x);
        if (d == null) return false;
        const i = left.findIndex((y) => Math.abs(y - x) <= 0.5 * 10 ** -d + 1e-12);
        if (i < 0) return false;
        left.splice(i, 1);
        return true;
      });
      if (matched) return { status: "ok", note: "Rounded." };
    }
    if (!lost.length && !extra.length) return { status: "ok", note: sa.set.length || sb.set.length ? "" : "Neither has a solution between -60 and 60." };
    // sin x = 0.5 → x = π/6: one of many; fine when the question asks for one.
    if (lost.length && !extra.length && sb.set.length && sa.set.length > 4) return { status: "unknown", note: `This is one of many solutions (the line before has ${sa.set.length} between -60 and 60). Fine if the question asks for one, like the one between 0 and 2π.` };
    if (lost.length && !extra.length) return { status: "wrong", note: `A solution was lost here: ${list(lost)} solves the line before but not this one.` };
    if (extra.length && !lost.length) return { status: "wrong", note: `An answer was added here: ${list(extra)} solves this but not the line before. (Squaring both sides, multiplying by ${v} or cancelling a factor can do this; check each answer in the first line.)` };
    return { status: "wrong", note: `This has different solutions: ${list(sa.set) || "none"} before, ${list(sb.set) || "none"} now.` };
  }

  /** The whole check: one result per line. */
  function check(text) {
    const out = [];
    let prev = null;
    let lines = String(text).split("\n");
    // "- x^2 - 4 = 0" over "- x = 2 or x = -2": a list with dashes, not minus signs (one line alone is a minus)
    if (lines.filter((l) => /^\s*-\s+\S/.test(l)).length >= 2) lines = lines.map((l) => l.replace(/^(\s*)-\s+/, "$1"));
    for (const raw of lines) {
      const line = readLine(raw);
      if (!line) continue;
      if (line.kind === "unread") { out.push({ text: raw.trim(), status: "unread", note: `New Horizon couldn't read this line (${line.why}).` }); continue; }
      if (!prev) { out.push({ text: raw.trim(), status: "start", note: "" }); prev = line; continue; }
      const r = compare(prev, line);
      out.push({ text: raw.trim(), ...r });
      // A wrong expression keeps going from what was written (each step is judged against the one just before).
      prev = line.kind === "chain" && line.cont ? { ...line, kind: "chain" } : line;
    }
    return out;
  }

  // ---- the window ----
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const MARK = { ok: "✓", wrong: "✗", unknown: "?", unread: "?", start: "•" };
  function open(initial = "") {
    const already = document.querySelector(".math-panel");
    if (already) { const b = already.querySelector("textarea"); if (initial) b.value = initial; b.focus(); return null; }
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "math-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Check my math steps"); t.id = "math-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    p.append(h, el("p", "panel-sub", "Write your work one step a line, like 2(x + 3) = 10, then 2x + 6 = 10, then x = 2. Each line is checked against the one before, on this computer. Use ^ for powers, sqrt( ) and ln( ) or log( ), and | | for absolute value."));
    const box = el("textarea", "text-in math-box");
    box.rows = 7; box.spellcheck = false;
    box.placeholder = "x^2 - 5x + 6 = 0\n(x - 2)(x - 3) = 0\nx = 2 or x = 3";
    box.value = initial || (() => { try { return localStorage.getItem("nh-math-steps") || ""; } catch { return ""; } })();
    box.setAttribute("aria-label", "Your steps");
    const row = el("div", "btn-row");
    const go = el("button", "btn-primary small", "Check"); go.type = "button";
    row.append(go);
    const out = el("ol", "math-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(box, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const close = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); close(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = close;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) close(); }); // a drag that ends outside doesn't close it
    go.onclick = () => {
      try { localStorage.setItem("nh-math-steps", box.value.slice(0, 5000)); } catch { /* full */ }
      const res = check(box.value);
      out.replaceChildren();
      foot.replaceChildren();
      if (!res.length) { out.append(el("li", "math-line", "Write some steps first.")); return; }
      let firstWrong = -1;
      res.forEach((r, i) => {
        const li = el("li", `math-line ${r.status}`);
        const mark = el("span", "math-mark", MARK[r.status]);
        mark.setAttribute("aria-label", { ok: "follows", wrong: "doesn't follow", unknown: "not checked", unread: "not read", start: "start" }[r.status]);
        li.append(mark, el("code", "math-text", r.text));
        if (r.note) li.append(el("span", "math-note", r.note));
        out.append(li);
        if (r.status === "wrong" && firstWrong < 0) firstWrong = i;
      });
      const wrong = res.filter((r) => r.status === "wrong").length;
      const okN = res.filter((r) => r.status === "ok").length;
      const sum = el("p", "msg-line", firstWrong >= 0
        ? `Step ${firstWrong + 1} is where it goes wrong${wrong > 1 ? " first" : ""}. Each step is checked against the one before, so later steps may be right from there on.`
        : okN ? "Every step New Horizon could check follows from the one before." : "Nothing here could be checked against a line before it.");
      foot.append(sum);
      if (firstWrong >= 0 && typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask why (a hint, not the answer)"); ask.type = "button";
        ask.onclick = () => {
          const steps = res.map((r, i) => `${i + 1}. ${r.text}${i === firstWrong ? "   ← this step" : ""}`).join("\n");
          close();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Here is my math work. Step ${firstWrong + 1} doesn't follow from the step before it (${res[firstWrong].note}). ` +
            `Explain what went wrong in that step and give me a hint to fix it, but don't give me the final answer.\n\n${steps}`;
          els.prompt.dispatchEvent(new Event("input"));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    box.focus();
    return { box, go, out, close };
  }

  /**
   * For a question with math work in it (two or more lines with =): what the checker found, as a note that goes
   * with the question, so a small model doesn't miss a wrong step or call a right one wrong. "" when there's
   * nothing to say.
   */
  const CODE = /```|^\s*(?:for|while|if|elif|else|def|let|const|var|function|return|print|import|from|class|int|float|double|string|bool|public|private|static|void|#include)\b|[{};]\s*$|[+\-*/]=|==|!=|\+\+|--\s*$|\w\[\w*\]\s*=|[A-Za-z_]\w*\.[A-Za-z_]\w*\s*=|^\s{2,}\S/m;
  const ONE_PIECE_OF_WORK = /\b(?:steps?|my work|worked|solv(?:e|ed|ing) it|where did i|mistake|went wrong|check (?:my|this|it)|is (?:this|it) right|correct\?)/i;
  function noteFor(text) {
    const t = String(text || "");
    const lines = t.split("\n").filter((l) => l.trim());
    if (lines.length < 2 || lines.length > 40 || lines.filter((l) => l.includes("=")).length < 2) return "";
    // Code (x = x + 1 is a step in a loop, not in algebra) gets no note.
    if (CODE.test(t)) return "";
    // "1. 2x + 3 = 7" / "2. x^2 - 4 = 0": separate problems, unless the question says it's one piece of work.
    if (lines.filter((l) => /^\s*(?:\d+|[a-h])\s*[.)]\s/i.test(l)).length >= 2 && !ONE_PIECE_OF_WORK.test(t)) return "";
    let res;
    try { res = check(lines.join("\n")); } catch { return ""; }
    const judged = res.filter((r) => r.status === "ok" || r.status === "wrong");
    if (!judged.length || res.filter((r) => r.status !== "unread").length < 2) return "";
    const wrong = res.findIndex((r) => r.status === "wrong");
    if (wrong >= 0) return `(A step checker on this computer compared each line of the work above with the line before. The first line that doesn't follow is "${res[wrong].text}": ${res[wrong].note} Check this yourself before you answer.)`;
    if (judged.every((r) => r.status === "ok")) return "(A step checker on this computer compared each line of the work above with the line before, and each one it could check follows. Don't call a step wrong unless you're sure.)";
    return "";
  }

  window.NHMath = { parse, readLine, check, solve, open, noteFor };
})();
