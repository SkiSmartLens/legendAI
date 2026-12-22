// New Horizon 0.8: citations. Paste links (or type a source's details) and New Horizon writes the citation in
// MLA 9, APA 7 or Chicago, from the page's own details (websearch.rs web_meta reads its title, authors, site
// and date from its tags), formatted here by the style's rules rather than by a model, so names, dates and
// punctuation are the same every time. A project keeps its sources (project.sources) and its works-cited list
// can be copied (with italics), put in the canvas or saved as a Word document with hanging indents.
// Go anywhere → "Cite a web page", and a project's page → Sources.
(() => {
  "use strict";
  const call = window.__TAURI__?.core?.invoke;
  const STYLES = { mla: "MLA 9", apa: "APA 7", chicago: "Chicago" };
  const MLA_MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  /** "2024-10-03T08:00Z", "2024-10", "October 3, 2024" → {y, m, d} (m and d may be missing). */
  function parseDate(s) {
    const t = String(s || "").trim();
    if (!t) return null;
    let m = t.match(/^(\d{4})(?:[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?)?/);
    if (m) {
      const mo = m[2] && +m[2] >= 1 && +m[2] <= 12 ? +m[2] : null;
      return { y: +m[1], m: mo, d: mo && m[3] && +m[3] >= 1 && +m[3] <= 31 ? +m[3] : null };
    }
    m = t.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})/);
    if (m) {
      const i = MONTHS.findIndex((x) => x.toLowerCase().startsWith(m[1].toLowerCase().slice(0, 3)));
      if (i >= 0) return { y: +m[3], m: i + 1, d: +m[2] };
    }
    m = t.match(/(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{4})/);
    if (m) {
      const i = MONTHS.findIndex((x) => x.toLowerCase().startsWith(m[2].toLowerCase().slice(0, 3)));
      if (i >= 0) return { y: +m[3], m: i + 1, d: +m[1] };
    }
    m = t.match(/\b(19|20)\d{2}\b/);
    return m ? { y: +m[0], m: null, d: null } : null;
  }

  const SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv|v)$/i;
  const DEGREE = /^(ph\.?d\.?|m\.?d\.?|md|phd|mba|ma|ms|msc|bsc|ba|bs|rn|esq\.?|dds|dvm|jd|edd|psyd|mph|cpa)$/i;
  /** A person's name split into {first, last, suffix}; an organization (or one word) stays whole as {org}.
   *  Degrees (PhD, MD) are left out; Jr. and III are kept as the suffix. */
  function splitName(n) {
    let t = String(n || "").replace(/\s+/g, " ").trim();
    if (!t) return null;
    // Degrees and a suffix at the end, after a comma or not: "Martin Luther King, Jr.", "Jane Doe, PhD".
    let suffix = "";
    for (;;) {
      const m = t.match(/,?\s+([A-Za-z.]+)$/);
      if (!m || t.split(/[\s,]+/).length <= 2 && !/,/.test(t)) break;
      if (DEGREE.test(m[1])) { t = t.slice(0, m.index).trim(); continue; }
      if (SUFFIX.test(m[1]) && !suffix) { suffix = /^(jr|sr)\.?$/i.test(m[1]) ? m[1][0].toUpperCase() + m[1].slice(1, 2).toLowerCase() + "." : m[1].toUpperCase(); t = t.slice(0, m.index).trim(); continue; }
      break;
    }
    if (/,/.test(t) && !/\b(inc|llc|ltd)\b/i.test(t)) {
      const [last, first] = t.split(",").map((x) => x.trim());
      return { first, last, suffix };
    }
    const words = t.split(" ");
    // A group's name: a long one joined by "and", "of" or "for", or with a word groups use.
    if (words.length >= 4 && /\s(and|of|for|the|on)\s/i.test(t)) return { org: t };
    if (words.length < 2 || /\b(staff|team|centers?|centre|editors?|news|press|university|institute|association|society|department|agency|inc|llc|ltd|foundation|council|organization|organisation|reuters|associated)\b/i.test(t)) return { org: t };
    const particles = new Set(["van", "von", "de", "da", "del", "der", "di", "la", "le", "du", "st."]);
    let i = words.length - 1;
    while (i > 1 && particles.has(words[i - 1].toLowerCase())) i--;
    return { first: words.slice(0, i).join(" "), last: words.slice(i).join(" "), suffix };
  }
  /** APA initials: "J. R. R." from "J.R.R.", "J.-P." from "Jean-Paul". */
  const initials = (first) => String(first || "").split(/\s+/).filter(Boolean).map((w) => w.split("-").map((h) => h.split(".").filter(Boolean).map((x) => `${x[0].toUpperCase()}.`).join(" ")).join("-")).join(" ");
  /** "." after a title unless it already ends in . ? or ! */
  const stop = (t) => (/[.?!]$/.test(String(t).replace(/\*$/, "")) ? t : `${t}.`);
  const endDot = (t) => (/[.?!]$/.test(t) ? t : `${t}.`);
  const sentenceCase = (t) => {
    // APA titles: first word, words after a colon, and proper-looking words (all capitals, names) keep their capitals.
    const words = String(t).split(" ");
    return words.map((w, i) => {
      const afterColon = i > 0 && /[:?!]$/.test(words[i - 1]);
      if (i === 0 || afterColon) return w[0] ? w[0].toUpperCase() + w.slice(1) : w;
      if (/^i([’'][a-z]+)?$/i.test(w)) return "I" + w.slice(1); // "I", "I'm"
      if (/^[A-Z0-9]{2,}$/.test(w.replace(/[^\w]/g, "")) || /[a-z][A-Z]/.test(w)) return w;
      return w.toLowerCase();
    }).join(" ");
  };
  /** MLA and Chicago titles: major words capitalized, small ones (a, of, the…) lower unless first or last. */
  const SMALL = new Set("a an the and but or for nor so yet as at by in of off on per to up via vs".split(" "));
  const titleCase = (t) => {
    const words = String(t).split(" ");
    return words.map((w, i) => {
      const bare = w.replace(/^[^\p{L}]+/u, "").toLowerCase();
      const edge = i === 0 || i === words.length - 1 || /[:?!—]$/.test(words[i - 1] || "");
      if (!edge && SMALL.has(bare.replace(/[^\p{L}]+$/u, ""))) return w.toLowerCase();
      return w.replace(/\p{L}/u, (c) => c.toUpperCase());
    }).join(" ");
  };
  const cleanUrl = (u) => (/doi\.org\//.test(u) ? String(u) : String(u || "").replace(/^https?:\/\//, ""));
  const accessed = () => new Date();

  /**
   * One citation as text with *italics* marked (for Markdown, the canvas and Word). `src`: {title, authors[],
   * site, date, url, doi, journal, volume, issue, pages, accessed}.
   */
  function format(src, style = "mla") {
    // An author with the site's own name is the group that runs it.
    const names = (src.authors || []).map((a) => (src.site && String(a).trim().toLowerCase() === String(src.site).trim().toLowerCase() ? { org: String(a).trim() } : splitName(a))).filter(Boolean);
    const d = parseDate(src.date);
    const rawTitle = String(src.title || "").trim() || "[title missing]";
    const title = style === "apa" ? rawTitle : titleCase(rawTitle);
    const site = String(src.site || "").trim();
    const journal = String(src.journal || "").trim();
    const doi = String(src.doi || "").trim();
    const doiCore = doi.includes("10.") ? doi.slice(doi.indexOf("10.")) : "";
    const url = doiCore ? `https://doi.org/${doiCore}` : String(src.url || "").trim();
    const acc = src.accessed ? new Date(src.accessed) : accessed();
    const nameFirst = (n) => (n.org ? n.org : `${n.last}, ${n.first}${n.suffix ? `, ${n.suffix}` : ""}`);
    const nameNatural = (n) => (n.org ? n.org : `${n.first} ${n.last}${n.suffix ? `, ${n.suffix}` : ""}`);
    if (style === "apa") {
      const apaName = (n) => (n.org ? n.org : `${n.last}, ${initials(n.first)}${n.suffix ? `, ${n.suffix}` : ""}`);
      let who = "";
      if (names.length === 1) who = apaName(names[0]);
      else if (names.length === 2) who = `${apaName(names[0])}, & ${apaName(names[1])}`;
      else if (names.length > 2 && names.length <= 20) who = `${names.slice(0, -1).map(apaName).join(", ")}, & ${apaName(names[names.length - 1])}`;
      else if (names.length > 20) who = `${names.slice(0, 19).map(apaName).join(", ")}, . . . ${apaName(names[names.length - 1])}`;
      const when = d ? `(${d.y}${d.m ? `, ${MONTHS[d.m - 1]}${d.d ? ` ${d.d}` : ""}` : ""})` : "(n.d.)";
      if (journal) {
        // Journal articles: the year only.
        const year = d ? `(${d.y})` : "(n.d.)";
        const vol = src.volume ? `, *${src.volume}*${src.issue ? `(${src.issue})` : ""}` : "";
        const pages = src.pages ? `, ${src.pages}` : "";
        const lead = who ? `${endDot(who)} ${year}.` : `${stop(sentenceCase(title))} ${year}.`;
        return `${lead}${who ? ` ${stop(sentenceCase(title))}` : ""} *${journal}*${vol}${pages}.${url ? ` ${url}` : ""}`;
      }
      // A web page: the title in italics; the site after it unless it is the author.
      const siteBit = site && !(names.length === 1 && names[0].org === site) ? ` ${endDot(site)}` : "";
      const t2 = sentenceCase(title).replace(/\.$/, "");
      if (!who) return `${stop(`*${t2}*`)} ${when}.${siteBit}${url ? ` ${url}` : ""}`;
      return `${endDot(who)} ${when}. ${stop(`*${t2}*`)}${siteBit}${url ? ` ${url}` : ""}`;
    }
    if (style === "chicago") {
      let who = "";
      if (names.length === 1) who = nameFirst(names[0]);
      else if (names.length === 2) who = `${nameFirst(names[0])}, and ${nameNatural(names[1])}`;
      // Bibliography (Chicago 17): up to 10 authors all listed; past that the first 7 and et al.
      else if (names.length >= 3 && names.length <= 10) who = `${nameFirst(names[0])}, ${names.slice(1, -1).map(nameNatural).join(", ")}, and ${nameNatural(names[names.length - 1])}`;
      else if (names.length > 10) who = `${nameFirst(names[0])}, ${names.slice(1, 7).map(nameNatural).join(", ")}, et al.`;
      const when = d ? `${d.m ? `${MONTHS[d.m - 1]} ${d.d ? `${d.d}, ` : ""}` : ""}${d.y}` : "";
      const acc2 = `Accessed ${MONTHS[acc.getMonth()]} ${acc.getDate()}, ${acc.getFullYear()}`;
      const parts = [who && endDot(who), `“${endDot(title)}”`];
      if (journal) parts.push(`*${journal}*${src.volume ? ` ${src.volume}` : ""}${src.issue ? `, no. ${src.issue}` : ""}${d ? ` (${d.y})` : ""}${src.pages ? `: ${src.pages}` : ""}.`);
      else {
        if (site) parts.push(endDot(site));
        parts.push(endDot(when || acc2));
      }
      if (url) parts.push(endDot(url));
      return parts.filter(Boolean).join(" ");
    }
    // MLA 9 (a group that is also the site isn't the author: the entry starts with the title)
    let who = "";
    if (names.length === 1 && names[0].org && site && names[0].org.toLowerCase() === site.toLowerCase()) who = "";
    else if (names.length === 1) who = nameFirst(names[0]);
    else if (names.length === 2) who = `${nameFirst(names[0])}, and ${nameNatural(names[1])}`;
    else if (names.length > 2) who = `${nameFirst(names[0])}, et al.`;
    const when = d ? `${d.d ? `${d.d} ` : ""}${d.m ? `${MLA_MONTHS[d.m - 1]} ` : ""}${d.y}` : "";
    const container = journal || site;
    const bits = [];
    if (container) bits.push(`*${container}*`);
    if (journal && src.volume) bits.push(`vol. ${src.volume}`);
    if (journal && src.issue) bits.push(`no. ${src.issue}`);
    if (when) bits.push(when);
    if (journal && src.pages) bits.push(`pp. ${src.pages}`);
    if (url) bits.push(cleanUrl(url));
    let out = `${who ? `${endDot(who)} ` : ""}“${endDot(title)}”${bits.length ? ` ${bits.join(", ")}.` : ""}`;
    // No date on the page: when it was read (MLA's optional access date, useful then).
    if (!when) out += ` Accessed ${acc.getDate()} ${MLA_MONTHS[acc.getMonth()]} ${acc.getFullYear()}.`;
    // "Jr.." from a suffix before the closing dot, never an ellipsis ("…" or "...").
    return out.replace(/\s+/g, " ").replace(/([^.])\.\.(?!\.)/g, "$1.");
  }

  /** In-text citation: MLA (Doe), APA (Doe, 2024), Chicago author-date (Doe 2024); a title when no author. */
  function inText(src, style = "mla") {
    const names = (src.authors || []).map((a) => (src.site && String(a).trim().toLowerCase() === String(src.site).trim().toLowerCase() ? { org: String(a).trim() } : splitName(a))).filter(Boolean);
    const lastOf = (n) => n.org || n.last;
    const d = parseDate(src.date);
    const raw = String(src.title || "").trim();
    const short = raw.split(/[:?!.]/)[0].split(" ").slice(0, 4).join(" ");
    let who = "";
    // MLA: a group with the site's own name isn't the author, so the entry and this start with the title.
    const siteGroup = names.length === 1 && names[0].org && src.site && names[0].org.toLowerCase() === String(src.site).trim().toLowerCase();
    if (style === "mla" && siteGroup) who = "";
    else if (names.length === 1) who = lastOf(names[0]);
    else if (names.length === 2) who = `${lastOf(names[0])} ${style === "apa" ? "&" : "and"} ${lastOf(names[1])}`;
    else if (names.length === 3 && style === "chicago") who = `${lastOf(names[0])}, ${lastOf(names[1])}, and ${lastOf(names[2])}`;
    else if (names.length > 2) who = `${lastOf(names[0])} et al.`;
    // Nothing to go by: the site, else the page's address
    const fallback = String(src.site || "").trim() || String(src.url || "").replace(/^https?:\/\/(www\.)?/, "").split("/")[0] || "Untitled";
    const titled = (wrap) => (short ? wrap(short) : fallback);
    if (style === "apa") return `(${who || titled((t) => `*${sentenceCase(t)}*`)}, ${d ? d.y : "n.d."})`;
    if (style === "chicago") return `(${who || titled((t) => `“${titleCase(t)}”`)}${d ? ` ${d.y}` : ", n.d."})`;
    return `(${who || titled((t) => `“${titleCase(t)}”`)})`;
  }
  /** The sources the canvas cites from: the open chat's project's, else the ones kept without a project. */
  const LOOSE = "nh-cite-sources";
  function looseSources() {
    try { const v = JSON.parse(localStorage.getItem(LOOSE) || "[]"); return Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []; } catch { return []; }
  }
  function keepLoose(list) { try { localStorage.setItem(LOOSE, JSON.stringify(list.slice(0, 200))); } catch { /* full */ } }
  function sourcesHere() {
    const p = typeof current === "object" && current?.project && typeof projects !== "undefined" ? projects.find((x) => x.id === current.project) : null;
    return { project: p || null, list: p ? (p.sources || []) : looseSources() };
  }

  /** The list, sorted as works-cited lists are (by the entry's first letters, quotes and "The" set aside). */
  function sorted(list, style) {
    const key = (t) => t.replace(/^[“"*]+/, "").replace(/^(the|a|an)\s+/i, "").toLowerCase();
    return list.map((s) => format(s, style)).sort((a, b) => key(a).localeCompare(key(b)));
  }
  const heading = (style) => (style === "apa" ? "References" : style === "chicago" ? "Bibliography" : "Works Cited");
  const asHtml = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\*([^*]+)\*/g, "<i>$1</i>");
  const asPlain = (t) => t.replace(/\*([^*]+)\*/g, "$1");

  async function copyList(lines) {
    const text = lines.map(asPlain).join("\n\n");
    const html = `<meta charset="utf-8">${lines.map((l) => `<p style="margin-left:0.5in;text-indent:-0.5in">${asHtml(l)}</p>`).join("")}`;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
      return true;
    } catch {
      try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
    }
  }
  async function saveWord(lines, style, title) {
    if (!window.NHDocx) return false;
    const d = NHDocx.doc(title || heading(style));
    d.heading(heading(style), 1);
    for (const l of lines) d.hanging(l);
    return NHDocx.save(`${(title || heading(style)).replace(/[\\/:*?"<>|]+/g, " ").trim() || "Works Cited"}.docx`, d);
  }

  /** Reads one link's details. Throws a plain message. */
  async function read(url) {
    let u = String(url || "").trim();
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    if (!call || window.NH_WEB) throw new Error("Reading a page's details works in the New Horizon app. Type the details instead.");
    const m = await call("web_meta", { url: u.replace(/^http:/i, "https:") });
    return { ...m, accessed: Date.now(), id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6) };
  }

  // ---------------- the dialog ----------------
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  let pickedStyle = (() => { try { return localStorage.getItem("nh-cite-style") || "mla"; } catch { return "mla"; } })();

  /**
   * Cite web pages: paste links (one a line), pick a style, check and fix the details, then copy or keep.
   * `project`: the project whose sources this adds to (its page), else the sources stay in the dialog.
   */
  function open(project = null) {
    const o = el("div", "overlay");
    const p = el("div", "panel cite-panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    const h = el("div", "panel-head");
    const t = el("h2", null, project ? `Sources for ${project.name}` : "Cite web pages");
    t.id = "cite-title";
    p.setAttribute("aria-labelledby", "cite-title");
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    p.appendChild(h);
    p.appendChild(el("p", "panel-sub", "Paste links, one a line. New Horizon reads each page's title, authors, site and date, and writes the citation by the style's rules. Check the details: some pages leave them out."));
    const box = el("textarea", "text-in");
    box.rows = 3;
    box.placeholder = "https://…";
    box.style.width = "100%";
    const row = el("div", "btn-row");
    const styleSel = el("select", "text-in small");
    for (const [k, v] of Object.entries(STYLES)) { const op = el("option", null, v); op.value = k; styleSel.appendChild(op); }
    styleSel.value = pickedStyle;
    styleSel.setAttribute("aria-label", "Citation style");
    const add = el("button", "btn-primary small", "Add"); add.type = "button";
    const manual = el("button", "btn-outline small", "Type the details"); manual.type = "button";
    row.append(styleSel, add, manual);
    const msg = el("p", "msg-line");
    msg.setAttribute("role", "status");
    const list = el("div", "row-list cite-list");
    const out = el("div", "btn-row");
    p.append(box, row, msg, list, out);
    o.appendChild(p);
    document.body.appendChild(o);
    // Without a project the sources are kept on this computer too, for citing in the canvas.
    const sources = project ? (project.sources ||= []) : looseSources();
    const keep = () => { if (project) { if (typeof saveProjects === "function") saveProjects(); } else keepLoose(sources); };
    const close = () => { o.remove(); document.removeEventListener("keydown", esc, true); };
    const esc = (e) => { if (e.key === "Escape" && !o.querySelector(".cite-edit")) { e.preventDefault(); close(); } };
    document.addEventListener("keydown", esc, true);
    x.onclick = close;
    o.onclick = (e) => { if (e.target === o) close(); };

    function edit(src, after) {
      const f = el("div", "cite-edit");
      const fields = [["title", "Title"], ["authors", "Authors (one a line; a group's name works too)"], ["site", "Website or publisher"], ["date", "Date published (e.g. 2024-10-03)"], ["url", "Address"], ["doi", "DOI (articles; used instead of the address)"], ["journal", "Journal (articles only)"], ["volume", "Volume"], ["issue", "Issue"], ["pages", "Pages"]];
      p.querySelector(".cite-edit")?.remove(); // one form at a time
      const inputs = {};
      for (const [k, label] of fields) {
        const lab = el("label", "cite-field");
        lab.append(el("span", null, label));
        const i = k === "authors" ? el("textarea", "text-in") : el("input", "text-in");
        if (k === "authors") i.rows = 2;
        i.value = k === "authors" ? (src.authors || []).join("\n") : String(src[k] || "");
        inputs[k] = i;
        lab.appendChild(i);
        f.appendChild(lab);
      }
      const b = el("div", "btn-row");
      const ok = el("button", "btn-primary small", "Save"); ok.type = "button";
      const no = el("button", "btn-outline small", "Cancel"); no.type = "button";
      b.append(ok, no);
      f.appendChild(b);
      ok.onclick = () => {
        for (const [k] of fields) src[k] = k === "authors" ? inputs.authors.value.split("\n").map((v) => v.trim()).filter(Boolean) : inputs[k].value.trim();
        if (!src.id) { src.id = Date.now().toString(36); src.accessed = Date.now(); sources.push(src); }
        keep();
        f.remove();
        draw();
      };
      no.onclick = () => { f.remove(); draw(); };
      // Above the list (redrawing the list keeps it), under the source being fixed only in looks: it names it.
      if (after) f.prepend(el("p", "ri-sub", "Fixing the source below the form."));
      list.before(f);
      inputs.title.focus();
    }

    function draw() {
      pickedStyle = styleSel.value;
      try { localStorage.setItem("nh-cite-style", pickedStyle); } catch { /* */ }
      list.replaceChildren();
      out.replaceChildren();
      for (const s of sources) {
        const r = el("div", "row-item");
        const g = el("div", "grow");
        const c = el("div", "cite-text");
        c.innerHTML = asHtml(format(s, pickedStyle));
        g.appendChild(c);
        const missing = [!s.title && "title", !(s.authors || []).length && "author", !s.date && "date"].filter(Boolean);
        if (missing.length) g.appendChild(el("div", "ri-sub", `The page didn't say its ${missing.join(" or ")}. Check the page, then Fix it if it has one.`));
        const fix = el("button", "btn-outline small", "Fix"); fix.type = "button";
        fix.onclick = () => edit(s, r);
        const del = el("button", "btn-outline small", "Remove"); del.type = "button";
        del.onclick = () => { sources.splice(sources.indexOf(s), 1); keep(); draw(); };
        r.append(g, fix, del);
        list.appendChild(r);
      }
      if (!sources.length) return;
      const lines = sorted(sources, pickedStyle);
      const cp = el("button", "btn-primary small", `Copy the ${heading(pickedStyle)} list`); cp.type = "button";
      cp.onclick = async () => { cp.textContent = (await copyList(lines)) ? "Copied" : "Couldn't copy"; setTimeout(() => { cp.textContent = `Copy the ${heading(pickedStyle)} list`; }, 1500); };
      const cv = el("button", "btn-outline small", "Open in the canvas"); cv.type = "button";
      cv.onclick = () => { if (typeof openCanvas === "function") { close(); NHShell.go("chat"); openCanvas({ text: `# ${heading(pickedStyle)}\n\n${lines.join("\n\n")}`, code: false }); } };
      const wd = el("button", "btn-outline small", "Save as Word"); wd.type = "button";
      wd.onclick = () => saveWord(lines, pickedStyle, project ? `${project.name} ${heading(pickedStyle)}` : heading(pickedStyle));
      out.append(cp, cv, wd);
    }
    styleSel.onchange = draw;
    manual.onclick = () => edit({ authors: [] });
    add.onclick = async () => {
      const links = box.value.split(/\s+/).map((s) => s.trim()).filter((s) => /^(https?:\/\/)?[\w-]+(\.[\w-]+)+/i.test(s)).slice(0, 20);
      if (!links.length) { msg.textContent = "Paste a page's address first."; msg.className = "msg-line bad"; return; }
      add.disabled = true;
      let failed = [];
      for (const [i, u] of links.entries()) {
        msg.textContent = `Reading ${i + 1} of ${links.length}…`; msg.className = "msg-line";
        try {
          const s = await read(u);
          if (sources.some((x) => x.url === s.url)) continue;
          sources.push(s);
        } catch (e) { failed.push(`${u} (${String(e?.message || e)})`); }
      }
      keep();
      add.disabled = false;
      box.value = failed.map((f) => f.split(" (")[0]).join("\n");
      msg.textContent = failed.length ? `Couldn't read: ${failed.join("; ")}. Use Type the details for those.` : "";
      msg.className = failed.length ? "msg-line bad" : "msg-line";
      draw();
    };
    draw();
    box.focus();
  }

  /** The canvas's Cite button: an in-text citation at the cursor, or the list at the end. */
  function canvasMenu(btn, textarea) {
    const { project, list } = sourcesHere();
    const st = pickedStyle;
    const insert = (t) => {
      // While New Horizon is rewriting the canvas, its new version would land on top of this.
      if (textarea.readOnly || canvas?.busy) { setToast?.("Wait until New Horizon has finished changing the writing, then cite.", 5000); return; }
      textarea.focus();
      const plain = asPlain(t);
      if (!document.execCommand?.("insertText", false, plain)) textarea.setRangeText(plain, textarea.selectionStart, textarea.selectionEnd, "end");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const items = list.slice(0, 12).map((s) => ({ name: asPlain(inText(s, st)), sub: String(s.title || s.url || "").slice(0, 70), run: () => insert(` ${inText(s, st)}`) }));
    if (list.length) {
      items.push({ name: `Add the ${heading(st)} list at the end`, sub: `${list.length} source${list.length > 1 ? "s" : ""}, ${STYLES[st]}`, run: () => {
        const at = textarea.value.length;
        textarea.focus();
        textarea.setSelectionRange(at, at);
        insert(`\n\n${heading(st)}\n\n${sorted(list, st).map(asPlain).join("\n\n")}\n`);
      } });
    }
    items.push({ name: list.length ? "Add or fix sources…" : "Add sources to cite…", sub: project ? `Kept with ${project.name}` : "Kept on this computer", run: () => open(project) });
    NHShell.popMenu(btn, items, `Cite (${STYLES[st]})`);
  }

  window.NHCite = { format, inText, sorted, parseDate, splitName, open, read, heading, canvasMenu, STYLES };
})();
