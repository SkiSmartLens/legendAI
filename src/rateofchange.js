"use strict";
// 0.8: Rate of change (rateofchange.js; rate.js is rating answers) (Go anywhere, and Math tools): for f(x) and x = a (and b, if you like), the average rate of
// change from a to b (the secant's slope), the instantaneous rate at a (the slope of the tangent, read from the
// difference quotient as h shrinks), the tangent line's equation, and a graph of f with the tangent and secant.
// Worked out on this computer, without a model: a careful numerical estimate, not a symbolic derivative.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const n6 = (x) => (Number.isFinite(x) ? String(Number((Math.abs(x) < 1e-10 ? 0 : x).toPrecision(6))) : "undefined");
  // An exact form (1/5, π, √3) when nice() finds one; a plain decimal to 6 figures otherwise (nice() rounds to 4).
  const exact = (x) => { const t = window.NHFunc?.nice ? window.NHFunc.nice(x) : n6(x); return /^-?[\d.]+$/.test(t) && !Number.isInteger(x) ? n6(x) : t; };
  /** Plain digits for the graph's reader. */
  const plain = (v) => { if (Math.abs(v) < 1e-12) return "0"; const t = Number(v.toPrecision(12)); return Math.abs(t) >= 1e21 || Math.abs(t) < 1e-6 ? t.toFixed(20).replace(/\.?0+$/, "") : String(t); };

  function fn(src) {
    const s = String(src || "").replace(/[−–]/g, "-").replace(/^\s*(?:f\s*\(\s*x\s*\)|y)\s*=\s*/i, "").trim();
    if (!s) throw new Error("Type f(x), like x^2 - 3x.");
    const e = NHMath.parse(s);
    const bad = [...e.vars].filter((v) => v !== "x" && v !== "pi" && v !== "e");
    if (bad.length) throw new Error(`Use x as the variable (it has ${bad.join(", ")}).`);
    return { text: s, f: (x) => e.f({ x }) };
  }
  function num(src, name) {
    const s = String(src ?? "").trim().replace(/[−–]/g, "-");
    if (!s) return null;
    let v;
    if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) v = Number(s);
    else { try { v = NHMath.parse(s).f({}); } catch { v = NaN; } }
    if (!Number.isFinite(v)) throw new Error(`${name} has to be a number, like 2 or π/4.`);
    return v;
  }
  /** The slope at a from both sides: { slope, left, right, kind: "number" | "corner" | "vertical" | "none" }. */
  function slopeAt(f, a) {
    const fa = f(a);
    if (!Number.isFinite(fa)) return { kind: "none", why: `f(${exact(a)}) isn't defined` };
    // Steps in proportion to a (at least 0.01), so a point close to 0 (√x at 0.0005) is looked at closely enough.
    const sc = Math.max(0.01, Math.abs(a)), EPS = 2.2e-16;
    const q = (s, h) => (f(a + s * h * sc) - fa) / (s * h * sc);
    // A jump (sign(x) at 0): f(a ± h) doesn't close in on f(a) as h shrinks. No slope there at all.
    const gap = (s, h) => Math.abs(f(a + s * h * sc) - fa);
    const jumps = (s) => { const g4 = gap(s, 1e-4), g8 = gap(s, 1e-8); return Number.isFinite(g4) && Number.isFinite(g8) && g8 > 1e-6 * (1 + Math.abs(fa)) && g8 > 0.5 * g4; };
    // Each side from difference quotients at shrinking h, extrapolated (Richardson): one-sided, so a corner shows.
    // Near the edge of the domain (√x at 0.0005) the first step may fall outside it: smaller steps are tried.
    const side = (s) => {
      for (const h of [1e-3, 1e-5, 1e-7]) {
        const d1 = q(s, h), d2 = q(s, h / 2), d4 = q(s, h / 4);
        if (![d1, d2, d4].every(Number.isFinite)) continue;
        // Getting steeper and steeper by a steady factor as h shrinks 100 times (√x, ∛x, x^(2/3) at 0): vertical.
        const qs = [1e-2, 1e-4, 1e-6, 1e-8].map((k) => q(s, k * h * 1e3));
        if (qs.every(Number.isFinite) && qs.every((v) => Math.sign(v) === Math.sign(qs[0]) && v !== 0) && qs.slice(1).every((v, i) => Math.abs(v) > 3 * Math.abs(qs[i]))) return Math.sign(qs[3]) * Infinity;
        const est = (8 * d4 - 6 * d2 + d1) / 3;
        const hf = h * 1e-3, far = q(s, hf);
        if (!Number.isFinite(far)) return est;
        // Rounding in f(a + h) − f(a) when f(a) is big (x + 10¹⁰) is allowed for.
        const tol = 1e-3 * (1 + Math.abs(est)) + (10 * EPS * Math.max(1, Math.abs(fa))) / (hf * sc);
        if (!(Math.abs(est - far) < tol)) return NaN;
        // Within the rounding of a whole number: that number (x + 10¹⁰ has slope 1, not 0.99945).
        const r = Math.round(est), round = (10 * EPS * Math.max(1, Math.abs(fa))) / (h * sc);
        return Math.abs(est - r) < round ? r : est;
      }
      return undefined; // f isn't defined on this side
    };
    if (jumps(-1) || jumps(1)) return { kind: "none", why: "f jumps there (it isn't continuous), so there's no tangent", fa };
    const L = side(-1), R = side(1);
    const snap = (v) => { const r = Math.round(v); return Math.abs(v - r) < 1e-7 * Math.max(1, Math.abs(v)) ? r : v; };
    const inf = (v) => v === Infinity || v === -Infinity;
    if (Number.isFinite(L) && Number.isFinite(R) && Math.abs(L - R) < 1e-5 * (1 + Math.abs(L))) return { kind: "number", slope: snap((L + R) / 2), fa };
    if (inf(L) && inf(R)) return L === R ? { kind: "vertical", fa } : { kind: "cusp", fa };
    if (Number.isFinite(L) && Number.isFinite(R)) return { kind: "corner", left: snap(L), right: snap(R), fa };
    // Defined on one side only (√x at 0): what that side does.
    if (L === undefined || R === undefined) {
      const one = L === undefined ? R : L, name = L === undefined ? "right" : "left";
      if (one === undefined) return { kind: "none", why: "f isn't defined beside it", fa };
      if (inf(one)) return { kind: "edge-vertical", side: name, fa };
      if (Number.isFinite(one)) return { kind: "edge", side: name, slope: snap(one), fa };
    }
    return { kind: "none", why: "the slopes from the two sides don't settle", fa };
  }
  /** "y = 3x − 2" from slope m through (a, f(a)). */
  function lineText(m, a, fa) {
    const b = fa - m * a, B = exact(Math.abs(b)), M = exact(m);
    const mx = M === "0" ? "" : M === "1" ? "x" : M === "-1" ? "-x" : /[\/√]/.test(M) ? `(${M})x` : /[a-zπ]$/i.test(M) ? `${M}·x` : `${M}x`;
    if (!mx) return `y = ${exact(b)}`;
    return Math.abs(b) < 1e-10 ? `y = ${mx}` : `y = ${mx} ${b < 0 ? "−" : "+"} ${B}`;
  }
  /** The same line for the graph's reader, in plain digits. */
  const lineGraph = (m, a, fa) => `y = ${plain(m)}*x + ${plain(fa - m * a)}`.replace("+ -", "- ");
  const paren = (v) => (v < 0 ? `(${exact(v)})` : exact(v));
  function study(src, aSrc, bSrc) {
    const { text, f } = fn(src);
    const a = num(aSrc, "a");
    if (a === null) throw new Error("Type a, the x where you want the rate of change.");
    const b = num(bSrc, "b");
    const out = { text, a, b, lines: [], graph: [text] };
    if (b !== null) {
      if (b === a) throw new Error("a and b have to be different for an average rate of change.");
      const fa = f(a), fb = f(b);
      if (!Number.isFinite(fa) || !Number.isFinite(fb)) out.lines.push(["Average rate of change", `none: f isn't defined at ${!Number.isFinite(fa) ? exact(a) : exact(b)}`]);
      else {
        let m = (fb - fa) / (b - a);
        if (Math.abs(m) < 1e-12 * Math.max(1, Math.abs(fa), Math.abs(fb))) m = 0; // sin from 0 to π: 0, not 4e-17
        else if (Math.abs(m - Math.round(m)) < 1e-10 * Math.max(1, Math.abs(m))) m = Math.round(m);
        out.lines.push(["Average rate of change", `${exact(m)}: (f(${exact(b)}) − f(${exact(a)}))/(${exact(b)} − ${paren(a)}) = (${exact(fb)} − ${paren(fa)})/${paren(b - a)}`]);
        out.lines.push(["Secant line", lineText(m, a, fa)]);
        out.graph.push(lineGraph(m, a, fa));
        out.avg = m;
      }
    }
    const s = slopeAt(f, a);
    if (s.kind === "number") {
      out.lines.push([`Instantaneous rate at x = ${exact(a)}`, `${exact(s.slope)} (the slope of the tangent: the limit of (f(${exact(a)} + h) − f(${exact(a)}))/h as h → 0)`]);
      out.lines.push(["Tangent line", lineText(s.slope, a, s.fa)]);
      out.graph.push(lineGraph(s.slope, a, s.fa));
      out.slope = s.slope;
    } else if (s.kind === "corner") out.lines.push([`Instantaneous rate at x = ${exact(a)}`, `none: a corner, with slope ${exact(s.left)} from the left and ${exact(s.right)} from the right`]);
    else if (s.kind === "vertical") { out.lines.push([`Instantaneous rate at x = ${exact(a)}`, "none: the tangent is vertical there"]); out.lines.push(["Tangent line", `x = ${exact(a)}`]); }
    else if (s.kind === "cusp") out.lines.push([`Instantaneous rate at x = ${exact(a)}`, "none: a cusp, where the graph gets steeper and steeper from both sides, in opposite directions"]);
    else if (s.kind === "edge-vertical") out.lines.push([`Instantaneous rate at x = ${exact(a)}`, `none: f is only defined on the ${s.side}, where it gets steeper and steeper (a vertical tangent)`]);
    else if (s.kind === "edge") out.lines.push([`Instantaneous rate at x = ${exact(a)}`, `${exact(s.slope)} from the ${s.side} only: f isn't defined on the other side`]);
    else out.lines.push([`Instantaneous rate at x = ${exact(a)}`, `none: ${s.why}`]);
    out.fa = Number.isFinite(f(a)) ? f(a) : null;
    out.f = f;
    return out;
  }

  function open(initialF = "", initialA = "", initialB = "") {
    if (document.querySelector(".rate-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel rate-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "rate-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Rate of change"); ti.id = "rate-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("nh-rate") || "{}"); } catch { saved = {}; }
    if (!saved || typeof saved !== "object") saved = {};
    const grid = el("div", "rate-grid");
    const mk = (label, val, ph) => { const lab = el("label", "rate-field"); lab.append(el("span", null, label)); const inp = el("input", "text-in"); inp.type = "text"; inp.autocomplete = "off"; inp.spellcheck = false; inp.placeholder = ph; inp.value = val ?? ""; lab.append(inp); grid.append(lab); return inp; };
    const fb = mk("f(x) =", initialF || (typeof saved.f === "string" ? saved.f : ""), "x^2 - 3x");
    const ab = mk("at x = a", initialF ? initialA : typeof saved.a === "string" ? saved.a : "", "2");
    const bb = mk("to x = b (for the average)", initialF ? initialB : typeof saved.b === "string" ? saved.b : "", "5");
    const go = el("button", "btn-primary small", "Work it out"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "rate-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "The tangent's slope is read from the difference quotient as h shrinks, on this computer: a careful estimate, not a symbolic derivative."), grid, row, out, foot);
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
      try { localStorage.setItem("nh-rate", JSON.stringify({ f: fb.value.slice(0, 200), a: ab.value.slice(0, 40), b: bb.value.slice(0, 40) })); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let r;
      try { r = study(fb.value, ab.value, bb.value); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't work it out: ${e?.message || e}`)); return; }
      const tbl = el("table", "rate-table");
      for (const [k, v] of r.lines) { const tr = el("tr"); tr.append(el("th", null, k), el("td", null, v)); tbl.append(tr); }
      out.append(tbl);
      if (window.NHGraph && r.fa !== null && Math.abs(r.fa) < 1e15) {
        const lo = Math.min(r.a, r.b ?? r.a), hi = Math.max(r.a, r.b ?? r.a), pad = Math.max(2, (hi - lo) * 0.6);
        const x0 = lo - pad, x1 = hi + pad;
        const ys = Array.from({ length: 41 }, (_, i) => r.f(x0 + ((x1 - x0) * i) / 40)).filter((y) => Number.isFinite(y) && Math.abs(y) < 1e6);
        let y0 = Math.min(...ys, r.fa), y1 = Math.max(...ys, r.fa);
        if (!(y1 > y0)) { y0 -= 1; y1 += 1; }
        const py = (y1 - y0) * 0.15;
        const html = NHGraph.block(`${r.graph.join("\n")}\n(${plain(r.a)}, ${plain(r.fa)})\nx from ${plain(x0)} to ${plain(x1)}\ny from ${plain(y0 - py)} to ${plain(y1 + py)}`, { sliders: false });
        if (html) { const g = el("div", "rate-graph"); g.innerHTML = html; out.append(g); }
      }
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to find it by hand"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to find ${r.b !== null ? `the average rate of change of f(x) = ${r.text} from x = ${ab.value.trim()} to x = ${bb.value.trim()}, and ` : ""}the instantaneous rate of change and tangent line of f(x) = ${r.text} at x = ${ab.value.trim()}, using the difference quotient.\n(My computer got ${r.lines.map(([k, v]) => `${k}: ${v}`).join("; ")}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    fb.focus();
    if (fb.value.trim() && ab.value.trim()) go.click();
    return { f: fb, a: ab, b: bb, go, out, close: closeIt };
  }

  window.NHRoc = { study, slopeAt, open };
})();
