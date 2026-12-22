// 0.8: slides. An answer (its More menu) becomes a PowerPoint deck (.pptx) that opens in PowerPoint, Keynote,
// Google Slides and LibreOffice: every # or ## heading starts a slide, its lines and list items are the slide's
// points (### headings become bold points), and the chat's name is the title slide. The page writes the
// PresentationML parts; the app packs them (docs.rs office_zip allows only the parts a deck has). In the app only.
(() => {
  "use strict";
  const call = window.__TAURI__?.core?.invoke;
  // Half of an emoji (a lone surrogate) can't go into XML or across to the app: it becomes the replacement mark.
  const wellFormed = (s) => (typeof s.toWellFormed === "function" ? s.toWellFormed() : s.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (m) => (m.length === 2 ? m : "\uFFFD")));
  const esc = (s) => wellFormed(String(s)).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
  const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const W = 12192000, H = 6858000; // 16:9
  const MAX_SLIDES = 100;
  const plain = (t) => String(t).replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, "$1").replace(/(^|\s)\*([^*\s][^*]*)\*/g, "$1$2").trim();

  /** Markdown to slides: [{title, points: [{text, level, bold}]}]. */
  function slidesFrom(md, title) {
    const out = [];
    let cur = null;
    let fence = false;
    for (const raw of String(md || "").replace(/\r\n?/g, "\n").split("\n")) {
      if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; continue; }
      const line = raw.replace(/\s+$/, "");
      if (fence) { if (cur && line.trim()) cur.points.push({ text: line.trim(), level: 1, code: true }); continue; }
      const h = line.match(/^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/);
      if (h && h[1].length <= 2) { cur = { title: plain(h[2]), points: [] }; out.push(cur); continue; }
      if (!line.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line) || (/\|/.test(line) && /^[\s|:-]+$/.test(line))) continue;
      if (!cur) { cur = { title: title || "Overview", points: [] }; out.push(cur); }
      if (h) { cur.points.push({ text: plain(h[2]), level: 0, bold: true }); continue; }
      const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
      if (li) { cur.points.push({ text: plain(li[3]), level: Math.min(2, Math.floor(li[1].length / 2)) }); continue; }
      const row = line.match(/^\s*\|(.*)\|\s*$/);
      if (row) { cur.points.push({ text: row[1].split("|").map((c) => plain(c)).filter(Boolean).join("  ·  "), level: 0 }); continue; }
      cur.points.push({ text: plain(line.replace(/^\s*>\s?/, "")), level: 0 });
    }
    // A heading with nothing under it (often the deck's own title, "# Photosynthesis") makes no slide; the first
    // one names the deck.
    const full = out.filter((s) => s.points.length);
    const deckTitle = out.length && !out[0].points.length ? out[0].title : "";
    // A long point is split at its sentences (about 260 characters a point), and a slide goes on over the next
    // when it has more than 8 points or more text than fits (about 800 characters at the slide's type size).
    const split = (p) => {
      if (p.code || Array.from(p.text).length <= 300) return [p];
      const parts = p.text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [p.text];
      const out2 = [];
      let cur2 = "";
      for (const piece of parts) {
        if (cur2 && Array.from(cur2 + piece).length > 260) { out2.push(cur2.trim()); cur2 = ""; }
        cur2 += piece;
      }
      if (cur2.trim()) out2.push(cur2.trim());
      // A sentence longer than a point by itself: cut at words, so no text is lost.
      return out2.flatMap((t) => {
        const chars = Array.from(t);
        if (chars.length <= 400) return [t];
        const words = t.split(" "), bits = [];
        let b = "";
        for (const w of words) { if (b && Array.from(b + " " + w).length > 300) { bits.push(b); b = w; } else b = b ? b + " " + w : w; }
        if (b) bits.push(b);
        return bits;
      }).map((t) => ({ ...p, text: t }));
    };
    const fit = [];
    for (const s of full.length ? full : out) {
      const pts = s.points.flatMap(split);
      let page = [], size = 0, k = 0;
      const push = () => { fit.push({ title: k++ ? `${s.title} (continued)` : s.title, points: page }); page = []; size = 0; };
      for (const p of pts) {
        const len = Array.from(p.text).length;
        if (page.length && (page.length >= 8 || size + len > 800)) push();
        page.push(p);
        size += len;
      }
      if (page.length || !k) push();
    }
    const kept = fit.slice(0, MAX_SLIDES - 1);
    kept.deckTitle = deckTitle;
    kept.left = fit.length - kept.length; // slides past the most a deck holds here
    return kept;
  }

  const sp = (id, name, x, y, cx, cy, body) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720"><a:normAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody></p:sp>`;
  const runP = (text, { size, bold, color, font, algn } = {}) => `<a:p>${algn ? `<a:pPr algn="${algn}"/>` : ""}<a:r><a:rPr lang="en-US" sz="${size}"${bold ? ' b="1"' : ""} dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${font ? `<a:latin typeface="${font}"/>` : ""}</a:rPr><a:t>${esc(text)}</a:t></a:r></a:p>`;
  const slideXml = (shapes, bg) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld ${NS}><p:cSld>${bg ? `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` : ""}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;

  function titleSlide(title, sub) {
    return slideXml(sp(2, "Title", 685800, 2286000, W - 1371600, 1371600, runP(title, { size: 4400, bold: true, color: "FFFFFF" }))
      + sp(3, "Subtitle", 685800, 3733800, W - 1371600, 838200, runP(sub, { size: 2000, color: "BFD4FF" })), "0F1B3D");
  }
  function contentSlide(s) {
    const size = s.points.length > 6 ? 2000 : 2400;
    const body = s.points.length ? s.points.map((p) => {
      const indent = 342900 + p.level * 457200;
      const bullet = p.bold || p.code ? '<a:buNone/>' : `<a:buFont typeface="Arial"/><a:buChar char="${p.level ? "–" : "•"}"/>`;
      return `<a:p><a:pPr marL="${indent}" indent="${p.bold || p.code ? 0 : -342900}"><a:spcBef><a:spcPts val="600"/></a:spcBef>${bullet}</a:pPr><a:r><a:rPr lang="en-US" sz="${p.code ? 1600 : p.level ? size - 400 : size}"${p.bold ? ' b="1"' : ""} dirty="0"><a:solidFill><a:srgbClr val="${p.bold ? "1E40AF" : "1F2A44"}"/></a:solidFill>${p.code ? '<a:latin typeface="Consolas"/>' : ""}</a:rPr><a:t>${esc(Array.from(p.text).slice(0, 400).join(""))}</a:t></a:r></a:p>`;
    }).join("") : "<a:p><a:endParaRPr lang=\"en-US\"/></a:p>";
    return slideXml(sp(2, "Title", 609600, 381000, W - 1219200, 990600, runP(s.title, { size: 3200, bold: true, color: "0F1B3D" }))
      + '<p:sp><p:nvSpPr><p:cNvPr id="4" name="Accent"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="701040" y="1325880"/><a:ext cx="914400" cy="54864"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="2563EB"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>'
      + sp(3, "Content", 609600, 1447800, W - 1219200, H - 1828800, body), "FFFFFF");
  }

  /** The deck's parts: [path, xml] pairs. */
  function deck(title, slides) {
    const all = [titleSlide(title || "Slides", `Made with New Horizon · ${new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}`), ...slides.map(contentSlide)];
    const parts = [];
    const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${all.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}</Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`;
    const pres = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${all.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${10 + i}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:defaultTextStyle></p:presentation>`;
    const presRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>${all.map((_, i) => `<Relationship Id="rId${10 + i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join("")}</Relationships>`;
    const emptyTree = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree>';
    const master = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${emptyTree}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3200"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2400"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
    const masterRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`;
    const layout = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank">${emptyTree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
    const layoutRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`;
    const clr = (n, v) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`;
    const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
    const line = '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>';
    const theme = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="New Horizon"><a:themeElements><a:clrScheme name="New Horizon"><a:dk1><a:srgbClr val="1F2A44"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>${clr("dk2", "0F1B3D")}${clr("lt2", "E8EFFF")}${clr("accent1", "2563EB")}${clr("accent2", "1D4ED8")}${clr("accent3", "5A6A8C")}${clr("accent4", "93A4C8")}${clr("accent5", "1E40AF")}${clr("accent6", "33436A")}${clr("hlink", "1D4ED8")}${clr("folHlink", "5A6A8C")}</a:clrScheme><a:fontScheme name="New Horizon"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="New Horizon"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst>${line}${line}${line}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
    const slideRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`;
    parts.push(["[Content_Types].xml", ct], ["_rels/.rels", rels], ["ppt/presentation.xml", pres], ["ppt/_rels/presentation.xml.rels", presRels],
      ["ppt/slideMasters/slideMaster1.xml", master], ["ppt/slideMasters/_rels/slideMaster1.xml.rels", masterRels],
      ["ppt/slideLayouts/slideLayout1.xml", layout], ["ppt/slideLayouts/_rels/slideLayout1.xml.rels", layoutRels], ["ppt/theme/theme1.xml", theme]);
    all.forEach((x, i) => parts.push([`ppt/slides/slide${i + 1}.xml`, x], [`ppt/slides/_rels/slide${i + 1}.xml.rels`, slideRels]));
    return { parts: () => parts, count: slides.length, left: slides.left || 0 };
  }

  async function save(name, d) {
    if (!call || window.NH_WEB) { setToast("Slides can be saved in the New Horizon app."); return false; }
    try {
      const ok = await call("save_office_file", { name, parts: d.parts() });
      if (ok) setToast(`Saved ${d.count} slide${d.count === 1 ? "" : "s"} and a title slide.${d.left ? ` ${d.left} more didn't fit (${MAX_SLIDES - 1} at most).` : ""}`, d.left ? 8000 : 3000);
      return ok;
    } catch (e) { setToast(String(e?.message || e), 7000); return false; }
  }

  function answerItems(bubble) {
    if (!call || window.NH_WEB) return [];
    return [{
      name: "Save as slides",
      sub: "A PowerPoint file: each heading starts a slide",
      run: () => {
        if (bubble.closest(".msg")?.classList.contains("live")) { setToast("Save a finished answer: this one is still being written."); return; }
        const c = typeof current === "object" ? current : null;
        const slides = slidesFrom(bubble.dataset.raw || bubble.textContent || "", c?.title || "Slides");
        const title = slides.deckTitle || c?.title || "Slides";
        if (!slides.length) { setToast("There's nothing in this answer to put on slides."); return; }
        save(typeof fileNameFor === "function" ? fileNameFor(title, "pptx") : "Slides.pptx", deck(title, slides));
      },
    }];
  }

  window.NHPptx = { slidesFrom, deck, save, answerItems };
})();
