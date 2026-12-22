// Transformations (shown in Study a function, funcstudy.js): when a function is a parent function moved
// and stretched, y = a·f(x - h) + k, this names the parent and each change in words: "y = x², shifted right
// 3 and up 2, stretched by 2". Each guess is checked at many points before it's shown, so a function that
// only looks like one (x² + x³) gets nothing. Sine and cosine get amplitude, period, midline and phase shift.
(() => {
  const ok = (y) => Number.isFinite(y);
  const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * (1 + Math.abs(a) + Math.abs(b));
  const PTS = [-7.3, -4.1, -2.6, -1.3, -0.45, 0.35, 1.15, 2.2, 3.7, 5.9, 8.4];

  /** g matches a·f(x - h) + k wherever g has a value (and only there does f). */
  function fits(g, f, a, h, k) {
    let seen = 0;
    for (const x of PTS.concat(PTS.map((p) => p + h))) {
      const y = g(x), m = a * f(x - h) + k;
      if (ok(y) !== ok(m)) return false;
      if (!ok(y)) continue;
      if (!near(y, m, 1e-7)) return false;
      seen++;
    }
    return seen >= 6;
  }

  function moves(a, h, k, nice) {
    const out = [];
    if (a < 0) out.push("reflected over the x-axis");
    const s = Math.abs(a);
    if (!near(s, 1)) out.push(s > 1 ? `stretched vertically by ${nice(s)}` : `compressed vertically by ${nice(s)}`);
    if (!near(h, 0)) out.push(`shifted ${h > 0 ? "right" : "left"} ${nice(Math.abs(h))}`);
    if (!near(k, 0)) out.push(`shifted ${k > 0 ? "up" : "down"} ${nice(Math.abs(k))}`);
    return out;
  }

  /** The parent and the changes, as one sentence; null when it isn't a moved parent function. */
  function describe(g, info, nice) {
    const snap = (x) => { for (const d of [1, 2, 3, 4, 5, 6, 8, 10, 12]) { const r = Math.round(x * d) / d; if (near(r, x, 1e-7)) return r; } return x; };
    const said = (parent, a, h, k) => {
      const m = moves(a, h, k, nice);
      return m.length ? `the parent function ${parent}, ${m.length > 1 ? m.slice(0, -1).join(", ") + " and " + m[m.length - 1] : m[0]}` : null;
    };
    // x²: from the second difference and the vertex.
    {
      const d2 = g(1) - 2 * g(0) + g(-1);
      if (ok(d2) && !near(d2, 0)) {
        const a = snap(d2 / 2), B = (g(1) - g(-1)) / 2, h = snap(-B / (2 * a)), k = snap(g(h));
        if (fits(g, (x) => x * x, a, h, k)) return said("y = x²", a, h, k);
      }
    }
    // x³: from the third difference and where the second difference is 0.
    {
      const d3 = g(2) - 3 * g(1) + 3 * g(0) - g(-1);
      if (ok(d3) && !near(d3, 0)) {
        const a = snap(d3 / 6), d2 = g(1) - 2 * g(0) + g(-1), h = snap(-d2 / (6 * a)), k = snap(g(h));
        if (fits(g, (x) => x * x * x, a, h, k)) return said("y = x³", a, h, k);
      }
    }
    // √x: starts at the left end of the domain.
    const left = info?.stretches?.length === 1 && info.stretches[0].lo && !info.stretches[0].hi ? info.stretches[0].lo.x : null;
    if (left !== null) {
      const h = snap(left), k = snap(g(h)), a = snap(g(h + 1) - k);
      if (ok(k) && !near(a, 0) && fits(g, Math.sqrt, a, h, k)) return said("y = √x", a, h, k);
    }
    // |x|: one turning point, a V.
    if (info?.turns?.length === 1) {
      const h = snap(info.turns[0].x), k = snap(g(h)), a = snap(g(h + 1) - k);
      if (!near(a, 0) && fits(g, Math.abs, a, h, k)) return said("y = |x|", a, h, k);
    }
    // 1/x: one vertical asymptote.
    if (info?.poles?.length === 1) {
      const h = snap(info.poles[0]), k = snap((g(h + 1e5) + g(h - 1e5)) / 2), a = snap(g(h + 1) - k);
      if (!near(a, 0) && fits(g, (x) => 1 / x, a, h, k)) return said("y = 1/x", a, h, k);
    }
    // b^x: a horizontal asymptote on one side, a ratio that stays the same.
    {
      const kL = g(-200), kR = g(200);
      const k = ok(kL) && Math.abs(kL) < 1e6 && (!ok(kR) || Math.abs(kR) > 1e6 || !near(kL, kR, 1e-3)) ? snap(kL) : ok(kR) && Math.abs(kR) < 1e6 ? snap(kR) : null;
      if (k !== null && ok(g(0)) && !near(g(0) - k, 0)) {
        const a0 = g(0) - k, b = (g(1) - k) / a0;
        if (b > 0 && !near(b, 1)) {
          // The base: b itself when it's simple (2, 3, 1/2), else 2, 3, 10 or e to a simple power (e^(2x)).
          const simple = (x) => { for (const d of [1, 2, 3, 4, 5, 6, 8, 10, 12]) { const r = Math.round(x * d) / d; if (Math.abs(r - x) <= 1e-9 * (1 + Math.abs(x))) return r; } return null; };
          let base = null, c = 1;
          if (near(b, Math.E, 1e-9)) base = Math.E;
          else if (simple(b) !== null) base = simple(b);
          else for (const B of [2, 3, 10, Math.E]) { const cc = simple(Math.log(b) / Math.log(B)); if (cc !== null) { base = B; c = cc; break; } }
          if (base !== null) {
            // A coefficient under 1 that is a power of the base is a shift: 2^(x - 3) = (1/8)·2^x.
            let a = snap(a0), h = 0;
            const L = Math.log(Math.abs(a0)) / Math.log(base) / c;
            if (Math.abs(a0) < 1 && simple(L) !== null && !near(L, 0)) { h = -simple(L); a = Math.sign(a0); }
            if (fits(g, (x) => Math.pow(base, c * x), a, h, k)) {
              const parent = base === Math.E ? "y = eˣ" : base < 1 ? `y = (${nice(base)})ˣ` : `y = ${nice(base)}ˣ`;
              const m = moves(a, h, k, nice);
              if (c < 0) m.unshift("reflected over the y-axis");
              if (!near(Math.abs(c), 1)) m.splice(a < 0 ? 1 : 0, 0, Math.abs(c) > 1 ? `compressed horizontally by a factor of ${nice(1 / Math.abs(c))}` : `stretched horizontally by a factor of ${nice(1 / Math.abs(c))}`);
              return m.length ? `the parent function ${parent}, ${m.length > 1 ? m.slice(0, -1).join(", ") + " and " + m[m.length - 1] : m[0]}` : null;
            }
          }
        }
      }
    }
    // sin and cos: from the highest and lowest values and the distance between them.
    {
      const xs = Array.from({ length: 4001 }, (_, i) => -20 + i * 0.01), ys = xs.map(g);
      if (ys.every(ok)) {
        const M0 = Math.max(...ys), m0 = Math.min(...ys);
        if (M0 - m0 > 1e-6 && M0 - m0 < 1e6) {
          // The highest and lowest values exactly (the grid only comes near them).
          const extreme = (x0, big) => { let lo = x0 - 0.02, hi = x0 + 0.02; for (let i = 0; i < 100; i++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (big ? g(m1) < g(m2) : g(m1) > g(m2)) lo = m1; else hi = m2; } return g((lo + hi) / 2); };
          const iMax = ys.indexOf(M0);
          const M = extreme(xs[iMax], true), m = extreme(xs[ys.indexOf(m0)], false);
          const A = snap((M - m) / 2), k = snap((M + m) / 2);
          // The next low after the high: half a period away.
          let j = iMax + 1;
          while (j < ys.length && !(ys[j] <= m0 + 1e-3 * (M0 - m0) && (j + 1 >= ys.length || ys[j + 1] > ys[j]))) j++;
          if (j < ys.length) {
            // The peak exactly (the grid is 0.01 apart), then the period from simple values near the estimate.
            let lo = xs[iMax] - 0.02, hi = xs[iMax] + 0.02;
            for (let i = 0; i < 100; i++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (g(m1) < g(m2)) lo = m1; else hi = m2; }
            const peak = (lo + hi) / 2, est = 2 * (xs[j] - xs[iMax]);
            const cands = [];
            for (let q = 1; q <= 48; q++) cands.push((q * Math.PI) / 6);
            for (let q = 1; q <= 160; q++) cands.push(q / 4);
            for (const P of cands.filter((c) => Math.abs(c - est) < 0.03 * est + 0.03).sort((p, q) => Math.abs(p - est) - Math.abs(q - est))) {
              const b = 2 * Math.PI / P;
              // A peak of sin(b(x - h)) is at h + P/4: the phase shift from the peak, brought near 0.
              let h = peak - P / 4;
              h = h - Math.round(h / P) * P;
              for (const unit of [Math.PI / 12, 1 / 12]) { const hs = Math.round(h / unit) * unit; if (near(hs, h, 1e-6)) { h = hs; break; } }
              if (!fits(g, (x) => Math.sin(b * x), A, h, k)) continue;
              // As a cosine: cos(b(x - hc)) peaks at hc, a quarter period before sine's h + P/4.
              let hc = h + P / 4;
              hc = hc - Math.round(hc / P) * P;
              const typedCos = /cos/i.test(info?.text || "") && !/sin/i.test(info?.text || "");
              const sh = Math.abs(h), ch = Math.abs(hc);
              const asCos = typedCos || (ch < sh - 1e-9 && !near(sh, P / 2, 1e-6)) || near(ch, 0, 1e-6);
              const shift = asCos ? hc : h;
              const bits = [`amplitude ${nice(A)}`, `period ${nice(P)}`, `midline y = ${nice(k)}`];
              // Half a period off is the wave turned over (-sin x, -cos x): said that way.
              if (near(Math.abs(shift), P / 2, 1e-6)) bits.unshift("reflected over the x-axis");
              else if (!near(shift, 0, 1e-6)) bits.push(`phase shift ${nice(Math.abs(shift))} to the ${shift > 0 ? "right" : "left"}`);
              return `a ${asCos ? "cosine" : "sine"} wave: ${bits.join(", ")}`;
            }
          }
        }
      }
    }
    return null;
  }

  window.NHTransform = { describe, fits };
})();
