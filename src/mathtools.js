// Math tools: one place for the math New Horizon works out on this computer, without a model (Study a
// function, Solve, Polynomials, Sequences, Unit circle, Check my steps, Practice). Opened from the Tools menu
// (+) and Go anywhere. Each tool is its own file; this only lists the ones that are loaded.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const TOOLS = [
    ["NHFunc", "Study a function", "Domain, zeros, asymptotes, turning points, transformations and a graph", () => window.NHFunc.open(), "Functions and graphs"],
    ["NHIneq", "Solve an equation or inequality", "Exact answers, a sign chart and interval notation", () => window.NHIneq.open(), "Algebra"],
    ["NHConic", "Conic sections", "Circles, ellipses, hyperbolas and parabolas in standard form", () => window.NHConic.open(), "Functions and graphs"],
    ["NHSys", "Systems of equations", "Two to four linear equations, solved exactly", () => window.NHSys.open(), "Algebra"],
    ["NHPoly", "Polynomials", "Long and synthetic division, rational zeros, factoring", () => window.NHPoly.open(), "Algebra"],
    ["NHSeq", "Sequences", "Arithmetic, geometric or quadratic: the nth term and sums", () => window.NHSeq.open(), "Functions and graphs"],
    ["NHReg", "Fit a line or curve to data", "Linear, quadratic and exponential fits with r² and predictions", () => window.NHReg.open(), "Statistics and probability"],
    ["NHStats", "Describe data", "Mean, median, quartiles, standard deviation, outliers, box plot", () => window.NHStats.open(), "Statistics and probability"],
    ["NHMatrix", "Matrices", "Determinant, inverse, row reduction, A + B and AB, with fractions", () => window.NHMatrix.open(), "Algebra"],
    ["NHProb", "Probability", "Combinations, binomial and normal distributions", () => window.NHProb.open(), "Statistics and probability"],
    ["NHUnit", "Unit circle", "Exact sin, cos and tan, degrees and radians", () => window.NHUnit.open(), "Trigonometry"],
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
    const none = el("p", "msg-line", "No tool matches. Try fewer letters.");
    none.hidden = true;
    const items = [];
    for (const g of GROUPS) {
      const tools = available().filter((t) => t[4] === g);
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
        items.push({ b, sec, text: `${name} ${sub} ${g}`.toLowerCase() });
      }
      list.append(sec);
    }
    const filter = () => {
      const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
      let shown = 0;
      for (const it of items) { it.b.hidden = !words.every((w) => it.text.includes(w)); if (!it.b.hidden) shown++; }
      for (const sec of list.children) sec.hidden = ![...sec.querySelectorAll(".mathtools-item")].some((b) => !b.hidden);
      none.hidden = shown > 0;
    };
    find.addEventListener("input", filter);
    find.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { const first = items.find((it) => !it.b.hidden); if (first) { e.preventDefault(); first.b.click(); } }
      else if (e.key === "ArrowDown") { const first = items.find((it) => !it.b.hidden); if (first) { e.preventDefault(); first.b.focus(); } }
    });
    p.append(h, el("p", "panel-sub", "Worked out on this computer, without a model, so they work offline and give the same answer every time."), find, none, list);
    o.appendChild(p);
    document.body.appendChild(o);
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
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
