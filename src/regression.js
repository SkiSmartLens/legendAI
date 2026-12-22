// Fit a line or curve to data (Go anywhere, and Math tools): type x, y pairs, one per line, and New Horizon
// finds the best linear, quadratic and exponential fits by least squares, with r², a prediction for any x, and
// a graph of the points with the fit. Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const r4 = (v) => { if (!Number.isFinite(v)) return "?"; if (Math.abs(v) < 1e-10) return "0"; const t = Number(v.toPrecision(4)); return Math.abs(t) >= 1e6 || Math.abs(t) < 1e-4 ? t.toExponential(3) : String(t); };

  const c1 = (v) => { const t = r4(v); return t === "1" ? "" : t === "-1" ? "-" : t; }; // 1x -> x
  /** "1, 2\n2, 4.1" or "(1,2) (2,4.1)" -> [[x, y], …]. */
  function read(src) {
    const s = String(src || "").replace(/[−–]/g, "-");
    const pairs = [];
    for (const m of s.matchAll(/\(?\s*(-?\d*\.?\d+(?:e-?\d+)?)\s*[,\t ]\s*(-?\d*\.?\d+(?:e-?\d+)?)\s*\)?/gi)) pairs.push([Number(m[1]), Number(m[2])]);
    if (pairs.length < 3) throw new Error("Give at least 3 points, one x, y pair per line, like 1, 2.5");
    if (pairs.length > 500) throw new Error("500 points at most.");
    if (new Set(pairs.map((p) => p[0])).size < 2) throw new Error("The x values are all the same: a fit needs at least two different x values.");
    return pairs;
  }

  /** Solve a small linear system (Gaussian elimination with pivoting). */
  function solveSystem(A, b) {
    const n = b.length, M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((row, i) => row[n] / row[i]);
  }
  /** Least squares for y = Σ cₖ·xᵏ, k = 0..deg. */
  function poly(pts, deg) {
    const A = [], b = [];
    for (let i = 0; i <= deg; i++) {
      A.push([]);
      for (let j = 0; j <= deg; j++) A[i].push(pts.reduce((s, [x]) => s + x ** (i + j), 0));
      b.push(pts.reduce((s, [x, y]) => s + y * x ** i, 0));
    }
    return solveSystem(A, b);
  }
  const rsq = (pts, f) => {
    const mean = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const tot = pts.reduce((s, [, y]) => s + (y - mean) ** 2, 0), res = pts.reduce((s, [x, y]) => s + (y - f(x)) ** 2, 0);
    return tot === 0 ? (res === 0 ? 1 : 0) : 1 - res / tot;
  };

  /** The fits that can be made: [{ kind, text, f, r2 }], best first. */
  function fits(pts) {
    const out = [];
    const lin = poly(pts, 1);
    if (lin) { const [b, m] = lin; const f = (x) => m * x + b; out.push({ kind: "Linear", text: `y = ${c1(m)}x ${b < 0 ? "-" : "+"} ${r4(Math.abs(b))}`, f, r2: rsq(pts, f) }); }
    if (new Set(pts.map((p) => p[0])).size >= 3) {
      const q = poly(pts, 2);
      if (q) { const [c, b, a] = q; const f = (x) => a * x * x + b * x + c; out.push({ kind: "Quadratic", text: `y = ${c1(a)}x² ${b < 0 ? "-" : "+"} ${c1(Math.abs(b))}x ${c < 0 ? "-" : "+"} ${r4(Math.abs(c))}`, f, r2: rsq(pts, f) }); }
    }
    // Exponential y = a·bˣ: a straight line through (x, ln y), for y all positive (or all negative).
    const sign = pts.every((p) => p[1] > 0) ? 1 : pts.every((p) => p[1] < 0) ? -1 : 0;
    if (sign) {
      const l = poly(pts.map(([x, y]) => [x, Math.log(sign * y)]), 1);
      if (l) { const a = sign * Math.exp(l[0]), b = Math.exp(l[1]); const f = (x) => a * b ** x; out.push({ kind: "Exponential", text: `y = ${r4(a)} · ${r4(b)}ˣ`, f, r2: rsq(pts, f), growth: b }); }
    }
    // Best first; a quadratic has to do clearly better than a line to come first (it always fits a little better).
    return out.sort((p, q) => (q.r2 - (q.kind === "Quadratic" ? 0.01 : 0)) - (p.r2 - (p.kind === "Quadratic" ? 0.01 : 0)));
  }

  function open(initial = "") {
    if (document.querySelector(".reg-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel wide reg-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "reg-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Fit a line or curve to data"); t.id = "reg-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    const box = el("textarea", "text-in reg-text");
    box.rows = 6; box.placeholder = "x, y on each line, like\n1, 2.5\n2, 4.9\n3, 7.6";
    box.setAttribute("aria-label", "Data points");
    try { box.value = initial || localStorage.getItem("nh-reg") || ""; } catch { box.value = initial || ""; }
    const atBox = el("input", "text-in reg-at");
    atBox.type = "number"; atBox.step = "any"; atBox.placeholder = "Predict y at x =";
    atBox.setAttribute("aria-label", "Predict y at this x");
    const go = el("button", "btn-primary small", "Fit"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go, atBox);
    const out = el("div", "reg-out");
    out.setAttribute("aria-live", "polite");
    p.append(h, el("p", "panel-sub", "Least squares on this computer, without a model."), box, row, out);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    atBox.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });

    go.onclick = () => {
      try { localStorage.setItem("nh-reg", box.value.slice(0, 8000)); } catch { /* full */ }
      out.replaceChildren();
      let pts;
      try { pts = read(box.value); } catch (e) { out.append(el("p", "msg-line", e.message)); return; }
      const list = fits(pts);
      if (!list.length) { out.append(el("p", "msg-line", "No fit could be made from these points.")); return; }
      const best = list[0];
      const lead = el("p", "reg-best");
      lead.append(el("strong", null, `Best fit (${best.kind.toLowerCase()}): `), document.createTextNode(`${best.text}, r² = ${r4(best.r2)}`));
      out.append(lead);
      const tbl = el("table", "reg-table");
      tbl.append(el("caption", "sr-only", "All fits"));
      const hd = el("tr"); for (const c of ["Fit", "Equation", "r²"]) hd.append(el("th", null, c));
      tbl.append(hd);
      for (const f of list) { const tr = el("tr", f === best ? "best" : null); tr.append(el("td", null, f.kind), el("td", null, f.text), el("td", null, r4(f.r2))); tbl.append(tr); }
      out.append(tbl);
      const at = atBox.value === "" ? NaN : Number(atBox.value);
      if (Number.isFinite(at)) {
        const xs = pts.map((q) => q[0]), outside = at < Math.min(...xs) || at > Math.max(...xs);
        out.append(el("p", "reg-line", `At x = ${r4(at)}: y ≈ ${r4(best.f(at))} (${best.kind.toLowerCase()} fit)` + (outside ? ". That's outside the data, so it's a guess that assumes the pattern carries on." : ".")));
      }
      if (best.growth) out.append(el("p", "msg-line", best.growth > 1 ? `It grows about ${r4((best.growth - 1) * 100)}% for each 1 added to x.` : `It shrinks about ${r4((1 - best.growth) * 100)}% for each 1 added to x.`));
      out.append(el("p", "msg-line", "r² is how much of the change in y the fit explains: 1 is a perfect fit."));
      // The points and the fit, drawn by graph.js.
      const eq = best.kind === "Linear" ? best.text : best.kind === "Quadratic" ? best.text.replace("²", "^2") : best.text.replace(" · ", " * ").replace("ˣ", "^x");
      const html = window.NHGraph?.block?.(`${eq.replace(/e([+-]\d+)/g, "*10^($1)")}\n${pts.slice(0, 20).map(([a, b]) => `(${a}, ${b})`).join(", ")}`, { sliders: false });
      if (html) { const g = el("div", "reg-graph"); g.innerHTML = html; out.append(g); }
    };
    box.focus();
    if (box.value) go.click();
    return { box, atBox, go, out, close: closeIt };
  }

  window.NHReg = { read, fits, open };
})();
