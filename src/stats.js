"use strict";
// 0.8: Describe a list of numbers (Go anywhere, and Math tools): type or paste data and New Horizon gives the
// mean, median, mode, range, quartiles and IQR (the TI-84 way: the median of each half, leaving out the middle
// value), both standard deviations, outliers by the 1.5 × IQR rule, and a box plot. Worked out on this
// computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const NS = "http://www.w3.org/2000/svg";
  const sv = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  /** Up to 4 decimals and 6 significant figures, with no e-notation for everyday sizes. */
  const fmt = (v) => {
    if (!Number.isFinite(v)) return "?";
    if (Math.abs(v) < 1e-12) return "0";
    const t = Number(v.toPrecision(6));
    if (Math.abs(t) >= 1e12 || Math.abs(t) < 1e-6) return t.toExponential(4);
    return String(Number(t.toFixed(4)));
  };

  /** "3, 5, 5\n8 9.5" -> [3, 5, 5, 8, 9.5]. A thousands comma (1,200) only counts when there are spaces after
   *  the other commas, so "1,200, 3,400" reads as two numbers; "1,2,3" is three. */
  function read(src) {
    const s = String(src || "").replace(/[−–]/g, "-");
    const spaced = /,\s/.test(s) || /\n/.test(s);
    let cleaned = s;
    if (spaced) for (let i = 0; i < 6; i++) { const next = cleaned.replace(/(\d),(\d{3})(?!\d)/g, "$1$2"); if (next === cleaned) break; cleaned = next; }
    const toks = cleaned.split(/[\s,;]+/).filter(Boolean);
    const out = [];
    for (const t of toks) {
      const v = Number(t.replace(/%$/, ""));
      if (!Number.isFinite(v) || !/\d/.test(t)) throw new Error(`New Horizon can't read "${t.slice(0, 20)}" as a number.`);
      out.push(v);
    }
    if (!out.length) throw new Error("Type or paste some numbers, like 4, 8, 15, 16, 23, 42.");
    if (out.length > 10000) throw new Error("10,000 numbers at most.");
    return out;
  }

  const median = (s) => { const n = s.length, h = Math.floor(n / 2); return n % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

  /** Everything about the list: { n, sorted, mean, median, modes, min, max, range, q1, q3, iqr, sdPop, sdSample,
   *  sum, lowFence, highFence, outliers }. */
  function describe(list) {
    const xs = Array.isArray(list) ? list.slice() : read(list);
    const s = xs.sort((a, b) => a - b), n = s.length;
    const sum = s.reduce((t, v) => t + v, 0), mean = sum / n;
    // Two passes for the spread, so big values close together don't lose their digits.
    const ss = s.reduce((t, v) => t + (v - mean) ** 2, 0);
    const counts = new Map();
    for (const v of s) counts.set(v, (counts.get(v) || 0) + 1);
    const top = Math.max(...counts.values());
    const modes = top > 1 ? [...counts].filter(([, c]) => c === top).map(([v]) => v) : [];
    const h = Math.floor(n / 2);
    const q1 = n > 1 ? median(s.slice(0, h)) : s[0], q3 = n > 1 ? median(s.slice(n % 2 ? h + 1 : h)) : s[0];
    const iqr = q3 - q1, lowFence = q1 - 1.5 * iqr, highFence = q3 + 1.5 * iqr;
    const tol = 1e-9 * Math.max(1, Math.abs(lowFence), Math.abs(highFence));
    const outliers = s.filter((v) => v < lowFence - tol || v > highFence + tol);
    return {
      n, sorted: s, sum, mean, median: median(s), modes, modeCount: top, min: s[0], max: s[n - 1], range: s[n - 1] - s[0],
      q1, q3, iqr, lowFence, highFence, outliers,
      sdPop: Math.sqrt(ss / n), sdSample: n > 1 ? Math.sqrt(ss / (n - 1)) : NaN,
    };
  }

  /** A box plot: whiskers to the smallest and largest values that aren't outliers, outliers as dots. */
  function boxPlot(d) {
    const W = 320, H = 92, L = 16, R = 16, mid = 38;
    const inner = d.sorted.filter((v) => !d.outliers.includes(v));
    const lo = d.min, hi = d.max, span = hi - lo || Math.abs(hi) || 1;
    const X = (v) => L + ((v - lo + (hi === lo ? span / 2 : 0)) / span) * (W - L - R);
    const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "stats-box", role: "img", "aria-label": `Box plot: minimum ${fmt(d.min)}, Q1 ${fmt(d.q1)}, median ${fmt(d.median)}, Q3 ${fmt(d.q3)}, maximum ${fmt(d.max)}` });
    const wl = inner[0] ?? d.q1, wh = inner[inner.length - 1] ?? d.q3;
    svg.append(sv("line", { x1: X(wl), x2: X(d.q1), y1: mid, y2: mid, class: "stats-line" }));
    svg.append(sv("line", { x1: X(d.q3), x2: X(wh), y1: mid, y2: mid, class: "stats-line" }));
    for (const v of [wl, wh]) svg.append(sv("line", { x1: X(v), x2: X(v), y1: mid - 8, y2: mid + 8, class: "stats-line" }));
    svg.append(sv("rect", { x: X(d.q1), y: mid - 16, width: Math.max(1, X(d.q3) - X(d.q1)), height: 32, class: "stats-rect" }));
    svg.append(sv("line", { x1: X(d.median), x2: X(d.median), y1: mid - 16, y2: mid + 16, class: "stats-med" }));
    for (const v of d.outliers) svg.append(sv("circle", { cx: X(v), cy: mid, r: 3.5, class: "stats-out" }));
    // Axis labels at the five numbers, spread so they don't sit on each other.
    let last = -Infinity;
    for (const v of [d.min, d.q1, d.median, d.q3, d.max]) {
      const x = X(v);
      if (x - last < 34) continue;
      last = x;
      const t = sv("text", { x, y: H - 10, "text-anchor": "middle", class: "stats-tick" }); t.textContent = fmt(v); svg.append(t);
    }
    return svg;
  }

  function open(initial = "") {
    if (document.querySelector(".stats-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel stats-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "stats-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Describe data"); t.id = "stats-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    const box = el("textarea", "text-in stats-text");
    box.rows = 3; box.placeholder = "Numbers separated by commas, spaces or new lines, like\n4, 8, 15, 16, 23, 42";
    box.setAttribute("aria-label", "Data");
    try { box.value = initial || localStorage.getItem("nh-stats") || ""; } catch { box.value = initial || ""; }
    const go = el("button", "btn-primary small", "Describe"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "stats-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Centre, spread, quartiles and outliers, worked out on this computer."), box, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    box.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go.click(); } });

    go.onclick = () => {
      try { localStorage.setItem("nh-stats", box.value.slice(0, 20000)); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let d;
      try { d = describe(box.value); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't read it: ${e?.message || e}`)); return; }
      const rows = [
        ["Count", `${d.n} value${d.n === 1 ? "" : "s"}, adding to ${fmt(d.sum)}`],
        ["Mean", fmt(d.mean)],
        ["Median", fmt(d.median)],
        ["Mode", d.modes.length ? (d.modes.length > 5 ? `${d.modes.length} values tie` : d.modes.map(fmt).join(", ")) + ` (${d.modeCount} times each)` : "none: no value repeats"],
        ["Five numbers", `min ${fmt(d.min)}, Q1 ${fmt(d.q1)}, median ${fmt(d.median)}, Q3 ${fmt(d.q3)}, max ${fmt(d.max)}`],
        ["Range", fmt(d.range)],
        ["IQR", `${fmt(d.iqr)} (Q3 − Q1)`],
        ["Standard deviation", d.n > 1 ? `s = ${fmt(d.sdSample)} for a sample, σ = ${fmt(d.sdPop)} for a whole population` : "needs at least two values"],
        ["Outliers", d.outliers.length ? `${d.outliers.map(fmt).join(", ")} (outside ${fmt(d.lowFence)} to ${fmt(d.highFence)}, 1.5 × IQR past the quartiles)` : `none (all between ${fmt(d.lowFence)} and ${fmt(d.highFence)})`],
      ];
      const tbl = el("table", "stats-table");
      for (const [k, v] of rows) { const tr = el("tr"); tr.append(el("th", null, k), el("td", null, v)); tbl.append(tr); }
      out.append(tbl);
      if (d.n >= 2) out.append(boxPlot(d));
      if (d.n <= 60) out.append(el("p", "msg-line", `In order: ${d.sorted.map(fmt).join(", ")}`));
      out.append(el("p", "panel-sub", "Quartiles here are the medians of each half, leaving out the middle value when the count is odd (as a TI-84 does). Some books and spreadsheets use other rules and get slightly different numbers."));
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask what it shows"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          const data = d.n <= 200 ? d.sorted.map(fmt).join(", ") : `${d.n} values`;
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Help me understand this data: ${data}.\n(My computer got mean ${fmt(d.mean)}, median ${fmt(d.median)}, Q1 ${fmt(d.q1)}, Q3 ${fmt(d.q3)}, sample standard deviation ${fmt(d.sdSample)}, outliers: ${d.outliers.length ? d.outliers.map(fmt).join(", ") : "none"}.) What do the centre and spread tell me, and is it skewed?`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    box.focus();
    if (box.value.trim()) go.click();
    return { box, go, out, close: closeIt };
  }

  window.NHStats = { read, describe, open };
})();
