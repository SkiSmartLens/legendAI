// Unit circle (Go anywhere): drag the point round the circle, or type an angle (150, 5pi/6, -45°), and see
// the angle in degrees and radians, its quadrant and reference angle, and sin, cos and tan, exact at the
// special angles (multiples of 30° and 45°). Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const SVGNS = "http://www.w3.org/2000/svg";
  const R = 120, C = 150; // radius and centre in the picture

  // The special angles' coordinates in the first quadrant, by reference angle.
  const EXACT = {
    0: ["1", "0"], 30: ["√3/2", "1/2"], 45: ["√2/2", "√2/2"], 60: ["1/2", "√3/2"], 90: ["0", "1"],
  };
  const TAN = { 0: "0", 30: "√3/3", 45: "1", 60: "√3", 90: "undefined" };
  const SPECIAL = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330];

  const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));
  /** 150 -> "5π/6", 180 -> "π", 0 -> "0", -45 -> "-π/4"; null when not a whole number of degrees. */
  function radians(deg) {
    if (!Number.isInteger(deg)) return null;
    if (deg === 0) return "0";
    const g = gcd(Math.abs(deg), 180), p = deg / g, q = 180 / g;
    const top = p === 1 ? "π" : p === -1 ? "-π" : `${p}π`;
    return q === 1 ? top : `${top}/${q}`;
  }
  const neg = (t) => (t === "0" ? "0" : t.startsWith("-") ? t.slice(1) : "-" + t);

  /** Everything shown for an angle in degrees (any size, either sign). */
  function about(deg) {
    const d = ((deg % 360) + 360) % 360;
    const near = Math.round(d * 1e6) / 1e6;
    const quadrant = near % 90 === 0 ? null : Math.floor(near / 90) + 1;
    const ref = near <= 90 ? near : near <= 180 ? 180 - near : near <= 270 ? near - 180 : 360 - near;
    const rad = deg * Math.PI / 180;
    const out = { deg, d: near, quadrant, ref, cos: Math.cos(rad), sin: Math.sin(rad), exact: null };
    const r = Math.round(ref * 1e6) / 1e6;
    if (EXACT[r] && Number.isInteger(Math.round(near * 1e6) / 1e6)) {
      const [c, s] = EXACT[r];
      const cs = near > 90 && near < 270 ? neg(c) : c, ss = near > 180 ? neg(s) : s;
      let t = TAN[r];
      if (t !== "undefined" && t !== "0" && ((near > 90 && near < 180) || near > 270)) t = neg(t);
      out.exact = { cos: cs, sin: ss, tan: t };
    }
    return out;
  }

  /** "150", "150°", "5pi/6", "5π/6", "-pi/4", "2.618 rad", "pi" -> degrees, or NaN. */
  function readAngle(text) {
    let t = String(text || "").trim().toLowerCase().replace(/\s+/g, "").replace(/−/g, "-").replace(/π/g, "pi");
    if (!t) return NaN;
    const deg = /^(-?\d+(?:\.\d+)?)(?:°|deg|degrees?)?$/.exec(t);
    if (deg && !/rad/.test(t)) return Number(deg[1]);
    t = t.replace(/(rad|radians?)$/, "");
    const pi = /^(-?)(\d+(?:\.\d+)?)?\*?pi(?:\/(\d+(?:\.\d+)?))?$/.exec(t);
    if (pi) return (pi[1] ? -1 : 1) * Number(pi[2] || 1) * 180 / Number(pi[3] || 1);
    const plain = /^(-?\d+(?:\.\d+)?)$/.exec(t);
    return plain ? Number(plain[1]) * 180 / Math.PI : NaN;
  }

  const dec = (v) => (Math.abs(v) < 1e-12 ? "0" : String(Number(v.toFixed(4))));

  function open(start) {
    if (document.querySelector(".unit-panel")) return;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel unit-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "unit-title");
    const h = el("div", "panel-head");
    const title = el("h2", null, "Unit circle"); title.id = "unit-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(title, x);

    const box = el("input", "text-in");
    box.type = "text"; box.spellcheck = false; box.autocomplete = "off";
    box.placeholder = "An angle, like 150, 5pi/6 or -45°";
    box.setAttribute("aria-label", "Angle");
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("viewBox", "0 0 300 300");
    svg.setAttribute("class", "unit-svg");
    svg.setAttribute("tabindex", "0");
    svg.setAttribute("role", "slider");
    svg.setAttribute("aria-label", "Angle on the unit circle (arrow keys: the next special angle)");
    svg.setAttribute("aria-valuemin", "0");
    svg.setAttribute("aria-valuemax", "360");
    const mk = (tag, attrs) => { const n = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); svg.appendChild(n); return n; };
    mk("line", { x1: 10, y1: C, x2: 290, y2: C, class: "unit-axis" });
    mk("line", { x1: C, y1: 10, x2: C, y2: 290, class: "unit-axis" });
    mk("circle", { cx: C, cy: C, r: R, class: "unit-ring" });
    for (const a of SPECIAL) {
      const r = a * Math.PI / 180;
      mk("circle", { cx: C + R * Math.cos(r), cy: C - R * Math.sin(r), r: 2.5, class: "unit-tick" });
    }
    const arc = mk("path", { class: "unit-arc" });
    const ray = mk("line", { x1: C, y1: C, class: "unit-ray" });
    const cosLine = mk("line", { class: "unit-cos" });
    const sinLine = mk("line", { class: "unit-sin" });
    const dot = mk("circle", { r: 7, class: "unit-dot" });

    const facts = el("dl", "unit-facts");
    facts.setAttribute("aria-live", "polite");
    const note = el("p", "panel-sub", "Drag the point, type an angle, or use the arrow keys for the special angles. Exact values at multiples of 30° and 45°.");
    const foot = el("div", "btn-row");
    p.append(h, box, svg, facts, note, foot);
    o.appendChild(p);
    document.body.appendChild(o);

    let deg = 0;
    let typedRad = null; // a radian angle as it was typed (π/7), shown back that way
    function draw(fromBox) {
      const a = about(deg);
      const r = deg * Math.PI / 180;
      const px = C + R * Math.cos(r), py = C - R * Math.sin(r);
      dot.setAttribute("cx", px); dot.setAttribute("cy", py);
      ray.setAttribute("x2", px); ray.setAttribute("y2", py);
      cosLine.setAttribute("x1", C); cosLine.setAttribute("y1", C); cosLine.setAttribute("x2", px); cosLine.setAttribute("y2", C);
      sinLine.setAttribute("x1", px); sinLine.setAttribute("y1", C); sinLine.setAttribute("x2", px); sinLine.setAttribute("y2", py);
      // The arc from 0 to the angle (the turn, for angles past a full one, shown once).
      // The arc from 0 to the angle; past a full turn, a full ring and then on to where the ray is.
      const ar = 26;
      let rest = deg % 360;
      if (Math.abs(rest) < 1e-9 && deg !== 0) rest = deg < 0 ? -359.99 : 359.99;
      const e = rest * Math.PI / 180;
      const ring = Math.abs(deg) >= 360 ? `M${C + ar} ${C} A${ar} ${ar} 0 1 0 ${C - ar} ${C} A${ar} ${ar} 0 1 0 ${C + ar} ${C} ` : "";
      arc.setAttribute("d", ring + `M${C + ar} ${C} A${ar} ${ar} 0 ${Math.abs(rest) > 180 ? 1 : 0} ${rest < 0 ? 1 : 0} ${C + ar * Math.cos(e)} ${C - ar * Math.sin(e)}`);
      svg.setAttribute("aria-valuenow", String(Math.round(a.d)));
      svg.setAttribute("aria-valuetext", `${dec(a.d)} degrees`);
      const rad = typedRad && Math.abs(typedRad.deg - deg) < 1e-9 ? typedRad.text : radians(Math.round(deg * 1e6) / 1e6);
      const rows = [
        ["Angle", `${dec(deg)}°` + (rad ? ` = ${rad}` : ` = ${dec(deg * Math.PI / 180)} radian${dec(deg * Math.PI / 180) === "1" ? "" : "s"}`)],
        ["Where", a.quadrant ? `Quadrant ${["I", "II", "III", "IV"][a.quadrant - 1]}, reference angle ${dec(a.ref)}°` : "On an axis"],
        ["Point (cos, sin)", a.exact ? `(${a.exact.cos}, ${a.exact.sin})` : `(${dec(a.cos)}, ${dec(a.sin)})`],
        ["sin", a.exact ? `${a.exact.sin}${a.exact.sin.includes("√") ? ` ≈ ${dec(a.sin)}` : ""}` : dec(a.sin)],
        ["cos", a.exact ? `${a.exact.cos}${a.exact.cos.includes("√") ? ` ≈ ${dec(a.cos)}` : ""}` : dec(a.cos)],
        ["tan", a.exact ? a.exact.tan : Math.abs(a.cos) < 1e-12 ? "undefined" : dec(a.sin / a.cos)],
      ];
      if (Math.abs(deg) >= 360) rows.splice(1, 0, ["Same place as", `${dec(a.d)}° (a full turn is 360°)`]);
      facts.replaceChildren();
      for (const [k, v] of rows) facts.append(el("dt", null, k), el("dd", null, v));
      if (!fromBox) box.value = rad && rad !== "0" ? `${dec(deg)}° (${rad})` : `${dec(deg)}°`;
    }
    // The facts are read out once things settle (not at every key or arrow press).
    let quiet = null;
    const set = (d, fromBox) => {
      deg = d;
      facts.setAttribute("aria-live", "off");
      draw(fromBox);
      clearTimeout(quiet);
      if (!dragging) quiet = setTimeout(() => { facts.setAttribute("aria-live", "polite"); facts.replaceChildren(...facts.childNodes); }, 700);
    };

    // Dragging: the angle from the centre, pulled to a special angle within 4°.
    const fromPointer = (ev) => {
      const b = svg.getBoundingClientRect();
      if (!b.width) return;
      const sx = (ev.clientX - b.left) * 300 / b.width - C, sy = C - (ev.clientY - b.top) * 300 / b.height;
      let a = Math.atan2(sy, sx) * 180 / Math.PI;
      if (a < 0) a += 360;
      const snap = SPECIAL.concat(360).find((s) => Math.abs(s - a) <= 4);
      set(snap !== undefined ? snap % 360 : Math.round(a));
    };
    // While dragging, the facts are read out once, when the drag ends (not at every move).
    let dragging = false;
    const endDrag = () => { if (!dragging) return; dragging = false; facts.setAttribute("aria-live", "polite"); draw(); };
    svg.addEventListener("pointerdown", (ev) => { dragging = true; typedRad = null; facts.setAttribute("aria-live", "off"); svg.setPointerCapture?.(ev.pointerId); fromPointer(ev); });
    svg.addEventListener("pointermove", (ev) => { if (!dragging) return; if (ev.buttons === 0) return endDrag(); fromPointer(ev); });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) svg.addEventListener(t, endDrag);
    // Arrow keys: the next special angle from where it is, in the same turn (400° -> 405°).
    svg.addEventListener("keydown", (ev) => {
      const up = ev.key === "ArrowRight" || ev.key === "ArrowUp", down = ev.key === "ArrowLeft" || ev.key === "ArrowDown";
      if (!up && !down) return;
      ev.preventDefault();
      typedRad = null;
      const turn = Math.floor(deg / 360) * 360, d = deg - turn;
      const list = SPECIAL.concat(360);
      const to = up ? list.find((s) => s > d + 1e-9) : [...list].reverse().find((s) => s < d - 1e-9);
      set(turn + (to ?? (up ? 360 : -30)));
    });
    box.addEventListener("input", () => {
      const raw = box.value.replace(/\(.*\)$/, "");
      const v = readAngle(raw);
      if (!(Number.isFinite(v) && Math.abs(v) <= 36000)) return;
      // π typed: kept as written (5pi/6 -> 5π/6, pi/7 -> π/7).
      const pi = /^\s*(-?\s*\d*(?:\.\d+)?)\s*\*?\s*(?:pi|π)\s*(?:\/\s*(\d+))?\s*$/i.exec(raw);
      typedRad = pi ? { deg: v, text: `${pi[1].replace(/\s+/g, "")}π${pi[2] ? "/" + pi[2] : ""}` } : null;
      set(v, true);
    });

    if (typeof els === "object" && els.prompt) {
      const ask = el("button", "btn-outline small", "Ask why"); ask.type = "button";
      ask.onclick = () => {
        const a = about(deg);
        const rad = radians(Math.round(deg * 1e6) / 1e6);
        closeIt();
        if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
        els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `On the unit circle, why is the point at ${dec(deg)}°${rad ? ` (${rad})` : ""} ${a.exact ? `(${a.exact.cos}, ${a.exact.sin})` : `about (${dec(a.cos)}, ${dec(a.sin)})`}? Explain with the reference angle and the signs in its quadrant, step by step.`;
        els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
        els.prompt.focus();
      };
      foot.append(ask);
    }

    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); }); // a drag that ends outside doesn't close it

    const first = readAngle(start);
    set(Number.isFinite(first) ? first : 30);
    box.focus();
    return { box, svg, facts, close: closeIt, set };
  }

  window.NHUnit = { open, about, radians, readAngle };
})();
