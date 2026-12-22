"use strict";
// 0.8: Limits (Go anywhere, and Math tools): the limit of f(x) as x goes to a number (from both sides, the left
// or the right) or to ±∞, read from values ever closer, with a table of them as a textbook shows it, the value
// written exactly when it is a simple one (1/2, π, √2), and whether f is continuous there. Worked out on this
// computer, without a model, so it's a careful numerical estimate rather than an algebraic proof.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const n6 = (x) => (Number.isFinite(x) ? String(Number((Math.abs(x) < 1e-12 ? 0 : x).toPrecision(6))) : x > 0 ? "∞" : x < 0 ? "-∞" : "undefined");
  const exact = (x) => { const t = window.NHFunc?.nice ? window.NHFunc.nice(x) : n6(x); return /^-?\d+\.\d{4,}/.test(t) ? n6(x) : t; };

  /** f(x) from text, in one variable (x unless another single letter is used). */
  function fn(src) {
    const s = String(src || "").replace(/[−–]/g, "-").trim();
    if (!s) throw new Error("Type f(x), like (x^2 - 4)/(x - 2).");
    const e = NHMath.parse(s.replace(/^f\s*\(\s*([a-z])\s*\)\s*=/i, ""));
    const vars = [...e.vars].filter((v) => v !== "pi" && v !== "e");
    if (vars.length > 1) throw new Error(`Use one variable (it has ${vars.join(", ")}).`);
    const v = vars[0] || "x";
    return { v, f: (x) => e.f({ [v]: x }) };
  }
  /** "2", "-1/2", "pi", "∞", "-inf" -> a number or ±Infinity. */
  function target(src) {
    const s = String(src || "").trim().replace(/[−–]/g, "-").replace(/∞|infinity|inf/gi, "Infinity");
    if (/^\+?Infinity$/.test(s)) return Infinity;
    if (/^-Infinity$/.test(s)) return -Infinity;
    let v;
    try { v = NHMath.parse(s).f({}); } catch { v = NaN; }
    if (!Number.isFinite(v)) throw new Error(`x has to go to a number, ∞ or -∞ (not "${String(src).trim().slice(0, 20)}").`);
    return v;
  }

  /** One side: { value, kind: "number" | "inf" | "none", table: [[x, f(x)]] }. side is -1 (left) or 1 (right). */
  function side(f, a, s) {
    const table = [];
    if (!Number.isFinite(a)) {
      const sg = a > 0 ? 1 : -1, X = [10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8];
      const ys = X.map((t) => f(sg * t));
      for (let i = 0; i < 6; i++) table.push([sg * X[i], ys[i]]);
      return judge(ys.slice(3), (k) => f(sg * k), table, true);
    }
    const H = [1e-1, 1e-2, 1e-3, 1e-4, 1e-5, 1e-6, 1e-7];
    const ys = H.map((h) => f(a + s * h * Math.max(1, Math.abs(a))));
    for (let i = 0; i < 6; i++) table.push([a + s * H[i] * Math.max(1, Math.abs(a)), ys[i]]);
    return judge(ys.slice(2), (h) => f(a + s * h * Math.max(1, Math.abs(a))), table, false);
  }
  /** From values ever closer (ys), and g to ask for more: settled on a number, growing without bound, or neither. */
  function judge(ys, g, table, atInf) {
    if (ys.some((y) => Number.isNaN(y))) {
      // Undefined right beside the point (√x from the left of 0): no limit from that side.
      return { kind: "undefined", value: NaN, table };
    }
    const last = ys[ys.length - 1];
    // Growing without bound: the same sign, getting bigger by a good factor at each step, and big by the end.
    const grow = ys.every((y, i) => i === 0 || (Math.sign(y) === Math.sign(ys[0]) && Math.abs(y) > 2.5 * Math.abs(ys[i - 1])));
    if ((grow && Math.abs(last) > 1e4) || !Number.isFinite(last)) return { kind: "inf", value: last > 0 ? Infinity : -Infinity, table };
    // Slow growth (ln near 0, ln x at ∞): the same sign, always bigger, by about the same amount each step.
    const steps = ys.slice(1).map((y, i) => Math.abs(y) - Math.abs(ys[i]));
    if (ys.every((y) => Math.sign(y) === Math.sign(last) && y !== 0) && steps.every((d) => d > 0.5) && Math.abs(Math.max(...steps) / Math.min(...steps)) < 1.5) return { kind: "inf", value: last > 0 ? Infinity : -Infinity, table };
    // Settling: Richardson extrapolation (removes the first error terms) checked against the plain values.
    let est;
    if (atInf) est = 2 * g(2e7) - g(1e7);
    else { const h = 1e-3; est = (8 * g(h / 4) - 6 * g(h / 2) + g(h)) / 3; }
    const plain = atInf ? g(1e7) : g(1e-6);
    const scale = 1 + Math.abs(est);
    const spread = Math.max(...ys.slice(-3)) - Math.min(...ys.slice(-3));
    if (Number.isFinite(est) && Math.abs(est - plain) < 1e-4 * scale && spread < 1e-2 * scale) {
      return { kind: "number", value: Math.abs(est - Math.round(est)) < 1e-9 ? Math.round(est) : est, table };
    }
    // Settling slowly, like √x at 0 (the gaps shrink by about the same factor each step): Aitken's Δ² on the
    // last three values, checked against the three before.
    const aitken = (a, b, c) => { const d = c - 2 * b + a; return d === 0 ? c : c - ((c - b) * (c - b)) / d; };
    const n = ys.length;
    if (n >= 4) {
      const A1 = aitken(ys[n - 3], ys[n - 2], ys[n - 1]), A0 = aitken(ys[n - 4], ys[n - 3], ys[n - 2]);
      const gaps = [ys[n - 3] - ys[n - 4], ys[n - 2] - ys[n - 3], ys[n - 1] - ys[n - 2]];
      const shrinking = gaps.every((d) => d !== 0 && Math.sign(d) === Math.sign(gaps[0])) && Math.abs(gaps[2]) < 0.8 * Math.abs(gaps[1]) && Math.abs(gaps[1]) < 0.8 * Math.abs(gaps[0]);
      if (shrinking && Number.isFinite(A1) && Math.abs(A1 - A0) < 1e-4 * (1 + Math.abs(A1))) return { kind: "number", value: Math.abs(A1) < 1e-9 ? 0 : A1, table };
    }
    // Squeezed to 0 while it wiggles (x·sin(1/x)): tiny values that keep getting smaller.
    const tail = ys.slice(-3).map(Math.abs);
    if (Math.max(...tail) < 1e-4 && tail[2] <= tail[0]) return { kind: "number", value: 0, table };
    return { kind: "none", value: NaN, table };
  }

  /** The limit: { v, a, left, right, both, at, text }. dir is "both", "left" or "right" (ignored at ±∞). */
  function limit(src, aSrc, dir = "both") {
    const { v, f } = fn(src), a = target(aSrc);
    const inf = !Number.isFinite(a);
    const left = inf ? null : side(f, a, -1), right = inf ? side(f, a, a > 0 ? -1 : 1) : side(f, a, 1);
    const one = inf ? right : null;
    const show = (r) => (r.kind === "number" ? exact(r.value) : r.kind === "inf" ? (r.value > 0 ? "∞" : "-∞") : r.kind === "undefined" ? "none (f isn't defined on that side)" : "none (the values don't settle)");
    const same = (p, q) => p.kind === q.kind && (p.kind === "number" ? Math.abs(p.value - q.value) < 1e-6 * (1 + Math.abs(p.value)) : p.kind === "inf" ? p.value === q.value : false);
    let text, both = null;
    const where = inf ? (a > 0 ? "∞" : "-∞") : exact(a);
    if (inf) text = `lim ${v}→${where} = ${show(one)}`;
    else if (dir === "left") text = `lim ${v}→${where}⁻ = ${show(left)}`;
    else if (dir === "right") text = `lim ${v}→${where}⁺ = ${show(right)}`;
    else {
      both = same(left, right) ? left : null;
      text = both ? `lim ${v}→${where} = ${show(both)}` : `lim ${v}→${where} does not exist: from the left it's ${show(left)}, from the right ${show(right)}`;
    }
    let at = null;
    if (!inf) {
      const fa = f(a);
      at = Number.isFinite(fa) && Math.abs(fa) < 1e15 ? fa : null; // tan(π/2) comes out as 1.6 × 10¹⁶, not undefined
    }
    let cont = null;
    if (!inf && dir === "both") {
      if (at === null) cont = `f(${where}) isn't defined, so f isn't continuous at ${v} = ${where}${both?.kind === "number" ? " (a hole: the limit exists but the point is missing)" : ""}.`;
      else if (both?.kind === "number" && Math.abs(both.value - at) < 1e-6 * (1 + Math.abs(at))) cont = `f(${where}) = ${exact(at)}, the same as the limit, so f is continuous at ${v} = ${where}.`;
      else cont = `f(${where}) = ${exact(at)}, but ${both ? `the limit is ${show(both)}` : "the limit doesn't exist"}, so f isn't continuous at ${v} = ${where}.`;
    }
    return { v, a, left, right: inf ? one : right, both, at, text, cont, inf };
  }

  function open(initialF = "", initialA = "") {
    if (document.querySelector(".lim-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel lim-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "lim-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Limits"); ti.id = "lim-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("nh-limits") || "{}"); } catch { saved = {}; }
    if (!saved || typeof saved !== "object") saved = {};
    const grid = el("div", "lim-grid");
    const mk = (label, val, ph) => { const lab = el("label", "lim-field"); lab.append(el("span", null, label)); const inp = el("input", "text-in"); inp.type = "text"; inp.autocomplete = "off"; inp.spellcheck = false; inp.placeholder = ph; inp.value = val ?? ""; lab.append(inp); grid.append(lab); return inp; };
    const fb = mk("f(x)", initialF || (typeof saved.f === "string" ? saved.f : ""), "(x^2 - 4)/(x - 2)");
    const ab = mk("as x goes to", initialF ? initialA : typeof saved.a === "string" ? saved.a : "", "2, or ∞");
    const dirLab = el("label", "lim-field"); dirLab.append(el("span", null, "from"));
    const dirSel = el("select", "text-in");
    for (const [val, t] of [["both", "both sides"], ["left", "the left (⁻)"], ["right", "the right (⁺)"]]) { const op = el("option", null, t); op.value = val; dirSel.append(op); }
    dirSel.value = ["left", "right"].includes(saved.dir) && !initialF ? saved.dir : "both";
    dirLab.append(dirSel); grid.append(dirLab);
    const go = el("button", "btn-primary small", "Find the limit"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "lim-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Read from values closer and closer to the point, on this computer: a careful estimate, not an algebraic proof."), grid, row, out, foot);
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
      try { localStorage.setItem("nh-limits", JSON.stringify({ f: fb.value.slice(0, 200), a: ab.value.slice(0, 40), dir: dirSel.value })); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let r;
      try { r = limit(fb.value, ab.value, dirSel.value); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't work it out: ${e?.message || e}`)); return; }
      const ans = el("p", "lim-answer"); ans.append(el("strong", null, "Answer: "), document.createTextNode(r.text)); out.append(ans);
      if (r.cont) out.append(el("p", "msg-line", r.cont));
      const tables = el("div", "lim-tables");
      const tbl = (title, s) => {
        if (!s) return;
        const wrap = el("div"); wrap.append(el("div", "lim-label", title));
        const t = el("table", "lim-table");
        const hd = el("tr"); hd.append(el("th", null, r.v), el("th", null, `f(${r.v})`)); t.append(hd);
        for (const [xv, yv] of s.table) { const tr = el("tr"); tr.append(el("td", null, n6(xv)), el("td", null, n6(yv))); t.append(tr); }
        wrap.append(t); tables.append(wrap);
      };
      if (r.inf) tbl(`As ${r.v} grows${r.a < 0 ? " toward -∞" : ""}`, r.right);
      else {
        if (dirSel.value !== "right") tbl("From the left", r.left);
        if (dirSel.value !== "left") tbl("From the right", r.right);
      }
      out.append(tables);
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to find it by hand"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to find this limit by hand (factoring, rationalizing or another method that fits): the limit of ${fb.value.trim()} as ${r.v} goes to ${ab.value.trim()}${!r.inf && dirSel.value !== "both" ? ` from the ${dirSel.value}` : ""}.\n(My computer estimated ${r.text}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    fb.focus();
    if (fb.value.trim() && ab.value.trim()) go.click();
    return { f: fb, a: ab, dir: dirSel, go, out, close: closeIt };
  }

  window.NHLimit = { limit, open };
})();
