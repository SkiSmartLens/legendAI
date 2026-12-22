// Conic sections (Go anywhere, and Math tools): type an equation in x and y, in general form
// (x^2 + y^2 - 4x + 6y - 12 = 0) or standard form ((x - 2)^2/9 + (y + 1)^2/4 = 1), and New Horizon says which
// conic it is and works out its standard form by completing the square: the centre and radius of a circle,
// the vertices, foci and axes of an ellipse, the asymptotes of a hyperbola, the vertex, focus and directrix of
// a parabola, with a graph. On this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const ok = Number.isFinite;
  const small = (v) => Math.abs(v) < 1e-9;
  const nice = (v) => (small(v) ? "0" : window.NHFunc?.nice ? window.NHFunc.nice(v) : String(Number(v.toPrecision(6))));
  // Plain digits for the graph's reader, never 1e-18 (it reads e as 2.718…); leftovers of rounding are 0.
  const plain = (v) => { if (Math.abs(v) < 1e-9) return "0"; const t = Number(v.toPrecision(12)); return /e/i.test(String(t)) ? t.toFixed(12).replace(/\.?0+$/, "") : String(t); };
  /** "(x - 2)", "(x + 1)", "x" */
  const shift = (v, h) => (small(h) ? v : `(${v} ${h > 0 ? "-" : "+"} ${nice(Math.abs(h))})`);
  const pt = (x, y) => `(${nice(x)}, ${nice(y)})`;
  /** A number in front of something: none for 1, "-" for -1. */
  const cf = (v) => { if (Math.abs(v - 1) < 1e-12) return ""; if (Math.abs(v + 1) < 1e-12) return "-"; const t = nice(v); return /[\/√]/.test(t) ? `(${t})` : t; }; // (4/3)x, not 4/3x
  /** "/9", "/(36/5)", or nothing for /1. */
  const over = (v) => { if (Math.abs(v - 1) < 1e-12) return ""; const t = nice(v); return /[\/√]/.test(t) ? `/(${t})` : `/${t}`; };
  /** An exact length where there is one: 2√7 (not √28), √13, √(14/3); else the rounded number. */
  const exact = (v) => {
    if (small(v)) return "0";
    const sign = v < 0 ? "-" : "", q = v * v;
    for (let d = 1; d <= 12; d++) {
      const n = Math.round(q * d);
      if (n > 0 && Math.abs(q - n / d) < 1e-9 * (1 + q)) {
        // √(n/d) = √(n·d)/d, with the square factor taken out: k√m/d
        let m = n * d, k = 1;
        for (let f = 2; f * f <= m; f++) while (m % (f * f) === 0) { m /= f * f; k *= f; }
        const g = (function gcd(a, b) { return b ? gcd(b, a % b) : a; })(k, d);
        const kk = k / g, dd = d / g;
        const top = m === 1 ? String(kk) : `${kk === 1 ? "" : kk}√${m}`;
        return sign + (dd === 1 ? top : m === 1 ? `${kk}/${dd}` : `${top}/${dd}`);
      }
    }
    return nice(v);
  };
  /** Two points either side of the centre: "(-1 ± √13, 2)" (or "(2, -1 ± 3)" upright), worked out when that's whole. */
  const pair = (h, k, off, level) => {
    const o = exact(off);
    if (!/[√\/]/.test(o)) return level ? `${pt(h - off, k)} and ${pt(h + off, k)}` : `${pt(h, k - off)} and ${pt(h, k + off)}`;
    const c = (z) => (small(z) ? "" : `${nice(z)} `);
    return level ? `(${c(h)}± ${o}, ${nice(k)})`.replace("( ±", "(±").replace("(± ", "(±") : `(${nice(h)}, ${c(k)}± ${o})`.replace(", ± ", ", ±");
  };

  /** The equation as A x² + B xy + C y² + D x + E y + F = 0, read from its values at a few points and then
   *  checked at others (so anything that isn't of degree 2 in x and y is turned down). */
  function coefficients(src) {
    const s = String(src || "").replace(/[−–]/g, "-").replace(/²/g, "^2").replace(/X/g, "x").replace(/Y/g, "y");
    const parts = s.split("=");
    if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) throw new Error("Write one equation in x and y with one = sign, like x^2 + y^2 = 25.");
    const L = NHMath.parse(parts[0]), R = NHMath.parse(parts[1]);
    const bad = [...new Set([...L.vars, ...R.vars])].filter((v) => v !== "x" && v !== "y" && v !== "pi" && v !== "e");
    if (bad.length) throw new Error(`Use x and y only (it has ${bad.join(", ")}).`);
    const f = (x, y) => L.f({ x, y }) - R.f({ x, y });
    const F = f(0, 0), p1 = f(1, 0), m1 = f(-1, 0), q1 = f(0, 1), n1 = f(0, -1), b1 = f(1, 1);
    const A = (p1 + m1) / 2 - F, D = (p1 - m1) / 2, C = (q1 + n1) / 2 - F, E = (q1 - n1) / 2, B = b1 - A - C - D - E - F;
    const c = { A, B, C, D, E, F };
    if (!Object.values(c).every(ok)) throw new Error("It isn't defined at the points used to read it (is something divided by x or y?).");
    const size = Math.max(1, ...Object.values(c).map(Math.abs));
    for (const [x, y] of [[2.3, -1.7], [-3.1, 2.9], [0.7, 4.2], [-5.5, -0.4], [6.1, 3.3]]) {
      const want = f(x, y), got = A * x * x + B * x * y + C * y * y + D * x + E * y + F;
      if (!ok(want) || Math.abs(want - got) > 1e-7 * size * (1 + x * x + y * y)) throw new Error("That isn't a conic: x and y may appear squared at most (like x^2 + y^2 = 25).");
    }
    for (const k of Object.keys(c)) if (Math.abs(c[k]) < 1e-10 * size) c[k] = 0;
    return c;
  }

  /** What it is and its parts: { kind, standard, facts: [[label, text]], graph: [equations], range } */
  function study(src) {
    const { A, B, C, D, E, F } = coefficients(src);
    if (!small(B)) throw new Error("It has an xy term, so it's a rotated conic: this tool works with conics whose axes are level and upright.");
    if (small(A) && small(C)) throw new Error("There's no x² or y² term: that's a line, not a conic.");
    const facts = [];
    // Both squared: circle, ellipse or hyperbola. Completing the square: A(x - h)² + C(y - k)² = R.
    if (!small(A) && !small(C)) {
      const h = -D / (2 * A), k = -E / (2 * C), Rr = A * h * h + C * k * k - F;
      if (A * C > 0) {
        const a2 = Rr / A, b2 = Rr / C; // (x - h)²/a2 + (y - k)²/b2 = 1
        if (small(Rr)) return { kind: "a point (a degenerate ellipse)", standard: `${cf(A / Math.abs(A))}${cf(Math.abs(A))}${shift("x", h)}² + ${cf(Math.abs(C))}${shift("y", k)}² = 0`.replace(/^-/, ""), facts: [["The only point", pt(h, k)]], graph: [], range: null };
        if (a2 < 0) return { kind: "no points (nothing satisfies it)", standard: (A < 0 ? `${cf(-A)}${shift("x", h)}² + ${cf(-C)}${shift("y", k)}² = ${nice(-Rr)}` : `${cf(A)}${shift("x", h)}² + ${cf(C)}${shift("y", k)}² = ${nice(Rr)}`), facts: [["Why", "A sum of squares can't equal a negative number."]], graph: [], range: null };
        if (Math.abs(a2 - b2) < 1e-9 * Math.max(a2, b2)) {
          const r = Math.sqrt(a2);
          facts.push(["Centre", pt(h, k)], ["Radius", exact(r)]);
          return { kind: "a circle", standard: `${shift("x", h)}² + ${shift("y", k)}² = ${nice(a2)}`, facts, graph: [`y = ${plain(k)} + sqrt(${plain(a2)} - (x - ${plain(h)})^2)`, `y = ${plain(k)} - sqrt(${plain(a2)} - (x - ${plain(h)})^2)`], range: [h - r, h + r, k - r, k + r] };
        }
        const a = Math.sqrt(a2), b = Math.sqrt(b2), wide = a2 > b2, cc = Math.sqrt(Math.abs(a2 - b2));
        facts.push(["Centre", pt(h, k)]);
        if (wide) facts.push(["Vertices", pair(h, k, a, true)], ["Co-vertices", pair(h, k, b, false)], ["Foci", pair(h, k, cc, true)], ["Major axis", `level, length ${exact(2 * a)}`], ["Minor axis", `length ${exact(2 * b)}`]);
        else facts.push(["Vertices", pair(h, k, b, false)], ["Co-vertices", pair(h, k, a, true)], ["Foci", pair(h, k, cc, false)], ["Major axis", `upright, length ${exact(2 * b)}`], ["Minor axis", `length ${exact(2 * a)}`]);
        return { kind: "an ellipse", standard: `${shift("x", h)}²${over(a2)} + ${shift("y", k)}²${over(b2)} = 1`, facts, graph: [`y = ${plain(k)} + ${plain(b)}*sqrt(1 - (x - ${plain(h)})^2/${plain(a2)})`, `y = ${plain(k)} - ${plain(b)}*sqrt(1 - (x - ${plain(h)})^2/${plain(a2)})`], range: [h - a, h + a, k - b, k + b] };
      }
      // A and C of opposite signs: a hyperbola (or two crossing lines when R = 0).
      if (small(Rr)) {
        const m = Math.sqrt(-A / C);
        return { kind: "two crossing lines (a degenerate hyperbola)", standard: `${small(k) ? "y" : `y ${k > 0 ? "-" : "+"} ${nice(Math.abs(k))}`} = ±${cf(m)}${shift("x", h)}`, facts: [["Crossing at", pt(h, k)]], graph: [`y = ${plain(k)} + ${plain(m)}*(x - ${plain(h)})`, `y = ${plain(k)} - ${plain(m)}*(x - ${plain(h)})`], range: [h - 5, h + 5, k - 5, k + 5] };
      }
      const xFirst = Rr / A > 0; // opens left and right
      const a2 = Math.abs(xFirst ? Rr / A : Rr / C), b2 = Math.abs(xFirst ? Rr / C : Rr / A);
      const a = Math.sqrt(a2), b = Math.sqrt(b2), cc = Math.sqrt(a2 + b2);
      const slope = xFirst ? b / a : a / b;
      facts.push(["Centre", pt(h, k)], ["Opens", xFirst ? "left and right" : "up and down"]);
      if (xFirst) facts.push(["Vertices", pair(h, k, a, true)], ["Foci", pair(h, k, cc, true)]);
      else facts.push(["Vertices", pair(h, k, a, false)], ["Foci", pair(h, k, cc, false)]);
      facts.push(["Asymptotes", `y ${small(k) ? "" : `${k > 0 ? "-" : "+"} ${nice(Math.abs(k))} `}= ±${cf(slope)}${shift("x", h)}`]);
      const standard = xFirst ? `${shift("x", h)}²${over(a2)} - ${shift("y", k)}²${over(b2)} = 1` : `${shift("y", k)}²${over(a2)} - ${shift("x", h)}²${over(b2)} = 1`;
      const graph = xFirst
        ? [`y = ${plain(k)} + ${plain(b)}*sqrt((x - ${plain(h)})^2/${plain(a2)} - 1)`, `y = ${plain(k)} - ${plain(b)}*sqrt((x - ${plain(h)})^2/${plain(a2)} - 1)`]
        : [`y = ${plain(k)} + ${plain(a)}*sqrt(1 + (x - ${plain(h)})^2/${plain(b2)})`, `y = ${plain(k)} - ${plain(a)}*sqrt(1 + (x - ${plain(h)})^2/${plain(b2)})`];
      graph.push(`y = ${plain(k)} + ${plain(slope)}*(x - ${plain(h)})`, `y = ${plain(k)} - ${plain(slope)}*(x - ${plain(h)})`);
      const w = 2.5 * Math.max(a, b, cc);
      return { kind: "a hyperbola", standard, facts, graph, range: [h - w, h + w, k - w, k + w], asymptotes: true };
    }
    // One squared: a parabola. y² term: (y - k)² = 4p(x - h), opening left or right.
    if (!small(C)) {
      if (small(D)) { // C y² + E y + F = 0: how many y values?
        const disc = E * E - 4 * C * F;
        throw new Error(disc < -1e-12 ? "Only y is squared and there's no x term, and no y works: it has no points." : small(disc) ? "Only y is squared and there's no x term: that's one level line, not a parabola." : "Only y is squared and there's no x term: that's two level lines, not a parabola.");
      }
      const k = -E / (2 * C), h = (C * k * k - F) / D, p = -D / (4 * C);
      facts.push(["Vertex", pt(h, k)], ["Opens", p > 0 ? "right" : "left"], ["Focus", pt(h + p, k)], ["Directrix", `x = ${nice(h - p)}`], ["Axis of symmetry", `y = ${nice(k)}`]);
      return { kind: "a parabola", standard: `${shift("y", k)}² = ${cf(4 * p)}${shift("x", h)}`, facts, graph: [`y = ${plain(k)} + sqrt(${plain(4 * p)}*(x - ${plain(h)}))`, `y = ${plain(k)} - sqrt(${plain(4 * p)}*(x - ${plain(h)}))`], range: [h - 6 * Math.abs(p) - 2, h + 6 * Math.abs(p) + 2, k - 6 * Math.abs(p) - 2, k + 6 * Math.abs(p) + 2] };
    }
    if (small(E)) {
      const disc = D * D - 4 * A * F;
      throw new Error(disc < -1e-12 ? "Only x is squared and there's no y term, and no x works: it has no points." : small(disc) ? "Only x is squared and there's no y term: that's one upright line, not a parabola." : "Only x is squared and there's no y term: that's two upright lines, not a parabola.");
    }
    const h = -D / (2 * A), k = (A * h * h - F) / E, p = -E / (4 * A);
    facts.push(["Vertex", pt(h, k)], ["Opens", p > 0 ? "up" : "down"], ["Focus", pt(h, k + p)], ["Directrix", `y = ${nice(k - p)}`], ["Axis of symmetry", `x = ${nice(h)}`]);
    return { kind: "a parabola", standard: `${shift("x", h)}² = ${cf(4 * p)}${shift("y", k)}`, facts, graph: [`y = ${plain(k)} + (x - ${plain(h)})^2/${plain(4 * p)}`], range: [h - 4 * Math.abs(p) - 3, h + 4 * Math.abs(p) + 3, k - 4 * Math.abs(p) - 3, k + 4 * Math.abs(p) + 3] };
  }

  function open(initial = "") {
    if (document.querySelector(".conic-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel wide conic-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "conic-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Conic sections"); t.id = "conic-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    const box = el("input", "text-in conic-in");
    box.type = "text"; box.spellcheck = false; box.autocomplete = "off";
    box.placeholder = "Like x^2 + y^2 - 4x + 6y - 12 = 0 or (x - 2)^2/9 + (y + 1)^2/4 = 1";
    box.setAttribute("aria-label", "Equation in x and y");
    try { box.value = initial || localStorage.getItem("nh-conic") || ""; } catch { box.value = initial || ""; }
    const go = el("button", "btn-primary small", "Study it"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "conic-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Completes the square on this computer, without a model."), box, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    box.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });
    go.onclick = () => {
      try { localStorage.setItem("nh-conic", box.value.slice(0, 300)); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      const asked = box.value.trim();
      let r;
      try { r = study(asked); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't study it: ${e?.message || e}`)); return; }
      const head = el("p", "conic-kind"); head.append(el("strong", null, "It's " + r.kind + ". "), document.createTextNode("Standard form: " + r.standard));
      out.append(head);
      const dl = el("dl", "func-out");
      for (const [k, v] of r.facts) dl.append(el("dt", null, k), el("dd", null, v));
      out.append(dl);
      if (r.graph.length && r.range && window.NHGraph) {
        const [x0, x1, y0, y1] = r.range, px = (x1 - x0) * 0.25 || 1, py = (y1 - y0) * 0.25 || 1;
        const html = NHGraph.block(`${r.graph.join("\n")}\nx from ${plain(x0 - px)} to ${plain(x1 + px)}\ny from ${plain(y0 - py)} to ${plain(y1 + py)}`, { sliders: false });
        if (html) { const g = el("div", "conic-graph"); g.innerHTML = html; out.append(g); out.append(el("p", "msg-line", (r.asymptotes ? "The straight lines are the asymptotes. " : "") + "The graph's axes may not be to the same scale, so a circle can look stretched.")); }
      }
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to find these"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me how to put ${asked} in standard form by completing the square, and find its key parts, step by step. (My computer says it's ${r.kind}: ${r.standard}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    box.focus();
    if (box.value) go.click();
    return { box, go, out, close: closeIt };
  }

  window.NHConic = { coefficients, study, open };
})();
