"use strict";
// 0.8: Matrices (Go anywhere, and Math tools): type a matrix A, one row per line (and a second matrix B if you
// like), and New Horizon gives the determinant, inverse, transpose, row-reduced form and rank of A, and A + B,
// A − B and AB, all exactly with fractions. Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  // Exact fractions with BigInt: { n, d }, d > 0.
  const bgcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
  const Q = (n, d = 1n) => { if (d === 0n) throw new Error("Dividing by zero."); if (d < 0n) { n = -n; d = -d; } const g = bgcd(n, d) || 1n; return { n: n / g, d: d / g }; };
  const ZERO = Q(0n), ONE = Q(1n);
  const add = (a, b) => Q(a.n * b.d + b.n * a.d, a.d * b.d);
  const sub = (a, b) => Q(a.n * b.d - b.n * a.d, a.d * b.d);
  const mul = (a, b) => Q(a.n * b.n, a.d * b.d);
  const div = (a, b) => Q(a.n * b.d, a.d * b.n);
  const neg = (a) => Q(-a.n, a.d);
  const isZero = (a) => a.n === 0n;
  const str = (a) => (a.d === 1n ? String(a.n) : `${a.n}/${a.d}`);

  /** "-3", "2.5", "1/2", "-.25", "1e3" -> a fraction. */
  function num(t) {
    const s = t.replace(/[−–]/g, "-");
    let m = /^([+-]?)(\d+)\/(\d+)$/.exec(s);
    if (m) { if (m[3] === "0" || /^0+$/.test(m[3])) throw new Error(`"${t}" divides by zero.`); return Q((m[1] === "-" ? -1n : 1n) * BigInt(m[2]), BigInt(m[3])); }
    m = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(s);
    if (!m || !(m[2] || m[3])) throw new Error(`New Horizon can't read "${t.slice(0, 20)}" as a number (write 3, -2.5 or 1/2).`);
    const frac = m[3] || "", e = Number(m[4] || 0);
    if (Math.abs(e) > 50) throw new Error(`"${t}" is too big or too small to work with here.`);
    let n = BigInt((m[2] || "0") + frac), d = 10n ** BigInt(frac.length);
    if (e > 0) n *= 10n ** BigInt(e); else if (e < 0) d *= 10n ** BigInt(-e);
    return Q(m[1] === "-" ? -n : n, d);
  }
  /** Rows on lines (or split by ; or |), entries by spaces or commas; brackets are ignored. */
  function read(src, name = "A") {
    // A closing bracket followed by an opening one ([1, 2], [3, 4] or (1 2) (3 4)) ends a row too.
    const s = String(src || "").replace(/[\])]\s*,?\s*[\[(]/g, "\n").replace(/[\[\]()]/g, " ").trim();
    if (!s) return null;
    if (/\d,\d/.test(s) && !/,\s/.test(s) && /\s/.test(s.replace(/\n/g, ""))) throw new Error(`${name} has commas between digits and spaces between numbers: write decimals with a point (1.5, not 1,5).`);
    const rows = s.split(/\n|;|\|/).map((r) => r.trim()).filter(Boolean).map((r) => r.split(/[\s,]+/).filter(Boolean).map(num)).filter((r) => r.length);
    if (!rows.length) throw new Error(`Type the numbers of ${name}, one row per line.`);
    if (rows.length > 8 || rows.some((r) => r.length > 8)) throw new Error(`${name} can be 8 by 8 at most.`);
    const w = rows[0].length;
    const bad = rows.findIndex((r) => r.length !== w);
    if (bad >= 0) throw new Error(`Row ${bad + 1} of ${name} has ${rows[bad].length} number${rows[bad].length === 1 ? "" : "s"}, but row 1 has ${w}: every row needs the same count.`);
    return rows;
  }
  const size = (M) => `${M.length}×${M[0].length}`;
  const square = (M) => M.length === M[0].length;

  /** Row-reduced echelon form, with the rank and the determinant (for a square matrix). */
  function rref(M) {
    const A = M.map((r) => r.slice());
    const rows = A.length, cols = A[0].length;
    let r = 0, det = ONE;
    for (let c = 0; c < cols && r < rows; c++) {
      let p = r;
      while (p < rows && isZero(A[p][c])) p++;
      if (p === rows) { det = ZERO; continue; }
      if (p !== r) { [A[p], A[r]] = [A[r], A[p]]; det = neg(det); }
      const pv = A[r][c];
      det = mul(det, pv);
      A[r] = A[r].map((v) => div(v, pv));
      for (let i = 0; i < rows; i++) if (i !== r && !isZero(A[i][c])) { const f = A[i][c]; A[i] = A[i].map((v, j) => sub(v, mul(f, A[r][j]))); }
      r++;
    }
    if (r < rows) det = ZERO;
    return { R: A, rank: r, det: rows === cols ? det : null };
  }
  const det = (M) => { if (!square(M)) throw new Error(`Only a square matrix has a determinant (this is ${size(M)}).`); return rref(M).det; };
  function inverse(M) {
    if (!square(M)) throw new Error(`Only a square matrix can have an inverse (this is ${size(M)}).`);
    const n = M.length;
    const aug = M.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? ONE : ZERO))]);
    const { R } = rref(aug);
    for (let i = 0; i < n; i++) if (!(R[i][i].n === 1n && R[i][i].d === 1n)) return null;
    return R.map((r) => r.slice(n));
  }
  const transpose = (M) => M[0].map((_, j) => M.map((r) => r[j]));
  function plus(A, B, sign = 1) {
    if (A.length !== B.length || A[0].length !== B[0].length) throw new Error(`A is ${size(A)} and B is ${size(B)}: adding needs the same size.`);
    return A.map((r, i) => r.map((v, j) => (sign > 0 ? add(v, B[i][j]) : sub(v, B[i][j]))));
  }
  function times(A, B) {
    if (A[0].length !== B.length) throw new Error(`A is ${size(A)} and B is ${size(B)}: AB needs A's column count (${A[0].length}) to match B's row count (${B.length}).`);
    return A.map((r) => B[0].map((_, j) => r.reduce((s, v, k) => add(s, mul(v, B[k][j])), ZERO)));
  }

  /** A matrix as a grid, bracketed. */
  function grid(M, label) {
    const wrap = el("div", "mx-block");
    if (label) wrap.append(el("div", "mx-label", label));
    const t = el("table", "mx-grid");
    t.setAttribute("aria-label", label || "Matrix");
    for (const r of M) { const tr = el("tr"); for (const v of r) tr.append(el("td", null, str(v))); t.append(tr); }
    wrap.append(t);
    return wrap;
  }
  const asText = (M) => M.map((r) => r.map(str).join(" ")).join("; ");

  function open(initialA = "", initialB = "") {
    if (document.querySelector(".mx-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel mx-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "mx-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Matrices"); ti.id = "mx-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("nh-matrix") || "{}"); } catch { saved = {}; }
    if (!saved || typeof saved !== "object") saved = {};
    const pair = el("div", "mx-inputs");
    const mk = (name, val, ph) => {
      const lab = el("label", "mx-field");
      lab.append(el("span", null, name));
      const ta = el("textarea", "text-in mx-text"); ta.rows = 4; ta.placeholder = ph; ta.spellcheck = false;
      ta.value = val || "";
      lab.append(ta);
      pair.append(lab);
      return ta;
    };
    const boxA = mk("Matrix A", initialA || (typeof saved.a === "string" ? saved.a : ""), "One row per line:\n2 1\n5 3");
    const boxB = mk("Matrix B (if you like)", initialA ? initialB || "" : typeof saved.b === "string" ? saved.b : "", "For A + B, A − B, AB");
    const go = el("button", "btn-primary small", "Work it out"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "mx-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Exact, with fractions (like 1/2), on this computer. Numbers in a row go apart with spaces or commas."), pair, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    pair.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go.click(); } });

    go.onclick = () => {
      try { localStorage.setItem("nh-matrix", JSON.stringify({ a: boxA.value.slice(0, 2000), b: boxB.value.slice(0, 2000) })); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      const said = [];
      let A, B;
      try {
        A = read(boxA.value, "A");
        if (!A) throw new Error("Type matrix A, one row per line, like 2 1 on the first line and 5 3 on the next.");
      } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't read it: ${e?.message || e}`)); return; }
      let badB = "";
      try { B = read(boxB.value, "B"); } catch (e) { B = null; badB = `New Horizon couldn't read B: ${e?.message || e}`; }
      const sec = el("div", "mx-row");
      if (badB) out.append(el("p", "msg-line", badB));
      out.append(el("p", "msg-line", `A is ${size(A)}${B ? `, B is ${size(B)}` : ""}.`), sec);
      const note = (t) => out.append(el("p", "msg-line", t));
      if (square(A)) {
        const d = det(A);
        note(`det(A) = ${str(d)}`);
        said.push(`det(A) = ${str(d)}`);
        const inv = inverse(A);
        if (inv) { sec.append(grid(inv, "A⁻¹")); said.push(`A⁻¹ = [${asText(inv)}]`); }
        else note("A has no inverse: its determinant is 0.");
      }
      const { R, rank } = rref(A);
      sec.append(grid(R, "Row-reduced (RREF) of A"), grid(transpose(A), "Aᵀ"));
      note(`Rank of A: ${rank}.`);
      said.push(`RREF(A) = [${asText(R)}], rank ${rank}`);
      if (B) {
        const sec2 = el("div", "mx-row");
        for (const [label, f] of [["A + B", () => plus(A, B)], ["A − B", () => plus(A, B, -1)], ["AB", () => times(A, B)]]) {
          try { const M = f(); sec2.append(grid(M, label)); said.push(`${label} = [${asText(M)}]`); } catch (e) { note(`${label}: ${e.message}`); }
        }
        out.append(sec2);
      }
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to do it by hand"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to work these out by hand for A = [${asText(A)}]${B ? ` and B = [${asText(B)}]` : ""} (rows split by ;).\n(My computer got ${said.join("; ")}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    boxA.focus();
    if (boxA.value.trim()) go.click();
    return { boxA, boxB, go, out, close: closeIt };
  }

  window.NHMatrix = { read, rref, det, inverse, transpose, plus, times, str, open };
})();
