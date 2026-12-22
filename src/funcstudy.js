"use strict";
// 0.8: Study a function. Type f(x) = (x^2 - 1)/(x - 2) and New Horizon works out, on this computer and without a
// model, what a precalculus class asks about it: domain, zeros, y-intercept, holes, vertical and horizontal
// asymptotes, end behaviour, turning points, where it goes up and down, and whether it's even or odd, with a
// graph. Everything is found numerically (between -60 and 60, and far out for end behaviour), so each answer is
// written the way it was found. "Ask how to find these" asks the model to explain the steps by hand.
// Go anywhere → "Study a function". Uses NHMath.parse and NHMath.solve (mathcheck.js).
(() => {
  const R = 60, N = 24000; // checked from -60 to 60, every 0.005
  const ok = (y) => Number.isFinite(y);
  const nice = (x) => {
    if (Math.abs(x) < 1e-9) return "0";
    const r = Math.round(x);
    if (Math.abs(x - r) < 1e-6) return String(r);
    for (const d of [2, 3, 4, 5, 6, 7, 8, 9, 10, 12]) { const n = Math.round(x * d); if (Math.abs(x * d - n) < 1e-6) return `${n}/${d}`; }
    for (const [v, t] of [[Math.PI, "π"], [Math.PI / 2, "π/2"], [Math.PI / 3, "π/3"], [Math.PI / 4, "π/4"], [Math.PI / 6, "π/6"], [Math.E, "e"], [Math.SQRT2, "√2"], [Math.sqrt(3), "√3"]]) {
      for (const k of [1, 2, 3, 4, 5, 6]) { if (Math.abs(x - k * v) < 1e-6) return k === 1 ? t : `${k}${t}`; if (Math.abs(x + k * v) < 1e-6) return k === 1 ? `-${t}` : `-${k}${t}`; }
    }
    // √n, for answers like ±√5 (quadratics and circles)
    const sq = x * x, n = Math.round(sq);
    if (n > 1 && n <= 200 && Math.abs(sq - n) < 1e-6 * sq && !Number.isInteger(Math.sqrt(n))) return `${x < 0 ? "-" : ""}√${n}`;
    return String(+x.toPrecision(4));
  };
  const pt = (x, y) => `(${nice(x)}, ${nice(y)})`;
  /** A measured value put on a simple number (a fraction with a small bottom, or a multiple of π) when it's
   *  within `tol` of one: limits and slopes are found far out, so they're close, not exact. */
  function snapNum(x, tol) {
    if (!Number.isFinite(x)) return x;
    if (Math.abs(x) <= tol) return 0;
    for (let d = 1; d <= 12; d++) { const n = Math.round(x * d); if (n && Math.abs(x - n / d) <= tol) return n / d; }
    for (const k of [1, 2, 3, 4, 6]) for (let m = -6; m <= 6; m++) { if (m && Math.abs(x - (m * Math.PI) / k) <= tol) return (m * Math.PI) / k; }
    return x;
  }
  /** Values of f closer and closer to x0 from one side (dir -1 or 1): do they grow without end (1/x, and ln x
   *  slowly), settle (a hole, or a closed end), or neither? */
  function approach(g, x0, dir) {
    const hs = [1e-2, 1e-4, 1e-6, 1e-8];
    const v = hs.map((h) => g(x0 + dir * h * (1 + Math.abs(x0))));
    if (v.some((y) => !Number.isFinite(y))) return { kind: "none" };
    const m = v.map(Math.abs);
    const d = m.slice(1).map((y, k) => y - m[k]);
    const sameSign = v.every((y) => Math.sign(y) === Math.sign(v[3]));
    if (sameSign && d.every((q) => q > 0) && d[1] >= 0.5 * d[0] && d[2] >= 0.5 * d[1] && m[3] > 5) return { kind: "grows", sign: Math.sign(v[3]) };
    if (Math.abs(v[3] - v[2]) <= 1e-4 * (1 + Math.abs(v[3]))) return { kind: "settles", value: v[3] };
    return { kind: "other" };
  }

  /** "f(x) = …", "y = …" or an expression → {g, v, text} (throws with a reason it can't be read). */
  function read(src) {
    let s = String(src || "").trim().replace(/^\$+|\$+$/g, "");
    const m = /^\s*(?:[a-zA-Z]\w{0,3}\s*\(\s*([a-z])\s*\)|y)\s*=\s*(.+)$/.exec(s);
    if (m) s = m[2];
    else if (s.includes("=")) throw new Error("Write it as f(x) = … or y = …, with x on the right side only.");
    if (!s.trim()) throw new Error("Write the function first.");
    const p = NHMath.parse(s);
    const vars = p.vars.filter((v) => v !== "pi" && v !== "e");
    if (vars.length > 1) throw new Error(`It has more than one letter (${vars.join(", ")}). Use one, like x.`);
    const v = (m && m[1]) || vars[0] || "x";
    return { g: (x) => p.f({ [v]: x }), v, text: s.trim() };
  }

  function study(src) {
    const { g, v, text } = read(src);
    const at = (x) => { const y = g(x); return ok(y) ? y : NaN; };
    const xs = new Float64Array(N + 1), ys = new Float64Array(N + 1);
    for (let i = 0; i <= N; i++) { xs[i] = -R + (2 * R * i) / N; ys[i] = at(xs[i]); }
    if (![...ys].some(ok)) throw new Error(`It has no values between -${R} and ${R}.`);
    const scale = (() => { const a = [...ys].filter(ok).map(Math.abs).sort((p, q) => p - q); return a[Math.floor(a.length / 2)] || 1; })();

    // ---- points where it has no value though it has all around: a hole or a vertical asymptote ----
    const poles = [], holes = [];
    const seen = (x) => poles.concat(holes.map((h) => h[0])).some((p) => Math.abs(p - x) < 1e-4);
    const classify = (x0) => {
      if (seen(x0)) return;
      const L = approach(g, x0, -1), Rt = approach(g, x0, 1);
      if (L.kind === "none" || Rt.kind === "none") return; // not defined on one side: a domain end
      if (L.kind === "grows" || Rt.kind === "grows") { poles.push(x0); return; }
      // A hole: both sides settle on the same value, and there's no value at the point itself.
      if (L.kind === "settles" && Rt.kind === "settles" && Math.abs(L.value - Rt.value) < 1e-3 * (1 + Math.abs(L.value)) && !ok(g(x0))) holes.push([x0, snapNum((L.value + Rt.value) / 2, 1e-6)]);
    };
    // Exactly on the grid (x = 2 in 1/(x - 2)): no value there, values on both sides.
    for (let i = 1; i < N; i++) if (!ok(ys[i]) && ok(ys[i - 1]) && ok(ys[i + 1])) classify(xs[i]);
    // Between grid points: a sign change (an odd pole, or just a zero: approach() tells them apart), or a spike
    // well above the values around it (an even pole).
    for (let i = 1; i < N - 1; i++) {
      const a = ys[i], b = ys[i + 1];
      if (!ok(a) || !ok(b)) continue;
      const around = Math.max(i >= 3 && ok(ys[i - 3]) ? Math.abs(ys[i - 3]) : 0, i + 3 <= N && ok(ys[i + 3]) ? Math.abs(ys[i + 3]) : 0);
      if (a * b < 0 && Math.abs(a) + Math.abs(b) > 1e-6 * (1 + scale)) {
        let lo = xs[i], hi = xs[i + 1], fl = a;
        for (let k = 0; k < 90; k++) { const m = (lo + hi) / 2, fm = at(m); if (!ok(fm)) { lo = hi = m; break; } if (fl * fm <= 0) hi = m; else { lo = m; fl = fm; } }
        const x0 = snap((lo + hi) / 2);
        classify(x0);
      } else if (Math.abs(a) > 10 * (1 + around) && ok(ys[i - 1]) && Math.abs(a) > Math.abs(ys[i - 1]) && Math.abs(a) >= Math.abs(b)) {
        let lo = xs[i - 1], hi = xs[i + 1];
        for (let k = 0; k < 120; k++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; const f1 = Math.abs(at(m1)), f2 = Math.abs(at(m2)); if (!ok(f1)) { hi = lo = m1; break; } if (!ok(f2)) { hi = lo = m2; break; } if (f1 > f2) hi = m2; else lo = m1; }
        classify(snap((lo + hi) / 2));
      }
    }
    poles.sort((p, q) => p - q);
    holes.sort((p, q) => p[0] - q[0]);

    // ---- domain: the stretches with values, ends found by halving ----
    const isGap = (i) => !ok(ys[i]) && !(i > 0 && i < N && ok(ys[i - 1]) && ok(ys[i + 1]));
    const parts = [];
    let startI = null;
    for (let i = 0; i <= N; i++) {
      if (!isGap(i)) { if (startI == null) startI = i; }
      else if (startI != null) { parts.push([startI, i - 1]); startI = null; }
    }
    if (startI != null) parts.push([startI, N]);
    const edge = (inI, outI) => { // the end of the domain between a point with a value and one without
      let a = xs[inI], b = xs[outI];
      for (let k = 0; k < 80; k++) { const m = (a + b) / 2; if (ok(at(m))) a = m; else b = m; }
      const e = snap(a);
      const dir = Math.sign(xs[inI] - xs[outI]); // toward the domain
      const near = approach(g, e, dir);
      // Halving always stops just inside, where there's a value: so a value there closes the end only when f
      // doesn't run off toward it (ln(x^2 - 5) at √5 is open; sqrt(x^2 - 5) and sqrt(x) at 0 are closed).
      const closed = ok(g(e)) && near.kind !== "grows";
      return { x: e, closed, grows: near.kind === "grows" };
    };
    const stretches = parts.map(([i, j]) => ({
      lo: i === 0 ? null : edge(i, i - 1),
      hi: j === N ? null : edge(j, j + 1),
    }));
    const skip = poles.concat(holes.map((h) => h[0]));
    const domain = describeDomain(stretches, skip, v);
    // Vertical asymptotes at an end of the domain (ln x at 0, 1/sqrt(x - 2) at 2).
    const endPoles = [];
    for (const st of stretches) for (const e of [st.lo, st.hi]) if (e?.grows && !endPoles.some((p) => Math.abs(p - e.x) < 1e-6)) endPoles.push(e.x);
    const allPoles = poles.concat(endPoles).sort((p, q) => p - q);

    // ---- zeros, y-intercept ----
    const zeros = NHMath.solve(g).map(snap).filter((z) => !skip.some((p) => Math.abs(p - z) < 1e-4));
    // A zero right at a closed end of the domain (sqrt(x) at 0) has no sign change to find.
    for (const st of stretches) for (const e of [st.lo, st.hi]) {
      if (e?.closed && Math.abs(g(e.x)) < 1e-6 && !zeros.some((z) => Math.abs(z - e.x) < 1e-6)) zeros.push(e.x);
    }
    zeros.sort((p, q) => p - q);
    const y0 = g(0);

    // ---- end behaviour and horizontal asymptotes ----
    const far = (sgn) => {
      const vals = [1e2, 1e3, 1e4, 1e5, 1e6].map((t) => g(sgn * t));
      const lastV = vals[4];
      if (lastV === Infinity || lastV === -Infinity) { if (!vals.some((y) => Number.isNaN(y))) return { text: lastV > 0 ? "y → ∞" : "y → -∞" }; }
      if (vals.slice(2).some((y) => !ok(y))) return { text: "not defined that far out" };
      const [, b0, c, d, e] = vals;
      // Close together far out, does it move one way (it settles or runs off) or back and forth (tan x)?
      const near = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => g(sgn * (1e5 + k * 0.731)));
      const dn = near.slice(1).map((y, k) => y - near[k]);
      const wiggles = near.some((y) => !ok(y)) || !(dn.every((q) => q >= 0) || dn.every((q) => q <= 0));
      if (wiggles && !(Math.abs(e - d) < 1e-6 * (1 + Math.abs(e)))) return { text: "y keeps going up and down" };
      const steps = [c - b0, d - c, e - d];
      const settled = (lim, tol) => { const s = snapNum(lim, tol); return { text: `y gets close to ${nice(s)}`, asym: s }; };
      if (Math.abs(e - d) < 1e-9 * (1 + Math.abs(e))) return settled(e, 1e-7 * (1 + Math.abs(e)));
      // Steps that keep shrinking: it settles, perhaps slowly (1/sqrt(x)); the rest of the way is guessed from
      // how fast they shrink.
      if (ok(b0) && Math.abs(steps[1]) < 0.9 * Math.abs(steps[0]) && Math.abs(steps[2]) < 0.9 * Math.abs(steps[1]) && Math.sign(steps[1]) === Math.sign(steps[2])) {
        const r = steps[2] / steps[1];
        const lim = e + (steps[2] * r) / (1 - r);
        return settled(lim, Math.max(3 * Math.abs(steps[2]), 1e-9));
      }
      // Going one way every time, and not settling: up or down without end (ln x and √x slowly).
      if (ok(b0) && (steps.every((q) => q > 0) || steps.every((q) => q < 0))) return { text: steps[0] > 0 ? "y → ∞" : "y → -∞" };
      return { text: "y keeps going up and down" };
    };
    const left = far(-1), right = far(1);
    const hAsym = [...new Set([left.asym, right.asym].filter((a) => a != null).map((a) => nice(a)))];
    // A slant asymptote: f(x) - (mx + b) → 0 far out ((x^2 - 1)/(x - 2) runs along y = x + 2).
    const slant = (() => {
      if (hAsym.length) return null;
      const at1 = (x) => g(x);
      const y6 = at1(1e6), y5 = at1(1e5), yn = at1(-1e6);
      if (![y6, y5, yn].every(ok)) return null;
      const slope = (y6 - y5) / 9e5; // the slope between two far points: f - (mx + b) is tiny out there
      if (Math.abs(slope) < 1e-6 || Math.abs(slope - (y6 - yn) / 2e6) > 1e-6 * (1 + Math.abs(slope))) return null;
      const m = snapNum(slope, 1e-6 * (1 + Math.abs(slope)));
      const b1 = y6 - m * 1e6, b2 = y5 - m * 1e5, b3 = yn + m * 1e6;
      if (Math.abs(b1 - b2) > 1e-3 * (1 + Math.abs(b1)) || Math.abs(b1 - b3) > 1e-3 * (1 + Math.abs(b1))) return null;
      const b = snapNum(b1, 1e-4 * (1 + Math.abs(b1)));
      const mt = nice(m) === "1" ? "" : nice(m) === "-1" ? "-" : nice(m).includes("/") ? `(${nice(m)})` : nice(m);
      return `y = ${mt}${v}${b ? (b > 0 ? ` + ${nice(b)}` : ` - ${nice(-b)}`) : ""}`;
    })();

    // ---- turning points (between -60 and 60) ----
    const turns = [];
    for (let i = 1; i < N; i++) {
      const a = ys[i - 1], b = ys[i], c = ys[i + 1];
      if (!ok(a) || !ok(b) || !ok(c)) continue;
      const d1 = b - a, d2 = c - b;
      if (!(d1 * d2 < 0 || (d1 === 0 && d2 !== 0 && i > 1 && ok(ys[i - 2]) && (b - ys[i - 2]) * d2 < 0))) continue;
      const max = d1 > 0 || (d1 === 0 && d2 < 0);
      let lo = xs[i - 1], hi = xs[i + 1];
      for (let k = 0; k < 100; k++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; const f1 = at(m1), f2 = at(m2); if (max ? f1 < f2 : f1 > f2) lo = m1; else hi = m2; }
      const x = snap((lo + hi) / 2), y = at(x);
      if (!ok(y) || skip.some((p) => Math.abs(p - x) < 0.02)) continue;
      if (turns.length && Math.abs(turns[turns.length - 1].x - x) < 1e-4) continue;
      turns.push({ x, y, max });
    }

    // ---- going up and down: between turning points, asymptotes and domain ends ----
    let moves = null;
    if (turns.length <= 8) {
      const cuts = [...turns.map((t) => t.x), ...skip].sort((p, q) => p - q);
      moves = [];
      for (const st of stretches) {
        const a = st.lo ? st.lo.x : -Infinity, b = st.hi ? st.hi.x : Infinity;
        const inner = cuts.filter((c) => c > a + 1e-9 && c < b - 1e-9);
        const pts = [a, ...inner, b];
        for (let k = 0; k + 1 < pts.length; k++) {
          const p = pts[k], q = pts[k + 1];
          const mid = !Number.isFinite(p) ? (Number.isFinite(q) ? q - 1 : 0) : !Number.isFinite(q) ? p + 1 : (p + q) / 2;
          const h = Math.min(1e-3, Number.isFinite(p) && Number.isFinite(q) ? (q - p) / 10 : 1e-3);
          const d = at(mid + h) - at(mid - h);
          if (!ok(d) || Math.abs(d) < 1e-12) continue;
          const span = `(${Number.isFinite(p) ? nice(p) : "-∞"}, ${Number.isFinite(q) ? nice(q) : "∞"})`;
          const last = moves[moves.length - 1];
          const up = d > 0;
          if (last && last.up === up && last.end === p && !skip.includes(p)) { last.span = last.span.replace(/, [^,]+\)$/, `, ${Number.isFinite(q) ? nice(q) : "∞"})`); last.end = q; }
          else moves.push({ up, span, end: q });
        }
      }
    }

    // ---- even, odd ----
    let sym = "neither even nor odd";
    {
      const tests = [0.37, 1.3, 2.71, 4.4, 7.9, 11.3, 0.91].filter((x) => ok(g(x)) && ok(g(-x)));
      if (tests.length >= 3) {
        const eq = (p, q) => Math.abs(p - q) < 1e-9 * (1 + Math.abs(p) + Math.abs(q));
        if (tests.every((x) => eq(g(-x), g(x)))) sym = "even: f(-x) = f(x), the same on both sides of the y-axis";
        else if (tests.every((x) => eq(g(-x), -g(x)))) sym = "odd: f(-x) = -f(x), the same turned around the origin";
      } else sym = "";
    }

    const facts = [];
    facts.push(["Domain", domain]);
    // Past n of them, the n nearest 0 (where the graph is usually looked at), in order.
    const nearest = (list, n, key) => list.length <= n ? list : [...list].sort((p, q) => Math.abs(key(p)) - Math.abs(key(q))).slice(0, n).sort((p, q) => key(p) - key(q));
    const many = (list, n, total) => total > n ? `${list.join(", ")}, and more (${total} between -${R} and ${R})` : list.join(", ");
    facts.push(["Zeros (x-intercepts)", zeros.length ? many(nearest(zeros, 8, (z) => z).map((z) => `${v} = ${nice(z)}`), 8, zeros.length) : `none between -${R} and ${R}`]);
    facts.push(["y-intercept", ok(y0) ? pt(0, y0) : `none: ${v} = 0 isn't in the domain`]);
    if (holes.length) facts.push(["Holes", many(nearest(holes, 6, (h) => h[0]).map(([x, y]) => pt(x, y)), 6, holes.length)]);
    facts.push(["Vertical asymptotes", allPoles.length ? many(nearest(allPoles, 8, (q) => q).map((q) => `${v} = ${nice(q)}`), 8, allPoles.length) : "none"]);
    facts.push(["Horizontal asymptotes", hAsym.length ? hAsym.map((a) => `y = ${a}`).join(" and ") : "none"]);
    if (slant) facts.push(["Slant asymptote", slant]);
    facts.push(["End behaviour", `as ${v} → -∞, ${left.text}; as ${v} → ∞, ${right.text}`]);
    if (turns.length) {
      const list = nearest(turns, 4, (q) => q.x).map((q) => `${q.max ? "max" : "min"} ${pt(q.x, q.y)}`);
      facts.push(["Turning points", turns.length > 8 ? `${turns.length} between -${R} and ${R} (it goes up and down again and again); near 0: ${list.join(", ")}` : turns.map((q) => `${q.max ? "max" : "min"} ${pt(q.x, q.y)}`).join(", ")]);
    } else facts.push(["Turning points", "none"]);
    if (moves && moves.length) {
      const inc = moves.filter((m) => m.up).map((m) => m.span), dec = moves.filter((m) => !m.up).map((m) => m.span);
      // "and", not ∪: on (-∞, 0) ∪ (0, ∞) as a whole, 1/x doesn't decrease (a class marks that wrong).
      if (inc.length) facts.push(["Increasing on", inc.join(" and ")]);
      if (dec.length) facts.push(["Decreasing on", dec.join(" and ")]);
    }
    if (sym) facts.push(["Symmetry", sym]);
    // A parent function moved and stretched (transform.js): the parent and each change in words.
    try {
      const tr = window.NHTransform?.describe(g, { stretches, turns, poles: allPoles, text }, nice);
      if (tr) facts.push(["Transformations", tr[0].toUpperCase() + tr.slice(1)]);
    } catch { /* not one */ }
    return { text, v, facts, zeros, poles: allPoles, holes, turns, stretches };
  }

  /** A value found numerically, put on a simple number when it's that close to one. */
  function snap(x) {
    const r = Math.round(x * 840) / 840; // halves, thirds, quarters, fifths, sixths, sevenths, eighths
    if (Math.abs(r - x) < 1e-6) return r;
    for (const c of [Math.PI / 12, Math.E, Math.SQRT2, Math.sqrt(3)]) { const k = Math.round(x / c); if (k && Math.abs(k * c - x) < 1e-6) return k * c; }
    const n = Math.round(x * x);
    if (n > 1 && n <= 200 && Math.abs(Math.sqrt(n) - Math.abs(x)) < 1e-7) return Math.sign(x) * Math.sqrt(n);
    return x;
  }

  function describeDomain(st, skip, v) {
    const out = [];
    const all = st.length === 1 && !st[0].lo && !st[0].hi;
    if (all) {
      if (!skip.length) return "all real numbers";
      if (skip.length > 6) return `all real numbers except the ${skip.length} points under holes and vertical asymptotes (between -${R} and ${R})`;
      return `all real numbers except ${v} = ${skip.map(nice).join(", ")}`;
    }
    for (const s of st) {
      const a = s.lo ? `${s.lo.closed ? "[" : "("}${nice(s.lo.x)}` : "(-∞";
      const b = s.hi ? `${nice(s.hi.x)}${s.hi.closed ? "]" : ")"}` : "∞)";
      out.push(`${a}, ${b}`);
    }
    return out.join(" ∪ ") + (skip.length > 6 ? `, except the ${skip.length} points under holes and vertical asymptotes` : skip.length ? `, except ${v} = ${skip.map(nice).join(", ")}` : "") + (st.some((s) => (s.lo && Math.abs(s.lo.x) >= R - 0.01) || (s.hi && Math.abs(s.hi.x) >= R - 0.01)) ? ` (checked between -${R} and ${R})` : "");
  }

  // ---------------- the panel ----------------
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  function open(initial = "") {
    const already = document.querySelector(".func-panel");
    if (already) { const b = already.querySelector("input"); if (initial) b.value = initial; b.focus(); return null; }
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel func-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "func-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Study a function"); t.id = "func-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    p.append(h, el("p", "panel-sub", "Write a function, like f(x) = (x^2 - 1)/(x - 2). New Horizon finds its domain, zeros, asymptotes, turning points and more on this computer, without a model, and draws it."));
    const box = el("input", "text-in");
    box.type = "text"; box.spellcheck = false;
    box.placeholder = "f(x) = (x^2 - 1)/(x - 2)";
    box.setAttribute("aria-label", "The function");
    box.value = initial || (() => { try { return localStorage.getItem("nh-func") || ""; } catch { return ""; } })();
    const row = el("div", "btn-row");
    const go = el("button", "btn-primary small", "Study it"); go.type = "button";
    row.append(go);
    const out = el("dl", "func-out");
    out.setAttribute("aria-live", "polite");
    const pic = el("div", "func-graph");
    const foot = el("div", "btn-row");
    p.append(box, row, out, pic, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const close = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); close(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = close;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) close(); }); // a drag that ends outside doesn't close it
    box.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });
    go.onclick = () => {
      try { localStorage.setItem("nh-func", box.value.slice(0, 500)); } catch { /* full */ }
      out.replaceChildren(); pic.replaceChildren(); foot.replaceChildren();
      let res;
      try { res = study(box.value); }
      catch (e) { out.append(el("dd", "msg-line", `New Horizon couldn't read it: ${e?.message || e}`)); return; }
      for (const [k, val] of res.facts) out.append(el("dt", null, k), el("dd", null, val));
      // The graph, from graph.js (its own reader: drawn only when it can read the function too).
      let text = res.text;
      if (res.v !== "x") { // 3t^2 + 2t -> 3x^2 + 2x (graph.js reads in x), not the t in tan
        const found = window.NHGraph?.letters?.(text, null);
        text = found && found.names.length === 1 && found.names[0] === res.v ? window.NHGraph.letters(text, { [res.v]: "x" }).text : null;
      }
      const html = text && window.NHGraph?.block?.(`y = ${text}`, { sliders: false });
      if (html) pic.innerHTML = html;
      foot.append(el("p", "msg-line", "Found numerically between -60 and 60 (end behaviour further out), so check a surprising answer by hand."));
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to find these"); ask.type = "button";
        ask.onclick = () => {
          close();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me how to find these by hand for f(${res.v}) = ${res.text}, step by step, the way a precalculus class would. ` +
            `New Horizon worked them out numerically:\n${res.facts.map(([k, val]) => `- ${k}: ${val}`).join("\n")}`;
          els.prompt.dispatchEvent(new Event("input"));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    box.focus();
    if (box.value.trim() && initial) go.click();
    return { box, go, out, close };
  }

  /**
   * For a question about one function (its asymptotes, domain, zeros…): what Study works out, as a note that
   * goes with the question, so even a small model gets the facts right. "" when there's nothing to add.
   */
  const ASKS_ABOUT = /\b(asymptot|domain|zeros?\b|roots?\b|x-?intercepts?|y-?intercepts?|intercepts?\b|holes?\b|end behaviou?r|turning points?|local (?:max|min)|relative (?:max|min)|maxim|minim|increasing|decreasing|even or odd|odd or even|symmetr|discontinu)/i;
  const DEF = /(?:\b[a-zA-Z]\s*\(\s*x\s*\)|\by)\s*=\s*([^\n?;]+)/g;
  const CODE_LIKE = /```|\b(?:def|function|return|print|const|let|var|import)\b|[{};]\s*$/m;
  function noteFor(text) {
    const t = String(text || "");
    if (t.length > 2000 || !ASKS_ABOUT.test(t) || CODE_LIKE.test(t)) return "";
    const defs = [...t.matchAll(DEF)];
    const named = t.match(/(?:\b[a-zA-Z]\s*\(\s*x\s*\)|\by)\s*=/g) || [];
    // None, or several functions (f and g, f(g(x))): left to the model.
    if (defs.length !== 1 || named.length !== 1 || /\b[a-zA-Z]\s*\(\s*[a-zA-Z]\s*\(/.test(t)) return "";
    // The expression ends where the words start again ("… = x^2/(x - 1). Find its asymptotes").
    let expr = defs[0][1].split(/\.\s|\.$|,\s+(?=[a-z]{2,})|\s(?=(?:and|find|what|where|is|are|for|then|please|show|state|give|list|determine)\b)/i)[0].trim();
    expr = expr.replace(/[.,:]+$/, "").replace(/^\$+|\$+$/g, "").trim();
    if (!expr || expr.length > 200) return "";
    let res;
    try { res = study(expr); } catch { return ""; }
    const facts = res.facts.map(([k, v]) => `${k}: ${v}`).join("; ");
    return `(Worked out on this computer for f(${res.v}) = ${res.text}, numerically between -${R} and ${R} (end behaviour further out), for checking: ${facts}. If your own working gives something else, recheck it before you answer.)`;
  }

  // "Study" under a graph in an answer (graph.js) opens it here.
  document.body.classList.add("nh-func");
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.(".g-study");
    if (!b || b.closest(".func-panel")) return;
    e.preventDefault();
    open(`f(x) = ${b.getAttribute("data-eq") || ""}`);
  });

  window.NHFunc = { study, open, noteFor, nice };
})();
