// Math tools: one place for the math New Horizon works out on this computer, without a model (Study a
// function, Solve, Polynomials, Sequences, Unit circle, Check my steps, Practice). Opened from the Tools menu
// (+) and Go anywhere. Each tool is its own file; this only lists the ones that are loaded.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const TOOLS = [
    ["NHFunc", "Study a function", "Domain, zeros, asymptotes, turning points, transformations and a graph", () => window.NHFunc.open()],
    ["NHIneq", "Solve an equation or inequality", "Exact answers, a sign chart and interval notation", () => window.NHIneq.open()],
    ["NHConic", "Conic sections", "Circles, ellipses, hyperbolas and parabolas in standard form", () => window.NHConic.open()],
    ["NHSys", "Systems of equations", "Two to four linear equations, solved exactly", () => window.NHSys.open()],
    ["NHPoly", "Polynomials", "Long and synthetic division, rational zeros, factoring", () => window.NHPoly.open()],
    ["NHSeq", "Sequences", "Arithmetic, geometric or quadratic: the nth term and sums", () => window.NHSeq.open()],
    ["NHReg", "Fit a line or curve to data", "Linear, quadratic and exponential fits with r² and predictions", () => window.NHReg.open()],
    ["NHStats", "Describe data", "Mean, median, quartiles, standard deviation, outliers, box plot", () => window.NHStats.open()],
    ["NHMatrix", "Matrices", "Determinant, inverse, row reduction, A + B and AB, with fractions", () => window.NHMatrix.open()],
    ["NHProb", "Probability", "Combinations, binomial and normal distributions", () => window.NHProb.open()],
    ["NHUnit", "Unit circle", "Exact sin, cos and tan, degrees and radians", () => window.NHUnit.open()],
    ["NHTri", "Solve a triangle", "Any three sides and angles: Law of Sines and Cosines", () => window.NHTri.open()],
    ["NHMath", "Check my math steps", "Finds the first step that changes the answer", () => window.NHMath.open()],
    ["NHDrill", "Math practice", "Precalculus problems, checked as you answer", () => window.NHDrill.open()],
  ];
  const available = () => TOOLS.filter(([g]) => window[g] && typeof window[g].open === "function");

  function open() {
    if (document.querySelector(".mathtools-panel")) return null;
    // Opened from the Tools menu, which is hidden now: focus goes back to its button instead.
    let back = document.activeElement;
    if (back?.closest?.('[role="menu"]')) back = document.getElementById("tools-button") || back;
    const o = el("div", "overlay");
    const p = el("div", "panel mathtools-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "mathtools-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Math tools"); t.id = "mathtools-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    const list = el("div", "mathtools-list");
    const closeIt = (refocus = true) => { o.remove(); document.removeEventListener("keydown", esc, true); if (refocus && back?.isConnected) back.focus?.(); };
    for (const [, name, sub, run] of available()) {
      const b = el("button", "mathtools-item");
      b.type = "button";
      b.append(el("span", "mathtools-name", name), el("span", "mathtools-sub", sub));
      // Focus is put back on the opener first, so the tool picked returns there when it closes.
      b.onclick = () => { closeIt(true); run(); };
      list.append(b);
    }
    p.append(h, el("p", "panel-sub", "Worked out on this computer, without a model, so they work offline and give the same answer every time."), list);
    o.appendChild(p);
    document.body.appendChild(o);
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = () => closeIt();
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); }); // a drag that ends outside doesn't close it
    list.querySelector("button")?.focus();
    return { list, close: closeIt };
  }

  window.NHMathTools = { open, available };
})();
