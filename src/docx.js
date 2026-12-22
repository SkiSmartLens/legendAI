// 0.8: Word documents. An answer (its More menu) or a whole chat (the chat menu) is saved as a .docx file that
// opens in Word, Google Docs, Pages and LibreOffice, keeping headings, lists, tables, bold, italics, links and code.
// Math ($…$, \(…\), $$…$$, \[…\]) becomes real Word equations: KaTeX reads the LaTeX into MathML and toOmml()
// turns that into Word's own math (OMML), so the equations can be edited in Word.
// The page turns the Markdown into WordprocessingML parts; the app packs them into the file (docs.rs office_zip,
// which takes only the parts a Word file has) and asks where to save it. In the app only.
(() => {
  "use strict";
  const call = window.__TAURI__?.core?.invoke;
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const RNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  // Half of an emoji (a lone surrogate) can't go into XML or across to the app: it becomes the replacement mark.
  const wellFormed = (s) => (typeof s.toWellFormed === "function" ? s.toWellFormed() : s.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (m) => (m.length === 2 ? m : "\uFFFD")));
  const esc = (s) => wellFormed(String(s)).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ""); // characters XML can't hold

  // ---------- math: LaTeX -> MathML (KaTeX) -> Word's math (OMML) ----------
  const M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
  const ACCENTS = new Set(["^", "ˆ", "~", "˜", "¯", "‾", "→", "⃗", "˙", "¨", "ˇ", "´", "`"]);
  /** One MathML element (from KaTeX) -> OMML markup. Unknown elements keep their children. */
  function omml(el) {
    if (!el || el.nodeType !== 1) return "";
    const tag = el.localName, kids = [...el.children];
    const all = () => kids.map(omml).join("");
    const arg = (k) => omml(kids[k]);
    const r = (text, plain) => {
      const t = String(text || "");
      return t ? `<m:r>${plain ? '<m:rPr><m:sty m:val="p"/></m:rPr>' : ""}<m:t xml:space="preserve">${esc(t)}</m:t></m:r>` : "";
    };
    switch (tag) {
      case "mi": return r(el.textContent, el.textContent.length > 1 || el.getAttribute("mathvariant") === "normal");
      case "mn": case "mo": case "mtext": case "ms": return r(el.textContent, true);
      case "mspace": return "";
      case "mphantom": return "";
      case "annotation": case "annotation-xml": return "";
      case "mfrac": return `<m:f>${el.getAttribute("linethickness") === "0px" || el.getAttribute("linethickness") === "0" ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : ""}<m:num>${arg(0)}</m:num><m:den>${arg(1)}</m:den></m:f>`;
      case "msup": return `<m:sSup><m:e>${arg(0)}</m:e><m:sup>${arg(1)}</m:sup></m:sSup>`;
      case "msub": return `<m:sSub><m:e>${arg(0)}</m:e><m:sub>${arg(1)}</m:sub></m:sSub>`;
      case "msubsup": return `<m:sSubSup><m:e>${arg(0)}</m:e><m:sub>${arg(1)}</m:sub><m:sup>${arg(2)}</m:sup></m:sSubSup>`;
      case "msqrt": return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${all()}</m:e></m:rad>`;
      case "mroot": return `<m:rad><m:deg>${arg(1)}</m:deg><m:e>${arg(0)}</m:e></m:rad>`;
      case "mover": {
        const top = kids[1]?.textContent || "";
        if (el.getAttribute("accent") === "true" || ACCENTS.has(top)) return `<m:acc><m:accPr><m:chr m:val="${esc(top.slice(0, 1))}"/></m:accPr><m:e>${arg(0)}</m:e></m:acc>`;
        return `<m:limUpp><m:e>${arg(0)}</m:e><m:lim>${arg(1)}</m:lim></m:limUpp>`;
      }
      case "munder": return `<m:limLow><m:e>${arg(0)}</m:e><m:lim>${arg(1)}</m:lim></m:limLow>`;
      case "munderover": return `<m:limUpp><m:e><m:limLow><m:e>${arg(0)}</m:e><m:lim>${arg(1)}</m:lim></m:limLow></m:e><m:lim>${arg(2)}</m:lim></m:limUpp>`;
      case "menclose": {
        // \boxed: a box; \cancel and friends: a strike with no box; an array's \hline: the sides it names.
        const ns = (el.getAttribute("notation") || "box").split(/\s+/);
        if (ns.includes("box") || ns.includes("roundedbox")) return `<m:borderBox><m:e>${all()}</m:e></m:borderBox>`;
        const sides = ["top", "bottom", "left", "right"].filter((s) => ns.includes(s));
        const strikes = [["horizontalstrike", "strikeH"], ["verticalstrike", "strikeV"], ["updiagonalstrike", "strikeBLTR"], ["downdiagonalstrike", "strikeTLBR"]].filter(([n]) => ns.includes(n));
        if (!sides.length && !strikes.length) return all();
        const hide = [["top", "hideTop"], ["bottom", "hideBot"], ["left", "hideLeft"], ["right", "hideRight"]].filter(([s]) => !sides.includes(s)).map(([, t]) => `<m:${t} m:val="1"/>`).join("");
        return `<m:borderBox><m:borderBoxPr>${hide}${strikes.map(([, t]) => `<m:${t} m:val="1"/>`).join("")}</m:borderBoxPr><m:e>${all()}</m:e></m:borderBox>`;
      }
      case "mtable": {
        const rows = kids.filter((k) => k.localName === "mtr" || k.localName === "mlabeledtr");
        const cols = Math.max(1, ...rows.map((tr) => tr.children.length));
        // Lined-up equations (aligned, gathered, cases-like rows of right/left pairs): one line per row.
        if (/^(right left)( right left)*$|^center$/.test(el.getAttribute("columnalign") || "") || (cols === 1 && !el.closest("mrow > mo[fence] ~ *"))) {
          return `<m:eqArr>${rows.map((tr) => `<m:e>${[...tr.children].map(omml).join("")}</m:e>`).join("")}</m:eqArr>`;
        }
        return `<m:m><m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="${cols}"/><m:mcJc m:val="center"/></m:mcPr></m:mc></m:mcs></m:mPr>`
          + rows.map((tr) => `<m:mr>${Array.from({ length: cols }, (_, c) => `<m:e>${omml(tr.children[c])}</m:e>`).join("")}</m:mr>`).join("") + "</m:m>";
      }
      default: return all(); // math, semantics, mrow, mstyle, mpadded, mtd, merror…
    }
  }
  const mathCache = new Map();
  /** LaTeX -> an <m:oMath> element's markup, or null when it can't be read (then the text stays as written). */
  function texToOmml(tex, display) {
    const k = window.katex;
    tex = String(tex || "").trim();
    if (!k || !tex || tex.length > 6000 || typeof DOMParser === "undefined") return null;
    const key = (display ? "D" : "I") + tex;
    if (mathCache.has(key)) return mathCache.get(key);
    let out = null;
    const tries = [tex];
    if (display && /\\\\|&/.test(tex) && !/\\begin\s*\{/.test(tex)) tries.unshift(`\\begin{${/&/.test(tex) ? "aligned" : "gathered"}}${tex}\\end{${/&/.test(tex) ? "aligned" : "gathered"}}`);
    for (const t of tries) {
      try {
        const html = k.renderToString(t, { output: "mathml", displayMode: display, throwOnError: true, strict: "ignore", trust: false, maxSize: 20, maxExpand: 300 });
        const math = new DOMParser().parseFromString(html, "text/html").querySelector("math");
        const sem = math?.querySelector("semantics") || math;
        const inner = sem ? [...sem.children].filter((c) => c.localName !== "annotation").map(omml).join("") : "";
        if (inner) { out = `<m:oMath>${inner}</m:oMath>`; break; }
      } catch { /* the next try, then plain text */ }
    }
    if (mathCache.size > 300) mathCache.clear();
    mathCache.set(key, out);
    return out;
  }

  /** Builds one document: add Markdown or plain text, then parts() gives the files of the .docx. */
  function doc(title) {
    const body = [];
    const links = []; // [url] -> rId(100 + index)
    let lists = 0; // numbered lists so far (each restarts at 1)
    let numbering = []; // extra <w:num> for numbered lists

    // ---------- runs (inline text) ----------
    function run(text, f = {}) {
      if (!text) return "";
      // Word checks the order of these (rFonts, b, i, strike, color, u, shd).
      const pr = [f.code && '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>', f.bold && "<w:b/>", f.italic && "<w:i/>", f.strike && "<w:strike/>",
        f.link && '<w:color w:val="1D4ED8"/><w:u w:val="single"/>', f.code && '<w:shd w:val="clear" w:color="auto" w:fill="EEF0F4"/>'].filter(Boolean).join("");
      const parts = String(text).split("\n");
      return parts.map((t, k) => `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}${k ? "<w:br/>" : ""}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`).join("");
    }
    // Groups: 1 code, 2 \(…\), 3 $…$ (only with TeX in it, so "$5 and $10" stays money), 4-5 bold, 6 strike, 7-8 link, 9 italic.
    const INLINE = /(`[^`\n]+`)|(\\\(.+?\\\))|(\$\$(?![\s$])[^$\n]*?[\\^_{][^$\n]*?[^\s$]\$\$|\$(?![\s$])[^$\n]*?[\\^_{][^$\n]*?[^\s$]\$(?![\w$]))|(\*\*[^*\n]+?\*\*)|(__[^_\n]+?__)|(~~[^~\n]+?~~)|(\[[^\]\n]+\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\))|(\*[^*\s][^*\n]*?\*)/g;
    function inline(text, f = {}) {
      let out = "", at = 0;
      for (const m of String(text).matchAll(INLINE)) {
        out += run(text.slice(at, m.index), f);
        const t = m[0];
        if (m[1]) out += run(t.slice(1, -1), { ...f, code: true });
        else if (m[2] || m[3]) {
          const before = m.index ? text[m.index - 1] : "";
          const tex = m[2] || t.startsWith("$$") ? t.slice(2, -2) : t.slice(1, -1);
          const math = m[3] && /[\w$\\]/.test(before) ? null : texToOmml(tex, false);
          out += math || run(t, f);
        } else if (m[4] || m[5]) out += inline(t.slice(2, -2), { ...f, bold: true });
        else if (m[6]) out += inline(t.slice(2, -2), { ...f, strike: true });
        else if (m[7]) {
          const label = t.slice(1, t.indexOf("]("));
          const url = m[8];
          let k = links.indexOf(url);
          if (k < 0) { links.push(url); k = links.length - 1; }
          out += `<w:hyperlink r:id="rId${100 + k}">${run(label, { ...f, link: true })}</w:hyperlink>`;
        } else out += inline(t.slice(1, -1), { ...f, italic: true });
        at = m.index + t.length;
      }
      return out + run(text.slice(at), f);
    }
    const para = (inner, pPr = "") => body.push(`<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${inner}</w:p>`);
    const style = (s) => `<w:pStyle w:val="${s}"/>`;

    // ---------- blocks ----------
    function table(rows) {
      const cells = rows.map((r) => r.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim()));
      const n = Math.max(...cells.map((r) => r.length));
      const b = '<w:top w:val="single" w:sz="4" w:color="BFC7D5"/><w:left w:val="single" w:sz="4" w:color="BFC7D5"/><w:bottom w:val="single" w:sz="4" w:color="BFC7D5"/><w:right w:val="single" w:sz="4" w:color="BFC7D5"/><w:insideH w:val="single" w:sz="4" w:color="BFC7D5"/><w:insideV w:val="single" w:sz="4" w:color="BFC7D5"/>';
      let x = `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${b}</w:tblBorders></w:tblPr><w:tblGrid>${'<w:gridCol/>'.repeat(n)}</w:tblGrid>`;
      cells.forEach((r, i) => {
        x += "<w:tr>";
        for (let c = 0; c < n; c++) x += `<w:tc><w:p>${inline(r[c] || "", { bold: i === 0 })}</w:p></w:tc>`;
        x += "</w:tr>";
      });
      body.push(x + "</w:tbl>");
      para(""); // Word needs a paragraph between two tables
    }
    function markdown(md) {
      const lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
      let i = 0, buf = [], numId = 0; // numId: the numbered list going on (0: none)
      const flush = () => { if (buf.length) { para(inline(buf.join("\n"))); buf = []; } };
      const isItem = (l) => /^\s*([-*+]|\d+[.)])\s/.test(l || "");
      let inList = false; // the last block was a list item (or a line under one)
      while (i < lines.length) {
        const line = lines[i];
        const fence = line.match(/^\s*(```|~~~)/);
        if (fence) {
          flush(); numId = 0;
          const end = fence[1];
          i++;
          while (i < lines.length && !lines[i].trim().startsWith(end)) { para(run(lines[i].replace(/\t/g, "    ") || " ", { code: true }), style("Code")); i++; }
          i++;
          para("", '<w:spacing w:after="0" w:line="120" w:lineRule="exact"/>'); // a little room after the code
          continue;
        }
        // Display math: $$ … $$ or \[ … \], on one line or several.
        const dm = /^\s*(\$\$|\\\[)(.*)$/.exec(line);
        if (dm) {
          const endTok = dm[1] === "$$" ? "$$" : "\\]";
          let tex = dm[2], j = i, at = tex.indexOf(endTok);
          while (at < 0 && j + 1 < lines.length) { j++; tex += "\n" + lines[j]; at = tex.indexOf(endTok); }
          if (at >= 0) {
            const rest = tex.slice(at + endTok.length).trim();
            const math = texToOmml(tex.slice(0, at), true);
            // Under a list item (indented): it belongs to the item, and the numbering carries on after it.
            const underItem = inList && /^(\s{2,}|\t)/.test(line);
            flush();
            if (!underItem) { numId = 0; inList = false; }
            const ind = underItem ? '<w:ind w:left="720"/>' : "";
            if (math) para(`<m:oMathPara>${math}</m:oMathPara>`, ind);
            else para(run(tex.slice(0, at).trim(), { code: true }), ind);
            if (rest) buf.push(rest);
            i = j + 1;
            continue;
          }
        }
        if (!line.trim()) {
          flush(); i++;
          if (!isItem(lines[i]) && !(inList && /^(\s{2,}|\t)\S/.test(lines[i] || ""))) { numId = 0; inList = false; }
          continue;
        }
        // A line indented under a list item belongs to that item.
        if (inList && /^(\s{2,}|\t)\S/.test(line) && !isItem(line)) { flush(); para(inline(line.trim()), '<w:ind w:left="720"/>'); i++; continue; }
        const h = line.match(/^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/);
        if (h) { flush(); numId = 0; para(inline(h[2]), style(`Heading${Math.min(3, h[1].length)}`)); i++; continue; }
        if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); numId = 0; para("", '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFC7D5"/></w:pBdr>'); i++; continue; }
        if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || "")) {
          flush(); numId = 0;
          const rows = [line];
          i += 2;
          while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
          table(rows);
          continue;
        }
        const q = line.match(/^\s*>\s?(.*)$/);
        if (q) { flush(); numId = 0; para(inline(q[1]), style("Quote")); i++; continue; }
        const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (li) {
          flush();
          const level = Math.min(2, Math.floor(li[1].replace(/\t/g, "  ").length / 2));
          const numbered = /\d/.test(li[2]);
          if (numbered && !numId) { lists++; numId = 10 + lists; numbering.push(`<w:num w:numId="${numId}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${Math.max(1, Math.min(9999, parseInt(li[2], 10) || 1))}"/></w:lvlOverride></w:num>`); } // "2. Run it" after a code block goes on at 2
          para(inline(li[3]), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numbered ? numId : 1}"/></w:numPr>`);
          inList = true;
          i++;
          continue;
        }
        if (!buf.length) { numId = 0; inList = false; }
        buf.push(line.replace(/\s{2,}$/, ""));
        i++;
      }
      flush();
    }

    const api = {
      heading(text, level = 1) { para(inline(text), style(level === 0 ? "Title" : `Heading${Math.min(3, level)}`)); return api; },
      markdown(md) { markdown(md); return api; },
      text(t) { for (const p of String(t || "").replace(/\r\n?/g, "\n").split(/\n{2,}/)) para(run(p)); return api; },
      note(t) { para(run(t, { italic: true }), style("Subtle")); return api; },
      /** A works-cited entry: *italic* kept, the lines after the first indented half an inch. */
      hanging(md) { para(inline(md), '<w:ind w:left="720" w:hanging="720"/>'); return api; },
      pageBreak() { body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>'); return api; },
      parts() {
        const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
        const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
        const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
        const drels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${links.map((u, k) => `<Relationship Id="rId${100 + k}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(u)}" TargetMode="External"/>`).join("")}</Relationships>`;
        const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title || "")}</dc:title><dc:creator>New Horizon</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`;
        const font = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/>';
        const hd = (id, name, size, color, before) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="80"/>${id.startsWith("Heading") ? `<w:outlineLvl w:val="${Number(id.slice(7)) - 1}"/>` : ""}</w:pPr><w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr></w:style>`;
        const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
          + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>`
          + hd("Title", "Title", 40, "0F1B3D", 0) + hd("Heading1", "heading 1", 32, "0F1B3D", 240) + hd("Heading2", "heading 2", 26, "1E40AF", 200) + hd("Heading3", "heading 3", 23, "33436A", 160)
          + `<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F7"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>`
          + `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="93A4C8"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="33436A"/></w:rPr></w:style>`
          + `<w:style w:type="paragraph" w:styleId="Subtle"><w:name w:val="Subtle"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="5A6A8C"/><w:sz w:val="19"/></w:rPr></w:style></w:styles>`;
        const lvl = (k, fmt, text) => `<w:lvl w:ilvl="${k}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + k * 360}" w:hanging="360"/></w:pPr></w:lvl>`;
        const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W}">`
          + `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, "bullet", "\u2022")}${lvl(1, "bullet", "\u25E6")}${lvl(2, "bullet", "\u25AA")}</w:abstractNum>`
          + `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, "decimal", "%1.")}${lvl(1, "lowerLetter", "%2.")}${lvl(2, "lowerRoman", "%3.")}</w:abstractNum>`
          + `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${numbering.join("")}</w:numbering>`;
        const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${RNS}" xmlns:m="${M}"><w:body>${body.join("") || "<w:p/>"}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
        return [["[Content_Types].xml", ct], ["_rels/.rels", rels], ["word/document.xml", docXml], ["word/styles.xml", styles], ["word/numbering.xml", numberingXml], ["word/_rels/document.xml.rels", drels], ["docProps/core.xml", core]];
      },
    };
    return api;
  }

  // ---------------- Excel (.xlsx) ----------------
  /** The tables in Markdown text (| a | b | with a --- line under the first row), as lists of rows. */
  function tablesIn(md) {
    const lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    const cells = (l) => l.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim().replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1"));
    for (let i = 0; i < lines.length; i++) {
      if (!/^\s*\|.*\|\s*$/.test(lines[i]) || !/^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || "")) continue;
      const rows = [cells(lines[i])];
      let k = i + 2;
      while (k < lines.length && /^\s*\|.*\|\s*$/.test(lines[k])) rows.push(cells(lines[k++]));
      out.push(rows);
      i = k - 1;
    }
    return out;
  }
  /** Comma- or tab-separated text (two or more fields in the first row and in most others). */
  function csvRows(text) {
    const t = String(text || "").replace(/^```[a-z]*\n?|\n?```\s*$/gim, "").trim();
    if (!t) return null;
    const sep = t.split("\n")[0].includes("\t") ? "\t" : ",";
    const rows = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
      if (ch === '"' && !cell.trim()) { q = true; cell = ""; }
      else if (ch === sep) { row.push(cell.trim()); cell = ""; }
      else if (ch === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
      else if (ch !== "\r") cell += ch;
    }
    row.push(cell.trim()); rows.push(row);
    // A row with fewer fields (a value the model left out) is filled with empty cells.
    const n = Math.max(...rows.map((r) => r.length));
    if (rows[0].length < 2 || rows.filter((r) => r.length >= 2).length < rows.length / 2) return null;
    return rows.map((r) => (r.length < n ? [...r, ...Array(n - r.length).fill("")] : r));
  }
  const colName = (c) => { let s = ""; for (c++; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s; return s; };
  /** A number as Excel should keep it ("1,234.5", "$12", "45%" count; "007" and long codes stay text). */
  function num(v) {
    const t = String(v).trim();
    if (!/^[-+]?[$€£]?\s?\d{1,3}(,\d{3})*(\.\d+)?%?$|^[-+]?[$€£]?\s?\d+(\.\d+)?%?$/.test(t)) return null;
    // Leading zeros and long codes (12+ digits: Excel would show 1.2E+11) stay text.
    if (/^0\d/.test(t.replace(/^[-+$€£\s]+/, "")) || t.replace(/\D/g, "").length >= 12) return null;
    let n = Number(t.replace(/[$€£,\s%]/g, ""));
    if (!Number.isFinite(n)) return null;
    if (t.endsWith("%")) n /= 100;
    const money = (t.match(/[$€£]/) || [])[0];
    return { n, s: t.endsWith("%") ? 2 : money === "$" ? 3 : money === "€" ? 4 : money === "£" ? 5 : 0 };
  }
  /** An Excel workbook from sheets [{name, rows}]; the first row of each is bold. */
  function xlsx(sheets) {
    const used = new Set();
    const names = sheets.map((sh, i) => {
      let n = String(sh.name || `Sheet${i + 1}`).replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || `Sheet${i + 1}`;
      while (used.has(n.toLowerCase())) n = `${n.slice(0, 28)} ${i + 1}`;
      used.add(n.toLowerCase());
      return n;
    });
    const parts = [];
    const ws = sheets.slice(0, 50).map((sh, si) => {
      const rows = sh.rows || [];
      const width = Math.max(1, ...rows.map((r) => r.length));
      const cols = Array.from({ length: width }, (_, c) => Math.min(60, Math.max(8, ...rows.map((r) => String(r[c] ?? "").length + 2))));
      let x = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${rows.length > 1 ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ""}</sheetView></sheetViews><cols>${cols.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>`;
      rows.forEach((r, ri) => {
        x += `<row r="${ri + 1}">`;
        r.forEach((v, c) => {
          const ref = `${colName(c)}${ri + 1}`;
          const nv = ri > 0 ? num(v) : null;
          if (nv) x += `<c r="${ref}"${nv.s ? ` s="${nv.s}"` : ""}><v>${nv.n}</v></c>`;
          else if (String(v ?? "") !== "") x += `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ""}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
        });
        x += "</row>";
      });
      return [`xl/worksheets/sheet${si + 1}.xml`, x + "</sheetData></worksheet>"];
    });
    const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${ws.map(([p]) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
    const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RNS}"><sheets>${ws.map((_, i) => `<sheet name="${esc(names[i])}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`;
    const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ws.map(([p], i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${p.slice(3)}"/>`).join("")}<Relationship Id="rId${ws.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="&quot;€&quot;#,##0.00"/><numFmt numFmtId="166" formatCode="&quot;£&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    parts.push(["[Content_Types].xml", ct], ["_rels/.rels", rels], ["xl/workbook.xml", wb], ["xl/_rels/workbook.xml.rels", wbRels], ["xl/styles.xml", styles], ...ws);
    return { parts: () => parts };
  }

  async function save(name, d) {
    if (!call || window.NH_WEB) { setToast(`${/\.xlsx$/i.test(name) ? "Excel" : "Word"} files can be saved in the New Horizon app.`); return false; }
    try {
      const ok = await call("save_office_file", { name, parts: d.parts() });
      if (ok) setToast(/\.xlsx$/i.test(name) ? "Saved the spreadsheet." : "Saved the Word document.", 3000);
      return ok;
    } catch (e) { setToast(String(e?.message || e), 7000); return false; }
  }

  /** A whole chat: its title, then each question and answer. */
  function fromChat(c) {
    const d = doc(c.title).heading(c.title || "Chat", 0);
    const pr = typeof projectOf === "function" ? projectOf(c) : null;
    d.note(`${pr ? `Project: ${pr.name} · ` : ""}Saved from New Horizon, ${new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}`);
    if (c.notes) d.heading("Notes for this chat", 2).text(c.notes);
    for (const it of c.items) {
      if (it.kind === "tool") { d.note(`${it.label}${it.detail ? `: ${it.detail}` : ""}`); continue; }
      if (typeof it.content !== "string" || !it.content.trim()) continue;
      if (it.role === "user") d.heading("You", 2).text(it.content);
      else d.heading(it.model || "New Horizon", 2).markdown(it.content);
    }
    return d;
  }

  function answerItems(bubble) {
    if (!call || window.NH_WEB) return [];
    const raw = bubble.dataset.raw || "";
    const tables = tablesIn(raw);
    const xl = tables.length ? [{
      name: tables.length > 1 ? `Save the ${tables.length} tables as Excel` : "Save the table as Excel",
      sub: "An .xlsx file, numbers kept as numbers",
      run: () => {
        const c = typeof current === "object" ? current : null;
        save(typeof fileNameFor === "function" ? fileNameFor(c?.title || "Table", "xlsx") : "Table.xlsx", xlsx(tables.map((rows, i) => ({ name: `Table ${i + 1}`, rows }))));
      },
    }] : [];
    return [...xl, {
      name: "Save as a Word document",
      sub: "A .docx file with its headings, lists and tables",
      run: () => {
        if (bubble.closest(".msg")?.classList.contains("live")) { setToast("Save a finished answer: this one is still being written."); return; }
        const text = bubble.dataset.raw || bubble.textContent || "";
        const c = typeof current === "object" ? current : null;
        save(typeof fileNameFor === "function" ? fileNameFor(c?.title || "Answer", "docx") : "Answer.docx", doc(c?.title || "Answer").markdown(text));
      },
    }];
  }

  window.NHDocx = { doc, save, fromChat, answerItems, xlsx, tablesIn, csvRows };
})();
