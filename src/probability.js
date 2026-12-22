"use strict";
// 0.8: Probability (Go anywhere, and Math tools): counting (n choose r, permutations, factorials, exactly with
// big whole numbers), the binomial distribution (exactly k, at most, at least, between), and the normal
// distribution (the chance between two values, z-scores, and the value at a percentile). Worked out on this
// computer, without a model.
(() => {
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  /** A chance to 4 significant figures; just under 1 reads "> 0.9999", not 1. */
  const pf = (v) => {
    if (!Number.isFinite(v)) return "?";
    if (v <= 0) return "0";
    if (v >= 1) return "1";
    if (v < 1e-4) return v.toExponential(3);
    const t = Number(v.toPrecision(4));
    return t >= 1 ? "> 0.9999" : String(t);
  };
  const ordinal = (v) => {
    const s = sig(v);
    if (!/^\d+$/.test(s)) return `${s}th`;
    const n = Number(s) % 100, d = n % 10;
    return s + (n >= 11 && n <= 13 ? "th" : d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th");
  };
  const p4 = (v) => (Number.isFinite(v) ? (v !== 0 && Math.abs(v) < 1e-4 ? v.toExponential(3) : String(Number(v.toFixed(4)))) : "?");
  const sig = (v) => (Number.isFinite(v) ? String(Number(v.toPrecision(7))) : "?");
  /** A big whole number with thousands commas, cut short past 60 digits. */
  const big = (b) => { const s = b.toString(); const c = s.replace(/\B(?=(\d{3})+$)/g, ","); return s.length > 60 ? `${s.slice(0, 6)}… (${s.length} digits)` : c; };

  const whole = (v, name, max) => {
    const s = String(v ?? "").trim(), n = Number(s);
    if (!/^\d+$/.test(s) || !Number.isSafeInteger(n)) throw new Error(`${name} has to be a whole number, 0 or more.`);
    if (n > max) throw new Error(`${name} can be ${max.toLocaleString("en-US")} at most here.`);
    return n;
  };
  const num = (v, name, opt, pctOk) => {
    const s = String(v ?? "").trim().replace(/[−–]/g, "-");
    if (!s) { if (opt) return null; throw new Error(`Fill in ${name}.`); }
    const pct = /%$/.test(s), n = Number(s.replace(/%$/, ""));
    if (pct && !pctOk) throw new Error(`${name} is a value, not a percentage: leave out the % sign.`);
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?%?$/i.test(s) || !Number.isFinite(n)) throw new Error(`New Horizon can't read ${name} = "${s.slice(0, 20)}".`);
    return pct ? n / 100 : n;
  };

  // Counting, exact.
  function fact(n) { let r = 1n; for (let i = 2n; i <= BigInt(n); i++) r *= i; return r; }
  function perm(n, r) { if (r > n) return 0n; let x = 1n; for (let i = 0; i < r; i++) x *= BigInt(n - i); return x; }
  function comb(n, r) { if (r > n) return 0n; r = Math.min(r, n - r); let x = 1n; for (let i = 1; i <= r; i++) x = (x * BigInt(n - r + i)) / BigInt(i); return x; }
  function counting(n, r) {
    return { n, r, nCr: comb(n, r), nPr: perm(n, r), nFact: fact(n) };
  }

  // Binomial: P(X = k) in logs so big n doesn't overflow.
  const lgamma = (z) => {
    // Lanczos, good to about 15 digits.
    const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61503916999185, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (z < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * z))) - lgamma(1 - z);
    z -= 1;
    let x = c[0];
    for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
    const t = z + g + 0.5;
    return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
  };
  const lchoose = (n, k) => lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1);
  function binomPmf(n, p, k) {
    if (k < 0 || k > n) return 0;
    if (p === 0) return k === 0 ? 1 : 0;
    if (p === 1) return k === n ? 1 : 0;
    if (n <= 60) return Number(comb(n, k)) * p ** k * (1 - p) ** (n - k); // exact count, small n
    return Math.exp(lchoose(n, k) + k * Math.log(p) + (n - k) * Math.log1p(-p));
  }
  function binomial(n, p, k) {
    if (!(p >= 0 && p <= 1)) throw new Error("p is a probability: between 0 and 1 (or 0% to 100%).");
    if (k > n) throw new Error(`k can't be more than n = ${n}.`);
    // Both tails summed term by term (not 1 minus the other), so a tiny tail keeps its digits.
    let below = 0, above = 0;
    for (let i = 0; i < k; i++) below += binomPmf(n, p, i);
    for (let i = k + 1; i <= n; i++) above += binomPmf(n, p, i);
    const exact = binomPmf(n, p, k);
    const c = (v) => Math.min(1, Math.max(0, v));
    return { n, p, k, exact, atMost: c(below + exact), atLeast: c(above + exact), less: c(below), more: c(above), mean: n * p, sd: Math.sqrt(n * p * (1 - p)) };
  }

  // Normal: Φ from erfc (Numerical Recipes' Chebyshev fit, relative error under 1.2e-7).
  function erfc(x) {
    const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
    const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
    return x >= 0 ? r : 2 - r;
  }
  const phi = (z) => (z === -Infinity ? 0 : z === Infinity ? 1 : 0.5 * erfc(-z / Math.SQRT2));
  /** The z with Φ(z) = q, by bisection (to about 1e-10). */
  function invPhi(q) {
    if (!(q > 0 && q < 1)) throw new Error("A percentile is between 0 and 100 (not 0 or 100 themselves).");
    let lo = -40, hi = 40;
    for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (phi(m) < q) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  function normal(mu, sd, a, b) {
    if (!(sd > 0)) throw new Error("The standard deviation has to be more than 0.");
    if (a != null && b != null && a > b) throw new Error("The first value has to be the smaller one.");
    const za = a == null ? -Infinity : (a - mu) / sd, zb = b == null ? Infinity : (b - mu) / sd;
    // Above the mean, Φ is close to 1 and a difference of two of them loses its digits: use the other tail.
    const p = za > 0 ? phi(-za) - phi(-zb) : phi(zb) - phi(za);
    return { mu, sd, a, b, za, zb, p: Math.max(0, p) };
  }

  function open(mode) {
    if (document.querySelector(".prob-panel")) return null;
    const back = document.activeElement;
    const o = el("div", "overlay");
    const p = el("div", "panel math-panel prob-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "prob-title");
    const h = el("div", "panel-head");
    const ti = el("h2", null, "Probability"); ti.id = "prob-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(ti, x);
    const tabs = el("div", "prob-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Kind of problem");
    const KINDS = [["count", "Counting"], ["binom", "Binomial"], ["normal", "Normal"]];
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("nh-prob") || "{}"); } catch { saved = {}; }
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) saved = {};
    if (!KINDS.some(([k]) => k === saved.kind)) delete saved.kind;
    const fields = el("div", "prob-fields");
    fields.setAttribute("role", "tabpanel"); fields.id = "prob-fields";
    const go = el("button", "btn-primary small", "Work it out"); go.type = "button";
    const row = el("div", "btn-row"); row.append(go);
    const out = el("div", "prob-out");
    out.setAttribute("aria-live", "polite");
    const foot = el("div", "btn-row");
    p.append(h, el("p", "panel-sub", "Worked out on this computer. Percentages like 30% work for chances."), tabs, fields, row, out, foot);
    o.appendChild(p);
    document.body.appendChild(o);
    const closeIt = () => { o.remove(); document.removeEventListener("keydown", esc, true); if (back?.isConnected) back.focus?.(); };
    const esc = (e) => { if (e.key !== "Escape") return; const at = e.target?.closest?.(".overlay"); if (at && at !== o) return; e.preventDefault(); e.stopImmediatePropagation(); closeIt(); };
    document.addEventListener("keydown", esc, true);
    x.onclick = closeIt;
    let downOn = null;
    o.addEventListener("pointerdown", (e) => { downOn = e.target; });
    o.addEventListener("click", (e) => { if (e.target === o && downOn === o) closeIt(); });
    fields.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } });

    const SPEC = {
      count: [["n", "n (how many to choose from)"], ["r", "r (how many chosen)"]],
      binom: [["n", "n (trials)"], ["p", "p (chance of success each time)"], ["k", "k (successes)"]],
      normal: [["mu", "Mean μ"], ["sd", "Standard deviation σ"], ["a", "From (blank: no lower end)"], ["b", "To (blank: no upper end)"], ["pct", "Or: the value at percentile"]],
    };
    let kind = KINDS.some(([k]) => k === mode) ? mode : saved.kind || "count";
    const boxes = {};
    const tabBtns = {};
    const keep = () => {
      if (!Object.keys(boxes).length) return;
      saved[kind] = Object.fromEntries(Object.entries(boxes).map(([id, b]) => [id, b.value.trim().slice(0, 40)]));
      saved.kind = kind;
      try { localStorage.setItem("nh-prob", JSON.stringify(saved)); } catch { /* full */ }
    };
    const show = (k) => {
      keep();
      kind = k;
      for (const [id, b] of Object.entries(tabBtns)) { b.setAttribute("aria-selected", String(id === k)); b.classList.toggle("on", id === k); b.tabIndex = id === k ? 0 : -1; }
      fields.setAttribute("aria-labelledby", `prob-tab-${k}`);
      fields.replaceChildren(); out.replaceChildren(); foot.replaceChildren();
      for (const key of Object.keys(boxes)) delete boxes[key];
      for (const [id, label] of SPEC[k]) {
        const lab = el("label", "prob-field");
        lab.append(el("span", null, label));
        const inp = el("input", "text-in"); inp.type = "text"; inp.inputMode = "decimal"; inp.autocomplete = "off";
        inp.value = saved[k]?.[id] ?? "";
        lab.append(inp);
        boxes[id] = inp;
        fields.append(lab);
      }
    };
    for (const [k, label] of KINDS) {
      const b = el("button", "prob-tab", label); b.type = "button"; b.setAttribute("role", "tab");
      b.id = `prob-tab-${k}`; b.setAttribute("aria-controls", "prob-fields");
      b.onclick = () => { show(k); boxes[SPEC[k][0][0]].focus(); };
      tabBtns[k] = b; tabs.append(b);
    }
    tabs.addEventListener("keydown", (e) => {
      if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
      const i = KINDS.findIndex(([k]) => k === kind);
      const j = e.key === "Home" ? 0 : e.key === "End" ? KINDS.length - 1 : (i + (e.key === "ArrowRight" ? 1 : KINDS.length - 1)) % KINDS.length;
      show(KINDS[j][0]); tabBtns[KINDS[j][0]].focus(); e.preventDefault();
    });
    show(kind);

    const line = (label, value) => { const r = el("p", "prob-line"); r.append(el("strong", null, `${label}: `), document.createTextNode(value)); out.append(r); return r; };
    go.onclick = () => {
      out.replaceChildren(); foot.replaceChildren();
      keep();
      const raw = saved[kind];
      let said;
      try {
        if (kind === "count") {
          const n = whole(raw.n, "n", 5000), r = whole(raw.r, "r", 5000);
          const c = counting(n, r);
          if (r > n) line("Note", `r = ${r} is more than n = ${n}, so there are no ways to choose.`);
          line(`${n} choose ${r} (combinations, order doesn't matter)`, big(c.nCr));
          line(`Permutations of ${r} from ${n} (order matters)`, big(c.nPr));
          line(`${n}!`, big(c.nFact));
          said = `${n}C${r} = ${big(c.nCr)}, ${n}P${r} = ${big(c.nPr)}`;
        } else if (kind === "binom") {
          const n = whole(raw.n, "n", 100000), pr = num(raw.p, "p", false, true), k = whole(raw.k, "k", 100000);
          const b = binomial(n, pr, k);
          line(`P(X = ${k})`, pf(b.exact));
          line(`P(X ≤ ${k})`, pf(b.atMost));
          line(`P(X ≥ ${k})`, pf(b.atLeast));
          line(`P(X < ${k}) and P(X > ${k})`, `${pf(b.less)} and ${pf(b.more)}`);
          line("Mean and standard deviation", `np = ${sig(b.mean)}, √(np(1 − p)) = ${sig(b.sd)}`);
          said = `P(X = ${k}) = ${pf(b.exact)}, P(X ≤ ${k}) = ${pf(b.atMost)}, P(X ≥ ${k}) = ${pf(b.atLeast)}`;
        } else {
          const mu = num(raw.mu, "the mean"), sd = num(raw.sd, "the standard deviation");
          const pct = num(raw.pct, "the percentile", true, true);
          if (pct != null) {
            const q = /%$/.test(raw.pct) ? pct : pct / 100;
            if (!(sd > 0)) throw new Error("The standard deviation has to be more than 0.");
            const z = invPhi(q), v = mu + z * sd;
            line(`Value at the ${ordinal(q * 100)} percentile`, `${sig(v)} (z = ${p4(z)})`);
            if (!/%$/.test(raw.pct) && pct < 1) out.append(el("p", "msg-line", `That's the ${ordinal(q * 100)} percentile, near the very bottom. For the ${ordinal(pct * 100)}, type ${sig(pct * 100)}.`));
            said = `the ${ordinal(q * 100)} percentile is ${sig(v)} (z = ${p4(z)})`;
          }
          const a = num(raw.a, "From", true), b = num(raw.b, "To", true);
          if (a != null || b != null || pct == null) {
            if (a == null && b == null) throw new Error("Fill in From, To, or both (or a percentile).");
            const r = normal(mu, sd, a, b);
            const what = a != null && b != null ? `P(${sig(a)} < X < ${sig(b)})` : a != null ? `P(X > ${sig(a)})` : `P(X < ${sig(b)})`;
            line(what, `${pf(r.p)} (${sig(r.p * 100)}%)`);
            line("z-scores", [a != null ? `${sig(a)} is z = ${p4(r.za)}` : "", b != null ? `${sig(b)} is z = ${p4(r.zb)}` : ""].filter(Boolean).join(", "));
            said = (said ? said + "; " : "") + `${what} = ${pf(r.p)}`;
          }
        }
      } catch (e) { out.replaceChildren(el("p", "msg-line", `New Horizon couldn't work it out: ${e?.message || e}`)); return; }
      if (typeof els === "object" && els.prompt) {
        const ask = el("button", "btn-outline small", "Ask how it works"); ask.type = "button";
        ask.onclick = () => {
          closeIt();
          if (typeof NHShell === "object" && NHShell.shown !== "chat") NHShell.go("chat");
          const given = SPEC[kind].filter(([id]) => raw[id]).map(([id, label]) => `${label.replace(/ \(.*\)$/, "")} = ${raw[id]}`).join(", ");
          const topic = kind === "count" ? "this counting problem" : kind === "binom" ? "this binomial probability" : "this normal distribution problem";
          els.prompt.value = (els.prompt.value.trim() ? els.prompt.value.trimEnd() + "\n\n" : "") + `Show me step by step how to work out ${topic} by hand: ${given}.\n(My computer got ${said}.)`;
          els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
          els.prompt.focus();
        };
        foot.append(ask);
      }
    };
    boxes[SPEC[kind][0][0]].focus();
    return { boxes, go, out, show, close: closeIt };
  }

  window.NHProb = { counting, binomial, normal, phi, invPhi, open };
})();
