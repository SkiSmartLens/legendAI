// Sequences (Go anywhere): type the first terms (3, 7, 11, 15) and New Horizon finds the pattern: arithmetic
// (a common difference), geometric (a common ratio), quadratic (the second differences are the same) or each
// term the sum of the two before it. It gives the nth-term formula, the next terms, a term far out, and the sum
// of the first n terms. Worked out on this computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const close = (a, b) => Math.abs(a - b) <= 1e-9 * (1 + Math.abs(a) + Math.abs(b));
  // Exact where it's a whole number or a simple fraction, else 10 significant figures (never rounded to 0).
  const nice = (x) => {
    if (!Number.isFinite(x)) return "too big to show";
    const r = Math.round(x);
    if (Math.abs(x - r) <= 1e-9 * (1 + Math.abs(x)) && Math.abs(r) < 1e15) return String(r);
    for (let d = 2; d <= 64; d++) { const n = Math.round(x * d); if (Math.abs(x * d - n) <= 1e-9 * (1 + Math.abs(x * d)) && Math.abs(n) < 1e9) return `${n}/${d}`; }
    return String(Number(x.toPrecision(10)));
  };
  const num = (x) => { const t = nice(x); return /[\/e]/.test(t) || x < 0 ? `(${t})` : t; };
  /** A coefficient in front of n: none for 1, a bracket for a fraction ((1/2)n). */
  const coef = (x) => (close(x, 1) ? "" : /[\/e]/.test(nice(x)) ? `(${nice(x)})` : nice(x));
  /** c·n + d, written simply: 4n - 1, n + 2, -n, (1/2)n + 3/2, 5. */
  const linear = (c, d) => {
    if (close(c, 0)) return nice(d);
    let t = (c < 0 ? "-" : "") + coef(Math.abs(c)) + "n";
    if (!close(d, 0)) t += ` ${d < 0 ? "-" : "+"} ${nice(Math.abs(d))}`;
    return t;
  };

  /** "3, 7, 11, 15", "2 6 18 54", "1/2, 1/4, 1/8" -> numbers. */
  function read(src) {
    let text = String(src || "").replace(/[−–]/g, "-");
    // "1,000, 1,050": with ", " between terms, a comma inside a number groups thousands.
    if (/,\s/.test(text)) text = text.replace(/(\d),(\d{3})(?=$|[^\d])/g, "$1$2").replace(/(\d),(\d{3})(?=$|[^\d])/g, "$1$2");
    const parts = text.split(/[,;]\s*|\s+/).map((s) => s.trim()).filter((s) => s && s !== "..." && s !== "…");
    const vals = parts.map((p) => {
      const f = /^(-?\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(p);
      if (f) return Number(f[1]) / Number(f[2]);
      return /^-?(\d+\.?\d*|\.\d+)$/.test(p) ? Number(p) : NaN;
    });
    if (vals.some((v) => !Number.isFinite(v))) throw new Error("Write the terms as numbers separated by commas, like 3, 7, 11, 15 (fractions like 1/2 work).");
    if (vals.length < 3) throw new Error("Give at least 3 terms (4 or more makes the pattern surer).");
    if (vals.length > 40) throw new Error("40 terms at most.");
    return vals;
  }

  /** The pattern: { kind, nth (text), term(n), sum(n) or null, words } or null. */
  function find(a) {
    const n = a.length;
    const d = a.slice(1).map((x, i) => x - a[i]);
    if (d.every((x) => close(x, d[0]))) {
      const D = d[0], a1 = a[0];
      return {
        kind: "arithmetic", words: `Arithmetic: each term adds ${nice(D)} (the common difference d).`,
        nth: close(D, 0) ? `aₙ = ${nice(a1)}` : `aₙ = ${nice(a1)} ${D < 0 ? "-" : "+"} ${coef(Math.abs(D))}(n - 1) = ${linear(D, a1 - D)}`,
        term: (k) => a1 + (k - 1) * D,
        sum: (k) => (k / 2) * (2 * a1 + (k - 1) * D),
        sumText: `Sₙ = n/2 · (2·${num(a1)} + (n - 1)·${num(D)})`,
      };
    }
    if (a.every((x) => x !== 0)) {
      const r = a.slice(1).map((x, i) => x / a[i]);
      if (r.every((x) => close(x, r[0])) && !close(r[0], 1)) {
        const R = r[0], a1 = a[0];
        return {
          kind: "geometric", words: `Geometric: each term is multiplied by ${nice(R)} (the common ratio r).` + (Math.abs(R) < 1 ? " Since |r| < 1, the infinite sum has a value (below)." : ""),
          nth: `aₙ = ${nice(a1)} · ${num(R)}^(n - 1)`,
          term: (k) => a1 * Math.pow(R, k - 1),
          sum: (k) => a1 * (1 - Math.pow(R, k)) / (1 - R),
          sumText: `Sₙ = ${num(a1)} · (1 - ${num(R)}^n) / (1 - ${num(R)})`,
          infinite: Math.abs(R) < 1 ? a1 / (1 - R) : null,
        };
      }
    }
    if (n >= 4 && a.slice(2).every((x, i) => close(x, a[i] + a[i + 1]))) {
      const term = (k) => { let p = a[0], q = a[1]; if (k === 1) return p; for (let i = 2; i < k; i++) [p, q] = [q, p + q]; return q; };
      return {
        kind: "fibonacci", words: "Each term is the sum of the two before it (like the Fibonacci sequence).",
        nth: "aₙ = aₙ₋₁ + aₙ₋₂", term, sum: (k) => term(k + 2) - a[1], sumText: "Sₙ = aₙ₊₂ - a₂",
      };
    }
    if (n >= 4) {
      const d2 = d.slice(1).map((x, i) => x - d[i]);
      if (d2.every((x) => close(x, d2[0])) && !close(d2[0], 0)) {
        // aₙ = An² + Bn + C from the first three terms.
        const A = d2[0] / 2, B = d[0] - 3 * A, C = a[0] - A - B;
        const sign = (x, first) => (first ? (x < 0 ? "-" : "") : x < 0 ? " - " : " + ");
        let t = `aₙ = ${sign(A, true)}${coef(Math.abs(A))}n²`;
        if (!close(B, 0)) t += `${sign(B)}${coef(Math.abs(B))}n`;
        if (!close(C, 0)) t += `${sign(C)}${nice(Math.abs(C))}`;
        return {
          kind: "quadratic", words: `Quadratic: the differences go up by ${nice(d2[0])} each time (the second differences are the same).`,
          nth: t, term: (k) => A * k * k + B * k + C,
          sum: (k) => A * k * (k + 1) * (2 * k + 1) / 6 + B * k * (k + 1) / 2 + C * k,
          sumText: "Sₙ = A·n(n + 1)(2n + 1)/6 + B·n(n + 1)/2 + C·n, with aₙ = An² + Bn + C",
        };
      }
    }
    return null;
  }

  function open(initial = "") {
    if (document.querySelector(".seq-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel seq-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "seq-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "Sequences"); t.id = "seq-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    const box = el("input", "text-in");
    box.type = "text"; box.spellcheck = false; box.autocomplete = "off";
    box.placeholder = "The first terms, like 3, 7, 11, 15 or 2, 6, 18, 54";
    box.setAttribute("aria-label", "Terms");
    try { box.value = initial || localStorage.getItem("nh-seq") || ""; } catch { box.value = initial || ""; }
    const nBox = el("input", "text-in seq-n");
    nBox.type = "number"; nBox.min = "1"; nBox.max = "10000"; nBox.value = "20";
    nBox.setAttribute("aria-label", "Which term, and how many to add up");
    const go = el("button", "btn-primary small", "Find the pattern"); go.type = "button";
    const row = el("div", "btn-row");
    row.append(go, el("label", "seq-n-label", "n ="), nBox);
    const out = el("div", "seq-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Arithmetic, geometric, quadratic or Fibonacci-like, worked out on this computer."), box, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); }); // a drag that ends outside doesn't close it
    for (const b of [box, nBox]) b.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });
    const line = (label, text) => { const q = el("p", "seq-line"); q.append(el("strong", null, label + " "), document.createTextNode(text)); return q; };

    go.onclick = () => {
      try { localStorage.setItem("nh-seq", box.value.slice(0, 400)); } catch { /* full */ }
      out.replaceChildren(); foot.replaceChildren();
      let a;
      const asked = box.value.trim();
      try { a = read(asked); } catch (e) { out.append(el("p", "msg-line", e.message)); return; }
      const want = Number(nBox.value);
      const k = Math.max(1, Math.min(10000, Math.round(Number.isFinite(want) && nBox.value !== "" ? want : 20)));
      if (String(k) !== String(nBox.value)) nBox.value = String(k);
      const pat = find(a);
      if (!pat) {
        out.append(el("p", "msg-line", "New Horizon didn't find an arithmetic, geometric, quadratic or Fibonacci-like pattern in these terms. A few more terms may help, or ask in the chat."));
      } else {
        out.append(el("p", "seq-kind", pat.words));
        out.append(line("nth term:", pat.nth));
        out.append(line("Next terms:", [1, 2, 3].map((i) => nice(pat.term(a.length + i))).join(", ")));
        const tk = pat.term(k);
        out.append(line(`Term ${k}:`, Number.isFinite(tk) ? nice(tk) : "too big to show"));
        if (pat.sum) {
          const s = pat.sum(k);
          out.append(line(`Sum of the first ${k}:`, Number.isFinite(s) ? nice(s) : "too big to show"));
          out.append(el("p", "msg-line", `Using ${pat.sumText}.`));
        }
        if (pat.infinite != null) out.append(line("Infinite sum:", nice(pat.infinite)));
      }
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how to find it"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me how to find the pattern in the sequence ${asked} by hand: what kind it is, the nth-term formula, and the sum of the first ${k} terms.` + (pat ? ` (My computer got ${pat.nth}.)` : "");
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    box.focus();
    if (box.value) go.click();
    return { box, nBox, go, out, close: closeIt };
  }

  window.NHSeq = { read, find, open };
})();
