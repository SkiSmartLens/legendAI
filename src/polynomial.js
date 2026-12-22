// Polynomials (Go anywhere): divide one polynomial by another (long division, and synthetic division when
// dividing by x - c), and find the rational zeros with the Rational Zero Theorem, then factor. Exact
// arithmetic with fractions, on this computer and without a model.
(() => {
  // ---------------- fractions ----------------
  const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
  const F = (n, d = 1) => {
    if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) throw new Error("A number is too big or undefined.");
    if (d < 0) { n = -n; d = -d; }
    const g = gcd(n, d) || 1;
    const r = { n: n / g, d: d / g };
    if (!Number.isSafeInteger(r.n) || !Number.isSafeInteger(r.d)) throw new Error("The numbers get too big to work with exactly.");
    return r;
  };
  // Every product is checked before it's reduced: past 2^53 it would already be rounded.
  const big = () => { throw new Error("The numbers get too big to work with exactly."); };
  const x2 = (p, q) => { const r = p * q; if (!Number.isSafeInteger(r)) big(); return r; };
  const add = (a, b) => { const s = x2(a.n, b.d) + x2(b.n, a.d); if (!Number.isSafeInteger(s)) big(); return F(s, x2(a.d, b.d)); };
  const sub = (a, b) => add(a, F(-b.n, b.d));
  const mul = (a, b) => F(x2(a.n, b.n), x2(a.d, b.d));
  const div = (a, b) => { if (b.n === 0) throw new Error("Dividing by zero."); return F(x2(a.n, b.d), x2(a.d, b.n)); };
  const isZero = (a) => a.n === 0;
  const ZERO = F(0), ONE = F(1);
  const fstr = (a) => (a.d === 1 ? String(a.n) : `${a.n}/${a.d}`);
  /** "0.25" -> 1/4, "3" -> 3. */
  function fromDecimal(t) {
    const m = /^(\d*)\.(\d+)$/.exec(t);
    if (!m) return F(Number(t));
    const d = 10 ** m[2].length;
    return F(Number(m[1] || 0) * d + Number(m[2]), d);
  }

  // ---------------- polynomials: arrays of fractions, index = power ----------------
  const trim = (p) => { const q = p.slice(); while (q.length > 1 && isZero(q[q.length - 1])) q.pop(); return q.length ? q : [ZERO]; };
  const deg = (p) => trim(p).length - 1;
  const padd = (a, b) => trim(Array.from({ length: Math.max(a.length, b.length) }, (_, i) => add(a[i] || ZERO, b[i] || ZERO)));
  const pneg = (a) => a.map((c) => F(-c.n, c.d));
  const pmul = (a, b) => {
    const out = Array.from({ length: a.length + b.length - 1 }, () => ZERO);
    a.forEach((x, i) => b.forEach((y, j) => { out[i + j] = add(out[i + j], mul(x, y)); }));
    return trim(out);
  };
  const isConst = (p) => deg(p) === 0;

  /** Text -> polynomial in one letter. Numbers (2, 0.5, 3/4 as division), the letter, + - * / by a number, ^ with a whole power, brackets. */
  function parse(src) {
    const s = String(src || "").replace(/[−–]/g, "-").replace(/[×·]/g, "*").replace(/²/g, "^2").replace(/³/g, "^3").replace(/\*\*/g, "^").trim();
    if (!s) throw new Error("Write a polynomial, like 2x^3 - 3x^2 + 4.");
    const toks = [];
    const re = /\s*(\d+\.?\d*|\.\d+|[a-zA-Z]|[-+*/^()])/y;
    let at = 0;
    while (at < s.length) {
      re.lastIndex = at;
      const m = re.exec(s);
      if (!m) { if (/^\s*$/.test(s.slice(at))) break; throw new Error(`New Horizon can't read "${s.slice(at, at + 8)}".`); }
      toks.push(m[1]);
      at = re.lastIndex;
    }
    const letters = [...new Set(toks.filter((t) => /^[a-zA-Z]$/.test(t)))];
    if (letters.length > 1) throw new Error(`It has more than one letter (${letters.join(", ")}). Use one, like x.`);
    const v = letters[0] || "x";
    // Implied multiplication: 2x, x(x+1), (x+1)(x-1), 3(x - 2).
    const t2 = [];
    const ends = (w) => w && (/^[\d.]/.test(w) || /^[a-zA-Z]$/.test(w) || w === ")");
    const starts = (w) => w && (/^[\d.]/.test(w) || /^[a-zA-Z]$/.test(w) || w === "(");
    const num = (w) => w && /^[\d.]/.test(w);
    for (const w of toks) {
      const prev = t2[t2.length - 1];
      if (num(prev) && num(w)) throw new Error(`Two numbers in a row ("${prev} ${w}"): write a sign or * between them.`);
      if (prev && /^[a-zA-Z]$/.test(prev) && num(w)) throw new Error(`"${prev}${w}": did you mean ${prev}^${w}?`);
      if (ends(prev) && starts(w)) t2.push("*");
      t2.push(w);
    }
    let i = 0;
    const PREC = { "+": 1, "-": 1, "*": 2, "/": 2, "^": 4 };
    function primary() {
      const w = t2[i++];
      if (w === undefined) throw new Error("It ends too soon.");
      if (/^[\d.]/.test(w)) return [fromDecimal(w)];
      if (/^[a-zA-Z]$/.test(w)) return [ZERO, ONE];
      if (w === "-") return pneg(expr(3));
      if (w === "+") return expr(3);
      if (w === "(") { const a = expr(0); if (t2[i++] !== ")") throw new Error("A bracket isn't closed."); return a; }
      throw new Error(`New Horizon didn't expect "${w}" there.`);
    }
    function expr(min) {
      let left = primary();
      for (;;) {
        const op = t2[i];
        if (!(op in PREC) || PREC[op] < min) return left;
        i++;
        const right = op === "^" ? expr(4) : expr(PREC[op] + 1);
        if (op === "+") left = padd(left, right);
        else if (op === "-") left = padd(left, pneg(right));
        else if (op === "*") left = pmul(left, right);
        else if (op === "/") {
          if (!isConst(right)) throw new Error("Only division by a number fits in a polynomial: use Divide for the rest.");
          left = trim(left.map((c) => div(c, right[0])));
        } else {
          if (!isConst(right) || right[0].d !== 1 || right[0].n < 0 || right[0].n > 30) throw new Error("A power has to be a whole number from 0 to 30.");
          let r = [ONE];
          for (let k = 0; k < right[0].n; k++) r = pmul(r, left);
          left = r;
        }
        if (left.length > 61) throw new Error("That's a higher degree than this works with (60).");
      }
    }
    const p = expr(0);
    if (i !== t2.length) throw new Error(`New Horizon didn't expect "${t2[i]}" there.`);
    return { p: trim(p), v };
  }

  /** A polynomial written out: 2x^3 - 3x^2 + 1/2 x - 4. */
  function show(p, v = "x") {
    const q = trim(p);
    const parts = [];
    for (let k = q.length - 1; k >= 0; k--) {
      const c = q[k];
      if (isZero(c) && q.length > 1) continue;
      const neg = c.n < 0, a = F(Math.abs(c.n), c.d);
      const coef = k === 0 ? fstr(a) : a.n === 1 && a.d === 1 ? "" : a.d === 1 ? String(a.n) : `(${fstr(a)})`;
      const term = k === 0 ? coef : `${coef}${v}${k > 1 ? "^" + k : ""}`;
      parts.push(parts.length ? `${neg ? "- " : "+ "}${term}` : `${neg ? "-" : ""}${term}`);
    }
    return parts.join(" ") || "0";
  }

  /** Long division: { q, r } with a = b·q + r and deg r < deg b. */
  function divide(a, b) {
    a = trim(a); b = trim(b);
    if (b.length === 1 && isZero(b[0])) throw new Error("Dividing by zero.");
    let r = a.slice(), q = Array.from({ length: Math.max(1, a.length - b.length + 1) }, () => ZERO);
    const steps = [];
    while (deg(r) >= deg(b) && !(r.length === 1 && isZero(r[0]))) {
      const k = deg(r) - deg(b), c = div(r[deg(r)], b[deg(b)]);
      q[k] = c;
      const t = Array.from({ length: k + 1 }, (_, i) => (i === k ? c : ZERO));
      const sub_ = pmul(t, b);
      steps.push({ term: t, times: sub_, before: r });
      r = padd(r, pneg(sub_));
      r = trim(r.slice(0, Math.max(1, deg(r) + 1)));
      if (steps.length > 70) break;
    }
    return { q: trim(q), r: trim(r), steps };
  }

  /** Synthetic division by x - c: { rows: [coefficients, products, sums], q, r }. */
  function synthetic(a, c) {
    const co = trim(a).slice().reverse(); // highest power first
    const mids = [null], sums = [co[0]];
    for (let i = 1; i < co.length; i++) { const m = mul(sums[i - 1], c); mids.push(m); sums.push(add(co[i], m)); }
    const r = sums[sums.length - 1];
    const q = trim(sums.slice(0, -1).reverse());
    return { c, top: co, mids, sums, q: q.length ? q : [ZERO], r };
  }

  const evalAt = (p, x) => p.reduceRight((acc, c) => add(mul(acc, x), c), ZERO);
  const divisors = (n) => { n = Math.abs(n); const out = []; for (let k = 1; k * k <= n; k++) if (n % k === 0) { out.push(k); if (k * k !== n) out.push(n / k); } return out.sort((x, y) => x - y); };

  /** Rational Zero Theorem: candidates ±p/q, the zeros among them (with how many times), and what's left. */
  function rationalZeros(p0) {
    let p = trim(p0);
    if (deg(p) < 1) throw new Error("A constant has no zeros to find.");
    // Whole-number coefficients first (times the common denominator), and x = 0 pulled out.
    const L = p.reduce((m, c) => (m * c.d) / gcd(m, c.d), 1);
    p = p.map((c) => F(c.n * (L / c.d)));
    let zeroMult = 0;
    while (p.length > 1 && isZero(p[0])) { p = p.slice(1); zeroMult++; }
    const lead = p[p.length - 1].n, last = p[0].n;
    if (Math.abs(lead) > 1e6 || Math.abs(last) > 1e6) throw new Error("The numbers are too big to list every candidate.");
    const cands = [], seen = new Set();
    const cauchy = 1 + Math.max(0, ...p.slice(0, -1).map((c) => Math.abs(c.n / c.d) / Math.abs(lead)));
    if (deg(p) >= 1) for (const a of divisors(last)) for (const b of divisors(lead)) {
      if (a / b > cauchy + 1e-9) continue; // can't be a zero (and keeps the list short)
      for (const s of [1, -1]) { const c = F(s * a, b), key = `${c.n}/${c.d}`; if (!seen.has(key)) { seen.add(key); cands.push(c); } }
      if (cands.length > 20000) throw new Error("There are too many candidates to try here.");
    }
    cands.sort((x, y) => x.n / x.d - y.n / y.d);
    const zeros = zeroMult ? [{ z: ZERO, m: zeroMult }] : [];
    let rest = p;
    // Every zero lies within 1 + max|a_i / a_n| (Cauchy): candidates past that can't be zeros.
    const bound = 1 + Math.max(0, ...p.slice(0, -1).map((c) => Math.abs(c.n / c.d) / Math.abs(lead)));
    for (const c of cands) {
      if (Math.abs(c.n / c.d) > bound + 1e-9) continue;
      let m = 0;
      try {
        while (deg(rest) >= 1 && isZero(evalAt(rest, c))) { rest = synthetic(rest, c).q; m++; }
      } catch { /* too big to work out exactly here: not counted */ }
      if (m) zeros.push({ z: c, m });
    }
    zeros.sort((x, y) => x.z.n / x.z.d - y.z.n / y.z.d);
    return { cands, zeros, rest: trim(rest), scale: L, ints: p };
  }

  /** The factored form: k(x - a)^m … (what's left), and the left part's zeros when it's a quadratic. */
  function factored(p0, v = "x") {
    const p = trim(p0);
    const rz = rationalZeros(p);
    const lead = p[p.length - 1];
    // x first (x^2(x + 2)), then the others in order.
    const order = rz.zeros.filter(({ z }) => isZero(z)).concat(rz.zeros.filter(({ z }) => !isZero(z)));
    const parts = order.map(({ z, m }) => {
      const f = isZero(z) ? v : z.d === 1 ? `(${v} ${z.n < 0 ? "+" : "-"} ${Math.abs(z.n)})` : `(${z.d}${v} ${z.n < 0 ? "+" : "-"} ${Math.abs(z.n)})`;
      return f + (m > 1 ? `^${m}` : "");
    });
    // What's left, with whole-number coefficients that share no factor and a positive lead (3x^2 + 2).
    let left = null;
    if (deg(rz.rest) >= 1) {
      const L = rz.rest.reduce((acc, c) => (acc * c.d) / gcd(acc, c.d), 1);
      const ints = rz.rest.map((c) => (c.n * L) / c.d);
      let g = ints.reduce((acc, n) => gcd(acc, n), 0) || 1;
      if (ints[ints.length - 1] < 0) g = -g;
      left = trim(ints.map((n) => F(n / g)));
    }
    // The constant in front: what the product's leading coefficient leaves.
    let k = lead;
    for (const { z, m } of rz.zeros) for (let i = 0; i < m; i++) k = div(k, F(z.d));
    if (left) k = div(k, left[left.length - 1]);
    let other = null;
    if (left && deg(left) === 2) other = quadOf(left); // the quadratic formula for what's left
    const kText = k.n === 1 && k.d === 1 ? "" : k.n === -1 && k.d === 1 ? "-" : k.d === 1 ? String(k.n) : `(${fstr(k)})`;
    const rest = left ? (parts.length || kText ? `(${show(left, v)})` : show(left, v)) : "";
    return { text: kText + parts.join("") + rest || show(p, v), rz, other };
  }

  /** ax^2 + bx + c -> the monic form's { disc, b, c } (x^2 + (b/a)x + c/a has the same zeros). */
  function quadOf(q) {
    const a = q[2], b = div(q[1], a), c = div(q[0], a);
    return { disc: sub(mul(b, b), mul(F(4), c)), b, c };
  }

  /** x = (-b ± √disc)/2 for a monic quadratic, written simply; complex when disc < 0 (-1/2 ± (√3/2)i). */
  function quadZeros(o) {
    let { disc, b } = o;
    const complex = disc.n < 0;
    if (complex) disc = F(-disc.n, disc.d);
    // √(n/d) = √(n·d)/d
    const rad = disc.n * disc.d, den = disc.d;
    let out = 1, inn = rad;
    for (let f = 2; f * f <= inn; f++) while (inn % (f * f) === 0) { inn /= f * f; out *= f; }
    const minusB = F(-b.n, b.d);
    const sq = inn === 1 ? null : `√${inn}`;
    const coefRoot = F(out, 2 * den);
    const mid = fstr(minusB.n === 0 ? ZERO : div(minusB, F(2)));
    if (!sq) {
      const e = F(out, 2 * den), mb = div(minusB, F(2));
      if (complex) { const im = e.n === 1 && e.d === 1 ? "i" : `${fstr(e)}i`; return mb.n === 0 ? `±${im}` : `${mid} ± ${im}`; }
      return `${fstr(add(mb, e))} and ${fstr(sub(mb, e))}`;
    }
    let rootPart = coefRoot.n === 1 && coefRoot.d === 1 ? sq : coefRoot.d === 1 ? `${coefRoot.n}${sq}` : coefRoot.n === 1 ? `${sq}/${coefRoot.d}` : `${coefRoot.n}${sq}/${coefRoot.d}`;
    if (complex) rootPart = rootPart.includes("/") ? `(${rootPart})i` : rootPart.replace("√", "i√"); // 1 ± i√2
    return minusB.n === 0 ? `±${rootPart}` : `${mid} ± ${rootPart}`;
  }

  // ---------------- the panel ----------------
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };

  function open(initial = "", by = "") {
    if (document.querySelector(".poly-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const pn = el("div", "panel math-panel poly-panel");
    pn.setAttribute("role", "dialog");
    pn.setAttribute("aria-modal", "true");
    pn.setAttribute("aria-labelledby", "poly-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Polynomials"); t.id = "poly-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    const mk = (ph, label) => { const b = el("input", "text-in"); b.type = "text"; b.spellcheck = false; b.autocomplete = "off"; b.placeholder = ph; b.setAttribute("aria-label", label); return b; };
    const box = mk("A polynomial, like 2x^3 - 3x^2 - 11x + 6", "Polynomial");
    const byBox = mk("Divide by (optional), like x - 3 or x^2 + 1", "Divide by");
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("nh-poly") || "{}") || {}; } catch { saved = {}; }
    box.value = initial || saved.p || "";
    byBox.value = by || (initial ? "" : saved.by || "");
    const row = el("div", "btn-row");
    const divB = el("button", "btn-primary small", "Divide"); divB.type = "button";
    const zB = el("button", "btn-outline small", "Find rational zeros and factor"); zB.type = "button";
    row.append(divB, zB);
    const out = el("div", "poly-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    pn.append(h, el("p", "panel-sub", "Exact, with fractions, on this computer and without a model."), box, byBox, row, out, foot);
    o.appendChild(pn);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); }); // a drag that ends outside doesn't close it
    const keep = () => { try { localStorage.setItem("nh-poly", JSON.stringify({ p: box.value.slice(0, 500), by: byBox.value.slice(0, 200) })); } catch { /* full */ } };
    const fail = (e) => { foot.replaceChildren(); out.replaceChildren(el("p", "msg-line", `New Horizon couldn't do it: ${e?.message || e}`)); };
    const line = (label, text) => { const p = el("p", "poly-line"); p.append(el("strong", null, label + " "), document.createTextNode(text)); return p; };
    const askBtn = (text) => {
      foot.replaceChildren();
      if (typeof els !== "object" || !els.prompt) return;
      const ask = el("button", "btn-outline small", "Ask how to do it by hand"); ask.type = "button";
      ask.onclick = () => { closeIt(); if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat"); els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + text; els.prompt.dispatchEvent(new Event("input", { bubbles: true })); els.prompt.focus(); };
      foot.append(ask);
    };

    divB.onclick = () => {
      keep();
      out.replaceChildren();
      let a, b;
      try { a = parse(box.value); } catch (e) { return fail(e); }
      if (!byBox.value.trim()) return fail(new Error("Write what to divide by in the second box, like x - 3."));
      try { b = parse(byBox.value); } catch (e) { return fail(e); }
      if (a.v !== b.v && deg(a.p) && deg(b.p)) return fail(new Error(`The two use different letters (${a.v} and ${b.v}).`));
      const v = deg(a.p) ? a.v : b.v;
      let r;
      try { r = divide(a.p, b.p); } catch (e) { return fail(e); }
      out.append(line("Quotient:", show(r.q, v)), line("Remainder:", show(r.r, v)));
      const rz = r.r.length === 1 && isZero(r.r[0]);
      out.append(el("p", "poly-check", `So ${show(a.p, v)} = (${show(b.p, v)})(${show(r.q, v)})${rz ? "" : ` + ${show(r.r, v).replace(/^-/, "(-") + (show(r.r, v).startsWith("-") ? ")" : "")}`}` +
        (rz ? `, and ${show(b.p, v)} is a factor.` : ".")));
      // Dividing by x - c: synthetic division, and the Remainder Theorem.
      const bb = trim(b.p);
      if (deg(bb) === 1 && bb[1].n === bb[1].d) {
        const c = F(-bb[0].n, bb[0].d);
        const s = synthetic(a.p, c);
        const tbl = el("table", "poly-synth");
        tbl.append(el("caption", "sr-only", "Synthetic division"));
        const r1 = el("tr"), r2 = el("tr"), r3 = el("tr", "poly-sums");
        r1.append(el("th", "poly-c", fstr(c)));
        r2.append(el("th"));
        r3.append(el("th"));
        s.top.forEach((cv, i) => {
          r1.append(el("td", null, fstr(cv)));
          r2.append(el("td", null, s.mids[i] ? fstr(s.mids[i]) : ""));
          r3.append(el("td", i === s.top.length - 1 ? "poly-rem" : null, fstr(s.sums[i])));
        });
        tbl.append(r1, r2, r3);
        const wrap = el("div", "poly-synth-wrap"); wrap.append(el("p", "poly-sub", "Synthetic division:"), tbl);
        out.append(wrap);
        out.append(el("p", "msg-line", `Remainder Theorem: f(${fstr(c)}) = ${fstr(s.r)}.`));
      } else if (r.steps.length) {
        const ol = el("ol", "poly-steps");
        for (const st of r.steps.slice(0, 12)) ol.append(el("li", null, `${show(st.before, v)}: divide the first terms to get ${show(st.term, v)}, subtract ${show(st.times, v)}.`));
        out.append(el("p", "poly-sub", "Long division:"), ol);
      }
      askBtn(`Show me how to divide ${box.value.trim()} by ${byBox.value.trim()} by hand${deg(bb) === 1 && bb[1].n === bb[1].d ? " with synthetic division" : " with long division"}, step by step. (My computer got quotient ${show(r.q, v)} and remainder ${show(r.r, v)}.)`);
    };

    zB.onclick = () => {
      keep();
      out.replaceChildren();
      let a;
      try { a = parse(box.value); } catch (e) { return fail(e); }
      let f;
      try { f = factored(a.p, a.v); } catch (e) { return fail(e); }
      const { rz } = f, v = a.v;
      const list = rz.cands.map(fstr);
      out.append(line("Possible rational zeros (±p/q):", list.length > 40 ? `${list.slice(0, 40).join(", ")}, and ${list.length - 40} more` : list.join(", ") || "none"));
      out.append(line("Rational zeros:", rz.zeros.length ? rz.zeros.map(({ z, m }) => `${v} = ${fstr(z)}${m > 1 ? ` (${m} times)` : ""}`).join(", ") : "none"));
      out.append(line("Factored:", f.text));
      if (f.other) out.append(line(f.other.disc.n < 0 ? "Zeros of what's left (not real):" : "Zeros of what's left:", `${v} = ${quadZeros(f.other)}`));
      else if (deg(rz.rest) > 2) out.append(el("p", "msg-line", `What's left (degree ${deg(rz.rest)}) has no rational zeros; its other zeros are irrational or not real.`));
      if (rz.scale !== 1) out.append(el("p", "msg-line", `Fractions were cleared first (times ${rz.scale}), so p and q come from whole numbers.`));
      askBtn(`Show me how to find the rational zeros of ${box.value.trim()} by hand with the Rational Zero Theorem and synthetic division, then factor it. (My computer got ${f.text}.)`);
    };
    box.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); (byBox.value.trim() ? divB : zB).click(); } });
    byBox.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); divB.click(); } });
    box.focus();
    return { box, byBox, divB, zB, out, close: closeIt };
  }

  window.NHPoly = { parse, show, divide, synthetic, rationalZeros, factored, quadZeros, quadOf, open, fstr };
})();
