"use strict";
// 0.8: Describe a list of numbers (Go anywhere, and Math tools): type or paste data and New Horizon gives the
// mean, median, mode, range, quartiles and IQR (the TI-84 way: the median of each half, leaving out the middle
// value), both standard deviations, outliers by the 1.5 × IQR rule, and a box plot. Worked out on this
// computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const NS = "http://www.w3.org/2000/svg";
  const sv = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  /** A worked-out value (mean, spread) to 7 significant figures; a value from the data (min, median, quartiles)
   *  as typed, with float noise like 0.19999999999999998 cleaned up. */
  const fmt = (v) => (Number.isFinite(v) ? String(Number(v.toPrecision(7))) : "?");
  const dat = (v) => (Number.isFinite(v) ? String(Number(v.toPrecision(12))) : "?");

  /** "3, 5, 5\n8 9.5" -> [3, 5, 5, 8, 9.5]. Commas: with ", " between values, a comma before three digits
   *  (1,200) is a thousands comma; values split by spaces or tabs with one comma each (1,200 3,400) are read the
   *  same way; otherwise every comma separates (100,200,300 is three values). */
  function read(src) {
    const s = String(src || "").replace(/[−–]/g, "-");
    if (/;/.test(s) && /\d,\d/.test(s) && !/,\s/.test(s)) throw new Error("Use a full stop for decimals (3.5, not 3,5).");
    const words = s.trim().split(/\s+/);
    const thousands = /,\s/.test(s) || (words.length > 1 && words.every((w) => (w.match(/,/g) || []).length <= 1));
    let cleaned = s;
    if (thousands) for (let i = 0; i < 6; i++) { const next = cleaned.replace(/(\d),(\d{3})(?!\d)/g, "$1$2"); if (next === cleaned) break; cleaned = next; }
    const toks = cleaned.split(/[\s,;]+/).filter(Boolean);
    const out = [];
    for (const t of toks) {
      if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?%?$/i.test(t)) throw new Error(`New Horizon can't read "${t.slice(0, 20)}" as a number.`);
      const v = Number(t.replace(/%$/, ""));
      if (!Number.isFinite(v) || Math.abs(v) > 1e150) throw new Error(`"${t.slice(0, 20)}" is too big to work with here.`);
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
    // No mode when nothing repeats, or when every value appears equally often (1 1 2 2 3 3).
    const evenly = counts.size > 1 && counts.size * top === n;
    const modes = top > 1 && !evenly ? [...counts].filter(([, c]) => c === top).map(([v]) => v) : [];
    const h = Math.floor(n / 2);
    const q1 = n > 1 ? median(s.slice(0, h)) : s[0], q3 = n > 1 ? median(s.slice(n % 2 ? h + 1 : h)) : s[0];
    const iqr = q3 - q1, lowFence = q1 - 1.5 * iqr, highFence = q3 + 1.5 * iqr;
    const tol = 1e-9 * Math.max(Math.abs(lowFence), Math.abs(highFence), iqr);
    const outliers = s.filter((v) => v < lowFence - tol || v > highFence + tol);
    return {
      n, sorted: s, sum, mean, evenly, median: median(s), modes, modeCount: top, min: s[0], max: s[n - 1], range: s[n - 1] - s[0],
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
    const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "stats-box", role: "img", "aria-label": `Box plot: minimum ${dat(d.min)}, Q1 ${dat(d.q1)}, median ${dat(d.median)}, Q3 ${dat(d.q3)}, maximum ${dat(d.max)}` });
    const wl = inner[0] ?? d.q1, wh = inner[inner.length - 1] ?? d.q3;
    svg.append(sv("line", { x1: X(wl), x2: X(d.q1), y1: mid, y2: mid, class: "stats-line" }));
    svg.append(sv("line", { x1: X(d.q3), x2: X(wh), y1: mid, y2: mid, class: "stats-line" }));
    for (const v of [wl, wh]) svg.append(sv("line", { x1: X(v), x2: X(v), y1: mid - 8, y2: mid + 8, class: "stats-line" }));
    svg.append(sv("rect", { x: X(d.q1), y: mid - 16, width: Math.max(1, X(d.q3) - X(d.q1)), height: 32, class: "stats-rect" }));
    svg.append(sv("line", { x1: X(d.median), x2: X(d.median), y1: mid - 16, y2: mid + 16, class: "stats-med" }));
    for (const v of d.outliers) svg.append(sv("circle", { cx: X(v), cy: mid, r: 3.5, class: "stats-dot" }));
    // Axis labels at the five numbers: min and max first, then the median and quartiles where they fit
    // without touching (a label is about 6.2 px a character at 11 px).
    const placed = [];
    for (const v of [d.min, d.max, d.median, d.q1, d.q3]) {
      const s = dat(v), w = s.length * 6.2 + 6, x = X(v);
      let x0 = x - w / 2, anchor = "middle";
      if (x0 < 0) { x0 = Math.max(0, x - 4); anchor = "start"; }
      else if (x0 + w > W) { x0 = Math.min(W, x + 4) - w; anchor = "end"; }
      if (placed.some(([a, b]) => x0 < b && x0 + w > a)) continue;
      placed.push([x0, x0 + w]);
      const tx = anchor === "start" ? x0 : anchor === "end" ? x0 + w : x;
      const t = sv("text", { x: tx, y: H - 10, "text-anchor": anchor, class: "stats-tick" }); t.textContent = s; svg.append(t);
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
        ["Count", `${d.n} value${d.n === 1 ? "" : "s"}, adding to ${dat(d.sum)}`],
        ["Mean", fmt(d.mean)],
        ["Median", dat(d.median)],
        ["Mode", d.modes.length ? (d.modes.length > 5 ? `${d.modes.length} values tie` : d.modes.map(dat).join(", ")) + ` (${d.modeCount} times each)` : d.evenly ? "none: every value appears equally often" : "none: no value repeats"],
        ["Five numbers", `min ${dat(d.min)}, Q1 ${dat(d.q1)}, median ${dat(d.median)}, Q3 ${dat(d.q3)}, max ${dat(d.max)}`],
        ["Range", dat(d.range)],
        ["IQR", `${dat(d.iqr)} (Q3 − Q1)`],
        ["Standard deviation", d.n > 1 ? `s = ${fmt(d.sdSample)} for a sample, σ = ${fmt(d.sdPop)} for a whole population` : "needs at least two values"],
        ["Outliers", d.outliers.length ? `${d.outliers.map(dat).join(", ")} (outside ${dat(d.lowFence)} to ${dat(d.highFence)}, 1.5 × IQR past the quartiles)` : `none (all between ${dat(d.lowFence)} and ${dat(d.highFence)})`],
      ];
      const tbl = el("table", "stats-table");
      for (const [k, v] of rows) { const tr = el("tr"); tr.append(el("th", null, k), el("td", null, v)); tbl.append(tr); }
      out.append(tbl);
      if (d.n >= 2) out.append(boxPlot(d));
      if (d.n <= 60) out.append(el("p", "msg-line", `In order: ${d.sorted.map(dat).join(", ")}`));
      out.append(el("p", "panel-sub", "Quartiles here are the medians of each half, leaving out the middle value when the count is odd (as a TI-84 does). Some books and spreadsheets use other rules and get slightly different numbers."));
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask what it shows"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          const data = d.n <= 200 ? d.sorted.map(dat).join(", ") : `${d.n} values`;
          const sd = d.n > 1 ? `, sample standard deviation ${fmt(d.sdSample)}` : "";
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Help me understand this data: ${data}.\n(My computer got mean ${fmt(d.mean)}, median ${dat(d.median)}, Q1 ${dat(d.q1)}, Q3 ${dat(d.q3)}${sd}, outliers: ${d.outliers.length ? d.outliers.map(dat).join(", ") : "none"}.) What do the centre and spread tell me, and is it skewed?`;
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
