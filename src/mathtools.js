// Math tools: one place for the math New Horizon works out on this computer, without a model (Study a
// function, Solve, Polynomials, Sequences, Unit circle, Check my steps, Practice). Opened from the Tools menu
// (+) and Go anywhere. Each tool is its own file; this only lists the ones that are loaded.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const TOOLS = [
    ["NHFunc", "Study a function", "Domain, zeros, asymptotes, turning points, transformations and a graph", () => window.NHFunc.open(), "Functions and graphs"],
    ["NHIneq", "Solve an equation or inequality", "Exact answers, a sign chart and interval notation", () => window.NHIneq.open(), "Algebra"],
    ["NHConic", "Conic sections", "Circles, ellipses, hyperbolas and parabolas in standard form", () => window.NHConic.open(), "Functions and graphs"],
    ["NHLogs", "Logarithms", "Expand log₂(8x³/y) or condense 2ln x + ln y into one log", () => window.NHLogs.open(), "Algebra"],
    ["NHBinom", "Binomial theorem", "Expand (2x − 3)⁵ exactly, with Pascal's triangle", () => window.NHBinom.open(), "Algebra"],
    ["NHSys", "Systems of equations", "Two to four linear equations, solved exactly", () => window.NHSys.open(), "Algebra"],
    ["NHPoly", "Polynomials", "Long and synthetic division, rational zeros, factoring", () => window.NHPoly.open(), "Algebra"],
    ["NHSeq", "Sequences", "Arithmetic, geometric or quadratic: the nth term and sums", () => window.NHSeq.open(), "Functions and graphs"],
    ["NHReg", "Fit a line or curve to data", "Linear, quadratic and exponential fits with r² and predictions", () => window.NHReg.open(), "Statistics and probability"],
    ["NHStats", "Describe data", "Mean, median, quartiles, standard deviation, outliers, box plot", () => window.NHStats.open(), "Statistics and probability"],
    ["NHSigma", "Sums (Σ)", "Add up k² from 1 to 10, or a series to ∞: does it settle?", () => window.NHSigma.open(), "Functions and graphs"],
    ["NHGrowth", "Growth and decay", "Compound interest, e^(rt), half-life and doubling time: solve for any one", () => window.NHGrowth.open(), "Functions and graphs"],
    ["NHRoc", "Rate of change", "Average rate, the tangent's slope and its line, with a graph", () => window.NHRoc.open(), "Functions and graphs"],
    ["NHLimit", "Limits", "From both sides or at ∞, with a table of values and continuity", () => window.NHLimit.open(), "Functions and graphs"],
    ["NHPolar", "Polar and parametric graphs", "Roses, limaçons and cardioids; x(t), y(t); points between polar and x, y", () => window.NHPolar.open(), "Functions and graphs"],
    ["NHVec", "Vectors", "Magnitude, direction, dot and cross products, angle between, projection", () => window.NHVec.open(), "Trigonometry"],
    ["NHComplex", "Complex numbers", "Polar form, De Moivre, nth roots, and z + w, zw, z/w", () => window.NHComplex.open(), "Algebra"],
    ["NHMatrix", "Matrices", "Determinant, inverse, row reduction, A + B and AB, with fractions", () => window.NHMatrix.open(), "Algebra"],
    ["NHProb", "Probability", "Combinations, binomial and normal distributions", () => window.NHProb.open(), "Statistics and probability"],
    ["NHUnit", "Unit circle", "Exact sin, cos and tan, degrees and radians", () => window.NHUnit.open(), "Trigonometry"],
    ["NHIdentity", "Is it an identity?", "Check sin²x + cos²x = 1 or a step of a proof, with a counterexample if not", () => window.NHIdentity.open(), "Trigonometry"],
    ["NHTri", "Solve a triangle", "Any three sides and angles: Law of Sines and Cosines", () => window.NHTri.open(), "Trigonometry"],
    ["NHMath", "Check my math steps", "Finds the first step that changes the answer", () => window.NHMath.open(), "Practice and checking"],
    ["NHDrill", "Math practice", "Precalculus problems, checked as you answer", () => window.NHDrill.open(), "Practice and checking"],
  ];
  const GROUPS = ["Algebra", "Functions and graphs", "Trigonometry", "Statistics and probability", "Practice and checking"];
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
    // A filter, then the tools in groups.
    const find = el("input", "text-in mathtools-find");
    find.type = "search"; find.placeholder = "Find a tool (matrix, triangle, mean…)"; find.setAttribute("aria-label", "Find a math tool");
    const none = el("p", "msg-line", "");
    none.setAttribute("role", "status");
    const items = [];
    const fold = (t) => t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").normalize("NFKC").toLowerCase();
    // A tool with a group that isn't listed still shows, under Other.
    for (const g of [...GROUPS, "Other"]) {
      const tools = available().filter((t) => (GROUPS.includes(t[4]) ? t[4] : "Other") === g);
      if (!tools.length) continue;
      const sec = el("div", "mathtools-group");
      const head = el("h3", "mathtools-head", g);
      sec.append(head);
      for (const [, name, sub, run] of tools) {
        const b = el("button", "mathtools-item");
        b.type = "button";
        b.append(el("span", "mathtools-name", name), el("span", "mathtools-sub", sub));
        // Focus is put back on the opener first, so the tool picked returns there when it closes.
        b.onclick = () => { closeIt(true); run(); };
        sec.append(b);
        items.push({ b, sec, text: fold(`${name} ${sub} ${g}`) });
      }
      list.append(sec);
    }
    const filter = () => {
      const words = fold(find.value).split(/\s+/).filter(Boolean);
      let shown = 0;
      for (const it of items) { it.b.hidden = !words.every((w) => it.text.includes(w)); if (!it.b.hidden) shown++; }
      for (const sec of list.children) sec.hidden = ![...sec.querySelectorAll(".mathtools-item")].some((b) => !b.hidden);
      none.textContent = !words.length ? "" : shown ? `${shown} tool${shown === 1 ? "" : "s"} match.` : "No tool matches. Try fewer letters.";
    };
    find.addEventListener("input", filter);
    // Up and down move through the tools shown; up from the first goes back to the box.
    list.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const vis = items.filter((it) => !it.b.hidden).map((it) => it.b), i = vis.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      if (e.key === "ArrowDown") vis[Math.min(vis.length - 1, i + 1)].focus();
      else if (i === 0) find.focus();
      else vis[i - 1].focus();
    });
    find.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") { const first = items.find((it) => !it.b.hidden); if (first) { e.preventDefault(); first.b.click(); } }
      else if (e.key === "ArrowDown") { const first = items.find((it) => !it.b.hidden); if (first) { e.preventDefault(); first.b.focus(); } }
    });
    p.append(h, el("p", "panel-sub", "Worked out on this computer, without a model, so they work offline and give the same answer every time."), find, none, list);
    o.appendChild(p);
    document.body.appendChild(o);
    const esc = (e) => {
      if (e.key !== "Escape") return;
      // Escape in the box with text in it clears the text first.
      if (e.target === find && find.value) { e.preventDefault(); e.stopImmediatePropagation(); find.value = ""; filter(); return; }
      const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = () => closeIt();
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); }); // a drag that ends outside doesn't close it
    find.focus();
    return { list, find, close: closeIt };
  }

  window.NHMathTools = { open, available };
})();
