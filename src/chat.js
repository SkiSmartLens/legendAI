// New Horizon: how answers look and how they stream in (branch f-aud-chat).
// - A fuller, still safe Markdown: tables, nested lists, quotes, dividers, links, ~~ ~~, ~~~ fences, and
//   math drawn as real formulas by KaTeX (vendor/katex.min.js, MathML output, no fonts needed), with
//   common LaTeX turned into readable text when KaTeX is missing or the formula is still being written. Everything is escaped first; the only tags
//   made are a fixed list, and links only for http(s) addresses.
// - Light code colouring and a Wrap button on code blocks.
// - Links open in the computer's own browser, never inside the app window.
// - A painter that redraws a streaming answer at most once per frame (less often for long answers).
// - Notes under answers that were cut off by their length limit.
// main.js reaches this file through window.NHChat and the nhCodeTools hook, and works without it.
(() => {
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // ---------------- LaTeX, as readable text ----------------
  const SYM = {
    times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠",
    approx: "≈", equiv: "≡", sim: "∼", simeq: "≃", cong: "≅", propto: "∝", infty: "∞", sum: "∑", prod: "∏", int: "∫",
    oint: "∮", partial: "∂", nabla: "∇", to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", Leftarrow: "⇐",
    leftrightarrow: "↔", Leftrightarrow: "⇔", iff: "⇔", implies: "⇒", mapsto: "↦", in: "∈", notin: "∉", ni: "∋",
    subset: "⊂", subseteq: "⊆", supset: "⊃", supseteq: "⊇", cup: "∪", cap: "∩", setminus: "∖", emptyset: "∅",
    varnothing: "∅", forall: "∀", exists: "∃", neg: "¬", lnot: "¬", land: "∧", wedge: "∧", lor: "∨", vee: "∨",
    oplus: "⊕", otimes: "⊗", circ: "∘", bullet: "•", degree: "°", angle: "∠", perp: "⊥", parallel: "∥", mid: "∣",
    ldots: "…", cdots: "⋯", dots: "…", vdots: "⋮", ddots: "⋱", prime: "′", hbar: "ħ", ell: "ℓ", Re: "ℜ", Im: "ℑ",
    aleph: "ℵ", therefore: "∴", because: "∵", langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈",
    rceil: "⌉", vert: "|", lvert: "|", rvert: "|", Vert: "‖", star: "⋆", ast: "∗", checkmark: "✓", square: "□",
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ",
    vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ",
    sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ",
    Omega: "Ω", "%": "%", $: "$", "&": "&", "#": "#", _: "_", "{": "{", "}": "}", "\\": " ", ",": " ", ";": " ",
    ":": " ", "!": "", " ": " ", quad: "  ", qquad: "   ", lim: "lim", sin: "sin", cos: "cos", tan: "tan", log: "log",
    ln: "ln", exp: "exp", max: "max", min: "min", det: "det", gcd: "gcd", mod: "mod", bmod: "mod", pmod: "mod",
  };
  const BB = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", P: "ℙ" };
  const DROP = new Set(["left", "right", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "displaystyle",
    "textstyle", "limits", "nolimits", "nonumber", "notag", "mathstrut", "middle"]);
  const TEXTLIKE = new Set(["text", "mathrm", "textrm", "mathbf", "textbf", "mathit", "textit", "mathsf", "mathtt",
    "operatorname", "mbox", "hbox", "mathcal", "mathscr", "mathfrak", "boldsymbol", "bm", "textnormal", "emph"]);

  /** One argument after a command: {…} (balanced) or a single character / command. */
  function readArg(s, i) {
    while (s[i] === " ") i++;
    if (s[i] === "{") {
      let depth = 0;
      for (let j = i; j < s.length; j++) {
        if (s[j] === "\\") { j++; continue; }
        if (s[j] === "{") depth++;
        else if (s[j] === "}" && --depth === 0) return { arg: s.slice(i + 1, j), end: j + 1 };
      }
      return { arg: s.slice(i + 1), end: s.length };
    }
    if (s[i] === "\\") {
      const m = /^\\([A-Za-z]+|.)/.exec(s.slice(i));
      if (m) return { arg: m[0], end: i + m[0].length };
    }
    return { arg: s[i] || "", end: i + 1 };
  }
  const simple = (h) => /^[\w.′]{1,6}$/.test(h.replace(/<[^>]+>/g, "")) && !/[<]/.test(h.replace(/<\/?(sup|sub)>/g, ""));

  /** LaTeX source -> safe HTML (only <sup>, <sub>, <span class="math-box">). */
  function mathHtml(s) {
    let out = "";
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (c === "\\") {
        const m = /^\\([A-Za-z]+|.)/.exec(s.slice(i));
        if (!m) { i++; continue; }
        const name = m[1];
        i += m[0].length;
        if (name === "frac" || name === "dfrac" || name === "tfrac" || name === "cfrac") {
          const a = readArg(s, i), b = readArg(s, a.end);
          i = b.end;
          const top = mathHtml(a.arg), bottom = mathHtml(b.arg);
          out += `${simple(top) ? top : `(${top})`}⁄${simple(bottom) ? bottom : `(${bottom})`}`;
        } else if (name === "sqrt") {
          let root = "";
          if (s[i] === "[") { const close = s.indexOf("]", i); if (close > 0) { root = s.slice(i + 1, close); i = close + 1; } }
          const a = readArg(s, i);
          i = a.end;
          const inner = mathHtml(a.arg);
          out += (root ? `<sup>${mathHtml(root)}</sup>` : "") + (simple(inner) ? `√${inner}` : `√(${inner})`);
        } else if (name === "boxed" || name === "fbox") {
          const a = readArg(s, i);
          i = a.end;
          out += `<span class="math-box">${mathHtml(a.arg)}</span>`;
        } else if (name === "mathbb") {
          const a = readArg(s, i);
          i = a.end;
          out += (Object.hasOwn(BB, a.arg.trim()) && BB[a.arg.trim()]) || esc(a.arg);
        } else if (TEXTLIKE.has(name)) {
          const a = readArg(s, i);
          i = a.end;
          out += name.startsWith("text") || name === "mbox" || name === "hbox" ? esc(a.arg) : mathHtml(a.arg);
        } else if (name === "overline" || name === "bar" || name === "hat" || name === "vec" || name === "tilde" || name === "dot") {
          const a = readArg(s, i);
          i = a.end;
          out += mathHtml(a.arg) + ({ overline: "̅", bar: "̄", hat: "̂", vec: "⃗", tilde: "̃", dot: "̇" })[name];
        } else if (name === "begin" || name === "end") {
          const a = readArg(s, i); // environment name: matrices and cases read as rows
          i = a.end;
        } else if (DROP.has(name)) {
          /* sizing words: nothing to show */
        } else if (Object.hasOwn(SYM, name)) out += esc(SYM[name]); // not "constructor" from Object
        else out += esc(name);
      } else if (c === "^" || c === "_") {
        const a = readArg(s, i + 1);
        i = a.end;
        const tag = c === "^" ? "sup" : "sub";
        out += `<${tag}>${mathHtml(a.arg)}</${tag}>`;
      } else if (c === "{") {
        const a = readArg(s, i);
        i = a.end;
        out += mathHtml(a.arg);
      } else if (c === "}") i++;
      else if (c === "&") { out += " "; i++; }
      else { out += esc(c); i++; }
    }
    return out;
  }

  // ---------------- LaTeX, as real formulas ----------------
  // KaTeX writes MathML, which Windows (WebView2), Mac and Linux web views all draw. It is asked for no
  // links, classes or styles of its own (trust off), so what it makes is plain MathML markup. A formula
  // KaTeX can't read (often one still streaming in) falls back to the readable text above.
  const texMade = new Map();
  function texHtml(src, display) {
    const k = window.katex;
    src = String(src).trim();
    if (!k || !src || src.length > 6000) return null;
    const key = (display ? "D" : "I") + src;
    if (texMade.has(key)) return texMade.get(key);
    const opts = { output: "mathml", displayMode: display, throwOnError: true, strict: "ignore", trust: false, maxSize: 20, maxExpand: 300 };
    let html = null;
    const tries = [src];
    // Lines (\\) or columns (&) outside any \begin…\end: show them as lined-up rows.
    if (display && /\\\\|&/.test(src) && !/\\begin\s*\{/.test(src)) tries.unshift(`\\begin{${/&/.test(src) ? "aligned" : "gathered"}}${src}\\end{${/&/.test(src) ? "aligned" : "gathered"}}`);
    for (const t of tries) {
      try { html = k.renderToString(t, opts); break; } catch { /* next try, then the readable text */ }
    }
    // <menclose> (\boxed, \cancel, an array's \hline) is not drawn by every web view: a plain row with a class
    // does the same job (a box, a strike, or the borders it names).
    if (html) {
      html = html.replace(/<menclose notation="([^"]*)">/g, (_, n) => {
        const ns = n.split(/\s+/);
        const cls = ns.includes("box") || ns.includes("roundedbox") ? "math-boxed"
          : ns.some((x) => /strike$/.test(x)) ? "math-struck"
          : ns.filter((x) => /^(top|bottom|left|right)$/.test(x)).map((x) => "math-b" + x).join(" ");
        return `<mrow class="math-enclose${cls ? " " + cls : ""}">`;
      }).replace(/<\/menclose>/g, "</mrow>");
    }
    if (texMade.size > 600) texMade.clear();
    texMade.set(key, html);
    return html;
  }
  const mathInline = (m) => texHtml(m, false) || `<span class="math">${mathHtml(m)}</span>`;

  // ---------------- inline Markdown ----------------
  const SAFE_URL = /^(https?:\/\/[^\s<>"'`\u0000]+)$/i; // \u0000 marks held code or math: never part of an address
  function linkHtml(text, url, textIsHtml) {
    const clean = url;
    if (!SAFE_URL.test(clean)) return null;
    let host = "";
    try { host = new URL(clean).host; } catch { return null; }
    const label = textIsHtml ? text : esc(text);
    // Show the real address when the words say something else, so a link can't pretend to go elsewhere.
    // The words count as the address only when, read as an address, they have that host (or one under it):
    // "support.apple.com" over le.com still shows "(le.com)".
    const plainLabel = label.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim().toLowerCase();
    const bare = (h) => h.toLowerCase().replace(/^www\./, "");
    let labelHost = "";
    if (/^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(plainLabel)) {
      try { labelHost = bare(new URL(/^https?:\/\//i.test(plainLabel) ? plainLabel : `https://${plainLabel}`).host); } catch { labelHost = ""; }
    }
    const same = labelHost && (labelHost === bare(host) || labelHost.endsWith("." + bare(host)));
    const shown = same ? "" : ` <span class="link-host">(${esc(host)})</span>`;
    return `<a class="md-link" href="${esc(clean)}" target="_blank" rel="noopener noreferrer" title="${esc(clean)}">${label}</a>${shown}`;
  }

  function inline(src) {
    const keep = [];
    const hold = (html) => `\u0000${keep.push(html) - 1}\u0000`;
    let t = String(src).replace(/\u0000/g, "");
    // Code first: nothing inside it is touched.
    t = t.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, _f, code) => hold(`<code>${esc(code.replace(/^ (.*) $/, "$1"))}</code>`));
    // Math: \( … \), and $ … $ only when it holds TeX (so "$5 and $10" stays money).
    t = t.replace(/\\\((.+?)\\\)/g, (_, m) => hold(mathInline(m)));
    // $$ … $$ inside a line, only with TeX in it ("($$) or ($$$)" price tiers stay text)
    t = t.replace(/(^|[^\\$\w])\$\$(?![\s$])([^$\n]*?[\\^_{][^$\n]*?[^\s$])\$\$/g, (_, pre, m) => pre + hold(mathInline(m)));
    t = t.replace(/(^|[^\\$\w])\$(?![\s$])([^$\n]*?[\\^_{][^$\n]*?)\$(?![\w$])/g, (all, pre, m) =>
      /\s$/.test(m) ? all : pre + hold(mathInline(m)));
    // Links: [words](https://…) and bare https:// addresses.
    t = t.replace(/\[([^\]\n]+)\]\(\s*<?([^()\s<>\u0000]+(?:\([^()\s\u0000]*\)[^()\s<>\u0000]*)?)>?(?:\s+"[^"]*")?\s*\)/g, (all, text, url) => {
      const h = linkHtml(fmt(text), url, true);
      return h ? hold(h) : all;
    });
    t = t.replace(/(^|[\s(])(https?:\/\/[^\s<>"'`\u0000]+[^\s<>"'`.,;:!?)\]\u0000])/g, (all, pre, url) => {
      const h = linkHtml(url, url, false);
      return h ? pre + hold(h) : all;
    });
    t = fmt(t);
    while (/\u0000\d+\u0000/.test(t)) t = t.replace(/\u0000(\d+)\u0000/g, (_, n) => keep[n]);
    return t;
  }

  /** Escape plain text and apply emphasis (placeholders made by inline() pass through untouched). */
  function fmt(t) {
    return esc(t)
      .replace(/\\\$/g, "$")
      .replace(/\\(times|cdot|div|le|ge|neq|approx|pm|to|infty|leq|geq)\b/g, (_, k) => SYM[k])
      .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^\w])__(?=\S)([^_\n]*?\S)__(?!\w)/g, "$1<strong>$2</strong>")
      .replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g, "$1<em>$2</em>")
      .replace(/(^|[^\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?!\w)/g, "$1<em>$2</em>")
      .replace(/~~(?=\S)([^~\n]*?\S)~~/g, "<del>$1</del>");
  }

  // ---------------- block Markdown ----------------
  const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
  const ITEM = /^(\s*)([-*+•]|\d{1,9}[.)])\s+(.*)$/;
  const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
  const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$|^\s*\|\s*:?-{1,}:?\s*\|\s*$/;
  const cells = (line) => {
    let s = line.trim();
    if (s.startsWith("|")) s = s.slice(1);
    if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
    const out = [];
    let cur = "", code = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === "\\" && s[i + 1] === "|") { cur += "|"; i++; continue; }
      if (ch === "`") code = !code;
      if (ch === "|" && !code) { out.push(cur.trim()); cur = ""; continue; }
      cur += ch;
    }
    out.push(cur.trim());
    return out;
  };

  function codeBlock(lang, body, closed = true) {
    const l = String(lang || "").toLowerCase().replace(/[^\w+#.-]/g, "").slice(0, 20);
    if ((l === "graph" || l === "plot") && window.NHGraph && closed) { // graph.js: drawn once the block is complete
      const g = window.NHGraph.block(body);
      if (g) return g;
    }
    if (l === "chart" && window.NHChart && closed) { // chart.js: bars, a line or a pie
      const c = window.NHChart.block(body);
      if (c) return c;
    }
    return `<pre class="code-block" data-lang="${l}"><code>${esc(body.replace(/\n$/, ""))}</code></pre>`;
  }

  function markdown(src) {
    const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let para = [];
    const lists = []; // [{type, indent}], each with an open <li>
    let blankInList = false;
    const flush = () => { if (para.length) { out.push(`<p>${para.map(inline).join("<br>")}</p>`); para = []; } };
    const closeList = () => { const l = lists.pop(); out.push(`</li></${l.type}>`); };
    const closeLists = (n = 0) => { while (lists.length > n) closeList(); blankInList = false; };
    const openList = (type, indent, start) => {
      lists.push({ type, indent });
      out.push(type === "ol" && start !== 1 ? `<ol start="${start}">` : `<${type}>`);
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let m;
      // Code fences (``` or ~~~, 3 or more, possibly indented inside a list). An open fence at the end
      // (still streaming) shows everything after it as code.
      if ((m = FENCE.exec(line))) {
        flush();
        const indent = m[1].length;
        if (lists.length && indent < lists[lists.length - 1].indent + 2 && !blankInList) { /* fence right under an item: stays in it */ }
        else if (lists.length && (indent < lists[lists.length - 1].indent + 2)) closeLists();
        const marker = m[2];
        const body = [];
        let j = i + 1;
        for (; j < lines.length; j++) {
          const close = /^\s*(`{3,}|~{3,})\s*$/.exec(lines[j]);
          if (close && close[1][0] === marker[0] && close[1].length >= marker.length) break;
          body.push(indent ? lines[j].replace(new RegExp(`^ {0,${indent}}`), "") : lines[j]);
        }
        out.push(codeBlock(m[3], body.join("\n"), j < lines.length));
        i = j;
        blankInList = false;
        continue;
      }
      if (!line.trim()) { flush(); if (lists.length) blankInList = true; continue; }
      // Display math: $$ … $$ or \[ … \] (one line or several).
      if ((m = /^\s*(\$\$|\\\[)(.*)$/.exec(line)) && (/^\s*$|[\\^_{}]/.test(m[2]) || lines.slice(i).join("\n").indexOf(m[1] === "$$" ? "$$" : "\\]", line.indexOf(m[1]) + 2) >= 0)) {
        const endTok = m[1] === "$$" ? "$$" : "\\]";
        let body = m[2], j = i;
        let at = body.indexOf(endTok);
        while (at < 0 && j + 1 < lines.length) { j++; body += "\n" + lines[j]; at = body.indexOf(endTok); }
        const rest = at >= 0 ? body.slice(at + endTok.length).trim() : "";
        if (at >= 0) body = body.slice(0, at);
        flush(); if (!lists.length || blankInList) closeLists();
        const drawn = at >= 0 ? texHtml(body, true) : null; // a formula still streaming in stays text until it ends
        out.push(drawn ? `<div class="math-block math-drawn">${drawn}</div>`
          : `<div class="math-block">${mathHtml(body.replace(/\\\\\s*/g, "\n").trim()).replace(/\n/g, "<br>")}</div>`);
        if (rest) para.push(rest);
        i = j;
        continue;
      }
      if ((m = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line))) { // a closing ### only after a space: "C#" stays
        flush(); closeLists();
        const h = Math.min(m[1].length + 2, 6);
        out.push(`<h${h}>${inline(m[2])}</h${h}>`);
        continue;
      }
      if (HR.test(line) && !ITEM.exec(line)?.[3]) { flush(); closeLists(); out.push("<hr>"); continue; }
      if (/^\s{0,3}>/.test(line)) {
        flush(); closeLists();
        const quote = [];
        let j = i;
        for (; j < lines.length && /^\s{0,3}>/.test(lines[j]); j++) quote.push(lines[j].replace(/^\s{0,3}> ?/, ""));
        out.push(`<blockquote>${markdown(quote.join("\n"))}</blockquote>`);
        i = j - 1;
        continue;
      }
      // Tables: a row of | cells | followed by a |---|---| line.
      if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
        flush(); closeLists();
        const head = cells(line);
        const align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : ""));
        const th = head.map((c, k) => `<th${align[k] ? ` class="al-${align[k]}"` : ""}>${inline(c)}</th>`).join("");
        const rows = [];
        let j = i + 2;
        for (; j < lines.length && lines[j].includes("|") && lines[j].trim(); j++) {
          const r = cells(lines[j]);
          rows.push(`<tr>${head.map((_, k) => `<td${align[k] ? ` class="al-${align[k]}"` : ""}>${inline(r[k] || "")}</td>`).join("")}</tr>`);
        }
        out.push(`<div class="table-wrap"><table><thead><tr>${th}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`);
        i = j - 1;
        continue;
      }
      if ((m = ITEM.exec(line))) {
        flush();
        const indent = m[1].replace(/\t/g, "    ").length;
        const type = /\d/.test(m[2]) ? "ol" : "ul";
        while (lists.length && indent < lists[lists.length - 1].indent - 1) closeList();
        const top = lists[lists.length - 1];
        if (top && indent < top.indent + 2) {
          if (top.type !== type) { closeList(); openList(type, indent, parseInt(m[2], 10)); }
          else out.push("</li>");
        } else openList(type, indent, parseInt(m[2], 10));
        out.push(`<li>${inline(m[3])}`);
        blankInList = false;
        continue;
      }
      if (lists.length) {
        const indent = /^\s*/.exec(line)[0].replace(/\t/g, "    ").length;
        if (indent >= lists[lists.length - 1].indent + 2 || (!blankInList && indent > 0)) {
          out.push((blankInList ? "<br><br>" : "<br>") + inline(line.trim()));
          blankInList = false;
          continue;
        }
        if (!blankInList) { out.push("<br>" + inline(line.trim())); continue; } // a wrapped item line
        closeLists();
      }
      para.push(line);
    }
    flush(); closeLists();
    return out.join("");
  }

  // ---------------- code colouring ----------------
  const KEYWORDS = new Set(("abstract and as assert async await break case catch class const continue def default defer del delete do elif else " +
    "enum except export extends false final finally fn for from func function go goto if impl import in instanceof interface is lambda " +
    "let loop match mod module mut new nil none not null of or package pass private protected pub public raise ref return self " +
    "static struct super switch then this throw throws trait true try type typeof undefined union unsafe use using var void " +
    "where while with yield True False None echo fi done esac local elseif end begin until unless require println " +
    "select insert update delete into values create table drop alter join left right inner outer on group order by having limit " +
    "int float double char bool boolean string str long short unsigned signed auto u8 u16 u32 u64 i8 i16 i32 i64 usize isize f32 f64").split(" "));
  const FAMILY = {
    c: ["js", "javascript", "ts", "typescript", "jsx", "tsx", "java", "c", "cpp", "c++", "h", "hpp", "cs", "csharp", "go", "rust", "rs",
      "kotlin", "kt", "swift", "php", "scala", "dart", "json", "css", "scss", "less"],
    hash: ["py", "python", "sh", "bash", "shell", "zsh", "ps1", "powershell", "rb", "ruby", "yaml", "yml", "toml", "r", "perl", "pl",
      "dockerfile", "makefile", "ini", "conf"],
    sql: ["sql", "lua", "haskell", "hs"],
    markup: ["html", "xml", "svg", "vue", "xhtml"],
  };
  const famOf = (lang) => Object.keys(FAMILY).find((f) => FAMILY[f].includes(lang)) || "";
  const RX = {
    c: /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\.|[^`\\])*`?)|(\b(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)|([A-Za-z_$][\w$]*)/g,
    hash: /(#[^\n]*)|("""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|([A-Za-z_][\w]*)/g,
    sql: /(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:''|[^'\n])*'?|"(?:\\.|[^"\\\n])*"?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][\w]*)/g,
  };
  // Coloured code is remembered by its text, so redrawing a chat doesn't colour its code again (n-perf).
  const hlMemo = new Map();
  let hlChars = 0;
  function highlight(code, lang) {
    const key = lang + "\u0000" + code;
    if (hlMemo.has(key)) { const v = hlMemo.get(key); hlMemo.delete(key); hlMemo.set(key, v); return v; }
    const html = highlightNow(code, lang);
    if (html && code.length > 200) {
      hlMemo.set(key, html);
      hlChars += key.length + html.length;
      for (const [k, v] of hlMemo) { if (hlChars < 3e6) break; hlMemo.delete(k); hlChars -= k.length + v.length; }
    }
    return html;
  }
  function highlightNow(code, lang) {
    const fam = famOf(String(lang || "").toLowerCase());
    if (!fam || code.length > 30000) return null;
    if (fam === "markup") {
      const mrx = /(<!--[\s\S]*?(?:-->|$))|(<\/?)([A-Za-z][\w:-]*)|([\w:-]+)=("[^"\n]*"|'[^'\n]*')/g;
      let out = "", last = 0, m;
      while ((m = mrx.exec(code))) {
        out += esc(code.slice(last, m.index));
        if (m[1]) out += `<span class="tk-c">${esc(m[1])}</span>`;
        else if (m[3]) out += `${esc(m[2])}<span class="tk-k">${esc(m[3])}</span>`;
        else out += `<span class="tk-a">${esc(m[4])}</span>=<span class="tk-s">${esc(m[5])}</span>`;
        last = m.index + m[0].length;
      }
      return out + esc(code.slice(last));
    }
    const rx = new RegExp(RX[fam].source, "g");
    let out = "", last = 0, m;
    while ((m = rx.exec(code))) {
      out += esc(code.slice(last, m.index));
      const [all, com, str, num, word] = m;
      if (com) out += `<span class="tk-c">${esc(com)}</span>`;
      else if (str) out += `<span class="tk-s">${esc(str)}</span>`;
      else if (num) out += `<span class="tk-n">${esc(num)}</span>`;
      else if (word && KEYWORDS.has(fam === "sql" ? word.toLowerCase() : word)) out += `<span class="tk-k">${esc(word)}</span>`;
      else out += esc(all);
      last = m.index + all.length;
      if (!all) rx.lastIndex++;
    }
    return out + esc(code.slice(last));
  }

  /** main.js setAnswer calls this for each code block: colours it and adds Wrap. */
  window.nhCodeTools = (pre, tools) => {
    const code = pre.querySelector("code");
    const html = code && highlight(code.textContent, pre.dataset.lang);
    if (html != null) code.innerHTML = html;
    const wrap = document.createElement("button");
    wrap.type = "button";
    wrap.className = "code-copy code-wrap";
    wrap.textContent = "Wrap";
    wrap.title = "Wrap long lines";
    wrap.setAttribute("aria-pressed", "false");
    wrap.onclick = () => {
      const on = pre.classList.toggle("wrap");
      wrap.setAttribute("aria-pressed", String(on));
    };
    tools.appendChild(wrap);
  };

  // ---------------- links open outside the app ----------------
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.("a.md-link");
    if (!a) return;
    e.preventDefault();
    const url = a.getAttribute("href");
    if (!SAFE_URL.test(url)) return;
    const inv = window.__TAURI__?.core?.invoke;
    if (inv) inv("web_open", { url }).catch((err) => window.setToast?.(String(err)));
    else window.open(url, "_blank", "noopener,noreferrer");
  });

  // ---------------- streaming: redraw at most once per frame ----------------
  /** paint(): call as often as you like; fn runs at most once per animation frame (just before the
   *  screen is drawn), or every 4x its own cost when a redraw is slow. A hidden window draws nothing
   *  until it shows again; flush() draws at once (the answer finished). */
  function painter(fn) {
    let pending = false, timer = null, frame = 0, next = 0;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : null;
    const run = () => {
      clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
      timer = null; frame = 0; pending = false;
      const t0 = performance.now();
      fn();
      const cost = performance.now() - t0;
      next = cost > 4 ? performance.now() + cost * 4 : 0;
    };
    const toFrame = () => { timer = null; if (raf) frame = raf(run); else run(); };
    return {
      schedule() {
        if (pending) return;
        pending = true;
        const wait = next - performance.now();
        if (wait > 1 || !raf) timer = setTimeout(toFrame, Math.max(wait, raf ? 0 : 16));
        else toFrame();
      },
      flush() {
        if (pending) run();
      },
    };
  }

  // ---------------- notes under answers ----------------
  const CUT_ANSWER = "This answer hit its length limit for this effort level, so it stops early.";
  const CUT_THINKING = "It ran out of room while thinking, before it could answer. Try again, or choose a lower effort for a quicker answer.";
  function cutNote(it, retry) {
    const p = document.createElement("p");
    p.className = "loop-note cut-note";
    p.append((it.cut === "broke" ? `The answer was cut off: ${it.cutWhy || "the connection to the model ended"}` : it.cut === "thinking" ? CUT_THINKING : CUT_ANSWER) + " ");
    if (retry) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "Try again";
      b.onclick = retry;
      p.appendChild(b);
    }
    return p;
  }
  if (typeof nhDecorators !== "undefined") {
    nhDecorators.push((bubble, it) => {
      if (it.role !== "assistant" || !it.cut || it.looped) return;
      const last = current.items[current.items.length - 1] === it && current.mode !== "work";
      bubble.appendChild(cutNote(it, last && typeof retryLast === "function" ? () => retryLast() : null));
    });
  }

  /** "Thought for 12 seconds" */
  function thoughtLabel(secs) {
    if (!secs) return "Thought it through";
    if (secs < 60) return `Thought for ${secs} second${secs === 1 ? "" : "s"}`;
    const m = Math.round(secs / 60);
    return `Thought for ${m} minute${m === 1 ? "" : "s"}`;
  }

  window.NHChat = { markdown, inline, mathHtml, texHtml, highlight, painter, cutNote, thoughtLabel, CUT_ANSWER, CUT_THINKING };
})();
