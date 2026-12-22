// 0.8: charts of numbers. "Chart this table" (an answer's More menu, when it has a table) draws the table as a
// bar, line or pie chart in a small window, with Save picture (SVG). An answer can also hold a ```chart block
// (chat.js draws it in place): "type: bar" (or line, pie), "title: …", a header line "Month, Sales, Costs" and
// one "label, number, number" line per item. Drawn by this file as SVG: numbers and escaped text only.
(() => {
  "use strict";
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const COLORS = ["#4f8cff", "#e8590c", "#2f9e44", "#ae3ec9", "#f08c00", "#e64980", "#15aabf", "#868e96"];
  const W = 600, H = 340;

  /** "1,234.5", "$12", "45%", "−3" -> number, or NaN. */
  function num(v) {
    const t = String(v ?? "").trim().replace(/[−–]/g, "-").replace(/^\((.*)\)$/, "-$1").replace(/\*\*/g, "");
    // Only a number (with a sign, currency, thousands marks or %): "A-1", "Q3" and "Room 101" aren't.
    if (!/^[-+]?\s*[$€£¥]?\s*(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?\s*%?$/.test(t) || !/\d/.test(t)) return NaN;
    const bare = t.replace(/[-+$€£¥,\s%]/g, "");
    if (/^0\d/.test(bare)) return NaN; // "007" is a code, not seven
    const n = Number(t.replace(/[$€£¥,\s%]/g, ""));
    return Number.isFinite(n) ? n : NaN;
  }
  const fmt = (v) => {
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(a >= 1e10 ? 0 : 1) + "B";
    if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M";
    if (a >= 1e4) return (v / 1e3).toFixed(0) + "k";
    return String(Number(v.toPrecision(4)));
  };
  const nice = (span) => { const raw = span / 5, p = Math.pow(10, Math.floor(Math.log10(raw || 1))), m = raw / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; };

  /** Table rows (first row the header) -> {labels, series}, or null when it has no numbers to draw. */
  function fromRows(rows) {
    if (!rows || rows.length < 2) return null;
    const head = rows[0], body = rows.slice(1).filter((r) => r.some((c) => String(c).trim()));
    const series = [];
    for (let c = 1; c < head.length; c++) {
      const vals = body.map((r) => num(r[c]));
      if (vals.filter(Number.isFinite).length >= Math.max(1, Math.ceil(body.length / 2))) series.push({ name: String(head[c] || `Column ${c + 1}`), values: vals });
    }
    if (!series.length || !body.length) return null;
    return { labels: body.map((r) => String(r[0] ?? "")), series: series.slice(0, 8), title: "" };
  }

  /** "Jan, 1,200, 3" -> ["Jan", "1,200", "3"]: when the fields are set apart by ", " (with a space), a comma between a
   *  digit and exactly three digits is a thousands mark; in "Jan,120,340" (no spaces) every comma splits. */
  function splitLine(line) {
    if (!/,\s/.test(line)) return line.split(/[,;]/);
    const out = [];
    let cur = "";
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === ";" || (c === "," && !(/\d/.test(line[i - 1] || "") && /^\d{3}(?!\d)/.test(line.slice(i + 1)) && /\d/.test(cur.trim().slice(-1))))) { out.push(cur); cur = ""; continue; }
      cur += c;
    }
    out.push(cur);
    return out;
  }
  /** A ```chart block -> {type, title, labels, series} or null. */
  function read(text) {
    let type = "bar", title = "";
    const rows = [];
    for (const raw of String(text).split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      const m = /^(type|title)\s*:\s*(.*)$/i.exec(line);
      if (m) { if (m[1].toLowerCase() === "type") type = /pie|donut/i.test(m[2]) ? "pie" : /line/i.test(m[2]) ? "line" : "bar"; else title = m[2].slice(0, 120); continue; }
      const cells = line.includes("\t") ? line.split("\t") : line.includes("|") ? line.replace(/^\||\|$/g, "").split("|") : splitLine(line);
      if (/^:?-{2,}/.test(cells[0]?.trim() || "")) continue; // a Markdown table's divider
      rows.push(cells.map((c) => c.trim()));
      if (rows.length > 201) break;
    }
    if (!rows.length) return null;
    // A first row with numbers is data: give it a header. But "Quarter, 2023, 2024" is a header of years: its first
    // cell is a name and the row under it doesn't hold years.
    const yearsHead = rows.length > 1 && !Number.isFinite(num(rows[0][0])) && rows[0].slice(1).every((c) => /^(19|20)\d\d$/.test(String(c).trim()))
      && !rows[1].slice(1).every((c) => /^(19|20)\d\d$/.test(String(c).trim()));
    if (!yearsHead && rows[0].slice(1).some((c) => Number.isFinite(num(c)))) rows.unshift(["", ...rows[0].slice(1).map((_, i) => (rows[0].length > 2 ? `Series ${i + 1}` : "Value"))]);
    const d = fromRows(rows);
    return d ? { ...d, type, title } : null;
  }

  /** The chart as SVG markup. */
  function svg(d, type = d.type || "bar") {
    let labels = d.labels.slice(0, 60);
    const series = d.series.map((s) => ({ ...s, values: s.values.slice(0, labels.length) }));
    let out = `<svg class="nh-chart-svg" viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc((d.title || "Chart") + ": " + series.map((s) => s.name).join(", "))}" font-family="system-ui, sans-serif">`;
    if (d.title) out += `<text x="${W / 2}" y="20" text-anchor="middle" font-size="14" font-weight="600" fill="#5a6a8c" class="c-title">${esc(d.title)}</text>`;
    const top = d.title ? 34 : 14;
    if (type === "pie") {
      const s = series[0];
      let vals = s.values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
      // More slices than colors: the biggest 7 keep their own, the rest become one "Other" slice.
      if (vals.filter((v) => v > 0).length > COLORS.length) {
        const keep = new Set(vals.map((v, i) => [v, i]).sort((x, y) => y[0] - x[0]).slice(0, COLORS.length - 1).map((x) => x[1]));
        const other = vals.reduce((t, v, i) => t + (keep.has(i) ? 0 : v), 0);
        const idx = vals.map((_, i) => i).filter((i) => keep.has(i));
        labels = [...idx.map((i) => labels[i]), "Other"];
        vals = [...idx.map((i) => vals[i]), other];
      }
      const total = vals.reduce((a, b) => a + b, 0);
      if (!total) return out + `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#8a94a6">No positive numbers to show</text></svg>`;
      const cx = 170, cy = top + (H - top) / 2, r = Math.min(140, (H - top) / 2 - 10);
      let a = -Math.PI / 2;
      vals.forEach((v, i) => {
        if (!v) return;
        const b = a + (v / total) * Math.PI * 2;
        const large = b - a > Math.PI ? 1 : 0;
        const p = (t) => `${(cx + r * Math.cos(t)).toFixed(1)} ${(cy + r * Math.sin(t)).toFixed(1)}`;
        out += v === total ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${COLORS[i % COLORS.length]}"/>` : `<path d="M${cx} ${cy}L${p(a)}A${r} ${r} 0 ${large} 1 ${p(b)}Z" fill="${COLORS[i % COLORS.length]}" stroke="#fff" stroke-width="1"/>`;
        a = b;
      });
      labels.slice(0, 12).forEach((l, i) => {
        const y = top + 14 + i * 22;
        out += `<rect x="340" y="${y - 10}" width="12" height="12" rx="2" fill="${COLORS[i % COLORS.length]}"/><text x="358" y="${y}" font-size="12" fill="#5a6a8c" class="c-text">${esc(l.slice(0, 28))} · ${fmt(vals[i])} (${Math.round((vals[i] / total) * 100)}%)</text>`;
      });
      return out + "</svg>";
    }
    const all = series.flatMap((s) => s.values).filter(Number.isFinite);
    let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
    if (hi === lo) hi = lo + 1;
    const step = nice(hi - lo);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const L = 52, R = W - 12, T = top + (series.length > 1 ? 18 : 0), B = H - 42;
    const sy = (v) => B - ((v - lo) / (hi - lo)) * (B - T);
    for (let n = 0; n < 30; n++) {
      const v = +(lo + n * step).toFixed(10); // not lo + step + step…: that drifts to -5.551e-17 at zero
      if (v > hi + step / 2) break;
      const y = sy(v).toFixed(1);
      out += `<line x1="${L}" y1="${y}" x2="${R}" y2="${y}" stroke="#8a94a6" stroke-opacity="${Math.abs(v) < step / 2 ? 0.9 : 0.25}" class="c-grid"/><text x="${L - 6}" y="${(+y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#8a94a6" class="c-tick">${fmt(v)}</text>`;
    }
    const n = labels.length, band = (R - L) / Math.max(1, n);
    const every = Math.ceil(n / 12); // at most about 12 labels under the axis
    labels.forEach((l, i) => {
      if (i % every) return;
      out += `<text x="${(L + band * (i + 0.5)).toFixed(1)}" y="${B + 16}" text-anchor="middle" font-size="11" fill="#8a94a6" class="c-tick">${esc(l.length > 12 ? l.slice(0, 11) + "…" : l)}</text>`;
    });
    if (type === "line") {
      series.forEach((s, k) => {
        let d2 = "", pen = false;
        s.values.forEach((v, i) => {
          if (!Number.isFinite(v)) { pen = false; return; }
          d2 += `${pen ? "L" : "M"}${(L + band * (i + 0.5)).toFixed(1)} ${sy(v).toFixed(1)}`;
          pen = true;
        });
        out += `<path d="${d2}" fill="none" stroke="${COLORS[k % COLORS.length]}" stroke-width="2.2" stroke-linejoin="round"/>`;
        if (n <= 40) s.values.forEach((v, i) => { if (Number.isFinite(v)) out += `<circle cx="${(L + band * (i + 0.5)).toFixed(1)}" cy="${sy(v).toFixed(1)}" r="3" fill="${COLORS[k % COLORS.length]}"><title>${esc(`${labels[i]}: ${v}`)}</title></circle>`; });
      });
    } else {
      const gap = band * 0.2, bw = (band - gap) / series.length;
      series.forEach((s, k) => s.values.forEach((v, i) => {
        if (!Number.isFinite(v)) return;
        const x = L + band * i + gap / 2 + bw * k, y0 = sy(0), y = sy(v);
        out += `<rect x="${x.toFixed(1)}" y="${Math.min(y, y0).toFixed(1)}" width="${Math.max(1, bw - 1).toFixed(1)}" height="${Math.abs(y0 - y).toFixed(1)}" rx="2" fill="${COLORS[k % COLORS.length]}"><title>${esc(`${labels[i]} · ${s.name}: ${v}`)}</title></rect>`;
      }));
    }
    if (series.length > 1) {
      let x = L;
      series.forEach((s, k) => {
        out += `<rect x="${x}" y="${top}" width="12" height="12" rx="2" fill="${COLORS[k % COLORS.length]}"/><text x="${x + 16}" y="${top + 10}" font-size="12" fill="#5a6a8c" class="c-text">${esc(s.name.slice(0, 24))}</text>`;
        x += 30 + Math.min(24, s.name.length) * 7;
      });
    }
    return out + "</svg>";
  }

  /** What chat.js shows for a ```chart block. */
  function block(text) {
    const d = read(text);
    return d ? `<figure class="nh-chart">${svg(d)}</figure>` : null;
  }

  // ---------- "Chart this table": a small window ----------
  let box = null;
  function open(d, name) {
    if (!box) {
      box = document.createElement("div");
      box.className = "overlay chart-overlay";
      box.addEventListener("mousedown", (e) => { if (e.target === box) close(); });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && box && !box.hidden) { e.preventDefault(); close(); } }, true);
      document.body.append(box);
    }
    let type = d.labels.length > 15 ? "line" : "bar"; // long series read best as a line
    const draw = () => {
      box.innerHTML = "";
      const panel = document.createElement("div");
      panel.className = "panel chart-panel";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-modal", "true");
      panel.setAttribute("aria-label", "Chart");
      const head = document.createElement("div");
      head.className = "chart-head";
      for (const [t, label] of [["bar", "Bars"], ["line", "Line"], ["pie", "Pie"]]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn-outline small" + (t === type ? " on" : "");
        b.textContent = label;
        b.setAttribute("aria-pressed", String(t === type));
        b.disabled = t === "pie" && d.series.length > 1;
        if (b.disabled) b.title = "A pie shows one column of numbers";
        b.onclick = () => { type = t; draw(); };
        head.append(b);
      }
      const save = document.createElement("button");
      save.type = "button";
      save.className = "btn-outline small";
      save.textContent = "Save picture";
      save.onclick = () => saveText(typeof fileNameFor === "function" ? fileNameFor(name || "Chart", "svg") : "Chart.svg", svg(d, type)).catch((e) => setToast(String(e?.message || e), 6000));
      const x = document.createElement("button");
      x.type = "button";
      x.className = "icon-btn chart-close";
      x.textContent = "×";
      x.setAttribute("aria-label", "Close");
      x.onclick = close;
      head.append(save, x);
      const fig = document.createElement("div");
      fig.className = "nh-chart";
      fig.innerHTML = svg(d, type);
      panel.append(head, fig);
      box.append(panel);
      panel.querySelector("button.on")?.focus();
    };
    draw();
    box.hidden = false;
  }
  function close() { if (box) box.hidden = true; }

  /** For an answer's More menu: when it has a table with numbers. */
  function answerItems(bubble) {
    const tables = window.NHDocx?.tablesIn(bubble.dataset.raw || "") || [];
    const charts = tables.map((rows) => fromRows(rows)).filter(Boolean);
    if (!charts.length) return [];
    return [{
      name: "Chart this table",
      sub: charts.length > 1 ? `Bars, a line or a pie, from the first of ${charts.length} tables` : "Bars, a line or a pie",
      run: () => open(charts[0], typeof current === "object" && current?.title ? `${current.title} chart` : "Chart"),
    }];
  }

  window.NHChart = { read, svg, block, fromRows, open, answerItems, num };
})();
