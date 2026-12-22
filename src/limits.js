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
    const e = NHMath.parse(s.replace(/^(f\s*\(\s*[a-z]\s*\)|y)\s*=/i, ""));
    const vars = [...e.vars].filter((v) => v !== "pi" && v !== "e");
    if (vars.length > 1) throw new Error(`Use one variable (it has ${vars.join(", ")}).`);
    const v = vars[0] || "x";
    return { v, f: (x) => e.f({ [v]: x }) };
  }
  /** "2", "-1/2", "pi", "∞", "-inf" -> a number or ±Infinity. */
  function target(src) {
    const s = String(src || "").trim().replace(/[−–]/g, "-").replace(/\s+/g, "").replace(/∞|infinity|inf/gi, "Infinity");
    if (/^\+?Infinity$/.test(s)) return Infinity;
    if (/^-Infinity$/.test(s)) return -Infinity;
    if (/^[+-]?(\d+\.?\d*|\.\d+)e[+-]?\d+$/i.test(s)) return Number(s); // 1e-3 as a number, not 1·e − 3
    let v;
    try { v = NHMath.parse(s).f({}); } catch { v = NaN; }
    if (!Number.isFinite(v)) throw new Error(`The variable has to go to a number, ∞ or -∞ (not "${String(src).trim().slice(0, 20)}").`);
    return v;
  }

  /** One side: { value, kind: "number" | "inf" | "undefined" | "none" | "unsure", table }. s is -1 (left) or 1
   *  (right). Each table row is [x, f(x), the step], so x can be shown with enough digits to tell it from a. */
  function side(f, a, s) {
    const table = [];
    if (!Number.isFinite(a)) {
      const sg = a > 0 ? 1 : -1;
      // Steps of √10 from 10 to 10⁸; far out a value can overflow (e^x/(e^x + 1) is ∞/∞ past 709), so it is read
      // only up to there, with finer steps if that leaves too few.
      let X = Array.from({ length: 15 }, (_, k) => 10 ** (1 + k / 2));
      let ys = X.map((t) => f(sg * t));
      let firstBad = ys.findIndex((y) => Number.isNaN(y));
      if (firstBad >= 0 && firstBad < 6) { const top = X[Math.max(1, firstBad)] ; X = Array.from({ length: 12 }, (_, k) => 2 * (top / 2) ** (k / 11)); ys = X.map((t) => f(sg * t)); firstBad = ys.findIndex((y) => Number.isNaN(y)); }
      if (firstBad === 0) return { kind: "undefined", value: NaN, table };
      if (firstBad > 0) { X = X.slice(0, firstBad); ys = ys.slice(0, firstBad); }
      for (let i = 0; i < ys.length; i += Math.max(1, Math.floor(ys.length / 6))) if (table.length < 6) table.push([sg * X[i], ys[i], 1]);
      if (ys.length < 4) return { kind: "unsure", value: NaN, table };
      return judge(ys, X.map((t) => 1 / t), table);
    }
    const sc = Math.max(1, Math.abs(a)), H = [1e-1, 1e-2, 1e-3, 1e-4, 1e-5, 1e-6, 1e-7, 1e-8];
    const ys = H.map((h) => f(a + s * h * sc));
    for (let i = 0; i < 6; i++) table.push([a + s * H[i] * sc, ys[i], H[i] * sc]);
    // Undefined right beside the point (√x from the left of 0): no limit from that side.
    if (ys.slice(2).some((y) => Number.isNaN(y))) return { kind: "undefined", value: NaN, table };
    return judge(ys.slice(0, 7), H.slice(0, 7), table);
  }
  /** From values ever closer (ys) at distances hs (smaller and smaller): settled on a number, growing without
   *  bound, wiggling without settling, or too slow to tell. */
  function judge(ys, hs, table) {
    // Values right at the end can be rounding noise (1 − cos x for tiny x): if all of them don't decide it,
    // the last one, two or three are dropped and it's tried again.
    for (let drop = 0; drop <= 3 && ys.length - drop >= 4; drop++) {
      const r = judgeAll(ys.slice(0, ys.length - drop), hs.slice(0, ys.length - drop), table);
      if (drop === 0 && r.kind !== "unsure" && r.kind !== "none") return r;
      if (drop > 0 && (r.kind === "number" || r.kind === "inf")) return r;
      if (drop === 0) var first = r; // eslint-disable-line no-var
    }
    return first;
  }
  function judgeAll(ys, hs, table) {
    const n = ys.length, last = ys[n - 1];
    if (Number.isNaN(last)) return { kind: "unsure", value: NaN, table };
    if (!Number.isFinite(last)) return { kind: "inf", value: last > 0 ? Infinity : -Infinity, table };
    const tail = ys.slice(-4);
    // Growing without bound: one sign, and each step bigger by a steady factor (x², √x, 1/x) or by a steady
    // amount (ln x), never smaller.
    const sameSign = tail.every((y) => y !== 0 && Math.sign(y) === Math.sign(last));
    const ratios = tail.slice(1).map((y, i) => Math.abs(y) / Math.abs(tail[i]));
    const adds = tail.slice(1).map((y, i) => Math.abs(y) - Math.abs(tail[i]));
    if (sameSign && ratios.every((r) => r > 1.4) && Math.max(...ratios) / Math.min(...ratios) < 2) return { kind: "inf", value: last > 0 ? Infinity : -Infinity, table };
    if (sameSign && adds.every((d) => d > 0.2) && Math.max(...adds) / Math.min(...adds) < 1.3) return { kind: "inf", value: last > 0 ? Infinity : -Infinity, table };
    // Settling: the gaps between values shrink by a steady factor (any power of the step: x, √x, x²). Aitken's
    // Δ² then gives the limit; two Aitken values in a row have to agree.
    const aitken = (p, q, r) => { const d = r - 2 * q + p; return d === 0 ? r : r - ((r - q) * (r - q)) / d; };
    const scale = Math.max(1e-300, ...ys.slice(-3).map(Math.abs));
    const spread = Math.max(...tail) - Math.min(...tail);
    if (spread <= 1e-12 * Math.max(1, scale)) return { kind: "number", value: snap(last), table }; // already still
    const gaps = tail.slice(1).map((y, i) => y - tail[i]);
    const steady = gaps.every((d) => d !== 0 && Math.sign(d) === Math.sign(gaps[0])) && gaps.slice(1).every((d, i) => Math.abs(d) < 0.7 * Math.abs(gaps[i]));
    if (steady) {
      const A1 = aitken(tail[1], tail[2], tail[3]), A0 = aitken(tail[0], tail[1], tail[2]);
      // Two Aitken values that agree far better than the last gap: settled (1 + ∛x + x at 0 has two terms, so
      // they agree only roughly).
      const tol = 1e-6 * Math.max(1, Math.abs(A1)) + 0.05 * Math.abs(gaps[2]);
      if (Number.isFinite(A1) && Math.abs(A1 - A0) <= Math.max(tol, 1e-9)) {
        // Good only to about the gap between the two estimates: a whole number that close is that number.
        const err = Math.max(Math.abs(A1 - A0), 1e-9) * 20, r = Math.round(A1);
        return { kind: "number", value: Math.abs(A1) < err ? 0 : Math.abs(A1 - r) < err ? r : snap(A1), table };
      }
    }
    // Squeezed to 0 while it wiggles (x·sin(1/x), sin(x)/x at ∞): |f| stays under a steady multiple of the step.
    const bound = ys.map((y, i) => Math.abs(y) / hs[i]);
    const early = Math.max(...bound.slice(0, 3)), later = Math.max(...bound.slice(-3));
    if (Math.max(...ys.slice(-3).map(Math.abs)) < 1e-5 && later <= 3 * early + 1e-9) return { kind: "number", value: 0, table };
    // Wiggling: the gaps keep changing sign without getting much smaller.
    const flips = gaps.slice(1).filter((d, i) => Math.sign(d) !== Math.sign(gaps[i])).length;
    if (flips >= 2 && Math.abs(gaps[2]) > 0.2 * Math.abs(gaps[0])) return { kind: "none", value: NaN, table };
    return { kind: "unsure", value: NaN, table };
  }
  /** A limit read from values is good to about 6 digits: a whole number or a simple value that close is that value. */
  function snap(v) {
    if (Math.abs(v) < 1e-7) return 0;
    const r = Math.round(v);
    if (Math.abs(v - r) < 1e-7 * Math.max(1, Math.abs(v))) return r;
    return v;
  }

  /** The limit: { v, a, left, right, both, at, text }. dir is "both", "left" or "right" (ignored at ±∞). */
  function limit(src, aSrc, dir = "both") {
    const { v, f } = fn(src), a = target(aSrc);
    const inf = !Number.isFinite(a);
    const left = inf ? null : side(f, a, -1), right = inf ? side(f, a, a > 0 ? -1 : 1) : side(f, a, 1);
    const one = inf ? right : null;
    const show = (r) => (r.kind === "number" ? exact(r.value) : r.kind === "inf" ? (r.value > 0 ? "∞" : "-∞") : r.kind === "undefined" ? "none (f isn't defined on that side)" : r.kind === "none" ? "none (the values keep wiggling and don't settle)" : "unclear (it changes too slowly to read from values; try it by hand)");
    const same = (p, q) => p.kind === q.kind && (p.kind === "number" ? Math.abs(p.value - q.value) < 1e-5 * (1 + Math.abs(p.value)) : p.kind === "inf" ? p.value === q.value : false);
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
      // At a point that isn't exact in the computer (π, √2), a 0/0 can round to a number (sin(2x)/sin(x) at π):
      // then the value at the point is only what it rounds to.
      if (at !== null && !/^[+-]?[\d.]+(e[+-]?\d+)?$/i.test(String(aSrc).trim()) && /π|pi|√|sqrt|\be\b|\//i.test(String(aSrc)) && !Number.isInteger(a * 8)) at = { rounded: at };
    }
    let cont = null;
    const roughAt = at && typeof at === "object" ? at.rounded : null;
    if (roughAt !== null) at = roughAt;
    if (!inf && dir === "both") {
      const edge = left.kind === "undefined" ? right : right.kind === "undefined" ? left : null, edgeName = left.kind === "undefined" ? "right" : "left";
      if (at !== null && edge?.kind === "number" && left.kind !== right.kind && (Math.abs(edge.value - at) < 1e-6 * (1 + Math.abs(at)) || exact(edge.value) === exact(at))) cont = `f(${where}) = ${exact(at)}, the limit from the ${edgeName}, and f isn't defined on the other side: f is continuous from the ${edgeName} at ${v} = ${where}, the edge of its domain.`;
      else if (at === null) cont = `f(${where}) isn't defined, so f isn't continuous at ${v} = ${where}${both?.kind === "number" ? " (a hole: the limit exists but the point is missing)" : ""}.`;
      else if (both?.kind === "number" && (Math.abs(both.value - at) < 1e-6 * (1 + Math.abs(at)) || exact(both.value) === exact(at))) cont = roughAt !== null ? `f(${where}) works out to about ${exact(at)} here, the same as the limit. ${where} isn't exact in a computer, so check by hand that f(${where}) is really defined (a 0/0 can hide in the rounding).` : `f(${where}) = ${exact(at)}, the same as the limit, so f is continuous at ${v} = ${where}.`;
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
        // Enough digits in x to tell it from the point: 2.000001, not 2.
        const xs = (xv, h) => (r.inf ? n6(xv) : String(Number(xv.toPrecision(Math.min(16, Math.max(6, Math.ceil(Math.log10(Math.max(1, Math.abs(xv)) / h)) + 2))))));
        for (const [xv, yv, h] of s.table) { const tr = el("tr"); tr.append(el("td", null, xs(xv, h)), el("td", null, n6(yv))); t.append(tr); }
        wrap.append(t); tables.append(wrap);
      };
      if (r.inf) tbl(r.a < 0 ? `As ${r.v} goes toward -∞` : `As ${r.v} grows toward ∞`, r.right);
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
