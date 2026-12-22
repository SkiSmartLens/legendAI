"use strict";
// 0.8: Complex numbers (Go anywhere, and Math tools): type z (like 3 + 4i, or 2 cis 30° in polar form) and New
// Horizon gives its modulus, argument, polar form, conjugate, a power by De Moivre and the nth roots; with a
// second number w, also z + w, z − w, zw and z/w. Angles are in degrees, with radians as a multiple of π when
// they are one. Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const RAD = Math.PI / 180;
  const clean = (v) => (Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(10)));
  const f6 = (v) => String(Number(clean(v).toPrecision(6)));
  /** √n in simplest form for a whole number n (√50 = 5√2), or null when it isn't one. */
  function surd(n) {
    if (!Number.isInteger(n) || n < 0 || n > 1e12) return null;
    let out = 1, rest = n;
    for (let k = 2; k * k <= rest; k++) while (rest % (k * k) === 0) { out *= k; rest /= k * k; }
    return rest === 1 ? String(out) : `${out === 1 ? "" : out}√${rest}`;
  }
  /** a + bi as text: "3 + 4i", "-2i", "5", "1 − i". */
  function rect(z) {
    const a = clean(z.re), b = clean(z.im);
    const B = Math.abs(b) === 1 ? "i" : `${f6(Math.abs(b))}i`;
    if (b === 0) return f6(a);
    if (a === 0) return b < 0 ? `-${B}` : B;
    return `${f6(a)} ${b < 0 ? "−" : "+"} ${B}`;
  }
  /** An angle in degrees, in (-180, 180], as "53.13°", with "π/3"-style radians when it is a simple fraction of π. */
  function angle(deg) {
    let d = clean(deg);
    const shown = `${f6(d)}°`;
    for (let q = 1; q <= 12; q++) {
      const p = (d * q) / 180;
      if (Math.abs(p - Math.round(p)) < 1e-9) {
        const n = Math.round(p);
        if (n === 0) return { shown, rad: "0" };
        const g = (x, y) => (y ? g(y, x % y) : x), k = g(Math.abs(n), q), N = n / k, D = q / k;
        return { shown, rad: `${N === 1 ? "" : N === -1 ? "-" : N}π${D === 1 ? "" : `/${D}`}` };
      }
    }
    return { shown, rad: f6(d * RAD) };
  }

  /** "3+4i", "-2i", "i", "5", "2 cis 30", "2∠30°", "(1 - i)" -> { re, im }. */
  function read(src, name = "z") {
    let s = String(src || "").replace(/[−–]/g, "-").replace(/\s+/g, "").replace(/^\((.*)\)$/, "$1").toLowerCase().replace(/j/g, "i");
    if (!s) return null;
    const N = "[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?";
    let m = new RegExp(`^(${N})(?:cis|∠)(${N})(?:°|deg)?$`).exec(s);
    if (m) { const r = Number(m[1]), t = Number(m[2]) * RAD; return { re: r * Math.cos(t), im: r * Math.sin(t) }; }
    // a + bi, bi + a, a, bi (b may be left out: i, -i), with the i before or after b (3+i4 is rare; not read).
    m = new RegExp(`^(${N})?(?:([+-])(\\d+\\.?\\d*|\\.\\d+)?\\*?i)?$`).exec(s);
    if (m && (m[1] || m[2])) return { re: m[1] ? Number(m[1]) : 0, im: m[2] ? (m[2] === "-" ? -1 : 1) * (m[3] ? Number(m[3]) : 1) : 0 };
    m = new RegExp(`^([+-]?)(\\d+\\.?\\d*|\\.\\d+)?\\*?i([+-]${N.slice(5)})?$`).exec(s);
    if (m) return { re: m[3] ? Number(m[3]) : 0, im: (m[1] === "-" ? -1 : 1) * (m[2] ? Number(m[2]) : 1) };
    throw new Error(`New Horizon can't read ${name} = "${String(src).trim().slice(0, 30)}": write it like 3 + 4i, -2i, or 2 cis 30 (polar, in degrees).`);
  }
  const mod = (z) => Math.hypot(z.re, z.im);
  const arg = (z) => Math.atan2(z.im, z.re) / RAD;
  const add = (z, w) => ({ re: z.re + w.re, im: z.im + w.im });
  const sub = (z, w) => ({ re: z.re - w.re, im: z.im - w.im });
  const mul = (z, w) => ({ re: z.re * w.re - z.im * w.im, im: z.re * w.im + z.im * w.re });
  function div(z, w) { const d = w.re * w.re + w.im * w.im; if (d === 0) throw new Error("w is 0, so z/w can't be worked out."); return { re: (z.re * w.re + z.im * w.im) / d, im: (z.im * w.re - z.re * w.im) / d }; }
  const cis = (r, deg) => ({ re: r * Math.cos(deg * RAD), im: r * Math.sin(deg * RAD) });
  /** The modulus, exact when z has whole-number parts (√(a² + b²) simplified). */
  function modText(z) {
    const a = clean(z.re), b = clean(z.im);
    if (Number.isInteger(a) && Number.isInteger(b)) { const s = surd(a * a + b * b); if (s) return s; }
    return f6(mod(z));
  }
  const polar = (z) => (mod(z) === 0 ? "0" : `${modText(z)} cis ${angle(arg(z)).shown}`);
  const power = (z, n) => cis(mod(z) ** n, arg(z) * n);
  const roots = (z, n) => Array.from({ length: n }, (_, k) => cis(mod(z) ** (1 / n), (arg(z) + 360 * k) / n));

  function open(initial = "") {
    if (document.querySelector(".cx-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel cx-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "cx-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Complex numbers"); ti.id = "cx-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("nh-complex") || "{}"); } catch { saved = {}; }
    if (!saved || typeof saved !== "object") saved = {};
    const grid = el("div", "cx-grid");
    const mk = (label, val, ph, mode) => {
      const lab = el("label", "cx-field"); lab.append(el("span", null, label));
      const inp = el("input", "text-in"); inp.type = "text"; inp.autocomplete = "off"; inp.spellcheck = false; inp.placeholder = ph;
      if (mode) inp.inputMode = mode;
      inp.value = val ?? ""; lab.append(inp); grid.append(lab); return inp;
    };
    const zb = mk("z", initial || (typeof saved.z === "string" ? saved.z : ""), "3 + 4i, or 2 cis 30");
    const wb = mk("w (if you like)", initial ? "" : typeof saved.w === "string" ? saved.w : "", "1 − i");
    const nb = mk("n, for zⁿ and the nth roots", initial ? "3" : typeof saved.n === "string" ? saved.n : "3", "3", "numeric");
    const go = el("button", "btn-primary small", "Work it out"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "cx-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Angles in degrees; cis θ means cos θ + i sin θ. Worked out on this computer."), grid, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    grid.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });

    const line = (label, value) => { const r = el("p", "cx-line"); r.append(el("strong", null, `${label}: `), document.createTextNode(value)); out.append(r); };
    go.onclick = () => {
      try { localStorage.setItem("nh-complex", JSON.stringify({ z: zb.value.slice(0, 60), w: wb.value.slice(0, 60), n: nb.value.slice(0, 6) })); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      const said = [];
      let z, w = null, n = null;
      try {
        z = read(zb.value, "z");
        if (!z) throw new Error("Type z, like 3 + 4i.");
      } catch (e) { out.append(el("p", "msg-line", `New Horizon couldn't read it: ${e?.message || e}`)); return; }
      const note = (t) => out.append(el("p", "msg-line", t));
      try { w = read(wb.value, "w"); } catch (e) { note(e.message); }
      const nt = nb.value.trim();
      if (nt) { if (/^\d+$/.test(nt) && Number(nt) >= 1 && Number(nt) <= 24) n = Number(nt); else note("n has to be a whole number from 1 to 24."); }
      const a = angle(arg(z));
      line("z", rect(z));
      line("Modulus |z|", modText(z));
      if (mod(z) > 0) line("Argument", `${a.shown} (${a.rad} radians)`);
      line("Polar form", polar(z));
      line("Conjugate z̄", rect({ re: z.re, im: -z.im }));
      said.push(`|z| = ${modText(z)}`, `polar form ${polar(z)}`);
      if (n) {
        const pz = power(z, n);
        line(`z${String(n).replace(/\d/g, (d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[d])} (De Moivre)`, `${rect(pz)} = ${polar(pz)}`);
        said.push(`z^${n} = ${rect(pz)}`);
        if (n > 1 && mod(z) > 0) {
          const rs = roots(z, n);
          const r = el("div", "cx-roots");
          r.append(el("strong", null, `The ${n} ${n === 2 ? "square" : n === 3 ? "cube" : `${n}th`} roots:`));
          const ol = el("ol", "cx-list");
          for (const q of rs) ol.append(el("li", null, `${rect(q)}  (${f6(mod(q))} cis ${angle(arg(q) < -1e-9 ? arg(q) + 360 : arg(q)).shown})`));
          r.append(ol);
          out.append(r);
          said.push(`${n}th roots ${rs.map(rect).join(", ")}`);
        }
      }
      if (w) {
        line("w", `${rect(w)} = ${polar(w)}`);
        line("z + w", rect(add(z, w)));
        line("z − w", rect(sub(z, w)));
        line("zw", rect(mul(z, w)));
        try { line("z / w", rect(div(z, w))); } catch (e) { note(e.message); }
        said.push(`z + w = ${rect(add(z, w))}`, `zw = ${rect(mul(z, w))}`);
      }
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to do it by hand"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step, by hand, the polar form${n ? `, z^${n} by De Moivre's theorem and the ${n}th roots` : ""}${w ? " and z + w, zw and z/w" : ""} for z = ${rect(z)}${w ? ` and w = ${rect(w)}` : ""}.\n(My computer got ${said.join("; ")}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    zb.focus();
    if (zb.value.trim()) go.click();
    return { z: zb, w: wb, n: nb, go, out, close: closeIt };
  }

  window.NHComplex = { read, rect, polar, angle, modText, power, roots, add, sub, mul, div, open };
})();
