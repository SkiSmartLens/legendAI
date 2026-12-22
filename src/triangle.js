"use strict";
// 0.8: Solve a triangle (Go anywhere, and Math tools): give any three of the sides a, b, c and the angles
// A, B, C (in degrees, at least one side) and New Horizon finds the rest with the Law of Sines or the Law of
// Cosines, both triangles in the ambiguous case (two sides and an angle not between them), the area and
// perimeter, and a drawing. Side a is across from angle A. Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const NS = "http://www.w3.org/2000/svg";
  const sv = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  const RAD = Math.PI / 180;
  const sin = (d) => Math.sin(d * RAD), cos = (d) => Math.cos(d * RAD);
  const asin = (v) => Math.asin(Math.max(-1, Math.min(1, v))) / RAD, acos = (v) => Math.acos(Math.max(-1, Math.min(1, v))) / RAD;
  const SIDES = ["a", "b", "c"], ANGLES = ["A", "B", "C"];
  /** 4 significant figures for a length; 2 decimals for an angle (whole numbers stay whole). */
  const len = (v) => { const t = Number(v.toPrecision(4)); return Math.abs(t) >= 1e6 || (Math.abs(t) < 1e-3 && t !== 0) ? t.toExponential(3) : String(t); };
  const ang = (v) => `${Number(v.toFixed(2))}°`;

  /** A value from a box: "5", "2√3", "sqrt(2)", "40°", or empty (null). */
  function value(src, name) {
    const isAngle = ANGLES.includes(name);
    let s = String(src ?? "").trim().replace(/[−–]/g, "-");
    if (isAngle) s = s.replace(/\s*(°|º|deg(rees?)?)$/i, "");
    if (!s) return null;
    if (/\d\s+[\d.]/.test(s)) throw new Error(`${name} = "${s.slice(0, 20)}" has a space inside a number.`);
    if (isAngle && /π|pi|rad|sin|cos|tan/i.test(s)) throw new Error(`Give angle ${name} in degrees, like 60 (π/3 radians is 60°).`);
    let v = Number(s);
    if (!Number.isFinite(v)) {
      try {
        const e = NHMath.parse(s);
        if ([...e.vars].some((x) => x !== "pi" && x !== "e")) throw new Error("letters");
        v = e.f({});
      } catch { throw new Error(`New Horizon can't read ${name} = "${String(src).trim().slice(0, 20)}": write a number like 7 or 2√3.`); }
    }
    if (!Number.isFinite(v) || v <= 0) throw new Error(`${name} has to be more than 0.`);
    if (v > 1e100) throw new Error(`${name} is too big to work with here.`);
    if (ANGLES.includes(name) && v >= 180) throw new Error(`Angle ${name} has to be less than 180°.`);
    return v;
  }

  /** From { a, b, c, A, B, C } (numbers or null; angles in degrees): { solutions: [{ a, b, c, A, B, C }], how,
   *  given: [names], none?: why there is no triangle }. */
  function solve(k) {
    const known = [...SIDES, ...ANGLES].filter((n) => k[n] != null);
    const ns = SIDES.filter((n) => k[n] != null), na = ANGLES.filter((n) => k[n] != null);
    if (known.length !== 3) throw new Error(known.length < 3 ? `Give three of the six (you gave ${known.length}), with at least one side.` : "Give exactly three of the six: more can disagree with each other.");
    if (!ns.length) throw new Error("Three angles fix the shape but not the size: give at least one side.");
    const out = (list, how, none) => ({ solutions: list, how, given: known, none });
    const full = (t) => ({ a: t.a, b: t.b, c: t.c, A: t.A, B: t.B, C: t.C });
    const opp = (n) => (SIDES.includes(n) ? n.toUpperCase() : n.toLowerCase());
    // Angles from three sides (Law of Cosines), and the check that the sides can meet.
    const fromSides = (t) => {
      const [x, y, z] = [t.a, t.b, t.c].sort((p, q) => p - q);
      if (x + y <= z * (1 + 1e-12)) return false;
      const a = t.a / z, b = t.b / z, c = t.c / z; // scaled so squaring can't overflow
      t.A = acos((b * b + c * c - a * a) / (2 * b * c));
      t.B = acos((a * a + c * c - b * b) / (2 * a * c));
      t.C = 180 - t.A - t.B;
      return true;
    };
    if (ns.length === 3) {
      const t = { ...k };
      if (!fromSides(t)) {
        const [x, y, z] = SIDES.map((n) => [n, k[n]]).sort((p, q) => p[1] - q[1]);
        return out([], "", `These sides can't make a triangle: ${x[0]} + ${y[0]} = ${len(x[1] + y[1])} isn't more than ${z[0]} = ${len(z[1])}.`);
      }
      return out([full(t)], "Law of Cosines for each angle.");
    }
    if (ns.length === 1) {
      const t = { ...k };
      const sum = na.reduce((s, n) => s + k[n], 0);
      if (sum >= 180 - 1e-9) return out([], "", `The two angles add to ${ang(sum)}, and a triangle's three angles add to 180°, so there's no room for the third.`);
      const third = ANGLES.find((n) => k[n] == null);
      t[third] = 180 - sum;
      const s = ns[0], ratio = k[s] / sin(t[opp(s)]);
      for (const n of SIDES) if (n !== s) t[n] = ratio * sin(t[opp(n)]);
      return out([full(t)], `The angles add to 180°, so ${third} = ${ang(t[third])}; then the Law of Sines.`);
    }
    // Two sides and one angle.
    const K = na[0], kSide = opp(K);
    if (!ns.includes(kSide)) {
      // The angle is between the two sides (SAS): the third side by the Law of Cosines, then the angles.
      const t = { ...k };
      const [p, q] = ns, P = opp(p), Q = opp(q);
      // Scaled by the longer side so nothing overflows; the angle across from p by atan2, which stays exact
      // for thin triangles where acos loses digits. The given angle is kept as typed.
      const big = Math.max(k[p], k[q]), u = k[p] / big, v = k[q] / big;
      t[kSide] = big * Math.sqrt(Math.max(0, u * u + v * v - 2 * u * v * cos(k[K])));
      t[P] = Math.atan2(u * sin(k[K]), v - u * cos(k[K])) / RAD;
      t[Q] = 180 - k[K] - t[P];
      if (!(t[kSide] > 0) || !(t[P] > 0) || !(t[Q] > 0)) return out([], "", `The angle ${K} = ${Number(k[K].toPrecision(4))}° is too small to make a triangle New Horizon can work out.`);
      return out([full(t)], `The angle is between the two sides, so the Law of Cosines gives ${kSide}, then the angles.`);
    }
    // The angle is across from one of them (SSA): 0, 1 or 2 triangles.
    const m = ns.find((n) => n !== kSide), M = opp(m), third = ANGLES.find((n) => n !== K && n !== M), tSide = opp(third);
    const sM = (k[m] * sin(k[K])) / k[kSide];
    const how = `Law of Sines: sin ${M} = ${m}·sin ${K} / ${kSide} = ${Number(sM.toPrecision(4))}`;
    if (sM > 1 + 1e-9) {
      const h = k[m] * sin(k[K]);
      return out([], how + ".", `No triangle: side ${kSide} = ${len(k[kSide])} is too short to reach the other side (it needs at least ${len(h)}, the height ${m}·sin ${K}).`);
    }
    const list = [];
    const m1 = asin(sM);
    for (const angM of Math.abs(sM - 1) < 1e-9 ? [90] : [m1, 180 - m1]) {
      const rest = 180 - k[K] - angM;
      if (rest <= 1e-7) continue;
      const t = { ...k, [M]: angM, [third]: rest };
      t[tSide] = (k[kSide] * sin(rest)) / sin(k[K]);
      list.push(full(t));
    }
    if (!list.length) return out([], how + ".", `No triangle: with ${K} = ${ang(k[K])}, angle ${M} would leave no room for ${third}.`);
    return out(list, list.length === 2 ? `${how}, which two angles have (${ang(list[0][M])} and ${ang(list[1][M])}), so two triangles fit: the ambiguous case.` : how + ".");
  }

  const area = (t) => 0.5 * t.b * t.c * sin(t.A);
  /** Right, obtuse or acute, and equilateral, isosceles or scalene. */
  function kind(t) {
    const angs = [t.A, t.B, t.C], close = (p, q) => Math.abs(p - q) < 1e-6 * Math.max(p, q);
    const big = Math.max(...angs);
    const corner = Math.abs(big - 90) < 1e-6 ? "right" : big > 90 ? "obtuse" : "acute";
    const same = [close(t.a, t.b), close(t.b, t.c), close(t.a, t.c)].filter(Boolean).length;
    return `${corner}, ${same === 3 ? "equilateral" : same ? "isosceles" : "scalene"}`;
  }

  /** The triangle drawn to scale: A at the left, B at the right, C above. */
  function draw(t) {
    const W = 300, H = 180, pad = 48, padY = 26;
    const P = { A: [0, 0], B: [t.c, 0], C: [t.b * cos(t.A), t.b * sin(t.A)] };
    const xs = Object.values(P).map((p) => p[0]), ys = Object.values(P).map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y1 = Math.max(...ys);
    const sc = Math.min((W - 2 * pad) / (x1 - x0 || 1), (H - 2 * padY) / (y1 || 1));
    const at = (p) => [pad + (p[0] - x0) * sc + ((W - 2 * pad) - (x1 - x0) * sc) / 2, H - padY - p[1] * sc];
    const S = Object.fromEntries(Object.entries(P).map(([n, p]) => [n, at(p)]));
    const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "tri-svg", role: "img", "aria-label": `Triangle with a = ${len(t.a)}, b = ${len(t.b)}, c = ${len(t.c)}` });
    svg.append(sv("polygon", { points: ANGLES.map((n) => S[n].join(",")).join(" "), class: "tri-shape" }));
    const mid = [(S.A[0] + S.B[0] + S.C[0]) / 3, (S.A[1] + S.B[1] + S.C[1]) / 3];
    const label = (x, y, s, cls) => { const e = sv("text", { x, y, class: cls, "text-anchor": "middle", "dominant-baseline": "middle" }); e.textContent = s; svg.append(e); };
    for (const n of ANGLES) {
      const [x, y] = S[n], dx = x - mid[0], dy = y - mid[1], d = Math.hypot(dx, dy) || 1;
      label(x + (dx / d) * 13, y + (dy / d) * 13, n, "tri-vertex");
    }
    for (const [s, p, q] of [["a", "B", "C"], ["b", "A", "C"], ["c", "A", "B"]]) {
      const x = (S[p][0] + S[q][0]) / 2, y = (S[p][1] + S[q][1]) / 2, dx = x - mid[0], dy = y - mid[1], d = Math.hypot(dx, dy) || 1;
      label(x + (dx / d) * 14, y + (dy / d) * 14, `${s} = ${len(t[s])}`, "tri-side");
    }
    return svg;
  }

  function open(initial) {
    if (document.querySelector(".tri-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel tri-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "tri-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Solve a triangle"); ti.id = "tri-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    let saved = {};
    try { saved = initial || JSON.parse(localStorage.getItem("nh-tri") || "{}") || {}; } catch { saved = initial || {}; }
    const grid = el("div", "tri-grid");
    const boxes = {};
    for (const n of [...SIDES, ...ANGLES]) {
      const lab = el("label", "tri-field");
      const side = SIDES.includes(n);
      lab.append(el("span", null, side ? `Side ${n}` : `Angle ${n} (°)`));
      const inp = el("input", "text-in"); inp.type = "text"; inp.inputMode = "decimal"; inp.autocomplete = "off";
      inp.value = saved[n] != null ? String(saved[n]) : "";
      inp.setAttribute("aria-label", side ? `Side ${n}` : `Angle ${n} in degrees`);
      boxes[n] = inp;
      lab.append(inp);
      grid.append(lab);
    }
    const go = el("button", "btn-primary small", "Solve"); go.type = "button";
    const clear = el("button", "btn-outline small", "Clear"); clear.type = "button";
    const row = el("div", "btn-row"); row.append(go, clear);
    const out = el("div", "tri-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Fill in any three, with at least one side. Side a is across from angle A. Worked out on this computer."), grid, row, out, foot);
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
    clear.onclick = () => { for (const b of Object.values(boxes)) b.value = ""; out.replaceChildren(); foot.replaceChildren(); try { localStorage.removeItem("nh-tri"); } catch { /* */ } boxes.a.focus(); };

    go.onclick = () => {
      out.replaceChildren(); foot.replaceChildren();
      const raw = Object.fromEntries(Object.entries(boxes).map(([n, b]) => [n, b.value.trim().slice(0, 100)]));
      try { localStorage.setItem("nh-tri", JSON.stringify(raw)); } catch { /* full */ }
      let r;
      const k = {};
      try {
        for (const n of [...SIDES, ...ANGLES]) k[n] = value(raw[n], n);
        r = solve(k);
      } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't solve it: ${e?.message || e}`)); return; }
      const asked = r.given.map((n) => `${n} = ${ANGLES.includes(n) ? ang(k[n]) : raw[n]}`).join(", ");
      let said;
      if (r.none) {
        out.append(el("p", "tri-answer", r.none));
        if (r.how) out.append(el("p", "msg-line", r.how));
        said = r.none;
      } else {
        out.append(el("p", "msg-line", r.how));
        r.solutions.forEach((t, i) => {
          const card = el("div", "tri-card");
          if (r.solutions.length > 1) card.append(el("h3", "tri-head", `Triangle ${i + 1}`));
          const tbl = el("table", "tri-table");
          for (const [names, fmt] of [[SIDES, len], [ANGLES, ang]]) {
            const tr = el("tr");
            for (const n of names) {
              const td = el("td", r.given.includes(n) ? "tri-given" : "tri-found");
              td.append(el("span", "tri-name", `${n} = `), el(r.given.includes(n) ? "span" : "strong", null, fmt(t[n])));
              tr.append(td);
            }
            tbl.append(tr);
          }
          card.append(tbl, el("p", "msg-line", `Area ${len(area(t))}, perimeter ${len(t.a + t.b + t.c)}; ${kind(t)}.`), draw(t));
          out.append(card);
        });
        said = r.solutions.map((t) => [...SIDES.map((n) => `${n} = ${len(t[n])}`), ...ANGLES.map((n) => `${n} = ${ang(t[n])}`)].join(", ")).join(" or ");
      }
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to solve it"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to solve this triangle by hand (side a is across from angle A): ${asked}.\n(My computer got ${said}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    boxes.a.focus();
    if (Object.values(boxes).filter((b) => b.value.trim()).length === 3) go.click();
    return { boxes, go, out, close: closeIt };
  }

  window.NHTri = { solve, value, kind, open };
})();
