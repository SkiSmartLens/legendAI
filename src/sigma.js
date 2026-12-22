"use strict";
// 0.8: Sums in sigma notation (Go anywhere, and Math tools): Σ of an expression in k (or n, i, j) from a start to
// an end, written out term by term and added up, exactly as a fraction when every term is one; and an infinite
// sum (to ∞) checked for whether it settles, with its value when it does (a geometric series exactly).
// Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const n7 = (x) => (Number.isFinite(x) ? String(Number(x.toPrecision(7))) : x > 0 ? "∞" : x < 0 ? "-∞" : "undefined");
  // Exact fractions with BigInt, for sums of whole numbers and simple fractions.
  const bgcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
  const Q = (n, d = 1n) => { if (d < 0n) { n = -n; d = -d; } const g = bgcd(n, d) || 1n; return { n: n / g, d: d / g }; };
  /** A float that is a simple fraction (denominator up to 10⁶), or null. */
  function asFrac(x) {
    if (!Number.isFinite(x)) return null;
    if (Number.isInteger(x) && Math.abs(x) < 2 ** 53) return Q(BigInt(x));
    // Only a fraction that is this very number as the computer holds it (1/3 is, 1/3 + 10⁻¹² isn't).
    for (let d = 2; d <= 1000; d++) { const n = Math.round(x * d); if (n / d === x && Math.abs(n) < 2 ** 53) return Q(BigInt(n), BigInt(d)); }
    return null;
  }
  const fracText = (f) => (f.d === 1n ? String(f.n) : `${f.n}/${f.d}`);

  function fn(src) {
    const s = String(src || "").replace(/[−–]/g, "-").trim();
    if (!s) throw new Error("Type the expression to add up, like k^2 or 1/2^k.");
    const e = NHMath.parse(s);
    const vars = [...e.vars].filter((v) => v !== "pi" && v !== "e");
    if (vars.length > 1) throw new Error(`Use one letter for the counter (it has ${vars.join(", ")}).`);
    const v = vars[0] || "k";
    return { v, f: (k) => e.f({ [v]: k }) };
  }
  function bound(src, name) {
    const s = String(src ?? "").trim().replace(/[−–]/g, "-").replace(/\s+/g, "");
    if (/^\+?(∞|inf|infinity)$/i.test(s)) return Infinity;
    if (!/^[+-]?\d+$/.test(s)) throw new Error(`The ${name} has to be a whole number${name === "end" ? " or ∞" : ""}.`);
    if (Math.abs(Number(s)) > 1e12) throw new Error(`The ${name} can be up to a trillion (10¹²) here.`);
    return Number(s);
  }

  /** The sum: { v, terms: [first few], value, exact?, kind: "finite" | "converges" | "diverges" | "unsure", how }. */
  function sum(src, aSrc, bSrc) {
    const { v, f } = fn(src);
    const a = bound(aSrc, "start"), b = bound(bSrc, "end");
    if (b !== Infinity && b < a) throw new Error("The end has to be at least the start.");
    if (b !== Infinity && b - a > 1e6) throw new Error("That's more than a million terms: try a shorter range, or ∞.");
    const terms = [];
    for (let k = a; k <= Math.min(b, a + 5); k++) terms.push(f(k));
    if (terms.some((t) => !Number.isFinite(t))) throw new Error(`A term isn't defined (at ${v} = ${a + terms.findIndex((t) => !Number.isFinite(t))}).`);
    if (b !== Infinity) {
      let total = 0, comp = 0, exact = Q(0n), allExact = true, prev = NaN, cut = null;
      for (let k = a; k <= b; k++) {
        const t = f(k);
        if (!Number.isFinite(t)) {
          // A term too small to hold that comes out as 0/0 (1/k! past 170): the rest add nothing that shows.
          if (Math.abs(prev) < 1e-300 * 1e290 * Math.max(1e-300, Math.abs(total)) && k > a) { cut = k; allExact = false; break; }
          throw new Error(`The term at ${v} = ${k} isn't defined.`);
        }
        prev = t;
        // Kahan summation keeps a long float sum honest.
        const y = t - comp, s2 = total + y; comp = s2 - total - y; total = s2;
        if (allExact) { const q = asFrac(t); if (q && b - a < 5000) exact = Q(exact.n * q.d + q.n * exact.d, exact.d * q.d); else allExact = false; }
      }
      return { v, a, b, terms, value: total, exact: allExact ? fracText(exact) : null, kind: "finite", how: cut ? `${cut - a} terms added; from ${v} = ${cut} on the terms are too small for the computer to hold, and add nothing that shows` : `${b - a + 1} terms added` };
    }
    // To ∞: a geometric series is recognised from its ratio; anything else is read from its partial sums.
    const t0 = terms[0], ratios = terms.slice(1).map((t, i) => t / terms[i]);
    if (t0 !== 0 && ratios.length >= 4 && ratios.every((r) => Number.isFinite(r) && Math.abs(r - ratios[0]) < 1e-12 * Math.max(1, Math.abs(ratios[0])))) {
      const r = ratios[0];
      if (r === 1) return { v, a, b, terms, value: NaN, kind: "diverges", how: `every term is ${n7(t0)}, so the sum keeps growing (the terms don't shrink to 0)` };
      if (Math.abs(r) >= 1) return { v, a, b, terms, value: NaN, kind: "diverges", how: `a geometric series with ratio r = ${n7(r)}: |r| ≥ 1, so it never settles` };
      const value = t0 / (1 - r);
      const q0 = asFrac(t0), qr = asFrac(r);
      const exact = q0 && qr ? fracText(Q(q0.n * qr.d, q0.d * (qr.d - qr.n))) : null;
      return { v, a, b, terms, value, exact, kind: "converges", how: `a geometric series: first term ${n7(t0)}, ratio r = ${n7(r)}, so the sum is a/(1 − r)` };
    }
    // Terms that clearly don't shrink to 0 can't add up to a number (the divergence test): about as big ten
    // thousand terms on as they are a thousand terms in (1/ln k and 1/k^0.1 do shrink, if slowly).
    const near = (c) => { let t = 0, n = 0; for (let i = 0; i < 10; i++) { const y = f(a + c + i); if (Number.isFinite(y)) { t += Math.abs(y); n++; } } return n ? t / n : NaN; };
    const m3 = near(1e3), m5 = near(1e5);
    if (Number.isFinite(m3) && Number.isFinite(m5) && m3 > 0 && m5 >= 0.8 * m3) return { v, a, b, terms, value: NaN, kind: "diverges", how: "the terms don't shrink to 0, so the sum can't settle (the divergence test)" };
    // Partial sums out to 100,000 terms: settling (the gaps shrink fast), or growing like 1/k's (harmonic) or
    // faster (1/√k). A term too small for the computer to hold (1/k! past 170 comes out 0/0) ends the sum there.
    const P = [];
    let total = 0, comp = 0, next = 100, prev = NaN, stopped = null;
    for (let k = a; k <= a + 1e5; k++) {
      let t = f(k);
      if (!Number.isFinite(t)) {
        if (stopped !== null || (k > a + 5 && Math.abs(prev) <= 1e-17 * Math.max(1e-300, Math.abs(total)))) { if (stopped === null) stopped = k; t = 0; }
        else return { v, a, b, terms, value: NaN, kind: "unsure", how: `the term at ${v} = ${k} isn't defined` };
      }
      if (stopped === null) { prev = t; const y = t - comp, s2 = total + y; comp = s2 - total - y; total = s2; }
      if (k - a + 1 === next) { P.push(total); next *= 10; }
    }
    // P: sums of 10², 10³, 10⁴, 10⁵ terms.
    const g = P.slice(1).map((p, i) => Math.abs(p - P[i]));
    const scale = Math.max(...P.map(Math.abs));
    if (stopped !== null || g[2] === 0) return { v, a, b, terms, value: P[3], exact: null, kind: "converges", approx: true, how: stopped !== null ? `the terms shrink so fast that from ${v} = ${stopped} on they are too small to count: about ${n7(P[3])}` : `the partial sums stop changing: about ${n7(P[3])}` };
    if (g.every((d) => d > 0) && g[2] >= 0.8 * g[1] && g[1] >= 0.8 * g[0]) {
      const like = Math.abs(g[2] / g[1] - 1) < 0.2 ? "by about the same amount every time the number of terms grows tenfold (like the harmonic series 1/k)" : "by more and more every time the number of terms grows tenfold";
      return { v, a, b, terms, value: NaN, kind: "diverges", how: `the partial sums keep growing ${like}, so it never settles` };
    }
    if (g[1] > 0 && g[2] / g[1] < 0.2 && g[1] / g[0] < 0.2 || g[2] < 1e-13 * scale) {
      // The tail left after 100,000 terms is estimated from how the steps shrink (Aitken's Δ²), which takes 1/k²
      // to 1.644934 and 1/(k(k + 1)) to 1.
      const d1 = P[2] - P[1], d2 = P[3] - P[2], den = d2 - d1;
      const est = den !== 0 ? P[3] - (d2 * d2) / den : P[3];
      const value = Number.isFinite(est) && Math.abs(est - P[3]) <= 10 * Math.abs(d2) ? est : P[3];
      // A simple fraction (denominator up to 12) very close to it is taken as the sum, never 0.
      let exact = null;
      if (Math.abs(value) > 1e-6) for (let d = 1; d <= 12 && !exact; d++) { const k = Math.round(value * d); if (k !== 0 && Math.abs(value * d - k) < 5e-8 * Math.abs(value * d)) exact = fracText(Q(BigInt(k), BigInt(d))); }
      return { v, a, b, terms, value, exact, kind: "converges", approx: !exact, how: `the partial sums settle: ${n7(P[0])} after 100 terms, ${n7(P[3])} after 100,000, so about ${n7(value)} with the rest of the terms counted in` };
    }
    return { v, a, b, terms, value: P[3], kind: "unsure", how: `New Horizon can't tell from its partial sums (${n7(P[0])} after 100 terms, ${n7(P[3])} after 100,000): it may settle very slowly` };
  }

  function open(initial) {
    if (document.querySelector(".sig-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel sig-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "sig-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Sums (Σ)"); ti.id = "sig-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("nh-sigma") || "{}"); } catch { saved = {}; }
    if (!saved || typeof saved !== "object") saved = {};
    if (initial && typeof initial === "object") saved = { ...saved, ...initial };
    const grid = el("div", "sig-grid");
    const mk = (label, key, ph) => { const lab = el("label", "sig-field"); lab.append(el("span", null, label)); const inp = el("input", "text-in"); inp.type = "text"; inp.autocomplete = "off"; inp.spellcheck = false; inp.placeholder = ph; inp.value = typeof saved[key] === "string" ? saved[key] : ""; lab.append(inp); grid.append(lab); return inp; };
    const eb = mk("Add up", "e", "k^2, or 3(1/2)^k");
    const ab = mk("from k =", "a", "1");
    const bb = mk("to", "b", "10, or ∞");
    const go = el("button", "btn-primary small", "Add it up"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "sig-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "The counter can be k, n, i or j. Worked out on this computer."), grid, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    grid.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });

    go.onclick = () => {
      try { localStorage.setItem("nh-sigma", JSON.stringify({ e: eb.value.slice(0, 200), a: ab.value.slice(0, 20), b: bb.value.slice(0, 20) })); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let r;
      try { r = sum(eb.value, ab.value || "1", bb.value); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't add it up: ${e?.message || e}`)); return; }
      const top = r.b === Infinity ? "∞" : String(r.b);
      const said = r.kind === "diverges" ? "it diverges (no finite sum)" : r.kind === "unsure" ? "unclear" : `${r.exact && !r.approx ? `${r.exact}${/\//.test(r.exact) ? ` ≈ ${n7(r.value)}` : ""}` : `${r.approx ? "about " : ""}${n7(r.value)}`}`;
      const ans = el("p", "sig-answer"); ans.append(el("strong", null, `Σ from ${r.v} = ${r.a} to ${top} of ${eb.value.trim()}: `), document.createTextNode(said)); out.append(ans);
      out.append(el("p", "msg-line", `It starts ${r.terms.map(n7).join(" + ")}${r.b === Infinity || r.b - r.a > 5 ? " + …" : ""}.`));
      out.append(el("p", "msg-line", r.how[0].toUpperCase() + r.how.slice(1) + "."));
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to find it by hand"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to find the sum from ${r.v} = ${r.a} to ${top} of ${eb.value.trim()} by hand${r.b === Infinity ? ", and whether it converges" : " (with a sum formula if one fits)"}.\n(My computer got ${said}: ${r.how}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    eb.focus();
    if (initial) go.click();
    return { e: eb, a: ab, b: bb, go, out, close: closeIt };
  }

  window.NHSigma = { sum, open };
})();
