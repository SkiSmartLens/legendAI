// 0.8: Word documents. An answer (its More menu) or a whole chat (the chat menu) is saved as a .docx file that
// opens in Word, Google Docs, Pages and LibreOffice, keeping headings, lists, tables, bold, italics, links and code.
// The page turns the Markdown into WordprocessingML parts; the app packs them into the file (docs.rs office_zip,
// which takes only the parts a Word file has) and asks where to save it. In the app only.
(() => {
  "use strict";
  const call = window.__TAURI__?.core?.invoke;
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const RNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ""); // characters XML can't hold

  /** Builds one document: add Markdown or plain text, then parts() gives the files of the .docx. */
  function doc(title) {
    const body = [];
    const links = []; // [url] -> rId(100 + index)
    let lists = 0; // numbered lists so far (each restarts at 1)
    let numbering = []; // extra <w:num> for numbered lists

    // ---------- runs (inline text) ----------
    function run(text, f = {}) {
      if (!text) return "";
      const pr = [f.bold && "<w:b/>", f.italic && "<w:i/>", f.strike && "<w:strike/>", f.code && '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="EEF0F4"/>',
        f.link && '<w:color w:val="1D4ED8"/><w:u w:val="single"/>'].filter(Boolean).join("");
      const parts = String(text).split("\n");
      return parts.map((t, k) => `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}${k ? "<w:br/>" : ""}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`).join("");
    }
    const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(__[^_\n]+?__)|(~~[^~\n]+?~~)|(\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\))|(\*[^*\s][^*\n]*?\*)/g;
    function inline(text, f = {}) {
      let out = "", at = 0;
      for (const m of String(text).matchAll(INLINE)) {
        out += run(text.slice(at, m.index), f);
        const t = m[0];
        if (m[1]) out += run(t.slice(1, -1), { ...f, code: true });
        else if (m[2] || m[3]) out += inline(t.slice(2, -2), { ...f, bold: true });
        else if (m[4]) out += inline(t.slice(2, -2), { ...f, strike: true });
        else if (m[5]) {
          const label = t.slice(1, t.indexOf("]("));
          const url = m[6];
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
        if (!line.trim()) { flush(); i++; if (!isItem(lines[i])) numId = 0; continue; }
        const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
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
          if (numbered && !numId) { lists++; numId = 10 + lists; numbering.push(`<w:num w:numId="${numId}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`); }
          para(inline(li[3]), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numbered ? numId : 1}"/></w:numPr>`);
          i++;
          continue;
        }
        if (!buf.length) numId = 0;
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
          + `<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:shd w:val="clear" w:color="auto" w:fill="F3F4F7"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>`
          + `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="93A4C8"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="33436A"/></w:rPr></w:style>`
          + `<w:style w:type="paragraph" w:styleId="Subtle"><w:name w:val="Subtle"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="5A6A8C"/><w:sz w:val="19"/></w:rPr></w:style></w:styles>`;
        const lvl = (k, fmt, text) => `<w:lvl w:ilvl="${k}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + k * 360}" w:hanging="360"/></w:pPr></w:lvl>`;
        const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W}">`
          + `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, "bullet", "\u2022")}${lvl(1, "bullet", "\u25E6")}${lvl(2, "bullet", "\u25AA")}</w:abstractNum>`
          + `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, "decimal", "%1.")}${lvl(1, "lowerLetter", "%2.")}${lvl(2, "lowerRoman", "%3.")}</w:abstractNum>`
          + `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${numbering.join("")}</w:numbering>`;
        const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${RNS}"><w:body>${body.join("") || "<w:p/>"}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
        return [["[Content_Types].xml", ct], ["_rels/.rels", rels], ["word/document.xml", docXml], ["word/styles.xml", styles], ["word/numbering.xml", numberingXml], ["word/_rels/document.xml.rels", drels], ["docProps/core.xml", core]];
      },
    };
    return api;
  }

  async function save(name, d) {
    if (!call || window.NH_WEB) { setToast("Word files can be saved in the New Horizon app."); return false; }
    try {
      const ok = await call("save_office_file", { name, parts: d.parts() });
      if (ok) setToast("Saved the Word document.", 3000);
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
    return [{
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

  window.NHDocx = { doc, save, fromChat, answerItems };
})();
