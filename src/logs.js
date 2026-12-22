"use strict";
// 0.8: Logarithms (Go anywhere, and Math tools): expand one log of a product, quotient, power or root into a sum
// of simpler logs (log₂(8x³/y) = 3 + 3log₂(x) − log₂(y)), or condense a sum of logs into one
// (2ln(x) + (1/2)ln(y) − 3ln(z) = ln(x²√y/z³)). Every answer is checked at many positive values on this
// computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const SUB = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", ".": "." };
  const SUP = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "-": "⁻" };

  // Small exact fractions for exponents and coefficients.
  const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
  const F = (n, d = 1) => { if (!Number.isFinite(n) || !Number.isFinite(d) || !d) throw new Error("That number is too big to work with here."); if (d < 0) { n = -n; d = -d; } const g = gcd(n, d); return { n: n / g, d: d / g }; };
  const add = (a, b) => F(a.n * b.d + b.n * a.d, a.d * b.d);
  const mul = (a, b) => F(a.n * b.n, a.d * b.d);
  const isZero = (a) => a.n === 0;
  const val = (a) => a.n / a.d;
  const fstr = (a) => (a.d === 1 ? String(a.n) : `${a.n}/${a.d}`);
  /** A decimal like 0.25 as a fraction, or null when it isn't a simple one. */
  function numFrac(text) {
    const x = Number(text);
    if (!Number.isFinite(x)) return null;
    if (Number.isInteger(x)) return Math.abs(x) < 1e15 ? F(x) : null;
    for (let d = 2; d <= 10000; d *= 10) { const n = Math.round(x * d); if (Math.abs(n / d - x) < 1e-12) return F(n, d); }
    return null;
  }

  function tidy(s) {
    return String(s || "")
      .replace(/[−–]/g, "-").replace(/[·×⋅]/g, "*").replace(/÷/g, "/")
      .replace(/²/g, "^2").replace(/³/g, "^3")
      .replace(/√\s*\(/g, "sqrt(").replace(/√\s*([a-z0-9.]+)/gi, "sqrt($1)").replace(/∛\s*\(/g, "cbrt(").replace(/∛\s*([a-z0-9.]+)/gi, "cbrt($1)")
      .replace(/\blog\s+base\s+(\d+(?:\.\d+)?|e)\s+of\s+/gi, "log_$1 ")
      .toLowerCase().trim();
  }

  /** The base of a log written "ln", "log", "log2", "log_2" or "log_(2)": "e", 10 or the number. */
  function readBase(fn, b) {
    if (fn === "ln") return "e";
    if (b == null || b === "") return 10;
    if (b === "e") return "e";
    const x = Number(b);
    if (!(x > 0) || x === 1) throw new Error("A log's base has to be positive and not 1.");
    return x;
  }
  /** The log at the start of str: { base, len } or null. "ln2x" is ln of 2x; "log28" is log of 28; "log2(8)" is base 2. */
  function head(str) {
    let m = /^ln\s*/.exec(str);
    if (m) return { base: "e", len: m[0].length };
    m = /^log(?:\s*_\s*\(?\s*(\d+(?:\.\d+)?|e)\s*\)?|(\d+)(?=\s*[(a-z]))?\s*/.exec(str);
    if (!m) return null;
    return { base: readBase("log", m[1] ?? m[2]), len: m[0].length };
  }
  const logName = (b) => (b === "e" ? "ln" : b === 10 ? "log" : `log${String(b).replace(/./g, (c) => SUB[c] || c)}`);
  const logPlain = (b) => (b === "e" ? "ln" : b === 10 ? "log" : `log_${b}`);

  // ---- A product of factors: { num: fraction, factors: Map(text -> { text, atom, pow }) }

  /** Reads a product, quotient, power or root (no sums at the top) into its number and its factors with powers. */
  function product(src) {
    const s = src.replace(/\s+/g, "");
    let i = 0;
    let num = F(1);
    const factors = new Map();
    const put = (text, atom, pow) => {
      if (isZero(pow)) return;
      const had = factors.get(text);
      if (had) { had.pow = add(had.pow, pow); if (isZero(had.pow)) factors.delete(text); }
      else factors.set(text, { text, atom, pow });
    };
    const putNum = (n, pow) => {
      if (n.n === 1 && n.d === 1) return;
      // A whole-number power of a fraction stays a fraction; any other power is kept as a factor.
      if (pow.d === 1 && Math.abs(pow.n) <= 64) {
        let r = F(1);
        const b = pow.n < 0 ? F(n.d, n.n) : n;
        for (let k = 0; k < Math.abs(pow.n); k++) r = mul(r, b);
        const t = mul(num, r);
        if (Math.abs(t.n) <= 1e15 && t.d <= 1e15) { num = t; return; }
      }
      put(fstr(n), true, pow);
    };
    const closing = (from) => {
      let depth = 0;
      for (let k = from; k < s.length; k++) {
        if (s[k] === "(") depth++;
        else if (s[k] === ")") { depth--; if (!depth) return k; }
      }
      throw new Error("A bracket isn't closed.");
    };
    const exponent = () => {
      if (s[i] !== "^") return F(1);
      i++;
      let m = /^[+-]?\d+(?:\.\d+)?/.exec(s.slice(i));
      if (m) { i += m[0].length; const f = numFrac(m[0]); if (!f) throw new Error("Use a whole number or a fraction as a power."); return f; }
      if (s[i] === "(") {
        const end = closing(i), inner = s.slice(i + 1, end);
        m = /^([+-]?\d+(?:\.\d+)?)(?:\/(\d+))?$/.exec(inner);
        if (!m) throw new Error("Use a number or a fraction like (1/3) as a power: a letter in a power can't be expanded.");
        i = end + 1;
        const f = numFrac(m[1]);
        if (!f) throw new Error("Use a whole number or a fraction as a power.");
        return m[2] ? mul(f, F(1, Number(m[2]))) : f;
      }
      throw new Error("Use a number or a fraction like (1/3) as a power: a letter in a power can't be expanded.");
    };
    const top = [], bottom = [];
    /** One factor at i, with its power, added with the sign of the power given; its text is kept for the check. */
    const factor = (sign) => {
      const from = i;
      factor1(sign);
      (sign.n < 0 ? bottom : top).push(s.slice(from, i));
    };
    const factor1 = (sign) => {
      let m;
      if ((m = /^\d+(?:\.\d+)?/.exec(s.slice(i)))) {
        i += m[0].length;
        const n = numFrac(m[0]);
        if (!n || isZero(n)) throw new Error("The log of 0 isn't defined.");
        putNum(n, mul(exponent(), sign));
        return;
      }
      if ((m = /^(sqrt|cbrt)\(/.exec(s.slice(i)))) {
        const end = closing(i + m[1].length), inner = s.slice(i + m[1].length + 1, end);
        i = end + 1;
        group(inner, mul(mul(F(1, m[1] === "sqrt" ? 2 : 3), exponent()), sign));
        return;
      }
      if (s[i] === "(") {
        const end = closing(i), inner = s.slice(i + 1, end);
        i = end + 1;
        group(inner, mul(exponent(), sign));
        return;
      }
      if ((m = /^[a-z]+/.exec(s.slice(i)))) {
        const word = m[0];
        if (/^(sin|cos|tan|sec|csc|cot|log|ln|exp|abs|sqrt|cbrt)/.test(word)) throw new Error(`Only products, quotients, powers and roots can be expanded here (it has ${word.match(/^(sin|cos|tan|sec|csc|cot|log|ln|exp|abs|sqrt|cbrt)/)[0]}).`);
        // xy is x times y; the power belongs to the last letter.
        for (let k = 0; k < word.length - 1; k++) put(word[k], true, sign);
        i += word.length;
        put(word[word.length - 1], true, mul(exponent(), sign));
        return;
      }
      throw new Error(s[i] ? `New Horizon can't read “${s.slice(i, i + 6)}” there.` : "Something is missing at the end.");
    };
    /** A bracket: a sum stays one factor; a product is opened up. */
    const group = (inner, pow) => {
      if (!inner) throw new Error("A bracket is empty.");
      if (topSum(inner)) { put(`(${inner})`, false, pow); return; }
      if (/^-/.test(inner)) throw new Error("A log needs a positive number inside: there's a minus sign at the front.");
      const r = product(inner);
      if (pow.d !== 1 && r.num.n < 0) throw new Error("A root of a negative number can't go in a log.");
      putNum(r.num, pow);
      for (const f of r.factors.values()) put(f.text, f.atom, mul(f.pow, pow));
    };
    if (topSum(s)) throw new Error("A log of a sum, like log(x + y), can't be expanded: only products, quotients and powers can.");
    if (s[0] === "-") throw new Error("A log needs a positive number inside: there's a minus sign at the front.");
    let side = F(1);
    factor(side);
    while (i < s.length) {
      if (s[i] === "*") { i++; side = F(1); factor(side); }
      else if (s[i] === "/") { i++; side = F(-1); factor(side); }
      else factor(side);
    }
    return { num, factors, plain: `(${top.join("*") || 1})/(${bottom.join("*") || 1})` };
  }
  /** Is there a + or − at the top level (not inside brackets, not a power's sign)? */
  function topSum(s) {
    let depth = 0;
    for (let k = 0; k < s.length; k++) {
      const c = s[k];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (!depth && (c === "+" || c === "-") && k > 0 && s[k - 1] !== "^" && s[k - 1] !== "(") return true;
    }
    return false;
  }

  /** b^k = n for a whole k (|k| up to 60), or null. */
  function powerOf(b, n) {
    if (!Number.isInteger(b) || b < 2 || !Number.isInteger(n) || n < 1) return null;
    let k = 0, x = 1;
    while (x < n && k < 60) { x *= b; k++; }
    return x === n ? k : null;
  }
  /** The largest b^k dividing n: { k, rest }. */
  function splitPower(b, n) {
    if (!Number.isInteger(b) || b < 2 || !Number.isInteger(n) || n < 1) return { k: 0, rest: n };
    let k = 0;
    while (n % b === 0 && k < 60) { n /= b; k++; }
    return { k, rest: n };
  }

  // ---- Text for coefficients and factors

  const coefText = (c, first) => {
    const a = F(Math.abs(c.n), c.d);
    const sign = c.n < 0 ? (first ? "-" : " - ") : first ? "" : " + ";
    const body = a.n === 1 && a.d === 1 ? "" : a.d === 1 ? String(a.n) : `(${fstr(a)})`;
    return { sign, body };
  };
  const supText = (p) => String(p).replace(/./g, (c) => SUP[c] || c);
  /** A factor raised to a positive power, pretty and plain. */
  function powText(f, p) {
    const base = f.atom ? f.text : f.text; // a sum already has its brackets
    if (p.n === 1 && p.d === 1) return { pretty: base, plain: base };
    if (p.n === 1 && p.d === 2) return { pretty: `√${f.atom && base.length > 1 ? `(${base})` : base}`, plain: `sqrt(${base})` };
    if (p.n === 1 && p.d === 3) return { pretty: `∛${f.atom && base.length > 1 ? `(${base})` : base}`, plain: `cbrt(${base})` };
    const wrapped = f.atom && /\//.test(base) ? `(${base})` : base;
    if (p.d === 1) return { pretty: `${wrapped}${supText(p.n)}`, plain: `${wrapped}^${p.n}` };
    return { pretty: `${wrapped}^(${fstr(p)})`, plain: `${wrapped}^(${fstr(p)})` };
  }

  // ---- Numeric check, at many positive values of every letter

  function agree(aPlain, bPlain) {
    const A = NHMath.parse(aPlain), B = NHMath.parse(bPlain);
    const vars = [...new Set([...A.vars, ...B.vars])].filter((v) => v !== "pi" && v !== "e");
    let seed = 7, tested = 0;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let t = 0; t < 60; t++) {
      const at = {};
      for (const v of vars) at[v] = 0.2 + rnd() * 6;
      const a = A.f(at), b = B.f(at);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      tested++;
      if (Math.abs(a - b) > 1e-8 * Math.max(1, Math.abs(a), Math.abs(b))) return { ok: false, at, a, b };
    }
    return { ok: tested > 0, tested, vars };
  }

  // ---- Expand

  /** "log_2(8x^3/y)" -> { pretty, plain, rules, value?, vars, note } */
  function expand(src) {
    const s = tidy(src);
    if (!s) throw new Error("Type one log to expand, like log_2(8x^3/y) or ln(x^2 sqrt(y)).");
    const hd = head(s);
    if (!hd || !s.slice(hd.len).trim()) throw new Error("Start with ln, log or log_2 (any base), then what it's the log of, like log_2(8x^3/y).");
    const b = hd.base;
    let arg = s.slice(hd.len).trim();
    if (arg[0] === "(") {
      let depth = 0, end = -1;
      for (let k = 0; k < arg.length; k++) { if (arg[k] === "(") depth++; else if (arg[k] === ")") { depth--; if (!depth) { end = k; break; } } }
      if (end === arg.length - 1) arg = arg.slice(1, -1);
      else if (end > 0) throw new Error("Only one log can be expanded, with its inside in one pair of brackets: something after the brackets, like ln(x)^2 or log(8)/x, isn't part of the log.");
    }
    if (/[=<>]/.test(arg)) throw new Error("Type just the log, without = or an inequality.");
    const r = product(arg);
    if (r.num.n <= 0) throw new Error("A log needs a positive number inside.");
    const rules = new Set();
    let constant = F(0);
    const terms = []; // { c: fraction, f: factor | null, text }
    const numTerm = (n, sign) => {
      if (n === 1) return;
      if (!Number.isSafeInteger(n)) throw new Error("That number is too big to work with here.");
      const k = powerOf(b, n);
      if (k != null) { constant = add(constant, F(sign * k)); return; }
      const sp = splitPower(b, n);
      if (sp.k) { constant = add(constant, F(sign * sp.k)); terms.push({ c: F(sign), f: { text: String(sp.rest), atom: true } }); return; }
      terms.push({ c: F(sign), f: { text: String(n), atom: true } });
    };
    numTerm(r.num.n, 1);
    numTerm(r.num.d, -1);
    if (r.num.d !== 1) rules.add("quotient");
    const fs = [...r.factors.values()];
    for (const f of fs) {
      if (b === "e" && f.text === "e") { constant = add(constant, f.pow); continue; }
      if (typeof b === "number" && f.atom && f.text === String(b)) { constant = add(constant, f.pow); continue; }
      terms.push({ c: f.pow, f });
    }
    // Rules used, for the steps: a product when two or more pieces sit on one side, a quotient when any is below.
    const ups = terms.filter((t) => t.c.n > 0).length + (constant.n > 0 ? 1 : 0), downs = terms.filter((t) => t.c.n < 0).length + (constant.n < 0 ? 1 : 0);
    if (ups > 1 || downs > 1) rules.add("product");
    if (downs) rules.add("quotient");
    if (fs.some((f) => !(f.pow.d === 1 && Math.abs(f.pow.n) === 1))) rules.add(fs.some((f) => f.pow.d !== 1) ? "root" : "power");
    // Positive terms first, letters in order, then the rest.
    terms.sort((a, z) => (z.c.n > 0) - (a.c.n > 0) || a.f.text.localeCompare(z.f.text));
    const parts = [], plains = [];
    if (!isZero(constant)) { parts.push(fstr(constant).replace(/^-/, "-")); plains.push(`(${fstr(constant)})`); }
    for (const t of terms) {
      const { sign, body } = coefText(t.c, !parts.length);
      const inside = t.f.atom ? `(${t.f.text})` : t.f.text;
      parts.push(`${sign}${body}${logName(b)}${inside}`);
      plains.push(`(${fstr(t.c)})*${logPlain(b)}${inside}`);
    }
    const pretty = parts.length ? parts.join("") : "0";
    const plain = plains.length ? plains.join("+") : "0";
    const original = `${logPlain(b)}(${r.plain})`;
    const check = agree(original, plain);
    if (!check.ok) throw new Error("New Horizon couldn't expand that one reliably: check how it's written.");
    let value = null;
    if (!check.vars.length) { const v = NHMath.parse(original).f({}); if (Number.isFinite(v)) value = v; }
    const lettered = terms.map((t) => t.f).filter((f) => /[a-z]/.test(f.text));
    const evenPow = lettered.some((f) => f.pow.d === 1 && f.pow.n % 2 === 0);
    const pieces = [...new Set(lettered.map((f) => f.text.replace(/^\((.*)\)$/, "$1").replace(/-/g, " - ").replace(/\+/g, " + ").replace(/\s+/g, " ").trim()))];
    const note = pieces.length ? `This holds when ${pieces.join(", ")} ${pieces.length > 1 ? "are" : "is"} positive${evenPow ? " (where one is negative, the left side can still be defined while the right isn't)" : ""}.` : "";
    return { before: `${logName(b)}(${arg})`, pretty, plain, rules: [...rules], value, tested: check.tested, note, base: b };
  }

  // ---- Condense

  /** "2ln(x) + (1/2)ln(y) - 3ln(z)" -> { pretty, plain, rules, value?, note } */
  function condense(src) {
    const s = tidy(src);
    if (!s) throw new Error("Type a sum of logs to condense, like 2ln(x) + (1/2)ln(y) - 3ln(z).");
    if (/[=<>]/.test(s)) throw new Error("Type just the logs, without = or an inequality.");
    let i = 0, base = null, logs = 0;
    const items = []; // { c, arg }
    let constant = F(0);
    const ws = () => { while (s[i] === " ") i++; };
    while (i < s.length) {
      ws();
      let sign = 1;
      if (s[i] === "+" || s[i] === "-") { if (s[i] === "-") sign = -1; i++; ws(); }
      else if (items.length || !isZero(constant)) throw new Error("Put + or − between the terms.");
      let c = null, m;
      if ((m = /^\(\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+)\s*\)/.exec(s.slice(i))) || (m = /^(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+))?/.exec(s.slice(i)))) {
        i += m[0].length;
        c = numFrac(m[1]);
        if (!c) throw new Error("Use whole numbers or fractions as the numbers in front.");
        if (m[2]) { if (!Number(m[2])) throw new Error("A fraction can't have 0 below."); c = mul(c, F(1, Number(m[2]))); }
        ws();
        if (s[i] === "*") { i++; ws(); }
      }
      const hd = head(s.slice(i));
      if (hd) {
        i += hd.len;
        const b = hd.base;
        if (base != null && base !== b) throw new Error(`All the logs need the same base to condense (it has ${logName(base)} and ${logName(b)}).`);
        base = b;
        let arg;
        if (s[i] === "(") {
          let depth = 0, end = -1;
          for (let k = i; k < s.length; k++) { if (s[k] === "(") depth++; else if (s[k] === ")") { depth--; if (!depth) { end = k; break; } } }
          if (end < 0) throw new Error("A bracket isn't closed.");
          arg = s.slice(i + 1, end); i = end + 1;
        } else {
          const a = /^[a-z0-9.]+(?:\^(?:-?\d+(?:\.\d+)?|\(\s*-?\d+(?:\s*\/\s*\d+)?\s*\)))?/.exec(s.slice(i));
          if (!a) throw new Error("Put what each log is of right after it, like ln(x) or ln x.");
          arg = a[0]; i += a[0].length;
        }
        ws();
        if (s[i] === "^") throw new Error("A power of a whole log, like (ln x)², can't be condensed.");
        items.push({ c: mul(c || F(1), F(sign)), arg: arg.trim() });
        logs++;
      } else if (c) {
        constant = add(constant, mul(c, F(sign)));
      } else throw new Error(s[i] ? `New Horizon can't read “${s.slice(i, i + 6)}” there.` : "Something is missing at the end.");
      ws();
    }
    if (!logs) throw new Error("Type at least one log, like ln(x) or log_2(x).");
    // A number on its own is a log too: 3 = log₂(2³).
    let num = F(1);
    const factors = new Map();
    const put = (text, atom, pow) => {
      if (isZero(pow)) return;
      const had = factors.get(text);
      if (had) { had.pow = add(had.pow, pow); if (isZero(had.pow)) factors.delete(text); }
      else factors.set(text, { text, atom, pow });
    };
    const putNum = (n, pow) => {
      if (n.n === 1 && n.d === 1) return;
      if (pow.d === 1 && Math.abs(pow.n) <= 64) {
        let r = F(1);
        const b = pow.n < 0 ? F(n.d, n.n) : n;
        for (let k = 0; k < Math.abs(pow.n); k++) r = mul(r, b);
        if (Math.abs(r.n) > 1e15 || r.d > 1e15) { put(fstr(n), true, pow); return; }
        num = mul(num, r);
      } else put(fstr(n), true, pow);
    };
    const rules = new Set();
    if (items.length > 1 || !isZero(constant)) rules.add(items.some((t) => t.c.n < 0) || constant.n < 0 ? "quotient" : "product");
    if (items.filter((t) => t.c.n > 0).length > 1) rules.add("product");
    if (items.some((t) => !(t.c.d === 1 && Math.abs(t.c.n) === 1)) || !isZero(constant)) rules.add(items.some((t) => t.c.d !== 1) ? "root" : "power");
    for (const t of items) {
      let r;
      try { r = product(t.arg); } catch { r = null; }
      t.plain = r ? r.plain : t.arg;
      if (r) {
        if (r.num.n <= 0) throw new Error("Each log needs a positive number inside.");
        putNum(r.num, t.c);
        for (const f of r.factors.values()) put(f.text, f.atom, mul(f.pow, t.c));
      } else put(`(${t.arg.replace(/\s+/g, "")})`, false, t.c);
    }
    if (!isZero(constant)) {
      if (base === "e") put("e", true, constant);
      else { const bf = numFrac(String(base)); if (bf) putNum(bf, constant); else put(String(base), true, constant); }
    }
    // Text: the number first, then the letters, then brackets; a quotient when any power is negative.
    const fs = [...factors.values()].sort((a, z) => ((a.pow.d !== 1) - (z.pow.d !== 1)) || (z.atom - a.atom) || a.text.localeCompare(z.text));
    const top = [], bottom = [], topP = [], bottomP = [];
    if (num.n !== 1) { top.push(String(Math.abs(num.n))); topP.push(String(Math.abs(num.n))); }
    if (num.d !== 1) { bottom.push(String(num.d)); bottomP.push(String(num.d)); }
    for (const f of fs) {
      const t = powText(f, F(Math.abs(f.pow.n), f.pow.d));
      (f.pow.n > 0 ? top : bottom).push(t.pretty);
      (f.pow.n > 0 ? topP : bottomP).push(t.plain);
    }
    const joinPretty = (a) => a.reduce((acc, x) => (acc && /^[0-9]/.test(x) && /[0-9]$/.test(acc) ? `${acc}·${x}` : acc + x), "");
    const inner = `${top.length ? joinPretty(top) : "1"}${bottom.length ? `/${bottom.length > 1 ? `(${joinPretty(bottom)})` : bottom[0]}` : ""}`;
    const innerPlain = `(${topP.length ? topP.join("*") : "1"})${bottomP.length ? `/(${bottomP.join("*")})` : ""}`;
    const pretty = `${logName(base)}(${inner})`;
    const plain = `${logPlain(base)}(${innerPlain})`;
    const original = items.map((t) => `(${fstr(t.c)})*${logPlain(base)}(${t.plain})`).join("+") + (isZero(constant) ? "" : `+(${fstr(constant)})`);
    const check = agree(original, plain);
    if (!check.ok) throw new Error("New Horizon couldn't condense that one reliably: check how it's written.");
    let value = null;
    if (!check.vars.length) { const v = NHMath.parse(plain).f({}); if (Number.isFinite(v)) value = v; }
    const note = check.vars.length ? `This holds when ${check.vars.join(", ")} ${check.vars.length > 1 ? "are" : "is"} positive (and every log in the sum is defined).` : "";
    const before = items.map((t, k) => { const { sign, body } = coefText(t.c, !k); return `${sign}${body}${logName(base)}(${t.arg})`; }).join("") + (isZero(constant) ? "" : `${constant.n < 0 ? " - " : " + "}${fstr(F(Math.abs(constant.n), constant.d))}`);
    return { before, pretty, plain, rules: [...rules], value, tested: check.tested, note, base };
  }

  const RULES = {
    product: "Product rule: log(ab) = log(a) + log(b)",
    quotient: "Quotient rule: log(a/b) = log(a) − log(b)",
    power: "Power rule: log(aⁿ) = n·log(a)",
    root: "Power rule with roots as powers: √a = a^(1/2), ∛a = a^(1/3)",
  };
  /** Exact whole-number values look whole; others get 6 significant digits. */
  const shown = (v) => (Math.abs(v - Math.round(v)) < 1e-9 ? String(Math.round(v)) : `≈ ${Number(v.toPrecision(6))}`);

  function open(initial = "") {
    if (document.querySelector(".logs-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel logs-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "logs-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Logarithms"); ti.id = "logs-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    const box = el("input", "text-in logs-in"); box.type = "text"; box.autocomplete = "off"; box.spellcheck = false;
    box.placeholder = "log_2(8x^3/y)  or  2ln(x) + (1/2)ln(y) - 3ln(z)"; box.setAttribute("aria-label", "The logs to expand or condense");
    try { box.value = initial || localStorage.getItem("nh-logs") || ""; } catch { box.value = initial || ""; }
    const ex = el("button", "btn-primary small", "Expand"); ex.type = "button";
    const co = el("button", "btn-outline small", "Condense"); co.type = "button";
    const row = el("div", "btn-row"); row.append(ex, co);
    const out = el("div", "logs-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Expand one log into simpler ones, or condense a sum of logs into one. Write log_2( ) for base 2, log( ) for base 10 and ln( ) for base e. Worked out and checked on this computer."), box, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    // Enter picks for you: one log on its own is expanded, a sum of logs (or a number in front) is condensed.
    const wantsCondense = (t) => { const q = tidy(t); return (q.match(/\b(?:ln|log)/g) || []).length > 1 || /^[-+]?\s*\(?\d/.test(q) || /(?:^|[^^\s])\s*[+-]\s*\d+(?:\.\d+)?\s*$/.test(q); };
    box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); (wantsCondense(box.value) ? co : ex).click(); } });

    const run = (how) => {
      try { localStorage.setItem("nh-logs", box.value.slice(0, 300)); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let r;
      try { r = how === "expand" ? expand(box.value) : condense(box.value); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't ${how} it: ${e?.message || e}`)); return; }
      const ans = el("p", "logs-answer");
      ans.append(document.createTextNode(`${r.before} = `), el("strong", null, r.pretty));
      if (r.value != null && !/^-?\d+$/.test(r.pretty)) { const v = shown(r.value); ans.append(document.createTextNode(v[0] === "≈" ? ` ${v}` : ` = ${v}`)); }
      out.append(ans);
      if (r.rules.length) {
        const ul = el("ul", "logs-rules");
        for (const k of Object.keys(RULES).filter((q) => r.rules.includes(q))) ul.append(el("li", null, RULES[k]));
        out.append(el("p", "logs-label", "Rules used"), ul);
      }
      if (r.value != null && typeof r.base === "number" && r.base !== 10 && !Number.isInteger(r.value)) out.append(el("p", "msg-line", `On a calculator: change of base, ${(how === "expand" ? r.before : r.pretty).replace(/^log[₀-₉.]+/, "log")} ÷ log(${r.base}).`));
      out.append(el("p", "msg-line", `${r.note ? r.note + " " : ""}${r.value != null ? "Checked numerically" : `Checked at ${r.tested} sets of positive values`} on this computer.`));
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask for the steps"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to ${how} ${r.before}, naming each log rule as you use it.\n(My computer got ${r.before} = ${r.pretty}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    ex.onclick = () => run("expand");
    co.onclick = () => run("condense");
    box.focus();
    if (box.value.trim()) (wantsCondense(box.value) ? co : ex).click();
    return { box, ex, co, out, close: closeIt };
  }

  window.NHLogs = { expand, condense, open };
})();
