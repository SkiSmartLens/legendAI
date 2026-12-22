"use strict";
// 0.8: The binomial theorem (Go anywhere, and Math tools): (a + b)ⁿ with a and b like 2x, -3, y², 1/2 or 3xy,
// expanded exactly with Pascal's triangle, and each term's coefficient C(n, k)·aⁿ⁻ᵏ·bᵏ shown
// in a table. Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const bgcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
  const Q = (n, d = 1n) => { if (d < 0n) { n = -n; d = -d; } const g = bgcd(n, d) || 1n; return { n: n / g, d: d / g }; };
  const mul = (a, b) => Q(a.n * b.n, a.d * b.d);
  const pow = (a, k) => Q(a.n ** BigInt(k), a.d ** BigInt(k));
  const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
  const sup = (k) => String(k).replace(/\d/g, (c) => SUP[c]);
  const choose = (n, k) => { let r = 1n; for (let i = 1; i <= k; i++) r = (r * BigInt(n - k + i)) / BigInt(i); return r; };

  /** "2x", "-3", "y^2", "1/2", "3xy", "x/2" -> { c: fraction, vars: { x: 1, y: 2 } }. */
  function term(t, name) {
    // A * between two numbers multiplies them (3*2x is 6x); next to a letter it can go.
    const parts = t.replace(/\s+/g, "").split("*").filter(Boolean);
    if (parts.length > 1) {
      const fs = parts.map((q) => term(q, name));
      return fs.reduce((acc, f) => { const vars = { ...acc.vars }; for (const [v, e] of Object.entries(f.vars)) vars[v] = (vars[v] || 0) + e; return { c: mul(acc.c, f.c), vars }; });
    }
    const s = parts[0] || "";
    if (/^[+-]?\d+\/\d+[a-z]/i.test(s)) throw new Error(`"${t.trim()}" could mean (1/2)x or 1/(2x): write x/2 for the first.`);
    const m = /^([+-]?)(\d+(?:\.\d+)?)?(?:\/(\d+))?((?:[a-z](?:\^\d+)?)*)(?:\/(\d+))?$/i.exec(s);
    if (!m || (!m[2] && !m[4])) throw new Error(`New Horizon can't read ${name} = "${t.trim()}": use a number, letters or both, like 2x, -3, y^2 or 1/2.`);
    if (m[3] && m[5]) throw new Error(`"${t.trim()}" divides twice.`);
    let c;
    if (m[2] && m[2].includes(".")) { const [i, f] = m[2].split("."); c = Q(BigInt(i + f), 10n ** BigInt(f.length)); }
    else c = Q(m[2] ? BigInt(m[2]) : 1n);
    const den = m[3] || m[5];
    if (den) { if (/^0+$/.test(den)) throw new Error(`"${t.trim()}" divides by zero.`); c = Q(c.n, c.d * BigInt(den)); }
    if (m[1] === "-") c = Q(-c.n, c.d);
    const vars = {};
    for (const v of m[4].matchAll(/([a-z])(?:\^(\d+))?/gi)) {
      const k = v[1].toLowerCase(), e = Number(v[2] || 1);
      if (e > 1000) throw new Error(`The power on ${k} can be 1000 at most here.`);
      vars[k] = (vars[k] || 0) + e;
    }
    return { c, vars };
  }
  /** "(2x - 3)^5" -> { a, b, n }. */
  function read(src) {
    // Superscript powers (x⁴, (…)⁵) as ^4 and ^5.
    const s = String(src || "").replace(/[−–]/g, "-").replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (d) => "^" + [...d].map((c) => SUP.indexOf(c)).join("")).trim();
    const m = /^\(\s*(.+?)\s*([+-])\s*([+-]?[^+-]+?)\s*\)\s*(?:\^|\*\*)\s*(\d+)$/.exec(s);
    if (!m) throw new Error("Write it like (2x - 3)^5: two terms in brackets, joined by + or -, to a whole-number power.");
    const n = Number(m[4]);
    if (n > 60) throw new Error("The power can be 60 at most here.");
    const a = term(m[1], "the first term"), b = term(m[3], "the second term");
    if (m[2] === "-") b.c = Q(-b.c.n, b.c.d);
    return { a, b, n };
  }
  const fracText = (f) => (f.d === 1n ? String(f.n) : `${f.n}/${f.d}`);
  /** A term as text: coefficient then letters with powers, like -1080x³ or (1/8)y⁶. */
  function show(c, vars, first) {
    const letters = Object.keys(vars).sort().filter((v) => vars[v]).map((v) => v + (vars[v] === 1 ? "" : sup(vars[v]))).join("");
    const neg = c.n < 0n, abs = Q(neg ? -c.n : c.n, c.d);
    let coef = fracText(abs);
    if (letters && coef === "1") coef = "";
    else if (letters && abs.d !== 1n) coef = `(${coef})`;
    const body = coef + letters || "1";
    return first ? `${neg ? "−" : ""}${body}` : `${neg ? "−" : "+"} ${body}`;
  }
  /** Every term, from k = 0 (aⁿ) to k = n (bⁿ). */
  function expand(src) {
    const { a, b, n } = read(src);
    const terms = [];
    for (let k = 0; k <= n; k++) {
      const C = choose(n, k);
      const c = mul(mul(Q(C), pow(a.c, n - k)), pow(b.c, k));
      const vars = {};
      for (const [v, e] of Object.entries(a.vars)) vars[v] = (vars[v] || 0) + e * (n - k);
      for (const [v, e] of Object.entries(b.vars)) vars[v] = (vars[v] || 0) + e * k;
      terms.push({ k, C, c, vars });
    }
    // Terms with the same letters (a and b share a letter, like (x + x²)ⁿ) are added together.
    const merged = [];
    for (const t of terms) {
      const key = JSON.stringify(Object.entries(t.vars).filter(([, e]) => e).sort());
      const same = merged.find((m) => m.key === key);
      if (same) same.c = Q(same.c.n * t.c.d + t.c.n * same.c.d, same.c.d * t.c.d);
      else merged.push({ ...t, key });
    }
    const shown = merged.filter((t) => t.c.n !== 0n);
    const text = shown.length ? shown.map((t, i) => show(t.c, t.vars, i === 0)).join(" ") : "0";
    const row = Array.from({ length: n + 1 }, (_, k) => choose(n, k));
    return { a, b, n, terms, text, row };
  }

  function open(initial = "") {
    if (document.querySelector(".binom-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel binom-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "binom-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Binomial theorem"); ti.id = "binom-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    const box = el("input", "text-in binom-in"); box.type = "text"; box.autocomplete = "off"; box.spellcheck = false;
    box.placeholder = "(2x - 3)^5"; box.setAttribute("aria-label", "Binomial to expand");
    try { box.value = initial || localStorage.getItem("nh-binom") || ""; } catch { box.value = initial || ""; }
    const go = el("button", "btn-primary small", "Expand"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "binom-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Exact, with Pascal's triangle, on this computer."), box, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    box.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });

    go.onclick = () => {
      try { localStorage.setItem("nh-binom", box.value.slice(0, 100)); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let r;
      try { r = expand(box.value); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't expand it: ${e?.message || e}`)); return; }
      const ans = el("p", "binom-answer"); ans.append(el("strong", null, "Expanded: "), document.createTextNode(r.text)); out.append(ans);
      out.append(el("p", "msg-line", `Row ${r.n} of Pascal's triangle: ${r.row.length > 25 ? r.row.slice(0, 12).join(", ") + ", …" : r.row.join(", ")}`));
      if (r.n <= 12) {
        const tbl = el("table", "binom-table");
        const hd = el("tr"); for (const c of ["k", "C(n, k)", "Term"]) hd.append(el("th", null, c)); tbl.append(hd);
        for (const t of r.terms) { const tr = el("tr"); tr.append(el("td", null, String(t.k)), el("td", null, String(t.C)), el("td", null, show(t.c, t.vars, true))); tbl.append(tr); }
        out.append(tbl);
      }
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to expand it by hand"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to expand ${box.value.trim()} with the binomial theorem.\n(My computer got ${r.text}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    box.focus();
    if (box.value.trim()) go.click();
    return { box, go, out, close: closeIt };
  }

  window.NHBinom = { read, expand, open };
})();
