// Systems of linear equations (Go anywhere, and Math tools): two to four equations like 2x + 3y = 7, one per
// line, solved exactly with fractions by elimination: one solution, none (the lines are parallel), or
// infinitely many (written with a free variable). Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  // Exact fractions with BigInt: { n, d }, d > 0.
  const bgcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
  const Q = (n, d = 1n) => { if (d === 0n) throw new Error("Dividing by zero."); if (d < 0n) { n = -n; d = -d; } const g = bgcd(n, d) || 1n; return { n: n / g, d: d / g }; };
  const add = (a, b) => Q(a.n * b.d + b.n * a.d, a.d * b.d);
  const sub = (a, b) => Q(a.n * b.d - b.n * a.d, a.d * b.d);
  const mul = (a, b) => Q(a.n * b.n, a.d * b.d);
  const div = (a, b) => Q(a.n * b.d, a.d * b.n);
  const zero = (a) => a.n === 0n;
  const str = (a) => (a.d === 1n ? String(a.n) : `${a.n}/${a.d}`);
  const fromText = (t) => { const m = /^(\d*)\.(\d+)$/.exec(t); if (!m) return Q(BigInt(t)); const d = 10n ** BigInt(m[2].length); return Q(BigInt(m[1] || "0") * d + BigInt(m[2]), d); };

  /** "2x + 3y - z = 7" -> { coef: {x: 2, y: 3, z: -1}, rhs } (both sides may have terms). */
  function readEquation(line) {
    const s = line.toLowerCase().replace(/[−–]/g, "-").replace(/\s+/g, "").replace(/·|\*/g, "");
    const parts = s.split("=");
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error(`"${line.trim()}" needs one = sign, like 2x + 3y = 7.`);
    const coef = {}, rhs = { v: Q(0n) };
    const side = (text, sign) => {
      const re = /([+-]?)(\d*\.?\d*)(?:\/(\d+))?([a-z]?)/gy;
      let at = 0;
      while (at < text.length) {
        re.lastIndex = at;
        const m = re.exec(text);
        if (!m || m[0] === "" || (m[0] === "+" || m[0] === "-")) throw new Error(`New Horizon can't read "${text.slice(at, at + 8)}" in "${line.trim()}".`);
        at = re.lastIndex;
        const [, sg, num, den, v] = m;
        if (!num && !v) throw new Error(`New Horizon can't read "${line.trim()}".`);
        let c = num ? fromText(num) : Q(1n);
        if (den) c = div(c, Q(BigInt(den)));
        if (sg === "-") c = Q(-c.n, c.d);
        if (sign < 0) c = Q(-c.n, c.d);
        if (v) coef[v] = add(coef[v] || Q(0n), c);
        else rhs.v = sub(rhs.v, c); // a number on the left goes to the right
      }
    };
    side(parts[0], 1);
    side(parts[1], -1);
    return { coef, rhs: rhs.v };
  }

  /** Solve: { vars, kind: "one" | "none" | "many", values?: {x: "3"}, general?: ["x = 2 - t", ...] } */
  function solve(src) {
    const lines = String(src || "").split(/\n|;/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) throw new Error("Write at least two equations, one per line.");
    if (lines.length > 4) throw new Error("Four equations at most.");
    const eqs = lines.map(readEquation);
    const vars = [...new Set(eqs.flatMap((e) => Object.keys(e.coef)))].sort((a, b) => (a === "x" ? -1 : b === "x" ? 1 : a.localeCompare(b)));
    if (!vars.length) throw new Error("There are no letters to solve for.");
    if (vars.length > 4) throw new Error("Four letters at most.");
    // Row reduction to reduced row echelon form.
    const M = eqs.map((e) => [...vars.map((v) => e.coef[v] || Q(0n)), e.rhs]);
    const rows = M.length, cols = vars.length;
    const pivots = [];
    let r = 0;
    for (let c = 0; c < cols && r < rows; c++) {
      let p = r;
      while (p < rows && zero(M[p][c])) p++;
      if (p === rows) continue;
      [M[r], M[p]] = [M[p], M[r]];
      const lead = M[r][c];
      M[r] = M[r].map((x) => div(x, lead));
      for (let k = 0; k < rows; k++) if (k !== r && !zero(M[k][c])) { const f = M[k][c]; M[k] = M[k].map((x, j) => sub(x, mul(f, M[r][j]))); }
      pivots.push(c);
      r++;
    }
    // A row 0 = nonzero: no solution.
    if (M.some((row) => row.slice(0, cols).every(zero) && !zero(row[cols]))) return { vars, kind: "none" };
    if (pivots.length === cols) {
      const values = {};
      pivots.forEach((c, i) => { values[vars[c]] = str(M[i][cols]); });
      return { vars, kind: "one", values };
    }
    // Infinitely many: the free letters stay, the others are written with them.
    const free = vars.filter((_, c) => !pivots.includes(c));
    const general = pivots.map((c, i) => {
      let t = str(M[i][cols]);
      for (const fc of vars.map((_, j) => j).filter((j) => !pivots.includes(j))) {
        const k = M[i][fc];
        if (zero(k)) continue;
        const neg = Q(-k.n, k.d), abs = Q(neg.n < 0n ? -neg.n : neg.n, neg.d);
        const ks = abs.n === 1n && abs.d === 1n ? "" : str(abs);
        t = t === "0" ? `${neg.n < 0n ? "-" : ""}${ks}${vars[fc]}` : `${t} ${neg.n < 0n ? "-" : "+"} ${ks}${vars[fc]}`;
      }
      return `${vars[c]} = ${t}`;
    });
    return { vars, kind: "many", free, general };
  }

  function open(initial = "") {
    if (document.querySelector(".sys-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel sys-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "sys-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Systems of equations"); t.id = "sys-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    const box = el("textarea", "text-in sys-text");
    box.rows = 4; box.placeholder = "One equation per line, like\n2x + 3y = 7\nx - y = 1";
    box.setAttribute("aria-label", "Equations");
    try { box.value = initial || localStorage.getItem("nh-sys") || ""; } catch { box.value = initial || ""; }
    const go = el("button", "btn-primary small", "Solve"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "sys-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Solved exactly, with fractions, by elimination on this computer."), box, row, out, foot);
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
      try { localStorage.setItem("nh-sys", box.value.slice(0, 1000)); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      const asked = box.value.trim();
      let r;
      try { r = solve(asked); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't solve it: ${e?.message || e}`)); return; }
      const ans = el("p", "sys-answer");
      let said;
      if (r.kind === "one") said = r.vars.map((v) => `${v} = ${r.values[v]}`).join(", ");
      else if (r.kind === "none") said = "no solution: the equations contradict each other (parallel lines or planes)";
      else said = `infinitely many solutions: ${r.general.join(", ")}, for any ${r.free.join(" and ")}`;
      ans.append(el("strong", null, "Answer: "), document.createTextNode(said));
      out.append(ans);
      if (r.kind === "one" && r.vars.length === 2) out.append(el("p", "msg-line", `As a point: (${r.values[r.vars[0]]}, ${r.values[r.vars[1]]}), where the lines cross.`));
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to solve it"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me how to solve this system by hand with elimination or substitution, step by step:\n${asked}\n(My computer got ${said}.)`;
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

  window.NHSys = { solve, readEquation, open };
})();
