//! Reading PDF, Word (.docx), OpenDocument (.odt) and RTF files that are attached to a message.
//! The page sends the file's bytes; we send back its text plus a page or word count.
//! Nothing here runs a model: it only turns documents into plain text.

use std::io::Read;
use std::panic::{catch_unwind, AssertUnwindSafe};

use quick_xml::events::Event;
use quick_xml::Reader;
use serde::Serialize;

/// Files bigger than this are refused (the same limit the page uses for text files).
pub const MAX_BYTES: usize = 20 * 1024 * 1024;
/// Stop reading once we have this much text: the page only keeps 8,000 characters anyway.
const MAX_TEXT: usize = 200_000;

#[derive(Serialize, Debug, Default)]
pub struct DocText {
    pub text: String,
    /// Pages (PDF only: the page count Word and OpenDocument files store is often out of date).
    pub pages: Option<u32>,
    pub words: u32,
    /// "pdf", "docx", "odt" or "rtf"
    pub kind: &'static str,
    /// A PDF with pages but (almost) no text: probably scanned pictures of pages.
    pub scanned: bool,
}

/// Which kind of document this is, by its name and first bytes.
fn kind_of(name: &str, bytes: &[u8]) -> Option<&'static str> {
    let lower = name.to_ascii_lowercase();
    if bytes.starts_with(b"%PDF") || lower.ends_with(".pdf") {
        Some("pdf")
    } else if lower.ends_with(".docx") {
        Some("docx")
    } else if lower.ends_with(".odt") {
        Some("odt")
    } else if lower.ends_with(".xlsx") {
        Some("xlsx")
    } else if lower.ends_with(".pptx") {
        Some("pptx")
    } else if bytes.starts_with(b"{\\rtf") || lower.ends_with(".rtf") {
        Some("rtf")
    } else {
        None
    }
}

/// The page sends the file's bytes as the request body and its extension in the `x-kind` header
/// (headers can't hold every file name, and only the kind matters here).
#[tauri::command]
pub async fn read_document(request: tauri::ipc::Request<'_>) -> Result<DocText, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("No file was received.".into());
    };
    let kind = request.headers().get("x-kind").and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    let name = format!("file.{kind}");
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || read(&name, &bytes)).await.map_err(|e| e.to_string())?
}

pub fn read(name: &str, bytes: &[u8]) -> Result<DocText, String> {
    if bytes.len() > MAX_BYTES {
        return Err("This file is bigger than 20 MB, so I can't attach it.".into());
    }
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".doc") && !bytes.starts_with(b"{\\rtf") {
        return Err("Old Word files (.doc) can't be read. Save it as .docx or PDF and attach that.".into());
    }
    let kind = kind_of(name, bytes).ok_or("This kind of file can't be read.")?;
    // Some document libraries panic on unusual files; treat that as "couldn't read it".
    let res = catch_unwind(AssertUnwindSafe(|| match kind {
        "pdf" => read_pdf(bytes),
        "docx" => read_docx(bytes),
        "odt" => read_odt(bytes),
        "xlsx" => read_xlsx(bytes),
        "pptx" => read_pptx(bytes),
        _ => Ok((rtf_to_text(bytes), None)),
    }));
    let (text, pages) = match res {
        Ok(r) => r?,
        Err(_) => return Err("I couldn't read this file. It may be damaged.".into()),
    };
    let text = tidy(&text);
    // Counted without the page markers (read_pdf), which aren't the document's own words.
    let own: String = text.lines().filter(|l| !is_page_marker(l)).collect::<Vec<_>>().join("\n");
    let words = own.split_whitespace().count() as u32;
    // Scanned pages are pictures: the PDF has pages but next to no letters on them.
    let letters = own.chars().filter(|c| c.is_alphanumeric()).count() as u32;
    let scanned = kind == "pdf" && pages.unwrap_or(0) > 0 && letters < 5 * pages.unwrap_or(0);
    Ok(DocText { text, pages, words, kind, scanned })
}

/// A "[Page 12]" line that read_pdf puts before each page.
fn is_page_marker(line: &str) -> bool {
    let t = line.trim();
    t.starts_with("[Page ") && t.ends_with(']') && t[6..t.len() - 1].chars().all(|c| c.is_ascii_digit()) && t.len() > 7
}

/// Collapse runs of blank lines and trailing spaces, which PDFs and Word files produce a lot of.
fn tidy(text: &str) -> String {
    let mut out = String::with_capacity(text.len().min(MAX_TEXT));
    let mut blank = 0;
    for line in text.lines() {
        let line = line.trim_end();
        if line.trim().is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
        } else {
            blank = 0;
        }
        out.push_str(line);
        out.push('\n');
        if out.len() > MAX_TEXT {
            break;
        }
    }
    out.trim().to_string()
}

/// The pages' text streams, unpacked with a limit before pdf-extract unpacks them without one: a small PDF
/// can hold a stream that unpacks to gigabytes, which would run the app out of memory.
fn unpacks_too_big(doc: &pdf_extract::Document) -> bool {
    use std::io::Read;
    const ONE: u64 = 64 << 20;
    const ALL: u64 = 256 << 20;
    let mut total = 0u64;
    let mut seen = std::collections::HashSet::new();
    for (_, page) in doc.get_pages() {
        for id in doc.get_page_contents(page) {
            if !seen.insert(id) {
                continue;
            }
            let Ok(pdf_extract::Object::Stream(s)) = doc.get_object(id) else { continue };
            let flate = match s.dict.get(b"Filter") {
                Ok(pdf_extract::Object::Name(n)) => n == b"FlateDecode",
                Ok(pdf_extract::Object::Array(a)) => a.iter().any(|f| matches!(f, pdf_extract::Object::Name(n) if n == b"FlateDecode")),
                _ => false,
            };
            let n = if flate {
                let mut d = flate2::read::ZlibDecoder::new(&s.content[..]).take(ONE + 1);
                std::io::copy(&mut d, &mut std::io::sink()).unwrap_or(0)
            } else {
                s.content.len() as u64
            };
            total += n;
            if n > ONE || total > ALL {
                return true;
            }
        }
    }
    false
}

fn read_pdf(bytes: &[u8]) -> Result<(String, Option<u32>), String> {
    let mut doc = pdf_extract::Document::load_mem(bytes).map_err(|_| "I couldn't open this PDF. It may be damaged.".to_string())?;
    if doc.is_encrypted() && doc.decrypt("").is_err() {
        return Err("This PDF is locked with a password, so I can't read it.".into());
    }
    if unpacks_too_big(&doc) {
        return Err("This PDF's pages unpack to far more than New Horizon reads at once, so it wasn't read. It may be damaged or made to look small.".into());
    }
    let pages = doc.get_pages().len() as u32;
    let mut text = String::new();
    for page in 1..=pages {
        if text.len() > MAX_TEXT {
            break;
        }
        let mut s = String::new();
        // One bad page shouldn't lose the rest of the document.
        let ok = catch_unwind(AssertUnwindSafe(|| {
            let mut out = pdf_extract::PlainTextOutput::new(&mut s);
            pdf_extract::output_doc_page(&doc, &mut out, page).is_ok()
        }))
        .unwrap_or(false);
        if ok {
            // 0.8: a page marker before each page of a longer PDF, so answers can say which page.
            if pages > 1 && s.trim().len() > 0 {
                text.push_str(&format!("[Page {page}]\n"));
            }
            text.push_str(&s);
            text.push_str("\n\n");
        }
    }
    Ok((text, Some(pages)))
}

fn zip_file(bytes: &[u8], path: &str) -> Result<Option<String>, String> {
    // The zip's list of files is read for each part: a file that lists too many is refused up front (no real
    // Office file has more than a few thousand parts).
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| "I couldn't open this file. It may be damaged.".to_string())?;
    if zip.len() > 20_000 {
        return Err("This file holds far more parts than an Office file does, so it wasn't read.".into());
    }
    let Ok(mut f) = zip.by_name(path) else { return Ok(None) };
    if f.size() > 100 * 1024 * 1024 {
        return Err("This file is too big to read.".into());
    }
    // The size in the zip's header can lie (a "zip bomb"), so the reading itself stops past the limit too.
    let mut s = String::new();
    (&mut f).take(100 * 1024 * 1024 + 1).read_to_string(&mut s).map_err(|_| "I couldn't read this file. It may be damaged.".to_string())?;
    if s.len() > 100 * 1024 * 1024 {
        return Err("This file is too big to read.".into());
    }
    Ok(Some(s))
}

/// Walks document XML and writes its text: `para` ends a line, `tab`/`brk` add a tab or a line break.
fn xml_text(xml: &str, text_tags: &[&str], para: &[&str], tab: &[&str], brk: &[&str], space: Option<&str>) -> String {
    let mut r = Reader::from_str(xml);
    let mut out = String::new();
    let mut in_text = 0usize;
    let mut in_tabs = 0usize; // Word lists tab stops (<w:tabs><w:tab/></w:tabs>) in paragraph settings
    let mut in_fallback = 0usize; // a text box's second copy, for older readers (<mc:Fallback>)
    loop {
        let ev = r.read_event();
        // Everything inside <mc:Fallback> repeats the <mc:Choice> before it: skipped.
        match &ev {
            Ok(Event::Start(e)) if { let n = e.local_name(); let n: &str = n.as_ref(); n == "Fallback" } => { in_fallback += 1; continue; }
            Ok(Event::End(e)) if { let n = e.local_name(); let n: &str = n.as_ref(); n == "Fallback" } => { in_fallback = in_fallback.saturating_sub(1); continue; }
            Ok(Event::Eof) | Err(_) => {}
            _ if in_fallback > 0 => continue,
            _ => {}
        }
        match ev {
            Ok(Event::Start(e)) => {
                let n = e.local_name();
                let n: &str = n.as_ref();
                if text_tags.contains(&n) {
                    in_text += 1;
                } else if n == "tabs" {
                    in_tabs += 1;
                }
            }
            Ok(Event::Empty(e)) => {
                let n = e.local_name();
                let n: &str = n.as_ref();
                if tab.contains(&n) {
                    if in_tabs == 0 {
                        out.push('\t');
                    }
                } else if brk.contains(&n) {
                    out.push('\n');
                } else if para.contains(&n) {
                    out.push('\n');
                } else if Some(n) == space {
                    // <text:s text:c="3"/> is several spaces
                    let c = e
                        .attributes()
                        .flatten()
                        .find(|a| a.key.local_name().as_ref() == "c")
                        .and_then(|a| a.value.trim().parse::<usize>().ok())
                        .unwrap_or(1);
                    out.push_str(&" ".repeat(c.min(50)));
                }
            }
            Ok(Event::End(e)) => {
                let n = e.local_name();
                let n: &str = n.as_ref();
                if text_tags.contains(&n) {
                    in_text = in_text.saturating_sub(1);
                } else if n == "tabs" {
                    in_tabs = in_tabs.saturating_sub(1);
                }
                if para.contains(&n) {
                    out.push('\n');
                }
            }
            Ok(Event::Text(t)) if in_text > 0 => {
                out.push_str(&unescape(&t));
            }
            Ok(Event::GeneralRef(g)) if in_text > 0 => {
                // &amp; &lt; &#233; ... arrive on their own in quick-xml 0.38+
                out.push_str(&unescape(&format!("&{};", &*g)));
            }
            Ok(Event::CData(t)) if in_text > 0 => out.push_str(&t),
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        if out.len() > MAX_TEXT {
            break;
        }
    }
    out
}

fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    quick_xml::escape::unescape(s).map(|c| c.into_owned()).unwrap_or_else(|_| s.to_string())
}

fn read_docx(bytes: &[u8]) -> Result<(String, Option<u32>), String> {
    let xml = zip_file(bytes, "word/document.xml")?.ok_or("This doesn't look like a Word file.")?;
    // w:t = text, w:p = paragraph, w:tab, w:br / w:cr = line break. Deleted text (w:delText) is skipped.
    let text = xml_text(&xml, &["t"], &["p"], &["tab"], &["br", "cr"], None);
    // Word's own page count (docProps/app.xml) is often out of date, so we count words instead.
    Ok((text, None))
}

/// 0.8: a package's relationships file (`_rels/x.xml.rels`): Id -> target path inside the file, resolved
/// against `base` (the folder of the part the file belongs to). External targets are left out.
fn rels(bytes: &[u8], rels_path: &str, base: &str) -> Result<std::collections::HashMap<String, String>, String> {
    let mut out = std::collections::HashMap::new();
    let Some(xml) = zip_file(bytes, rels_path)? else { return Ok(out) };
    let mut r = Reader::from_str(&xml);
    loop {
        match r.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) if e.local_name().as_ref() == "Relationship" => {
                let attr = |k: &str| e.attributes().flatten().find(|a| a.key.local_name().as_ref() == k).map(|a| unescape(&a.value));
                if attr("TargetMode").is_some_and(|m| m.eq_ignore_ascii_case("External")) {
                    continue;
                }
                if let (Some(id), Some(t)) = (attr("Id"), attr("Target")) {
                    out.insert(id, resolve(base, &t));
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    Ok(out)
}
/// "ppt" + "slides/slide1.xml" -> "ppt/slides/slide1.xml"; "ppt/slides" + "../notesSlides/n1.xml" ->
/// "ppt/notesSlides/n1.xml"; "/xl/x.xml" (from the top) -> "xl/x.xml".
fn resolve(base: &str, target: &str) -> String {
    let mut parts: Vec<&str> = if target.starts_with('/') { Vec::new() } else { base.split('/').filter(|p| !p.is_empty()).collect() };
    for seg in target.split('/') {
        match seg {
            "" | "." => {}
            ".." => { parts.pop(); }
            s => parts.push(s),
        }
    }
    parts.join("/")
}
/// The ordered `r:id`s of the elements named `tag` in a part (sheets in a workbook, slides in a deck).
fn ids_in(xml: &str, tag: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut r = Reader::from_str(xml);
    loop {
        match r.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) if e.local_name().as_ref() == tag => {
                let mut id = String::new();
                let mut name = String::new();
                for a in e.attributes().flatten() {
                    let k = a.key.as_ref().to_string();
                    if k == "r:id" || (a.key.local_name().as_ref() == "id" && k.contains(':')) {
                        id = unescape(&a.value);
                    } else if a.key.local_name().as_ref() == "name" {
                        name = unescape(&a.value);
                    }
                }
                if !id.is_empty() {
                    out.push((id, name));
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    out
}
/// Days since 1970-01-01 -> (year, month, day) (H. Hinnant's civil_from_days).
fn civil(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}
/// An Excel date serial (1900 system) as 2026-12-31, with the time when it has one.
#[cfg(test)]
fn excel_date(v: f64) -> Option<String> {
    excel_date_in(v, false)
}
/// The same, for a workbook in the 1904 date system (older Mac Excel: day 0 is 1 January 1904).
fn excel_date_in(v: f64, from_1904: bool) -> Option<String> {
    if !(if from_1904 { 0.0..2_957_004.0 } else { 1.0..2_958_466.0 }).contains(&v) {
        return None;
    }
    let mut days = v.floor() as i64;
    if from_1904 {
        days += 1462; // the same day in the 1900 system (which is past its leap-year mistake by then)
    } else if days < 61 {
        days += 1; // Excel counts a 29 February 1900 that never was: serials before it are a day behind
    }
    let (y, m, d) = civil(days - 25_569); // 25569 = 1970-01-01
    let secs = ((v - v.floor()) * 86_400.0).round() as i64;
    Some(if secs > 0 && secs < 86_400 { format!("{y:04}-{m:02}-{d:02} {:02}:{:02}", secs / 3600, secs % 3600 / 60) } else { format!("{y:04}-{m:02}-{d:02}") })
}
/// Which cell styles (indexes into cellXfs) show dates: the built-in date formats, or a format of its own
/// with d, m or y outside quotes and brackets.
fn date_styles(bytes: &[u8]) -> Result<Vec<bool>, String> {
    let Some(xml) = zip_file(bytes, "xl/styles.xml")? else { return Ok(Vec::new()) };
    let mut custom: std::collections::HashMap<u32, bool> = std::collections::HashMap::new();
    let mut out = Vec::new();
    let mut r = Reader::from_str(&xml);
    let mut in_xfs = false;
    let looks_date = |code: &str| {
        let (mut q, mut br, mut date) = (false, false, false);
        for c in code.chars() {
            match c {
                '"' => q = !q,
                '[' if !q => br = true,
                ']' if !q => br = false,
                'd' | 'D' | 'm' | 'M' | 'y' | 'Y' if !q && !br => date = true,
                _ => {}
            }
        }
        date
    };
    loop {
        match r.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) if e.local_name().as_ref() == "numFmt" => {
                let id = e.attributes().flatten().find(|a| a.key.local_name().as_ref() == "numFmtId").and_then(|a| a.value.parse::<u32>().ok());
                let code = e.attributes().flatten().find(|a| a.key.local_name().as_ref() == "formatCode").map(|a| unescape(&a.value)).unwrap_or_default();
                if let Some(id) = id {
                    custom.insert(id, looks_date(&code));
                }
            }
            Ok(Event::Start(e)) if e.local_name().as_ref() == "cellXfs" => in_xfs = true,
            Ok(Event::End(e)) if e.local_name().as_ref() == "cellXfs" => in_xfs = false,
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) if in_xfs && e.local_name().as_ref() == "xf" => {
                let id = e.attributes().flatten().find(|a| a.key.local_name().as_ref() == "numFmtId").and_then(|a| a.value.parse::<u32>().ok()).unwrap_or(0);
                out.push(matches!(id, 14..=22 | 45..=47) || custom.get(&id).copied().unwrap_or(false));
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    Ok(out)
}

/// 0.8: an Excel file's sheets as text: each sheet under its name, in the workbook's order, one row a line,
/// cells split by tabs. Dates read as dates and TRUE/FALSE as words; chart sheets are left out.
fn read_xlsx(bytes: &[u8]) -> Result<(String, Option<u32>), String> {
    let wb = zip_file(bytes, "xl/workbook.xml")?.ok_or("This doesn't look like an Excel file.")?;
    // The shared strings: <si> holds one string, maybe in several <t> runs.
    let mut shared: Vec<String> = Vec::new();
    if let Some(xml) = zip_file(bytes, "xl/sharedStrings.xml")? {
        let mut r = Reader::from_str(&xml);
        let (mut cur, mut in_si, mut in_t, mut in_rph) = (String::new(), false, false, false);
        loop {
            match r.read_event() {
                Ok(Event::Start(e)) => match e.local_name().as_ref() {
                    "si" => { in_si = true; cur.clear(); }
                    "t" => in_t = true,
                    "rPh" => in_rph = true, // phonetic hints, not part of the text
                    _ => {}
                },
                Ok(Event::Empty(e)) if e.local_name().as_ref() == "si" => shared.push(String::new()),
                Ok(Event::End(e)) => match e.local_name().as_ref() {
                    "si" => { in_si = false; shared.push(std::mem::take(&mut cur)); }
                    "t" => in_t = false,
                    "rPh" => in_rph = false,
                    _ => {}
                },
                Ok(Event::Text(t)) if in_si && in_t && !in_rph => cur.push_str(&unescape(&t)),
                Ok(Event::GeneralRef(g)) if in_si && in_t && !in_rph => cur.push_str(&unescape(&format!("&{};", &*g))),
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
            if shared.len() > 1_000_000 { break; }
        }
    }
    let dates = date_styles(bytes)?;
    // <workbookPr date1904="1"/> (or "true"): dates count from 1904.
    let from_1904 = regex::Regex::new(r#"<(?:\w+:)?workbookPr\b[^>]*\bdate1904\s*=\s*["'](?:1|true)["']"#).unwrap().is_match(&wb);
    // Sheets in the workbook's order, each found through its relationship (not its file number).
    let links = rels(bytes, "xl/_rels/workbook.xml.rels", "xl")?;
    let listed = ids_in(&wb, "sheet");
    let mut sheets: Vec<(String, String)> = listed.iter().filter_map(|(id, name)| links.get(id).map(|t| (name.clone(), t.clone()))).collect();
    if sheets.is_empty() && links.is_empty() {
        // No relationships file: the usual file names, with the names the workbook lists.
        sheets = (1..=50).map(|k| (listed.get(k - 1).map(|x| x.1.clone()).unwrap_or_default(), format!("xl/worksheets/sheet{k}.xml"))).collect();
    }
    let mut out = String::new();
    for (k, (name, path)) in sheets.iter().enumerate().take(50) {
        if out.len() > MAX_TEXT { break; } // enough read: the next sheets aren't unpacked for nothing
        if !path.starts_with("xl/worksheets/") { continue; } // a chart sheet or a dialog sheet: no cells
        let Some(xml) = zip_file(bytes, path)? else { continue };
        out.push_str(&format!("Sheet: {}\n", if name.is_empty() { format!("Sheet {}", k + 1) } else { name.clone() }));
        let mut r = Reader::from_str(&xml);
        let (mut row, mut cell, mut kind) = (Vec::<String>::new(), String::new(), String::new());
        let (mut in_v, mut in_t, mut col, mut style) = (false, false, 0usize, 0usize);
        let mut rows = 0usize;
        loop {
            match r.read_event() {
                Ok(Event::Start(e)) => match e.local_name().as_ref() {
                    "row" => { row.clear(); }
                    "c" => {
                        let attr = |k: &str| e.attributes().flatten().find(|a| a.key.local_name().as_ref() == k).map(|a| a.value.to_string());
                        kind = attr("t").unwrap_or_default();
                        style = attr("s").and_then(|v| v.parse().ok()).unwrap_or(0);
                        // The cell's column from its reference (C7 -> 2), so empty cells keep their place.
                        col = attr("r").map(|v| v.bytes().take_while(|b| b.is_ascii_alphabetic()).fold(0usize, |n, b| n * 26 + (b.to_ascii_uppercase() - b'A' + 1) as usize).saturating_sub(1)).unwrap_or(row.len());
                        cell.clear();
                    }
                    "v" => in_v = true,
                    "t" => in_t = true,
                    _ => {}
                },
                Ok(Event::End(e)) => match e.local_name().as_ref() {
                    "v" => in_v = false,
                    "t" => in_t = false,
                    "c" => {
                        let raw = cell.trim();
                        let v = match kind.as_str() {
                            "s" => raw.parse::<usize>().ok().and_then(|i| shared.get(i).cloned()).unwrap_or_default(),
                            "b" => if raw == "1" { "TRUE".into() } else if raw == "0" { "FALSE".into() } else { raw.to_string() },
                            "" | "n" if dates.get(style).copied().unwrap_or(false) => raw.parse::<f64>().ok().and_then(|v| excel_date_in(v, from_1904)).unwrap_or_else(|| raw.to_string()),
                            _ => cell.clone(),
                        };
                        if col < 1000 {
                            while row.len() < col { row.push(String::new()); }
                            row.push(v.replace(['\t', '\n', '\r'], " "));
                        }
                    }
                    "row" => {
                        while row.last().is_some_and(|c| c.is_empty()) { row.pop(); }
                        if !row.is_empty() { out.push_str(&row.join("\t")); out.push('\n'); rows += 1; }
                    }
                    _ => {}
                },
                Ok(Event::Text(t)) if in_v || in_t => cell.push_str(&unescape(&t)),
                Ok(Event::GeneralRef(g)) if in_v || in_t => cell.push_str(&unescape(&format!("&{};", &*g))),
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
            if out.len() > MAX_TEXT || rows > 20_000 { break; }
        }
        out.push('\n');
    }
    if out.trim().is_empty() { return Err("This Excel file has no text in it.".into()); }
    Ok((out, None))
}

/// 0.8: a PowerPoint deck's text, slide by slide in the deck's order, with each slide's own speaker notes.
fn read_pptx(bytes: &[u8]) -> Result<(String, Option<u32>), String> {
    let pres = zip_file(bytes, "ppt/presentation.xml")?.ok_or("This doesn't look like a PowerPoint file.")?;
    let links = rels(bytes, "ppt/_rels/presentation.xml.rels", "ppt")?;
    let mut slides: Vec<String> = ids_in(&pres, "sldId").into_iter().filter_map(|(id, _)| links.get(&id).cloned()).collect();
    if slides.is_empty() {
        // No slide list: every slideN.xml there is, by number (gaps allowed).
        slides = (1..=500).map(|k| format!("ppt/slides/slide{k}.xml")).collect();
    }
    let mut out = String::new();
    let mut n = 0u32;
    for path in slides.iter().take(500) {
        let Some(xml) = zip_file(bytes, path)? else { continue };
        n += 1;
        let text = xml_text(&xml, &["t"], &["p"], &[], &["br"], None);
        out.push_str(&format!("Slide {n}:\n{}\n\n", text.trim()));
        // The slide's notes, through its own relationships.
        let (dir, file) = path.rsplit_once('/').unwrap_or(("", path));
        let own = rels(bytes, &format!("{dir}/_rels/{file}.rels"), dir)?;
        if let Some(np) = own.values().find(|t| t.contains("/notesSlides/")) {
            if let Some(notes) = zip_file(bytes, np)? {
                let t = xml_text(&notes, &["t"], &["p"], &[], &["br"], None);
                let t = t.trim();
                if !t.is_empty() && !t.chars().all(|c| c.is_ascii_digit()) { out.push_str(&format!("Notes: {t}\n\n")); }
            }
        }
        if out.len() > MAX_TEXT { break; }
    }
    if n == 0 { return Err("This PowerPoint file has no slides.".into()); }
    Ok((out, Some(n)))
}

fn read_odt(bytes: &[u8]) -> Result<(String, Option<u32>), String> {
    let xml = zip_file(bytes, "content.xml")?.ok_or("This doesn't look like an OpenDocument text file.")?;
    // In OpenDocument the text sits directly in text:p and text:h (with spans inside).
    let text = xml_text(&xml, &["p", "h"], &["p", "h"], &["tab"], &["line-break"], Some("s"));
    Ok((text, None))
}

/// A small RTF reader: keeps the text, drops formatting, fonts, pictures and hidden groups.
pub fn rtf_to_text(bytes: &[u8]) -> String {
    // Windows-1252 for \'hh bytes 0x80-0x9F; the rest of the range matches Latin-1.
    const CP1252: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—',
        '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
    ];
    const SKIP: &[&str] = &[
        "fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "footer", "headerl", "headerr", "footerl", "footerr",
        "listtable", "listoverridetable", "rsidtbl", "generator", "xmlnstbl", "themedata", "colorschememapping", "latentstyles",
        "datastore", "fldinst", "filetbl", "revtbl",
    ];
    let mut out = String::new();
    // Per group: (skip this group, how many fallback characters follow a \u)
    let mut stack: Vec<(bool, usize)> = vec![(false, 1)];
    let mut skip_chars = 0usize; // fallback characters still to drop after \uN
    let mut i = 0;
    let n = bytes.len();
    while i < n {
        let (skip, uc) = *stack.last().unwrap_or(&(false, 1));
        let c = bytes[i];
        match c {
            b'{' => {
                stack.push((skip, uc));
                i += 1;
            }
            b'}' => {
                if stack.len() > 1 {
                    stack.pop();
                }
                skip_chars = 0;
                i += 1;
            }
            b'\\' => {
                i += 1;
                if i >= n {
                    break;
                }
                let c2 = bytes[i];
                if c2.is_ascii_alphabetic() {
                    let start = i;
                    while i < n && bytes[i].is_ascii_alphabetic() {
                        i += 1;
                    }
                    let word = std::str::from_utf8(&bytes[start..i]).unwrap_or("");
                    let nstart = i;
                    if i < n && (bytes[i] == b'-' || bytes[i].is_ascii_digit()) {
                        i += 1;
                        while i < n && bytes[i].is_ascii_digit() {
                            i += 1;
                        }
                    }
                    let num: Option<i32> = std::str::from_utf8(&bytes[nstart..i]).ok().and_then(|s| s.parse().ok());
                    if i < n && bytes[i] == b' ' {
                        i += 1; // the space ending a control word is part of it
                    }
                    if SKIP.contains(&word) {
                        if let Some(top) = stack.last_mut() {
                            top.0 = true;
                        }
                        continue;
                    }
                    if skip {
                        continue;
                    }
                    match word {
                        "par" | "line" | "sect" | "page" | "row" => out.push('\n'),
                        "tab" | "cell" => out.push('\t'),
                        "uc" => {
                            if let Some(top) = stack.last_mut() {
                                top.1 = num.unwrap_or(1).max(0) as usize;
                            }
                        }
                        "u" => {
                            let mut v = num.unwrap_or(0);
                            if v < 0 {
                                v += 65536;
                            }
                            if let Some(ch) = char::from_u32(v as u32) {
                                out.push(ch);
                            }
                            skip_chars = uc;
                        }
                        "emdash" => out.push('—'),
                        "endash" => out.push('–'),
                        "bullet" => out.push('•'),
                        "lquote" => out.push('‘'),
                        "rquote" => out.push('’'),
                        "ldblquote" => out.push('“'),
                        "rdblquote" => out.push('”'),
                        _ => {}
                    }
                } else {
                    i += 1;
                    match c2 {
                        b'*' => {
                            // {\* ...} groups are optional extras a reader may ignore.
                            if let Some(top) = stack.last_mut() {
                                top.0 = true;
                            }
                        }
                        b'\'' => {
                            let hex = bytes.get(i..i + 2).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok());
                            i += 2;
                            if let Some(b) = hex {
                                if skip_chars > 0 {
                                    skip_chars -= 1;
                                } else if !skip {
                                    out.push(if (0x80..0xA0).contains(&b) { CP1252[(b - 0x80) as usize] } else { b as char });
                                }
                            }
                        }
                        b'\\' | b'{' | b'}' if !skip => {
                            if skip_chars > 0 {
                                skip_chars -= 1;
                            } else {
                                out.push(c2 as char);
                            }
                        }
                        b'~' if !skip => out.push(' '),
                        b'\n' | b'\r' if !skip => out.push('\n'),
                        _ => {}
                    }
                }
            }
            b'\r' | b'\n' => i += 1,
            _ => {
                if skip {
                    i += 1;
                    continue;
                }
                if skip_chars > 0 {
                    skip_chars -= 1;
                    i += 1;
                    continue;
                }
                // Plain text: copy a run of bytes (UTF-8 is rare in RTF but harmless).
                let start = i;
                while i < n && !matches!(bytes[i], b'{' | b'}' | b'\\' | b'\r' | b'\n') {
                    i += 1;
                }
                out.push_str(&String::from_utf8_lossy(&bytes[start..i]));
            }
        }
        if out.len() > MAX_TEXT {
            break;
        }
    }
    out
}

/// 0.8: a Word (.docx) or other Office file from its parts (path inside the file, XML text), as the page
/// builds them (docx.js). Only the parts an Office file has are taken, so nothing else can be packed in.
pub fn office_zip(parts: &[(String, String)]) -> Result<Vec<u8>, String> {
    use std::io::Write;
    const OK: &[&str] = &["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/numbering.xml", "word/_rels/document.xml.rels", "docProps/core.xml",
        "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml",
        "ppt/presentation.xml", "ppt/_rels/presentation.xml.rels", "ppt/slideMasters/slideMaster1.xml", "ppt/slideMasters/_rels/slideMaster1.xml.rels",
        "ppt/slideLayouts/slideLayout1.xml", "ppt/slideLayouts/_rels/slideLayout1.xml.rels", "ppt/theme/theme1.xml"];
    // Numbered parts: an Excel file's sheets (1..50), a deck's slides and their links (1..100).
    let numbered = |p: &str, pre: &str, post: &str, max: u32| {
        p.strip_prefix(pre).and_then(|r| r.strip_suffix(post)).filter(|n| n.bytes().all(|b| b.is_ascii_digit()) && !n.starts_with('0')).and_then(|n| n.parse::<u32>().ok()).is_some_and(|n| (1..=max).contains(&n))
    };
    let sheet = |p: &str| numbered(p, "xl/worksheets/sheet", ".xml", 50) || numbered(p, "ppt/slides/slide", ".xml", 100) || numbered(p, "ppt/slides/_rels/slide", ".xml.rels", 100);
    if parts.is_empty() {
        return Err("Nothing to save.".into());
    }
    if parts.len() > OK.len() + 250 {
        return Err("Too many parts for one file (50 sheets or 100 slides at most).".into());
    }
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (path, text) in parts {
            if !OK.contains(&path.as_str()) && !sheet(path) {
                return Err(format!("`{path}` isn't part of a Word, Excel or PowerPoint file."));
            }
            z.start_file(path.as_str(), opts).map_err(|e| e.to_string())?;
            z.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        }
        z.finish().map_err(|e| e.to_string())?;
    }
    Ok(buf.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// Reads real files named in NH_DOC_CHECK (comma-separated paths): `NH_DOC_CHECK=a.xlsx cargo test -- --ignored doc_check --nocapture`.
    #[test]
    #[ignore]
    fn doc_check() {
        for p in std::env::var("NH_DOC_CHECK").unwrap_or_default().split(',').filter(|p| !p.is_empty()) {
            let got = read(p, &std::fs::read(p).unwrap());
            println!("== {p}: {:?}", got.as_ref().map(|d| (&d.text, d.pages)));
        }
    }

    #[test]
    fn excel_follows_relationships_dates_and_booleans() {
        let wb = r#"<workbook xmlns:r="r"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Chart" sheetId="2" r:id="rId2"/><sheet name="Summary" sheetId="3" r:id="rId3"/></sheets></workbook>"#;
        let rl = r#"<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="chartsheets/sheet1.xml"/><Relationship Id="rId3" Target="/xl/worksheets/sheet2.xml"/></Relationships>"#;
        let st = r#"<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[Red]&quot;Due &quot;yyyy-mm-dd"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>"#;
        let s1 = r#"<worksheet><sheetData><row><c r="A1" s="1"><v>46022</v></c><c r="B1" t="b"><v>1</v></c><c r="C1" s="2"><v>46023.5</v></c><c r="D1"><v>46022</v></c></row></sheetData></worksheet>"#;
        let s2 = r#"<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>Total</t></is></c></row></sheetData></worksheet>"#;
        let x = make_zip(&[("xl/workbook.xml", wb), ("xl/_rels/workbook.xml.rels", rl), ("xl/styles.xml", st), ("xl/worksheets/sheet1.xml", s1), ("xl/worksheets/sheet2.xml", s2), ("xl/chartsheets/sheet1.xml", "<chartsheet/>")]);
        let got = read("t.xlsx", &x).unwrap().text;
        assert!(got.contains("Sheet: Data\n2025-12-31\tTRUE\t2026-01-01 12:00\t46022"), "{got}");
        assert!(got.contains("Sheet: Summary\nTotal"), "{got}");
        assert!(!got.contains("Chart"), "{got}");
    }

    #[test]
    fn powerpoint_order_gaps_and_notes() {
        let pres = r#"<p:presentation xmlns:r="r"><p:sldIdLst><p:sldId id="256" r:id="rId9"/><p:sldId id="257" r:id="rId8"/></p:sldIdLst></p:presentation>"#;
        let rl = r#"<Relationships><Relationship Id="rId8" Target="slides/slide3.xml"/><Relationship Id="rId9" Target="slides/slide7.xml"/></Relationships>"#;
        let s7 = r#"<p:sld><a:p><a:r><a:t>First shown</a:t></a:r></a:p></p:sld>"#;
        let s3 = r#"<p:sld><a:p><a:r><a:t>Second shown</a:t></a:r></a:p></p:sld>"#;
        let r3 = r#"<Relationships><Relationship Id="rId2" Target="../notesSlides/notesSlide1.xml"/></Relationships>"#;
        let n1 = r#"<p:notes><a:p><a:r><a:t>Say this slowly</a:t></a:r></a:p></p:notes>"#;
        let p = make_zip(&[("ppt/presentation.xml", pres), ("ppt/_rels/presentation.xml.rels", rl), ("ppt/slides/slide7.xml", s7), ("ppt/slides/slide3.xml", s3), ("ppt/slides/_rels/slide3.xml.rels", r3), ("ppt/notesSlides/notesSlide1.xml", n1)]);
        let got = read("d.pptx", &p).unwrap();
        assert_eq!(got.pages, Some(2));
        assert!(got.text.starts_with("Slide 1:\nFirst shown\n\nSlide 2:\nSecond shown\n\nNotes: Say this slowly"), "{}", got.text);
        assert_eq!(resolve("ppt/slides", "../notesSlides/n.xml"), "ppt/notesSlides/n.xml");
        assert_eq!(excel_date(1.0).as_deref(), Some("1900-01-01"));
        // A Word text box: its text once, not again from the copy kept for older readers
        let tb = xml_text(r#"<w:body><w:p><mc:AlternateContent><mc:Choice><w:txbx><w:p><w:r><w:t>Sale ends Friday</w:t></w:r></w:p></w:txbx></mc:Choice><mc:Fallback><v:textbox><w:p><w:r><w:t>Sale ends Friday</w:t></w:r></w:p></v:textbox></mc:Fallback></mc:AlternateContent></w:p></w:body>"#, &["t"], &["p"], &["tab"], &["br"], None);
        assert_eq!(tb.matches("Sale ends Friday").count(), 1, "{tb}");
        // 1904 system: 45291 there is 1 January 2028 (it would be 2023-12-30 in the 1900 system)
        assert_eq!(excel_date_in(45291.0, true).as_deref(), Some("2028-01-01"));
        assert_eq!(excel_date_in(0.0, true).as_deref(), Some("1904-01-01"));
    }

    #[test]
    fn excel_and_powerpoint_text() {
        let wb = r#"<workbook xmlns="x"><sheets><sheet name="Costs &amp; totals" sheetId="1" r:id="rId1"/></sheets></workbook>"#;
        let ss = r#"<sst><si><t>Item</t></si><si><r><t>Apples</t></r><r><t xml:space="preserve"> &amp; pears</t></r></si></sst>"#;
        let sh = r#"<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Price</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2"><v>12.5</v></c></row></sheetData></worksheet>"#;
        let x = make_zip(&[("xl/workbook.xml", wb), ("xl/sharedStrings.xml", ss), ("xl/worksheets/sheet1.xml", sh)]);
        let got = read("t.xlsx", &x).unwrap();
        assert!(got.text.contains("Sheet: Costs & totals"), "{}", got.text);
        assert!(got.text.contains("Item\t\tPrice"), "{}", got.text);
        assert!(got.text.contains("Apples & pears\t\t12.5"), "{}", got.text);
        let s1 = r#"<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Why light</a:t></a:r></a:p><a:p><a:r><a:t>Blue helps</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"#;
        let p = make_zip(&[("ppt/presentation.xml", "<p:presentation/>"), ("ppt/slides/slide1.xml", s1), ("ppt/slides/slide2.xml", "<p:sld/>")]);
        let got = read("d.pptx", &p).unwrap();
        assert_eq!(got.pages, Some(2));
        assert!(got.text.contains("Slide 1:\nWhy light\nBlue helps"), "{}", got.text);
    }

    #[test]
    fn office_zip_reads_back_as_a_word_file() {
        let doc = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Plants &amp; light</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Blue works </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>best</w:t></w:r></w:p></w:body></w:document>"#;
        let ct = r#"<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#;
        let bytes = office_zip(&[("[Content_Types].xml".into(), ct.into()), ("word/document.xml".into(), doc.into())]).unwrap();
        let got = read("notes.docx", &bytes).unwrap();
        assert!(got.text.contains("Plants & light"), "{}", got.text);
        assert!(got.text.contains("Blue works best"), "{}", got.text);
        assert!(office_zip(&[("word/evil.exe".into(), "x".into())]).is_err());
        assert!(office_zip(&[("xl/worksheets/sheet3.xml".into(), "<x/>".into())]).is_ok());
        assert!(office_zip(&[("xl/worksheets/sheet99.xml".into(), "<x/>".into())]).is_err());
        assert!(office_zip(&[("xl/worksheets/../../evil.xml".into(), "<x/>".into())]).is_err());
        assert!(office_zip(&[("ppt/slides/slide7.xml".into(), "<x/>".into()), ("ppt/slides/_rels/slide7.xml.rels".into(), "<x/>".into())]).is_ok());
        assert!(office_zip(&[("ppt/slides/slide07.xml".into(), "<x/>".into())]).is_err());
        assert!(office_zip(&[("ppt/slides/slide+7.xml".into(), "<x/>".into())]).is_err());
        assert!(office_zip(&[]).is_err());
    }

    fn make_zip(files: &[(&str, &str)]) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            for (name, body) in files {
                z.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
                z.write_all(body.as_bytes()).unwrap();
            }
            z.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn docx_text_and_pages() {
        let doc = r#"<?xml version="1.0"?><w:document xmlns:w="w"><w:body>
<w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:t xml:space="preserve"> world &amp; friends</w:t></w:r></w:p>
<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>Second</w:t><w:tab/><w:t>line</w:t><w:br/><w:t>third</w:t></w:r></w:p>
<w:p><w:del><w:r><w:delText>gone</w:delText></w:r></w:del></w:p>
</w:body></w:document>"#;
        let app = r#"<Properties><Pages>3</Pages><Words>9</Words></Properties>"#;
        let bytes = make_zip(&[("word/document.xml", doc), ("docProps/app.xml", app)]);
        let d = read("Essay.docx", &bytes).unwrap();
        assert_eq!(d.kind, "docx");
        assert_eq!(d.pages, None);
        assert!(d.text.starts_with("Hello world & friends\n"), "{:?}", d.text);
        assert!(d.text.contains("Second\tline\nthird"), "{:?}", d.text);
        assert!(!d.text.contains("gone"));
        assert_eq!(d.words, 7);
    }

    #[test]
    fn odt_text_and_pages() {
        let content = r#"<office:document-content xmlns:office="o" xmlns:text="t"><office:body><office:text>
<text:h>Title</text:h><text:p>One<text:s text:c="2"/>two <text:span>three</text:span></text:p></office:text></office:body></office:document-content>"#;
        let meta = r#"<office:document-meta xmlns:office="o" xmlns:meta="m"><office:meta><meta:document-statistic meta:page-count="2" meta:word-count="4"/></office:meta></office:document-meta>"#;
        let bytes = make_zip(&[("content.xml", content), ("meta.xml", meta)]);
        let d = read("notes.odt", &bytes).unwrap();
        assert_eq!(d.pages, None);
        assert!(d.text.contains("Title\n"), "{:?}", d.text);
        assert!(d.text.contains("One  two three"), "{:?}", d.text);
    }

    #[test]
    fn rtf_text() {
        let rtf = br"{\rtf1\ansi{\fonttbl{\f0 Arial;}}{\*\generator Me;}\f0 Hello \b bold \b0 caf\'e9\par Next \u8364?uro {\pict 0102}end}";
        let d = read("a.rtf", rtf).unwrap();
        assert_eq!(d.text, "Hello bold caf\u{e9}\nNext \u{20ac}uro end");
    }

    #[test]
    fn refuses_bad_files() {
        assert!(read("x.docx", b"not a zip").is_err());
        assert!(read("x.pdf", b"%PDF-1.4 nonsense").is_err());
        assert!(read("old.doc", b"\xd0\xcf\x11\xe0").unwrap_err().contains(".docx"));
        assert!(read("big.pdf", &vec![0u8; MAX_BYTES + 1]).is_err());
    }

    /// A minimal one-page PDF that shows `words`.
    fn tiny_pdf(words: &str) -> Vec<u8> {
        let body = if words.is_empty() { String::new() } else { format!("BT /F1 24 Tf 72 720 Td ({words}) Tj ET") };
        let objs = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>".to_string(),
            format!("<< /Length {} >>\nstream\n{}\nendstream", body.len(), body),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
        ];
        let mut pdf = b"%PDF-1.4\n".to_vec();
        let mut offsets = Vec::new();
        for (i, o) in objs.iter().enumerate() {
            offsets.push(pdf.len());
            pdf.extend_from_slice(format!("{} 0 obj\n{}\nendobj\n", i + 1, o).as_bytes());
        }
        let xref = pdf.len();
        pdf.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).as_bytes());
        for off in offsets {
            pdf.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        pdf.extend_from_slice(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n", objs.len() + 1, xref).as_bytes());
        pdf
    }

    #[test]
    fn pdf_with_text() {
        let d = read("hello.pdf", &tiny_pdf("Hello PDF")).unwrap();
        assert_eq!(d.pages, Some(1));
        assert!(d.text.contains("Hello PDF"), "{:?}", d.text);
        assert!(!d.scanned);
        assert_eq!(d.words, 2);
    }

    #[test]
    fn page_markers_are_not_words() {
        assert!(is_page_marker("[Page 12]") && is_page_marker(" [Page 1] ") && !is_page_marker("[Page ]") && !is_page_marker("[Page one]"));
    }

    #[test]
    fn pdf_without_text_is_scanned() {
        let d = read("scan.pdf", &tiny_pdf("")).unwrap();
        assert_eq!(d.pages, Some(1));
        assert!(d.scanned);
    }
}
