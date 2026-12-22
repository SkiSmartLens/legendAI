"use strict";
// 0.8: Is it an identity? (Go anywhere, and Math tools): two sides, like sin²x + cos²x = 1 or
// (1 − cos 2x)/2 = sin²x, compared at hundreds of points. Equal wherever both are defined: very likely an
// identity (and where either side is undefined is said). Different somewhere: not an identity, with an x that
// shows it. Worked out on this computer, without a model; a check by testing, not a proof.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const n6 = (x) => (Number.isFinite(x) ? String(Number((Math.abs(x) < 1e-12 ? 0 : x).toPrecision(6))) : "undefined");

  /** "lhs = rhs" (or the two sides apart) -> { v, L, R, left, right }. */
  function read(src, rightSrc) {
    let left = String(src || ""), right = rightSrc;
    if (right == null) {
      const parts = left.split(/=(?!=)/);
      if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) throw new Error("Write it with one = sign between the two sides, like sin(x)^2 + cos(x)^2 = 1.");
      [left, right] = parts;
    }
    const tidy = (t) => String(t).replace(/[−–]/g, "-").replace(/θ|theta/gi, "x").trim();
    left = tidy(left); right = tidy(right);
    const L = NHMath.parse(left), R = NHMath.parse(right);
    const vars = [...new Set([...L.vars, ...R.vars])].filter((v) => v !== "pi" && v !== "e");
    if (vars.length > 1) throw new Error(`Use one variable (it has ${vars.join(", ")}).`);
    const v = vars[0] || "x";
    return { v, left, right, L: (x) => L.f({ [v]: x }), R: (x) => R.f({ [v]: x }) };
  }

  /** { same: bool, counter?: { x, l, r }, onlyLeft: [x], onlyRight: [x], tested } */
  function check(src, rightSrc) {
    const { v, left, right, L, R } = read(src, rightSrc);
    // Irregular points (so a pattern like sin(10πx) can't line up with them), spread wide and near 0.
    const xs = [];
    for (let i = 1; i <= 400; i++) { const t = Math.sin(i * 12.9898) * 43758.5453; const u = t - Math.floor(t); xs.push((u - 0.5) * (i % 4 === 0 ? 200 : i % 4 === 1 ? 20 : 6.4)); }
    let tested = 0, worst = null;
    const onlyLeft = [], onlyRight = [];
    for (const x of xs) {
      const l = L(x), r = R(x);
      const lf = Number.isFinite(l), rf = Number.isFinite(r);
      if (lf && !rf) { if (onlyLeft.length < 3) onlyLeft.push(x); continue; }
      if (!lf && rf) { if (onlyRight.length < 3) onlyRight.push(x); continue; }
      if (!lf && !rf) continue;
      tested++;
      // Equal to the rounding a computer leaves, relative to the size of what was worked out (tan near π/2 is huge).
      const tol = 1e-9 * Math.max(1, Math.abs(l), Math.abs(r));
      const diff = Math.abs(l - r);
      if (diff > tol && (!worst || diff / Math.max(1, Math.abs(l), Math.abs(r)) > worst.rel)) worst = { x, l, r, rel: diff / Math.max(1, Math.abs(l), Math.abs(r)) };
    }
    if (!tested) throw new Error("Neither side could be worked out at the same x: check how it's written.");
    if (worst) {
      // A plainer x that also shows it (a whole number or a simple multiple of π), when there is one.
      const plain = [1, 2, 0.5, 3, -1, Math.PI / 6, Math.PI / 4, Math.PI / 3, 0, -2].find((x) => { const l = L(x), r = R(x); return Number.isFinite(l) && Number.isFinite(r) && Math.abs(l - r) > 1e-6 * Math.max(1, Math.abs(l), Math.abs(r)); });
      const x = plain ?? worst.x;
      return { v, left, right, same: false, counter: { x, l: L(x), r: R(x) }, onlyLeft, onlyRight, tested };
    }
    return { v, left, right, same: true, onlyLeft, onlyRight, tested };
  }
  /** An x as text: π/6 when it is one. */
  function xText(x) {
    for (const [v, t] of [[Math.PI / 6, "π/6"], [Math.PI / 4, "π/4"], [Math.PI / 3, "π/3"]]) if (Math.abs(x - v) < 1e-12) return t;
    return n6(x);
  }

  function open(initial = "") {
    if (document.querySelector(".ident-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel ident-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "ident-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Is it an identity?"); ti.id = "ident-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    const box = el("input", "text-in ident-in"); box.type = "text"; box.autocomplete = "off"; box.spellcheck = false;
    box.placeholder = "sin(x)^2 + cos(x)^2 = 1"; box.setAttribute("aria-label", "The identity to check");
    try { box.value = initial || localStorage.getItem("nh-identity") || ""; } catch { box.value = initial || ""; }
    const go = el("button", "btn-primary small", "Check it"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "ident-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Both sides are compared at hundreds of x values on this computer: a strong check, not a proof."), box, row, out, foot);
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
      try { localStorage.setItem("nh-identity", box.value.slice(0, 300)); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let r;
      try { r = check(box.value); } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't check it: ${e?.message || e}`)); return; }
      const ans = el("p", "ident-answer");
      let said;
      if (r.same) {
        said = `very likely an identity: both sides agree at all ${r.tested} values tested`;
        ans.append(el("strong", null, "Yes, very likely. "), document.createTextNode(`Both sides agree at all ${r.tested} values of ${r.v} tested.`));
      } else {
        const c = r.counter;
        said = `not an identity: at ${r.v} = ${xText(c.x)} the left side is ${n6(c.l)} and the right side is ${n6(c.r)}`;
        ans.append(el("strong", null, "No. "), document.createTextNode(`At ${r.v} = ${xText(c.x)} the left side is ${n6(c.l)} and the right side is ${n6(c.r)}.`));
      }
      out.append(ans);
      if (r.onlyLeft.length || r.onlyRight.length) out.append(el("p", "msg-line", `${r.onlyLeft.length ? `The right side isn't defined at some x where the left is (like ${r.v} = ${xText(r.onlyLeft[0])}). ` : ""}${r.onlyRight.length ? `The left side isn't defined at some x where the right is (like ${r.v} = ${xText(r.onlyRight[0])}). ` : ""}An identity holds only where both sides are defined.`));
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", r.same ? "Ask how to prove it" : "Ask why it fails"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + (r.same ? `Show me step by step how to prove the identity ${r.left} = ${r.right}, working on one side.` : `Is ${r.left} = ${r.right} an identity? Explain why not, and what a correct version would be.`) + `\n(My computer found it's ${said}.)`;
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

  window.NHIdentity = { check, open };
})();
