// Your week: what the person studied in the last 7 days, all counted on this computer. Focus minutes come
// from focus.js's log ("nh-focus-log"); flashcards reviewed (review.js) and practice problems (mathdrill.js)
// are counted here, in localStorage "nh-week", by day. Opened from Go anywhere ("Your week").
(() => {
  const KEY = "nh-week", FOCUS = "nh-focus-log";
  const day = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const read = (k) => { try { const v = JSON.parse(localStorage.getItem(k) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
  /** The counts, or null when what's kept can't be read (then nothing is written over it). */
  const readOwn = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { return null; } };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  /** Count something done today: "cards" (a flashcard graded), "drill" (a problem's first try; right or not). */
  function log(kind, right) {
    try {
      const all = readOwn();
      if (!all) return;
      const k = day();
      const d = all[k] && typeof all[k] === "object" ? all[k] : {};
      if (kind === "cards") d.cards = (Number(d.cards) || 0) + 1;
      else if (kind === "drill") { d.drill = (Number(d.drill) || 0) + 1; if (right) d.right = (Number(d.right) || 0) + 1; }
      else return;
      all[k] = d;
      for (const old of Object.keys(all).sort().slice(0, -60)) delete all[old]; // the last 60 days
      localStorage.setItem(KEY, JSON.stringify(all));
    } catch { /* storage full: not counted */ }
  }

  /** The last 7 days, oldest first: { key, date, focus, cards, drill, right }. */
  function days(now = new Date()) {
    const all = read(KEY), focus = read(FOCUS);
    const out = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const k = day(d), w = all[k] || {};
      out.push({ key: k, date: d, focus: Number(focus[k]) || 0, cards: Number(w.cards) || 0, drill: Number(w.drill) || 0, right: Number(w.right) || 0 });
    }
    return out;
  }

  const mins = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);
  const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

  /** Days in a row, up to today, with any studying (today may still be empty: then from yesterday). */
  function streak(now = new Date()) {
    const all = read(KEY), focus = read(FOCUS);
    const any = (k) => (Number(focus[k]) || 0) > 0 || (Number(all[k]?.cards) || 0) > 0 || (Number(all[k]?.drill) || 0) > 0;
    let n = 0;
    for (let i = 0; i < 60; i++) {
      const k = day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
      if (any(k)) n++;
      else if (i > 0) break;
    }
    return n;
  }

  /** One sentence for the week: "2 h 15 min of focus, 48 flashcards and 20 practice problems (16 right)." */
  function summary(list = days()) {
    const t = list.reduce((a, d) => ({ focus: a.focus + d.focus, cards: a.cards + d.cards, drill: a.drill + d.drill, right: a.right + d.right }), { focus: 0, cards: 0, drill: 0, right: 0 });
    const parts = [];
    if (t.focus) parts.push(`${mins(t.focus)} of focus`);
    if (t.cards) parts.push(plural(t.cards, "flashcard") + " reviewed");
    if (t.drill) parts.push(`${plural(t.drill, "practice problem")} (${t.right} right)`);
    if (!parts.length) return { text: "Nothing counted yet this week.", t };
    const text = parts.length === 1 ? parts[0] : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
    return { text: text[0].toUpperCase() + text.slice(1) + ".", t };
  }

  function open() {
    if (document.querySelector(".week-panel")) return;
    const back = document.activeElement;
    const list = days();
    const o = el("div", "overlay");
    const p = el("div", "panel week-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "week-title");
    const h = el("div", "panel-head");
    const title = el("h2", null, "Your week"); title.id = "week-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(title, x);
    const s = summary(list);
    const st = streak();
    const lead = el("p", "week-lead", s.text + (st >= 2 ? ` You've studied ${st} days in a row.` : ""));

    // Bars: each day's focus minutes, with cards and problems under it.
    const most = Math.max(30, ...list.map((d) => d.focus));
    const chart = el("div", "week-chart");
    chart.setAttribute("role", "list");
    for (const d of list) {
      const col = el("div", "week-day");
      col.setAttribute("role", "listitem");
      const name = d.date.toLocaleDateString(undefined, { weekday: "short" });
      const bits = [d.focus ? `${mins(d.focus)} of focus` : "", d.cards ? plural(d.cards, "card") : "", d.drill ? `${plural(d.drill, "problem")}, ${d.right} right` : ""].filter(Boolean);
      col.setAttribute("aria-label", `${d.date.toLocaleDateString(undefined, { weekday: "long" })}: ${bits.join(", ") || "nothing counted"}`);
      const bar = el("div", "week-bar");
      const fill = el("div", "week-fill");
      fill.style.height = `${Math.round((d.focus / most) * 100)}%`;
      bar.append(fill);
      const lab = el("div", "week-lab", name);
      if (d.key === day()) col.classList.add("today");
      const extra = el("div", "week-extra", [d.cards ? `${d.cards} c` : "", d.drill ? `${d.right}/${d.drill} p` : ""].filter(Boolean).join(" · "));
      col.append(bar, lab, extra);
      col.title = bits.join(", ") || "Nothing counted";
      chart.append(col);
    }
    const key = el("p", "panel-sub", "Bars: focus minutes. c: flashcards reviewed. p: practice problems right of those tried.");

    const due = window.NHReview?.dueCount?.() || 0;
    const row = el("div", "btn-row");
    const add = (text, fn, primary) => { const b = el("button", primary ? "btn-primary small" : "btn-outline small", text); b.type = "button"; b.onclick = () => { closeIt(); fn(); }; row.append(b); };
    if (due && window.NHReview?.open) add(`Review ${plural(due, "card")} due now`, () => NHReview.open(), true);
    const running = window.NHFocus?.now;
    if (window.NHFocus && !(running && running.kind === "focus" && running.end > Date.now())) add("Start a focus session", () => NHFocus.start(25));
    if (window.NHDrill) add("Math practice", () => NHDrill.open());

    p.append(h, lead, chart, key, row, el("p", "panel-sub", "Counted on this computer only."));
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); }); // a drag that ends outside doesn't close it
    (row.querySelector("button") || x).focus();
  }

  window.NHWeek = { log, days, summary, streak, open };
})();
