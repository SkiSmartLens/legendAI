"use strict";
// 0.8: Growth and decay (Go anywhere, and Math tools): compound interest A = P(1 + r/n)^(nt), continuous growth
// A = Pe^(rt), and half-life or doubling time A = P(1/2)^(t/h) or P·2^(t/d). Fill in all but one of the boxes and
// New Horizon works out the missing one (the time, the rate, the start or the end), with the formula and the
// steps, and a table over time. Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const n6 = (x) => (Number.isFinite(x) ? String(Number(x.toPrecision(6))) : "?");
  const money = (x) => (Number.isFinite(x) ? x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "?");

  const MODELS = {
    compound: { name: "Compound interest", formula: "A = P(1 + r/n)^(nt)", fields: [["P", "Start amount P"], ["r", "Yearly rate r (5% or 0.05)"], ["n", "Times a year n (12 for monthly)"], ["t", "Years t"], ["A", "End amount A"]] },
    continuous: { name: "Continuous growth", formula: "A = Pe^(rt)", fields: [["P", "Start amount P"], ["r", "Rate r (5% or 0.05; negative for decay)"], ["t", "Time t"], ["A", "End amount A"]] },
    half: { name: "Half-life", formula: "A = P(1/2)^(t/h)", fields: [["P", "Start amount P"], ["h", "Half-life h"], ["t", "Time t"], ["A", "End amount A"]] },
    double: { name: "Doubling time", formula: "A = P·2^(t/d)", fields: [["P", "Start amount P"], ["d", "Doubling time d"], ["t", "Time t"], ["A", "End amount A"]] },
  };
  /** A box's value: "5%" is 0.05 for a rate; "1,000" is 1000; empty is null. */
  function val(src, key) {
    let s = String(src ?? "").trim().replace(/[−–]/g, "-").replace(/[$€£\s]/g, "");
    // Thousands commas only in a proper 1,234,567 shape; any other comma (0,050) is refused below.
    if (/^[+-]?\d{1,3}(,\d{3})+(\.\d*)?%?$/.test(s)) s = s.replace(/,/g, "");
    if (!s) return null;
    const pct = /%$/.test(s), v = Number(s.replace(/%$/, ""));
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?%?$/i.test(s) || !Number.isFinite(v)) throw new Error(`${key} = "${String(src).trim().slice(0, 20)}" isn't a number (write decimals with a point, like 0.05).`);
    if (pct && key !== "r") throw new Error(`${key} is a number, not a percentage: leave out the % sign.`);
    if (key === "r" && !pct && Math.abs(v) >= 1) throw new Error(`A rate of ${v} is ${v * 100}%: for ${v}% type ${v}% (or ${v / 100}).`);
    return pct ? v / 100 : v;
  }

  /** Solve for the one missing value: { key, value, steps: [text], f: (t) => A }. */
  const sr = (r) => (r < 0 ? `(${n6(r)})` : n6(r));
  function solve(model, v) {
    const M = MODELS[model];
    if (!M) throw new Error("Pick a kind of growth.");
    const keys = M.fields.map(([k]) => k);
    const missing = keys.filter((k) => v[k] == null);
    if (missing.length !== 1) throw new Error(missing.length ? `Leave exactly one box empty (now ${missing.length} are: ${missing.join(", ")}).` : "Leave one box empty: the one to work out.");
    const want = missing[0];
    for (const k of ["P", "A", "n", "h", "d"]) if (v[k] != null && !(v[k] > 0)) throw new Error(`${k} has to be more than 0.`);
    if (v.n != null && !Number.isInteger(v.n)) throw new Error("n is how many times a year interest is added: a whole number like 1, 4, 12 or 365.");
    if (v.t != null && v.t < 0) throw new Error("The time can't be negative.");
    const steps = [];
    let value;
    // The growth factor over time t, for each model, and solving it.
    if (model === "compound") {
      const { P, r, n, t, A } = v;
      if (r != null && !(1 + r / (n ?? 1) > 0)) throw new Error("With that rate the amount would go below 0.");
      if (want === "A") { value = P * (1 + r / n) ** (n * t); steps.push(`A = ${n6(P)}(1 + ${sr(r)}/${n})^(${n}·${n6(t)})`); }
      else if (want === "P") { value = A / (1 + r / n) ** (n * t); steps.push(`P = A / (1 + r/n)^(nt) = ${n6(A)} / (1 + ${sr(r)}/${n})^(${n}·${n6(t)})`); }
      else if (want === "t") {
        if (r === 0) throw new Error("With a rate of 0 the amount never changes.");
        value = Math.log(A / P) / (n * Math.log(1 + r / n));
        steps.push(`A/P = (1 + r/n)^(nt), so t = ln(A/P) / (n·ln(1 + r/n)) = ln(${n6(A / P)}) / (${n}·ln(${n6(1 + r / n)}))`);
      } else if (want === "r") {
        if (t === 0) throw new Error("With no time the rate can't be worked out.");
        value = n * ((A / P) ** (1 / (n * t)) - 1);
        steps.push(`r = n((A/P)^(1/(nt)) − 1) = ${n}((${n6(A / P)})^(1/${n6(n * t)}) − 1)`);
      } else if (want === "n") throw new Error("Give n (how many times a year interest is added); it's rarely the unknown.");
    } else if (model === "continuous") {
      const { P, r, t, A } = v;
      if (want === "A") { value = P * Math.exp(r * t); steps.push(`A = ${n6(P)}·e^(${n6(r)}·${n6(t)})`); }
      else if (want === "P") { value = A / Math.exp(r * t); steps.push(`P = A / e^(rt) = ${n6(A)} / e^(${n6(r * t)})`); }
      else if (want === "t") { if (r === 0) throw new Error("With a rate of 0 the amount never changes."); value = Math.log(A / P) / r; steps.push(`t = ln(A/P) / r = ln(${n6(A / P)}) / ${r < 0 ? `(${n6(r)})` : n6(r)}`); }
      else { if (t === 0) throw new Error("With no time the rate can't be worked out."); value = Math.log(A / P) / t; steps.push(`r = ln(A/P) / t = ln(${n6(A / P)}) / ${n6(t)}`); }
    } else {
      const base = model === "half" ? 0.5 : 2, k = model === "half" ? "h" : "d", { P, t, A } = v, T = v[k];
      if (want === "A") { value = P * base ** (t / T); steps.push(`A = ${n6(P)}·${model === "half" ? "(1/2)" : "2"}^(${n6(t)}/${n6(T)})`); }
      else if (want === "P") { value = A / base ** (t / T); steps.push(`P = A / ${model === "half" ? "(1/2)" : "2"}^(t/${k}) = ${n6(A)} / ${n6(base ** (t / T))}`); }
      else if (want === "t") { value = (T * Math.log(A / P)) / Math.log(base); steps.push(`t = ${k}·ln(A/P) / ln(${model === "half" ? "1/2" : "2"}) = ${n6(T)}·ln(${n6(A / P)}) / ln(${model === "half" ? "1/2" : "2"})`); }
      else { if (t === 0) throw new Error("With no time it can't be worked out."); value = (t * Math.log(base)) / Math.log(A / P); if (!(value > 0)) throw new Error(model === "half" ? "For a half-life the end amount has to be smaller than the start." : "For a doubling time the end amount has to be bigger than the start."); steps.push(`${k} = t·ln(${model === "half" ? "1/2" : "2"}) / ln(A/P) = ${n6(t)}·ln(${model === "half" ? "1/2" : "2"}) / ln(${n6(A / P)})`); }
    }
    if (!Number.isFinite(value)) throw new Error(want === "t" ? "It never gets there: check that A and P go the way the rate does (growth to a bigger A, decay to a smaller one)." : "Those numbers don't give an answer.");
    if (want === "t" && value < 0) throw new Error("It would take negative time: with this rate the amount moves away from A, not toward it.");
    const all = { ...v, [want]: value };
    const f = (t) => {
      if (model === "compound") return all.P * (1 + all.r / all.n) ** (all.n * t);
      if (model === "continuous") return all.P * Math.exp(all.r * t);
      if (model === "half") return all.P * 0.5 ** (t / all.h);
      return all.P * 2 ** (t / all.d);
    };
    return { key: want, value, steps, all, f };
  }

  function open(initialModel) {
    if (document.querySelector(".grow-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel grow-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "grow-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Growth and decay"); ti.id = "grow-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("nh-growth") || "{}"); } catch { saved = {}; }
    if (!saved || typeof saved !== "object") saved = {};
    const pick = el("select", "text-in grow-pick");
    pick.setAttribute("aria-label", "Kind of growth");
    for (const [k, m] of Object.entries(MODELS)) { const op = el("option", null, `${m.name}: ${m.formula}`); op.value = k; pick.append(op); }
    pick.value = MODELS[initialModel] ? initialModel : MODELS[saved.model] ? saved.model : "compound";
    saved.model = pick.value;
    const grid = el("div", "grow-grid");
    const boxes = {};
    const layout = () => {
      grid.replaceChildren(); out.replaceChildren(); foot.replaceChildren();
      for (const key of Object.keys(boxes)) delete boxes[key];
      for (const [k, label] of MODELS[pick.value].fields) {
        const lab = el("label", "grow-field"); lab.append(el("span", null, label));
        const inp = el("input", "text-in"); inp.type = "text"; inp.inputMode = "decimal"; inp.autocomplete = "off";
        inp.value = typeof saved[pick.value]?.[k] === "string" ? saved[pick.value][k] : "";
        lab.append(inp); grid.append(lab); boxes[k] = inp;
      }
    };
    const go = el("button", "btn-primary small", "Work it out"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "grow-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Fill in every box but one, the one to work out. On this computer."), pick, grid, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const keep = () => { saved.model = pick.value; saved[pick.value] = Object.fromEntries(Object.entries(boxes).map(([k, b]) => [k, b.value.slice(0, 30)])); try { localStorage.setItem("nh-growth", JSON.stringify(saved)); } catch { /* full */ } };
    pick.onchange = () => { const was = saved.model; if (was && boxes && Object.keys(boxes).length) { saved[was] = Object.fromEntries(Object.entries(boxes).map(([k, b]) => [k, b.value.slice(0, 30)])); } saved.model = pick.value; try { localStorage.setItem("nh-growth", JSON.stringify(saved)); } catch { /* full */ } layout(); };
    layout();
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    grid.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });

    go.onclick = () => {
      keep();
      out.replaceChildren(); foot.replaceChildren();
      let r;
      try {
        const v = Object.fromEntries(Object.entries(boxes).map(([k, b]) => [k, val(b.value, k)]));
        r = solve(pick.value, v);
      } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't work it out: ${e?.message || e}`)); return; }
      const label = MODELS[pick.value].fields.find(([k]) => k === r.key)[1].replace(/ \(.*\)$/, "");
      const big = (x) => (Math.abs(x) >= 1e6 && Math.abs(x) < 1e15 ? String(Number(x.toFixed(2))) : n6(x));
      const shown = r.key === "r" ? `${n6(r.value * 100)}% (${n6(r.value)})` : r.key === "P" || r.key === "A" ? (pick.value === "compound" ? money(r.value) : big(r.value)) : n6(r.value);
      const given = Object.entries(boxes).filter(([k]) => k !== r.key).map(([k, b]) => `${k} = ${b.value.trim()}`).join(", ");
      const ans = el("p", "grow-answer"); ans.append(el("strong", null, `${label}: `), document.createTextNode(shown)); out.append(ans);
      for (const s of r.steps) out.append(el("p", "msg-line", s));
      // A table over time, up to twice t.
      const T = r.all.t > 0 ? r.all.t : 1;
      const tbl = el("table", "grow-table");
      const hd = el("tr"); hd.append(el("th", null, "Time"), el("th", null, "Amount")); tbl.append(hd);
      for (let i = 0; i <= 8; i++) { const t = (T * 2 * i) / 8; const tr = el("tr"); tr.append(el("td", null, n6(t)), el("td", null, n6(r.f(t)))); tbl.append(tr); }
      out.append(tbl);
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to solve it by hand"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to find ${r.key} in ${MODELS[pick.value].formula} (${MODELS[pick.value].name.toLowerCase()}) with ${given}, using logarithms where needed.\n(My computer got ${r.key} = ${shown}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    pick.focus();
    return { pick, boxes: () => boxes, go, out, close: closeIt, layout };
  }

  window.NHGrowth = { solve, val, open };
})();
