"use strict";
// 0.8: Vectors (Go anywhere, and Math tools): u and v in component form (⟨3, 4⟩, or 1, 2, 3 in 3D) or, in 2D, as
// a length and direction (5 ∠ 30°). New Horizon gives each one's magnitude, direction and unit vector, and
// u + v, u − v, the dot product, the angle between them, the projection of u onto v, the cross product, and
// whether they are parallel or perpendicular, with a drawing in 2D. Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const NS = "http://www.w3.org/2000/svg";
  const sv = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, x] of Object.entries(attrs || {})) e.setAttribute(k, x); return e; };
  const RAD = Math.PI / 180;
  const clean = (x) => (Math.abs(x) < 1e-12 ? 0 : Number(x.toPrecision(10)));
  const n6 = (x) => { const c = clean(x); return Number.isInteger(c) && Math.abs(c) < 1e15 ? String(c) : String(Number(c.toPrecision(6))); };
  /** √n simplified for a whole number n (√50 = 5√2), or null. */
  function surd(n) {
    if (n === 0) return "0";
    if (!Number.isInteger(n) || n < 0 || n > 1e12) return null;
    let out = 1, rest = n;
    for (let k = 2; k * k <= rest; k++) while (rest % (k * k) === 0) { out *= k; rest /= k * k; }
    if (rest === 1) return String(out);
    return rest > 1000 ? null : `${out === 1 ? "" : out}√${rest}`;
  }
  const vec = (c) => `⟨${c.map(n6).join(", ")}⟩`;
  const whole = (c) => c.every((x) => Number.isInteger(clean(x)));
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const mag = (a) => Math.hypot(...a);
  const magText = (a) => (whole(a) ? surd(dot(a, a).valueOf()) || n6(mag(a)) : n6(mag(a)));

  /** "3, 4", "⟨3, -4⟩", "(1 2 3)", "3i + 4j", "5 ∠ 30°" (2D, degrees) -> [x, y] or [x, y, z]. */
  function read(src, name = "u") {
    const c = readRaw(src, name);
    if (c && c.some((x) => !Number.isFinite(x) || Math.abs(x) > 1e150)) throw new Error(`${name} has a number too big to work with here.`);
    return c;
  }
  function readRaw(src, name) {
    let s = String(src || "").replace(/[−–]/g, "-").trim().replace(/^[⟨<([{]\s*|\s*[⟩>)\]}]$/g, "");
    if (!s) return null;
    const N = "[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?";
    let m = new RegExp(`^(${N})\\s*(?:∠|<|at|cis)\\s*\\(?\\s*(${N})\\s*(?:°|º|deg|degrees)?\\s*\\)?$`, "i").exec(s);
    if (m) { const r = Number(m[1]), t = Number(m[2]) * RAD; if (r < 0) throw new Error(`The length of ${name} can't be negative.`); return [r * Math.cos(t), r * Math.sin(t)]; }
    // ai + bj (+ ck)
    if (/[ijk]/i.test(s) && !/[a-hl-z]/i.test(s.replace(/[ijk]/gi, ""))) {
      const c = { i: 0, j: 0, k: 0 };
      if (/\d\s+[\d.]/.test(s)) throw new Error(`${name} = "${s.slice(0, 30)}" has a space inside a number.`);
      const t = s.replace(/\s+/g, "").replace(/,/g, "+").replace(/\+([+-])/g, "$1").toLowerCase();
      const re = new RegExp(`([+-]?(?:\\d+\\.?\\d*|\\.\\d+)?)\\*?([ijk])`, "g");
      let used = 0, mm;
      while ((mm = re.exec(t))) { const coef = mm[1] === "" || mm[1] === "+" ? 1 : mm[1] === "-" ? -1 : Number(mm[1]); c[mm[2]] += coef; used += mm[0].length; }
      if (used !== t.length) throw new Error(`New Horizon can't read ${name} = "${s.slice(0, 30)}": write it like 3i + 4j, or ⟨3, 4⟩.`);
      return /k/.test(t) ? [c.i, c.j, c.k] : [c.i, c.j];
    }
    const parts = s.split(/[\s,;]+/).filter(Boolean);
    if (parts.length < 2 || parts.length > 3 || !parts.every((p) => new RegExp(`^${N}$`, "i").test(p))) throw new Error(`New Horizon can't read ${name} = "${String(src).trim().slice(0, 30)}": write it like ⟨3, 4⟩, 1, 2, 3, or 5 ∠ 30°.`);
    return parts.map(Number);
  }
  const dirDeg = (a) => { let d = Math.atan2(a[1] + 0, a[0]) / RAD; if (d < 0) d += 360; return n6(d) === "360" ? 0 : d; };
  const isZero = (a) => clean(mag(a)) === 0;
  const gcd = (x, y) => (y ? gcd(y, x % y) : Math.abs(x));

  /** Everything about u (and v): { u, v, ... } with text for the panel. */
  function study(u, v) {
    const lines = [];
    const one = (a, nm) => {
      lines.push([`|${nm}|`, isZero(a) ? "0 (the zero vector)" : magText(a)]);
      if (!isZero(a)) {
        if (a.length === 2) lines.push([`Direction of ${nm}`, `${n6(dirDeg(a))}° from the positive x-axis`]);
        const m = mag(a);
        const exact = whole(a) && surd(dot(a, a));
        let unit = vec(a.map((x) => x / m));
        if (exact && /√/.test(exact)) {
          // ⟨2, 4⟩ / 2√5 is ⟨1, 2⟩ / √5: the components and the root's whole part share a factor.
          const [, k, r] = /^(\d*)√(\d+)$/.exec(exact), kk = Number(k || 1), g = a.reduce((q, x) => gcd(q, Math.round(x)), kk);
          unit = `${vec(a.map((x) => Math.round(x) / g))} / ${kk / g === 1 ? "" : kk / g}√${r}`;
        }
        lines.push([`Unit vector of ${nm}`, unit]);
      }
    };
    one(u, "u");
    if (v) {
      if (v.length !== u.length) throw new Error(`u has ${u.length} parts and v has ${v.length}: use two 2D or two 3D vectors.`);
      one(v, "v");
      lines.push(["u + v", vec(u.map((x, i) => x + v[i]))], ["u − v", vec(u.map((x, i) => x - v[i]))]);
      const d = dot(u, v), mu = mag(u), mv = mag(v);
      lines.push(["u · v (dot product)", n6(d)]);
      const w0 = u.length === 3 ? u : [...u, 0], z0 = v.length === 3 ? v : [...v, 0];
      const crossLen = Math.hypot(w0[1] * z0[2] - w0[2] * z0[1], w0[2] * z0[0] - w0[0] * z0[2], w0[0] * z0[1] - w0[1] * z0[0]);
      if (isZero(u) || isZero(v)) lines.push(["Angle between them", "none: the zero vector has no direction, so there's no angle or projection"]);
      else {
        // atan2 of |u × v| and u · v stays exact near 0° and 180°, where acos loses digits.
        const cos = Math.max(-1, Math.min(1, d / (mu * mv))), ang = Math.atan2(crossLen, d) / RAD;
        const perp = Math.abs(d) <= 1e-12 * mu * mv, par = crossLen <= 1e-12 * mu * mv;
        lines.push(["Angle between them", `${par ? (cos > 0 ? "0" : "180") : n6(ang)}°${perp ? " (perpendicular: the dot product is 0)" : par ? (cos > 0 ? " (parallel, same direction)" : " (parallel, opposite directions)") : ""}`]);
        const k = d / (mv * mv);
        lines.push(["Projection of u onto v", `${vec(v.map((x) => x * k))} (scalar projection ${n6(d / mv)})`]);
      }
      const w = u.length === 3 ? u : [...u, 0], z = v.length === 3 ? v : [...v, 0];
      const cr = [w[1] * z[2] - w[2] * z[1], w[2] * z[0] - w[0] * z[2], w[0] * z[1] - w[1] * z[0]];
      lines.push(u.length === 3 ? ["u × v (cross product)", `${vec(cr)}, length ${magText(cr)} (the area of the parallelogram they make)`] : ["Area of the parallelogram", `${n6(Math.abs(cr[2]))} (|u × v|)`]);
    }
    return lines;
  }

  /** u and v drawn from the origin (2D). */
  function draw(u, v) {
    const W = 260, H = 200, all = [u, ...(v ? [v] : [])];
    const R = Math.max(1, ...all.flatMap((a) => [Math.abs(a[0]), Math.abs(a[1])])) * 1.15;
    const X = (x) => W / 2 + (x / R) * (W / 2 - 16), Y = (y) => H / 2 - (y / R) * (H / 2 - 16);
    const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "vec-svg", role: "img", "aria-label": `u = ${vec(u)}${v ? `, v = ${vec(v)}` : ""} drawn from the origin` });
    const defs = sv("defs");
    for (const id of ["vec-a", "vec-b"]) { const mk = sv("marker", { id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }); mk.append(sv("path", { d: "M0 0 L10 5 L0 10 z", class: id === "vec-a" ? "vec-u-head" : "vec-v-head" })); defs.append(mk); }
    svg.append(defs, sv("line", { x1: 0, x2: W, y1: Y(0), y2: Y(0), class: "vec-axis" }), sv("line", { x1: X(0), x2: X(0), y1: 0, y2: H, class: "vec-axis" }));
    const arrow = (a, cls, mk, label) => {
      if (isZero(a)) return;
      svg.append(sv("line", { x1: X(0), y1: Y(0), x2: X(a[0]), y2: Y(a[1]), class: cls, "marker-end": `url(#${mk})` }));
      const t = sv("text", { x: X(a[0]) + (a[0] >= 0 ? 6 : -6), y: Y(a[1]) + (a[1] >= 0 ? -6 : 14), "text-anchor": a[0] >= 0 ? "start" : "end", class: "vec-label" }); t.textContent = label; svg.append(t);
    };
    arrow(u, "vec-u", "vec-a", "u");
    if (v) arrow(v, "vec-v", "vec-b", "v");
    return svg;
  }

  function open(initialU = "", initialV = "") {
    if (document.querySelector(".vec-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel vec-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "vec-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Vectors"); ti.id = "vec-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("nh-vectors") || "{}"); } catch { saved = {}; }
    if (!saved || typeof saved !== "object") saved = {};
    const grid = el("div", "vec-grid");
    const mk = (label, val, ph) => { const lab = el("label", "vec-field"); lab.append(el("span", null, label)); const inp = el("input", "text-in"); inp.type = "text"; inp.autocomplete = "off"; inp.spellcheck = false; inp.placeholder = ph; inp.value = val ?? ""; lab.append(inp); grid.append(lab); return inp; };
    const ub = mk("u", initialU || (typeof saved.u === "string" ? saved.u : ""), "⟨3, 4⟩ or 5 ∠ 30°");
    const vb = mk("v (if you like)", initialU ? initialV || "" : typeof saved.v === "string" ? saved.v : "", "⟨1, -2⟩");
    const go = el("button", "btn-primary small", "Work it out"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "vec-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "2D or 3D, in components (3, 4 or 3i + 4j) or, in 2D, a length and direction in degrees. Worked out on this computer."), grid, row, out, foot);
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
      try { localStorage.setItem("nh-vectors", JSON.stringify({ u: ub.value.slice(0, 80), v: vb.value.slice(0, 80) })); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let u, v = null, lines;
      try {
        u = read(ub.value, "u");
        if (!u) throw new Error("Type u, like 3, 4.");
        try { v = read(vb.value, "v"); } catch (e) { out.append(el("p", "msg-line", e.message)); v = null; }
        lines = study(u, v);
      } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't work it out: ${e?.message || e}`)); return; }
      out.append(el("p", "msg-line", `u = ${vec(u)}${v ? `, v = ${vec(v)}` : ""}`));
      const tbl = el("table", "vec-table");
      for (const [k, val] of lines) { const tr = el("tr"); tr.append(el("th", null, k), el("td", null, val)); tbl.append(tr); }
      out.append(tbl);
      if (u.length === 2) out.append(draw(u, v));
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to do it by hand"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to work these out by hand for u = ${vec(u)}${v ? ` and v = ${vec(v)}` : ""}: ${lines.map(([k]) => k).join(", ")}.\n(My computer got ${lines.map(([k, val]) => `${k}: ${val}`).join("; ")}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    ub.focus();
    if (ub.value.trim()) go.click();
    return { u: ub, v: vb, go, out, close: closeIt };
  }

  window.NHVec = { read, study, open };
})();
