"use strict";
// 0.8: Polar and parametric graphs (Go anywhere, and Math tools): r = f(θ) (roses, limaçons, cardioids, spirals)
// or x = f(t), y = g(t), drawn over the range given, with a few points to check by hand; and a point changed
// between polar (r, θ) and rectangular (x, y). Worked out and drawn on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const NS = "http://www.w3.org/2000/svg";
  const sv = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, x] of Object.entries(attrs || {})) e.setAttribute(k, x); return e; };
  const n4 = (x) => (Number.isFinite(x) ? String(Number((Math.abs(x) < 1e-12 ? 0 : x).toPrecision(4))) : "undefined");
  /** θ, theta and t all mean the same letter, t, for the parser. */
  const toT = (s) => String(s || "").replace(/θ|theta/gi, "t").replace(/[−–]/g, "-");
  /** "2cos(3θ)" -> t => value, refusing other letters. */
  function fn(src, what) {
    const s = toT(src).trim();
    if (!s) throw new Error(`Type ${what}.`);
    let e;
    try { e = NHMath.parse(s); } catch (err) { throw new Error(`New Horizon can't read ${what} = "${String(src).trim().slice(0, 30)}": ${err.message}.`); }
    const bad = [...e.vars].filter((v) => v !== "t" && v !== "pi" && v !== "e");
    if (bad.length) throw new Error(`Use θ (or t) only in ${what}; it has ${bad.join(", ")}.`);
    return (t) => e.f({ t });
  }
  /** A bound: "0", "2pi", "2π", "-pi/2". */
  function bound(src, name) {
    const s = toT(src).trim();
    let v;
    try { v = NHMath.parse(s).f({}); } catch { v = NaN; }
    if (!Number.isFinite(v)) throw new Error(name === "point" ? `"${String(src).trim().slice(0, 20)}" in the point has to be a number, like 2 or π/3.` : `The ${name} of the range has to be a number, like 0 or 2π.`);
    return v;
  }
  /** θ as a multiple of π when it is one (π/6), else 4 figures. */
  function piText(x) {
    for (let q = 1; q <= 12; q++) { const p = (x * q) / Math.PI; if (Math.abs(p - Math.round(p)) < 1e-9) { const n = Math.round(p); if (!n) return "0"; const g = (a, b) => (b ? g(b, a % b) : a), k = g(Math.abs(n), q), N = n / k, D = q / k; return `${N === 1 ? "" : N === -1 ? "-" : N}π${D === 1 ? "" : `/${D}`}`; } }
    return n4(x);
  }

  /** Points of the curve: { pts: [[x, y] | null], kind, table }. Breaks where it is undefined or jumps. */
  function trace(mode, a, b, lo, hi) {
    if (!(hi > lo)) throw new Error("The range has to run from a smaller number to a bigger one.");
    if (hi - lo > 200 * Math.PI) throw new Error("That range is too long to draw; try up to 200π.");
    const N = Math.min(40000, Math.max(1600, Math.ceil(((hi - lo) / (2 * Math.PI)) * 600))), pts = [];
    const at = (t) => { if (mode === "polar") { const r = a(t); return [r * Math.cos(t), r * Math.sin(t)]; } return [a(t), b(t)]; };
    for (let i = 0; i <= N; i++) {
      const t = lo + ((hi - lo) * i) / N, p = at(t);
      pts.push(p.every(Number.isFinite) ? p : null);
    }
    const table = [];
    const step = (hi - lo) / 8;
    for (let i = 0; i <= 8; i++) {
      const t = lo + step * i;
      if (mode === "polar") { const r = a(t); table.push([piText(t), n4(r), n4(r * Math.cos(t)), n4(r * Math.sin(t))]); }
      else { const [x, y] = at(t); table.push([piText(t), n4(x), n4(y)]); }
    }
    return { pts, table };
  }
  /** What a polar curve is, when it is one of the usual shapes: r = a cos(nθ) or a sin(nθ) (a rose), a ± b cos θ or
   *  a ± b sin θ (limaçon, cardioid), r = a (a circle), r = aθ (a spiral). Read from its values, not its text. */
  function shape(r) {
    // Irregular points on both sides of 0, so a term that vanishes on a grid (sin(10πθ)) can't hide.
    const T = [0.3713, 0.9291, 1.7389, 2.6457, 3.4142, 4.4721, 5.3852, 6.1644, -0.8124, -2.2913, -4.1231, 0.0577, 1.5199, 2.9831];
    const close = (f, g) => T.every((t) => Math.abs(f(t) - g(t)) < 1e-9 * (1 + Math.abs(g(t))));
    const r0 = r(0), rq = r(Math.PI / 2);
    if (close(r, () => 0) && r0 === 0) return "just the pole (r is 0 everywhere)";
    if (close(r, () => r0) && r0 !== 0) return `a circle of radius ${n4(Math.abs(r0))} around the pole`;
    if (r(1) !== 0 && close(r, (t) => (r(1) * t))) return "an Archimedean spiral (r grows evenly with θ)";
    for (let n = 1; n <= 12; n++) {
      for (const [trig, name] of [[Math.cos, "cos"], [Math.sin, "sin"]]) {
        const amp = name === "cos" ? r0 : r(Math.PI / (2 * n));
        if (!amp) continue;
        if (close(r, (t) => amp * trig(n * t))) {
          if (n === 1) return `a circle through the pole, diameter ${n4(Math.abs(amp))}`;
          return `a rose with ${n % 2 ? n : 2 * n} petals, each ${n4(Math.abs(amp))} long`;
        }
      }
    }
    for (const [trig, name] of [[Math.cos, "cos"], [Math.sin, "sin"]]) {
      // r = A + B·trig(θ): A from where trig is 0, B from where it is 1.
      const A = name === "cos" ? rq : r0, B = (name === "cos" ? r0 : rq) - A;
      if (!A || !B || !close(r, (t) => A + B * trig(t))) continue;
      const ra = Math.abs(A), rb = Math.abs(B);
      const kind = Math.abs(ra - rb) < 1e-9 * ra ? "a cardioid (heart shape)" : ra < rb ? "a limaçon with an inner loop" : ra < 2 * rb ? "a dimpled limaçon" : "a convex limaçon";
      return `${kind}: r = ${n4(A)} ${B < 0 ? "−" : "+"} ${n4(rb) === "1" ? "" : `${n4(rb)} `}${name} θ`;
    }
    return null;
  }

  function draw(pts, mode) {
    const W = 300, H = 300, pad = 14;
    const ok = pts.filter(Boolean);
    const sizes = ok.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))).sort((p, q) => p - q);
    let R = sizes[sizes.length - 1] || 1;
    // A few far points (near an asymptote) shouldn't shrink the rest to a dot.
    const p98 = sizes[Math.floor(sizes.length * 0.98)] || R;
    if (p98 > 0 && R > 4 * p98) R = p98 * 1.1;
    R *= 1.08; // a margin: the outer ring and the scale number are at R itself
    const X = (x) => W / 2 + (x / R) * (W / 2 - pad), Y = (y) => H / 2 - (y / R) * (H / 2 - pad);
    const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "polar-svg", role: "img", "aria-label": mode === "polar" ? "Polar graph" : "Parametric graph" });
    if (mode === "polar") for (const k of [0.25, 0.5, 0.75, 1]) svg.append(sv("circle", { cx: W / 2, cy: H / 2, r: k * (W / 2 - pad), class: "polar-ring" }));
    svg.append(sv("line", { x1: pad / 2, x2: W - pad / 2, y1: H / 2, y2: H / 2, class: "polar-axis" }), sv("line", { x1: W / 2, x2: W / 2, y1: pad / 2, y2: H - pad / 2, class: "polar-axis" }));
    const tick = sv("text", { x: W - pad, y: H / 2 - 4, "text-anchor": "end", class: "polar-tick" }); tick.textContent = n4(R); svg.append(tick);
    let d = "", pen = false, last = null;
    for (const p of pts) {
      if (!p || Math.abs(p[0]) > 50 * R || Math.abs(p[1]) > 50 * R) { pen = false; last = null; continue; }
      const q = [X(p[0]), Y(p[1])];
      if (pen && last && Math.hypot(q[0] - last[0], q[1] - last[1]) > W / 6) pen = false; // a jump (an asymptote), not a line
      d += `${pen ? "L" : "M"}${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
      pen = true; last = q;
    }
    svg.append(sv("path", { d, class: "polar-curve" }));
    return svg;
  }

  /** A point between polar and rectangular: "(2, π/3)" as polar, or "(1, √3)" as rectangular. */
  function convert(src, from) {
    let s = String(src || "").trim().replace(/(\d),(\d{3})(?!\d)/g, "$1$2");
    // Split at the comma outside brackets; drop one pair of brackets that holds the whole point.
    const top = (t) => { const out = []; let depth = 0, cur = ""; for (const ch of t) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
    if (s.startsWith("(") && s.endsWith(")") && top(s).length === 1) s = s.slice(1, -1);
    const parts = top(s).map((x) => x.trim());
    if (parts.length !== 2 || parts.some((x) => !x)) throw new Error("Write a point as two numbers with a comma, like 2, π/3.");
    let deg = false;
    if (from === "polar" && /°|º|deg$/.test(parts[1])) { parts[1] = parts[1].replace(/\s*(°|º|deg)$/, ""); deg = true; }
    let [p, q] = parts.map((x) => bound(x, "point"));
    if (deg) q = (q * Math.PI) / 180;
    if (from === "polar") return `(${n4(p * Math.cos(q))}, ${n4(p * Math.sin(q))}) in x, y${!deg && Math.abs(q) > 2 * Math.PI && !/π|pi/i.test(parts[1]) ? ` (θ = ${parts[1]} read as radians; add ° for degrees)` : ""}`;
    const r = Math.hypot(p, q);
    let t = Math.atan2(q + 0, p);
    if (t < 0) t += 2 * Math.PI;
    return `(${n4(r)}, ${piText(t)}) in r, θ (θ = ${n4((t * 180) / Math.PI)}°)`;
  }

  function open(initial) {
    if (document.querySelector(".polar-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel polar-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "polar-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Polar and parametric graphs"); ti.id = "polar-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("nh-polar") || "{}"); } catch { saved = {}; }
    if (!saved || typeof saved !== "object") saved = {};
    if (initial && typeof initial === "object") saved = { ...saved, ...initial };
    const modeRow = el("div", "polar-modes");
    modeRow.setAttribute("role", "radiogroup");
    modeRow.setAttribute("aria-label", "Kind of graph");
    const MODES = [["polar", "Polar r = f(θ)"], ["param", "Parametric x(t), y(t)"], ["point", "Convert a point"]];
    let mode = MODES.some(([m]) => m === saved.mode) ? saved.mode : "polar";
    const radios = {};
    for (const [m, label] of MODES) {
      const lab = el("label", "polar-mode");
      const r = el("input"); r.type = "radio"; r.name = "polar-mode"; r.value = m; r.checked = m === mode;
      r.onchange = () => { mode = m; layout(); };
      lab.append(r, document.createTextNode(` ${label}`));
      modeRow.append(lab); radios[m] = r;
    }
    const fields = el("div", "polar-fields");
    const mk = (label, key, ph, def) => { const lab = el("label", "polar-field"); lab.append(el("span", null, label)); const inp = el("input", "text-in"); inp.type = "text"; inp.autocomplete = "off"; inp.spellcheck = false; inp.placeholder = ph; inp.value = typeof saved[key] === "string" ? saved[key] : def; inp.dataset.key = key; lab.append(inp); return { lab, inp }; };
    const F = {
      r: mk("r =", "r", "2cos(3θ)", "2cos(3θ)"),
      x: mk("x =", "x", "cos(t)^3", "cos(t)^3"),
      y: mk("y =", "y", "sin(t)^3", "sin(t)^3"),
      lo: mk("From", "lo", "0", "0"),
      hi: mk("To", "hi", "2π", "2π"),
      pt: mk("Point", "pt", "2, π/3", "2, π/3"),
    };
    const ptFrom = el("select", "text-in polar-from");
    ptFrom.setAttribute("aria-label", "The point is in");
    for (const [v, t] of [["polar", "is polar (r, θ)"], ["rect", "is rectangular (x, y)"]]) { const op = el("option", null, t); op.value = v; ptFrom.append(op); }
    ptFrom.value = saved.from === "rect" ? "rect" : "polar";
    F.pt.lab.append(ptFrom);
    const layout = () => {
      const show = mode === "polar" ? ["r", "lo", "hi"] : mode === "param" ? ["x", "y", "lo", "hi"] : ["pt"];
      fields.replaceChildren(...show.map((k) => F[k].lab));
      out.replaceChildren(); foot.replaceChildren();
    };
    const go = el("button", "btn-primary small", "Draw it"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "polar-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Type θ as θ, theta or t; π as π or pi. Drawn on this computer."), modeRow, fields, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    layout();
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    p.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) { e.preventDefault(); go.click(); } });

    go.onclick = () => {
      const keep = { mode, from: ptFrom.value };
      for (const [k, f] of Object.entries(F)) keep[k] = f.inp.value.slice(0, 80);
      try { localStorage.setItem("nh-polar", JSON.stringify(keep)); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let said = "", asked = "";
      try {
        if (mode === "point") {
          said = convert(F.pt.inp.value, ptFrom.value);
          asked = `the point (${F.pt.inp.value.trim()}) from ${ptFrom.value === "polar" ? "polar to rectangular" : "rectangular to polar"} form`;
          const r = el("p", "polar-answer"); r.append(el("strong", null, "Answer: "), document.createTextNode(said)); out.append(r);
        } else {
          const lo = bound(F.lo.inp.value || "0", "start"), hi = bound(F.hi.inp.value || "2π", "end");
          const a = mode === "polar" ? fn(F.r.inp.value, "r") : fn(F.x.inp.value, "x"), b = mode === "param" ? fn(F.y.inp.value, "y") : null;
          const tr = trace(mode, a, b, lo, hi);
          if (!tr.pts.some(Boolean)) throw new Error("It isn't defined anywhere on that range.");
          const kind = mode === "polar" ? shape(a) : null;
          if (kind) out.append(el("p", "polar-answer", `This is ${kind}.`));
          out.append(draw(tr.pts, mode));
          const tbl = el("table", "polar-table");
          const head = el("tr");
          for (const c of mode === "polar" ? ["θ", "r", "x", "y"] : ["t", "x", "y"]) head.append(el("th", null, c));
          tbl.append(head);
          for (const rw of tr.table) { const tr2 = el("tr"); for (const c of rw) tr2.append(el("td", null, c)); tbl.append(tr2); }
          out.append(tbl);
          asked = mode === "polar" ? `the polar curve r = ${F.r.inp.value.trim()} for θ from ${F.lo.inp.value.trim() || "0"} to ${F.hi.inp.value.trim() || "2π"}` : `the parametric curve x = ${F.x.inp.value.trim()}, y = ${F.y.inp.value.trim()} for t from ${F.lo.inp.value.trim() || "0"} to ${F.hi.inp.value.trim() || "2π"}`;
          said = kind ? `it's ${kind}` : "the graph shown";
        }
      } catch (e) { out.replaceChildren(el("p", "msg-line", `New Horizon couldn't draw it: ${e?.message || e}`)); return; }
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to do it by hand"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to ${mode === "point" ? "convert" : "sketch"} ${asked} by hand.\n(My computer got ${said}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    radios[mode].focus();
    if (initial) go.click();
    return { F, radios, ptFrom, go, out, close: closeIt, setMode: (m) => { radios[m].checked = true; mode = m; layout(); } };
  }

  window.NHPolar = { trace, shape, convert, open };
})();
