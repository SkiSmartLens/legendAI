//! Ask your folders: a local search index over a folder of notes, PDFs, Word files or code, so any
//! model (even the small ones) can answer from it offline.
//!
//! The folder is walked (dependency, build and hidden folders, binaries and big files skipped), each
//! file's text is taken out (PDF and Word through docs.rs), cut into overlapping pieces of about
//! 1,000 characters, and ranked with BM25, the classic keyword ranking that needs no model. The
//! pieces are kept in the app's data folder; an update only reads files whose size or time changed.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

const MAX_FILES: usize = 20_000;
const MAX_TEXT_BYTES: u64 = 2 * 1024 * 1024;
const MAX_DOC_BYTES: u64 = 20 * 1024 * 1024;
const MAX_CHUNKS: usize = 60_000;
const MAX_FILE_TEXT: usize = 400_000;
const TARGET: usize = 1000;
const MAX_PIECE: usize = 1600;
/// Bump when the stored format or the way text is cut changes: older indexes are rebuilt.
pub const VERSION: u32 = 1;

const TEXT_EXT: &[&str] = &[
    "txt", "md", "markdown", "rst", "org", "tex", "csv", "tsv", "json", "yaml", "yml", "toml", "ini", "cfg", "conf", "xml", "html", "htm",
    "css", "scss", "less", "js", "mjs", "cjs", "ts", "tsx", "jsx", "vue", "svelte", "py", "rb", "go", "rs", "java", "kt", "kts", "c", "h",
    "cc", "cpp", "hpp", "cs", "php", "swift", "m", "scala", "dart", "lua", "r", "sh", "bash", "zsh", "ps1", "bat", "sql", "srt", "vtt",
    "ex", "exs", "zig", "pl", "jl", "gradle", "properties", "env.example", "adoc", "wiki", "log",
];
const DOC_EXT: &[&str] = &["pdf", "docx", "odt", "rtf", "xlsx", "pptx"];
pub(crate) const BINARY_EXT: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "icns", "tiff", "psd", "zip", "gz", "tgz", "xz", "7z", "rar", "tar", "exe", "dll", "so",
    "dylib", "bin", "o", "a", "lib", "class", "jar", "wasm", "mp3", "mp4", "mov", "avi", "mkv", "wav", "flac", "ogg", "woff", "woff2", "ttf",
    "otf", "eot", "gguf", "safetensors", "onnx", "pt", "db", "sqlite", "doc", "xls", "ppt", "dmg", "iso", "msi", "pyc", "map",
];
pub(crate) const SKIP_FILES: &[&str] = &["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "Cargo.lock", "poetry.lock", "composer.lock", "Gemfile.lock"];
const STOP: &[&str] = &[
    "the", "and", "for", "are", "but", "not", "you", "all", "any", "can", "had", "her", "was", "one", "our", "out", "has", "him", "his", "how",
    "its", "may", "who", "did", "get", "let", "she", "too", "use", "that", "with", "have", "this", "will", "your", "from", "they", "been",
    "were", "what", "when", "where", "which", "there", "their", "them", "then", "than", "into", "would", "could", "should", "about", "also",
    "an", "as", "at", "be", "by", "do", "if", "in", "is", "it", "of", "on", "or", "so", "to", "up", "we", "my", "me", "no", "does",
];

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Chunk {
    /// First line of the piece (1-based) in a text file; 0 for PDF and Word files.
    pub line: u32,
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FileEntry {
    pub rel: String,
    pub mtime: u64,
    pub size: u64,
    pub kind: String,
    pub chunks: Vec<Chunk>,
}

#[derive(Serialize, Deserialize, Default, Debug)]
pub struct Stored {
    pub version: u32,
    pub root: String,
    pub files: Vec<FileEntry>,
    /// Files left out (too big, binary, unreadable).
    pub skipped: usize,
    /// Unix seconds of the last update.
    pub updated: u64,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Summary {
    pub files: usize,
    pub chunks: usize,
    pub skipped: usize,
    pub changed: usize,
    pub removed: usize,
    pub cancelled: bool,
    /// Set when the folder was bigger than the index keeps.
    pub limit: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Hit {
    pub rel: String,
    pub line: u32,
    pub kind: String,
    pub text: String,
    pub score: f32,
}

// ---------------- words ----------------

fn stem(w: &str) -> String {
    let n = w.chars().count();
    if n > 4 && w.ends_with("ies") {
        return format!("{}y", &w[..w.len() - 3]);
    }
    if n > 3 && w.ends_with('s') && !w.ends_with("ss") && !w.ends_with("us") && !w.ends_with("is") && w.is_ascii() {
        return w[..w.len() - 1].to_string();
    }
    w.to_string()
}

/// Parts of a camelCase or PascalCase word: "readFileSync" -> read, File, Sync.
fn camel_parts(word: &str) -> Vec<String> {
    let mut parts = vec![];
    let mut cur = String::new();
    let chars: Vec<char> = word.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        let boundary = i > 0 && c.is_uppercase() && (chars[i - 1].is_lowercase() || chars.get(i + 1).map(|n| n.is_lowercase()).unwrap_or(false) && chars[i - 1].is_uppercase());
        let digit_edge = i > 0 && c.is_ascii_digit() != chars[i - 1].is_ascii_digit();
        if (boundary || digit_edge) && !cur.is_empty() {
            parts.push(std::mem::take(&mut cur));
        }
        cur.push(c);
    }
    if !cur.is_empty() {
        parts.push(cur);
    }
    parts
}

/// Search words: lower case, split at anything that isn't a letter or digit (so snake_case splits
/// too), camelCase parts added, common little words left out, plurals folded ("notes" = "note").
pub fn tokens(text: &str) -> Vec<String> {
    let mut out = vec![];
    let mut push = |w: &str| {
        let lw = w.to_lowercase();
        if lw.chars().count() < 2 || lw.len() > 40 || STOP.contains(&lw.as_str()) {
            return;
        }
        out.push(stem(&lw));
    };
    for word in text.split(|c: char| !c.is_alphanumeric()) {
        if word.is_empty() {
            continue;
        }
        push(word);
        let parts = camel_parts(word);
        if parts.len() > 1 {
            for p in parts {
                push(&p);
            }
        }
    }
    out
}

// ---------------- cutting text into pieces ----------------

/// Pieces of about 1,000 characters, ending at a blank line where one is near, with one line of
/// overlap so a sentence cut in two is still found. `line` is where each piece starts.
pub fn chunk(text: &str, with_lines: bool) -> Vec<Chunk> {
    let text = if text.len() > MAX_FILE_TEXT {
        let mut c = MAX_FILE_TEXT;
        while !text.is_char_boundary(c) {
            c -= 1;
        }
        &text[..c]
    } else {
        text
    };
    let lines: Vec<&str> = text.lines().collect();
    let mut out = vec![];
    let mut start = 0;
    while start < lines.len() {
        while start < lines.len() && lines[start].trim().is_empty() {
            start += 1;
        }
        if start >= lines.len() {
            break;
        }
        let mut len = 0;
        let mut end = start;
        let mut last_blank = None;
        while end < lines.len() {
            let l = lines[end].len() + 1;
            if len + l > MAX_PIECE && end > start {
                break;
            }
            len += l;
            end += 1;
            if lines[end - 1].trim().is_empty() && len >= TARGET / 2 {
                last_blank = Some(end);
            }
            if len >= TARGET {
                break;
            }
        }
        let stop = if end < lines.len() { last_blank.filter(|b| *b > start + 1).unwrap_or(end) } else { end };
        let line_no = if with_lines { start as u32 + 1 } else { 0 };
        let body = lines[start..stop].join("\n");
        if body.len() > MAX_PIECE {
            // One very long line (a PDF paragraph, minified code): cut it at spaces.
            let mut rest = body.as_str();
            while !rest.is_empty() {
                let mut c = rest.len().min(TARGET);
                while !rest.is_char_boundary(c) {
                    c -= 1;
                }
                if c < rest.len() {
                    if let Some(sp) = rest[..c].rfind(' ') {
                        if sp > TARGET / 2 {
                            c = sp + 1;
                        }
                    }
                }
                let piece = rest[..c].trim();
                if !piece.is_empty() {
                    out.push(Chunk { line: line_no, text: piece.to_string() });
                }
                rest = &rest[c..];
            }
        } else if !body.trim().is_empty() {
            out.push(Chunk { line: line_no, text: body.trim_end().to_string() });
        }
        let next = if stop - start > 3 && stop < lines.len() { stop - 1 } else { stop };
        start = next.max(start + 1);
    }
    out
}

// ---------------- walking and updating ----------------

struct Found {
    rel: String,
    path: std::path::PathBuf,
    size: u64,
    mtime: u64,
    /// When the file arrived here: the latest of its modified, created and (Unix) status-change times. A copy
    /// or a move keeps the old modified time, but its created or status-change time is the time it came.
    arrived: u64,
    kind: &'static str,
}

fn ext_of(name: &str) -> String {
    Path::new(name).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}

fn mtime_ms(md: &std::fs::Metadata) -> u64 {
    md.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn arrived_ms(md: &std::fs::Metadata) -> u64 {
    let created = md.created().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
    #[cfg(unix)]
    let changed = {
        use std::os::unix::fs::MetadataExt;
        (md.ctime().max(0) as u64) * 1000 + (md.ctime_nsec().max(0) as u64) / 1_000_000
    };
    #[cfg(not(unix))]
    let changed = 0u64;
    mtime_ms(md).max(created).max(changed)
}

/// A file that changed after a time (workflows that start when files arrive, src/workflows.js).
#[derive(Debug, Clone, Serialize)]
pub struct Fresh {
    pub rel: String,
    /// When it arrived or last changed (ms): the watch's cursor.
    pub mtime: u64,
    pub size: u64,
    #[serde(skip)]
    pub path: std::path::PathBuf,
    #[serde(skip)]
    pub kind: &'static str,
}

/// The readable files that arrived or changed after `since` (ms), or at `since` and not in `done` (the ones
/// already handled at that very time: a batch cut at `limit` goes on where it stopped), and before `settled`
/// (ms: still being written after it). With `known` (the names already there before), a file whose name
/// isn't in it is new too, whatever its times: a file moved into the folder on Windows keeps the times it
/// had. Oldest first, at most `limit`.
pub fn fresh(root: &Path, since: u64, done: &[String], known: Option<&std::collections::HashSet<String>>, settled: u64, limit: usize) -> Vec<Fresh> {
    let (found, _) = walk(root);
    // Past MAX_FILES the list is cut: names missing from it aren't new, so only times count then.
    let whole = found.len() < MAX_FILES;
    let mut out: Vec<Fresh> = found
        .into_iter()
        .filter(|f| {
            // A name already there counts as arrived only when its content changed (mtime): its ctime also
            // moves when a sync tool or Spotlight sets a flag on it. A new name's ctime is when it came.
            let had = known.is_some_and(|k| k.contains(&f.rel));
            let at = if had { f.mtime } else { f.arrived };
            let by_time = at > since || (at == since && !done.contains(&f.rel));
            let by_name = whole && known.is_some_and(|k| !k.contains(&f.rel)) && !done.contains(&f.rel);
            (by_time || by_name) && f.arrived <= settled
        })
        .map(|f| Fresh { rel: f.rel, mtime: f.arrived, size: f.size, path: f.path, kind: f.kind })
        .collect();
    out.sort_by(|a, b| a.mtime.cmp(&b.mtime).then_with(|| a.rel.cmp(&b.rel)));
    out.truncate(limit);
    out
}

/// The names of the readable files in the folder, or None when there are more than `max`.
pub fn names(root: &Path, max: usize) -> Option<Vec<String>> {
    let (found, _) = walk(root);
    (found.len() <= max && found.len() < MAX_FILES).then(|| found.into_iter().map(|f| f.rel).collect())
}

/// Files worth reading, and how many were left out.
fn walk(root: &Path) -> (Vec<Found>, usize) {
    let mut out = vec![];
    let mut skipped = 0;
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() || name.starts_with('.') {
                continue; // links may lead out of the folder; hidden files are settings, not notes
            }
            let path = e.path();
            if ft.is_dir() {
                if depth < 20 && !crate::coder::SKIP_DIRS.contains(&name.as_str()) {
                    stack.push((path, depth + 1));
                }
                continue;
            }
            if !ft.is_file() {
                continue; // a pipe or a device: reading it would block
            }
            let Ok(md) = e.metadata() else { continue };
            let ext = ext_of(&name);
            let lower = name.to_ascii_lowercase();
            if BINARY_EXT.contains(&ext.as_str()) || SKIP_FILES.contains(&name.as_str()) || lower.contains(".min.") {
                skipped += 1;
                continue;
            }
            let kind: &'static str = if DOC_EXT.contains(&ext.as_str()) {
                if md.len() > MAX_DOC_BYTES {
                    skipped += 1;
                    continue;
                }
                match ext.as_str() {
                    "pdf" => "pdf",
                    "docx" => "docx",
                    "odt" => "odt",
                    "xlsx" => "xlsx",
                    "pptx" => "pptx",
                    _ => "rtf",
                }
            } else if TEXT_EXT.contains(&ext.as_str()) || ext.is_empty() || md.len() < 256 * 1024 {
                if md.len() > MAX_TEXT_BYTES {
                    skipped += 1;
                    continue;
                }
                "text"
            } else {
                skipped += 1;
                continue;
            };
            let rel = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
            out.push(Found { rel, path, size: md.len(), mtime: mtime_ms(&md), arrived: arrived_ms(&md), kind });
            if out.len() >= MAX_FILES {
                out.sort_by(|a, b| a.rel.cmp(&b.rel));
                return (out, skipped);
            }
        }
    }
    out.sort_by(|a, b| a.rel.cmp(&b.rel));
    (out, skipped)
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Bring the index up to date: unchanged files keep their pieces, changed and new files are read,
/// deleted ones drop out. `extract` turns a PDF or Word file's bytes into text.
pub fn update(
    root: &Path,
    old: Option<Stored>,
    extract: &dyn Fn(&str, &[u8]) -> Option<String>,
    progress: &mut dyn FnMut(usize, usize, &str),
    cancel: &AtomicBool,
) -> Result<(Stored, Summary), String> {
    let real = root.canonicalize().map_err(|_| "That folder can't be found.".to_string())?;
    if !real.is_dir() {
        return Err("That isn't a folder.".into());
    }
    let old = old.filter(|o| o.version == VERSION);
    let mut old_map: HashMap<String, FileEntry> = old.map(|o| o.files.into_iter().map(|f| (f.rel.clone(), f)).collect()).unwrap_or_default();
    let (found, mut skipped) = walk(&real);
    let total = found.len();
    let mut files = vec![];
    let mut sum = Summary::default();
    let mut chunks = 0;
    for (i, f) in found.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            sum.cancelled = true;
            break;
        }
        progress(i, total, &f.rel);
        if let Some(o) = old_map.remove(&f.rel) {
            if o.mtime == f.mtime && o.size == f.size {
                chunks += o.chunks.len();
                files.push(o);
                continue;
            }
        }
        let Ok(bytes) = std::fs::read(&f.path) else {
            skipped += 1;
            continue;
        };
        let text = if f.kind == "text" {
            if bytes.iter().take(8000).any(|b| *b == 0) {
                skipped += 1;
                continue;
            }
            let t = String::from_utf8_lossy(&bytes).to_string();
            // Mostly unreadable characters: a binary file with an unusual name.
            if t.chars().take(4000).filter(|c| *c == '\u{FFFD}').count() > 40 {
                skipped += 1;
                continue;
            }
            Some(t)
        } else {
            extract(&f.rel, &bytes)
        };
        let Some(text) = text.filter(|t| !t.trim().is_empty()) else {
            skipped += 1;
            continue;
        };
        let pieces = chunk(&text, f.kind == "text");
        if chunks + pieces.len() > MAX_CHUNKS {
            sum.limit = true;
            break;
        }
        chunks += pieces.len();
        sum.changed += 1;
        files.push(FileEntry { rel: f.rel.clone(), mtime: f.mtime, size: f.size, kind: f.kind.to_string(), chunks: pieces });
    }
    progress(total, total, "");
    if sum.cancelled {
        // Keep what was there for the files not reached yet.
        for (_, o) in old_map.drain() {
            chunks += o.chunks.len();
            files.push(o);
        }
    } else {
        sum.removed = old_map.len();
    }
    files.sort_by(|a, b| a.rel.cmp(&b.rel));
    sum.files = files.len();
    sum.chunks = chunks;
    sum.skipped = skipped;
    Ok((Stored { version: VERSION, root: real.to_string_lossy().to_string(), files, skipped, updated: now() }, sum))
}

// ---------------- ranking ----------------

pub struct Index {
    pub stored: Stored,
    vocab: HashMap<String, u32>,
    postings: Vec<Vec<(u32, u16)>>,
    docs: Vec<(u32, u32)>,
    lens: Vec<u32>,
    file_words: Vec<Vec<String>>,
    avg: f32,
}

const K1: f32 = 1.2;
const B: f32 = 0.75;

impl Index {
    pub fn build(stored: Stored) -> Index {
        let mut vocab: HashMap<String, u32> = HashMap::new();
        let mut postings: Vec<Vec<(u32, u16)>> = vec![];
        let mut docs = vec![];
        let mut lens = vec![];
        let mut file_words = vec![];
        for (fi, f) in stored.files.iter().enumerate() {
            file_words.push(tokens(&f.rel));
            for (ci, c) in f.chunks.iter().enumerate() {
                let d = docs.len() as u32;
                docs.push((fi as u32, ci as u32));
                let toks = tokens(&c.text);
                lens.push(toks.len() as u32);
                let mut tf: HashMap<&str, u16> = HashMap::new();
                for t in &toks {
                    *tf.entry(t.as_str()).or_default() += 1;
                }
                for (t, n) in tf {
                    let id = match vocab.get(t) {
                        Some(id) => *id,
                        None => {
                            vocab.insert(t.to_string(), postings.len() as u32);
                            postings.push(vec![]);
                            postings.len() as u32 - 1
                        }
                    };
                    postings[id as usize].push((d, n));
                }
            }
        }
        let avg = if lens.is_empty() { 1.0 } else { lens.iter().map(|l| *l as f32).sum::<f32>() / lens.len() as f32 };
        Index { stored, vocab, postings, docs, lens, file_words, avg: avg.max(1.0) }
    }

    /// The best pieces for `query`, at most `k`, and at most 3 from one file.
    pub fn search(&self, query: &str, k: usize) -> Vec<Hit> {
        let mut q = tokens(query);
        q.sort();
        q.dedup();
        let n = self.docs.len() as f32;
        let mut scores: HashMap<u32, f32> = HashMap::new();
        for t in &q {
            let Some(id) = self.vocab.get(t) else { continue };
            let list = &self.postings[*id as usize];
            let df = list.len() as f32;
            let idf = (1.0 + (n - df + 0.5) / (df + 0.5)).ln();
            for (d, tf) in list {
                let tf = *tf as f32;
                let dl = self.lens[*d as usize] as f32;
                *scores.entry(*d).or_default() += idf * tf * (K1 + 1.0) / (tf + K1 * (1.0 - B + B * dl / self.avg));
            }
        }
        // A file whose name has the question's words counts a little more.
        let mut ranked: Vec<(u32, f32)> = scores
            .into_iter()
            .map(|(d, s)| {
                let fw = &self.file_words[self.docs[d as usize].0 as usize];
                let named = q.iter().filter(|t| fw.contains(t)).count() as f32;
                (d, s * (1.0 + 0.15 * named))
            })
            .collect();
        ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then(a.0.cmp(&b.0)));
        let mut per_file: HashMap<u32, usize> = HashMap::new();
        let mut out = vec![];
        for (d, s) in ranked {
            let (fi, ci) = self.docs[d as usize];
            let c = per_file.entry(fi).or_default();
            if *c >= 3 {
                continue;
            }
            *c += 1;
            let f = &self.stored.files[fi as usize];
            let ch = &f.chunks[ci as usize];
            out.push(Hit { rel: f.rel.clone(), line: ch.line, kind: f.kind.clone(), text: ch.text.clone(), score: s });
            if out.len() >= k {
                break;
            }
        }
        out
    }
}

/// As many of the best pieces as fit in `max_chars` (the last one may be shortened).
pub fn fit(hits: Vec<Hit>, max_chars: usize) -> Vec<Hit> {
    let mut used = 0;
    let mut out = vec![];
    for mut h in hits {
        let cost = h.text.len() + h.rel.len() + 20;
        if used + cost > max_chars {
            let room = max_chars.saturating_sub(used + h.rel.len() + 20);
            if room >= 300 {
                let mut c = room;
                while !h.text.is_char_boundary(c) {
                    c -= 1;
                }
                h.text.truncate(c);
                h.text.push('…');
                out.push(h);
            }
            break;
        }
        used += cost;
        out.push(h);
    }
    out
}

/// The file name the index of `root` is kept under (in the app's data folder).
pub fn store_name(root: &Path) -> String {
    use sha2::{Digest, Sha256};
    let h = Sha256::digest(root.to_string_lossy().as_bytes());
    format!("{}.json", hex::encode(&h[..8]))
}

/// Files the computer would run, not show, when "opened" (double-clicked): programs, scripts and
/// shortcuts. A source of an answer is a file in the folder, so opening one of these would run it;
/// folder_open_file shows its folder instead (n-security).
const RUNS_AS_PROGRAM: &[&str] = &[
    "exe", "com", "bat", "cmd", "ps1", "psm1", "psd1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "msi", "msp", "msc",
    "scr", "pif", "lnk", "url", "reg", "jar", "cpl", "inf", "application", "appref-ms", "gadget", "settingcontent-ms",
    "sh", "bash", "zsh", "csh", "ksh", "fish", "command", "tool", "app", "desktop", "run", "bin", "appimage", "py", "pyw",
    "pl", "rb", "php", "applescript", "scpt", "workflow", "terminal", "action", "pkg", "dmg", "deb", "rpm", "mjs", "cjs",
    "chm", "fileloc", "inetloc", "webloc", "jnlp", "appinstaller", "msix", "msixbundle", "appx", "appxbundle", "xll", "scf",
    "library-ms", "search-ms", "searchconnector-ms", "sct", "wsc", "ws", "vb", "pyz", "pyzw", "settingcontent-ms", "diagcab",
    "xbap", "website", "mof", "ins", "isp", "shb", "shs", "crx", "vsix", "msh", "msh1", "msh2", "mshxml", "msh1xml", "msh2xml",
];

pub fn runs_as_program(path: &Path) -> bool {
    // Windows drops dots and spaces at the end of a name, so "a.exe." and "a.exe " open as "a.exe".
    // Trimmed on every system: elsewhere it only makes the check a little more careful.
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let ext_of = |n: &str| Path::new(n.trim_end_matches(['.', ' '])).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    let ext = ext_of(&name);
    if RUNS_AS_PROGRAM.contains(&ext.as_str()) {
        return true;
    }
    // Windows alternate data streams: "a.exe::$DATA" and "a.exe:x" open a.exe's data, so the name
    // before the first ":" counts too (the whole name above still catches "notes.txt:x.exe").
    if let Some((base, _)) = name.split_once(':') {
        if RUNS_AS_PROGRAM.contains(&ext_of(base).as_str()) {
            return true;
        }
    }
    // A file with no extension marked as a program (macOS opens those in Terminal and runs them).
    #[cfg(unix)]
    if ext.is_empty() {
        use std::os::unix::fs::PermissionsExt;
        if std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0) {
            return true;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn programs_are_not_opened() {
        let d = tmp("programs");
        for name in ["notes.md", "report.pdf", "data.csv", "page.html", "README"] {
            std::fs::write(d.join(name), "x").unwrap();
            assert!(!runs_as_program(&d.join(name)), "{name}");
        }
        #[cfg(unix)]
        {
            // Files from a drive that marks everything as a program still open (they have an extension).
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(d.join("notes.md"), std::fs::Permissions::from_mode(0o777)).unwrap();
            assert!(!runs_as_program(&d.join("notes.md")));
        }
        for name in ["setup.EXE", "run.bat", "tool.ps1", "a.js", "x.hta", "go.command", "s.sh", "app.desktop", "link.lnk", "t.py"] {
            std::fs::write(d.join(name), "x").unwrap();
            assert!(runs_as_program(&d.join(name)), "{name}");
        }
        // Windows opens these as "a.exe" and "run.bat" (it drops dots and spaces at the end of a name).
        // Not written to the disk: Windows can't make such names, and the check reads only the name here.
        for name in ["a.exe.", "a.exe ", "run.bat. .", "a.EXE...", "s.cmd  "] {
            assert!(runs_as_program(&d.join(name)), "{name:?}");
        }
        // Windows alternate data streams open the file's own data ("a.exe::$DATA" is a.exe).
        for name in ["a.exe::$DATA", "a.exe:x", "Run.BAT:Zone.Identifier", "a.exe.::$DATA", "notes.txt:x.exe"] {
            assert!(runs_as_program(&d.join(name)), "{name:?}");
        }
        for name in ["notes.md.", "report.pdf ", "a.exe.txt.", "notes.md::$DATA", "report.pdf:x"] {
            assert!(!runs_as_program(&d.join(name)), "{name:?}");
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let f = d.join("script");
            std::fs::write(&f, "#!/bin/sh\necho hi\n").unwrap();
            std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
            assert!(runs_as_program(&f));
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn fresh_files_are_the_new_settled_readable_ones() {
        let d = tmp("fresh");
        std::fs::write(d.join("old.md"), "old").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(30));
        let since = std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
        std::thread::sleep(std::time::Duration::from_millis(30));
        std::fs::create_dir_all(d.join("in")).unwrap();
        std::fs::write(d.join("in/new.txt"), "new").unwrap();
        std::fs::write(d.join("photo.png"), [0u8, 1, 2]).unwrap();
        std::fs::write(d.join(".hidden.md"), "x").unwrap();
        let far = u64::MAX;
        let got: Vec<String> = fresh(&d, since, &[], None, far, 10).into_iter().map(|f| f.rel).collect();
        assert_eq!(got, vec!["in/new.txt".to_string()]);
        // still being written (changed after `settled`): not yet
        assert!(fresh(&d, since, &[], None, since, 10).is_empty());
        // a batch cut at the limit goes on where it stopped, even when the times are the same
        let first = fresh(&d, 0, &[], None, far, 1);
        assert_eq!(first.len(), 1);
        let next = fresh(&d, first[0].mtime, &[first[0].rel.clone()], None, far, 10);
        assert!(next.iter().all(|f| f.rel != first[0].rel));
        assert_eq!(next.len() + 1, 2);
    }

    #[test]
    #[cfg(unix)]
    fn a_copied_file_counts_when_it_arrives() {
        let d = tmp("arrive");
        let src = tmp("arrive-src").join("old.md");
        std::fs::write(&src, "old").unwrap();
        // the file says it was last changed in 2001
        let old = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000_000);
        std::fs::File::options().write(true).open(&src).unwrap().set_modified(old).unwrap();
        // File times come from a coarse clock that can trail the real one by a few ms (a "jiffy"), so the gap
        // between the old change and the move is made wide and the line drawn in its middle.
        std::thread::sleep(std::time::Duration::from_millis(250));
        let since = std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64 - 100;
        std::fs::rename(&src, d.join("old.md")).unwrap(); // moved in now
        let got = fresh(&d, since, &[], None, u64::MAX, 10);
        assert_eq!(got.len(), 1, "a moved-in file with an old modified time still counts");
    }

    #[test]
    fn a_file_with_old_times_is_new_by_its_name() {
        let d = tmp("byname");
        std::fs::write(d.join("was.md"), "was here").unwrap();
        let known: std::collections::HashSet<String> = names(&d, 100).unwrap().into_iter().collect();
        assert_eq!(known.len(), 1);
        std::fs::write(d.join("moved.md"), "moved in").unwrap();
        // the cursor is later than both files (as on Windows, where a moved file keeps its old times)
        let later = u64::MAX - 1;
        assert!(fresh(&d, later, &[], None, u64::MAX, 10).is_empty());
        let got: Vec<String> = fresh(&d, later, &[], Some(&known), u64::MAX, 10).into_iter().map(|f| f.rel).collect();
        assert_eq!(got, vec!["moved.md".to_string()]);
        // handled at the cursor: not again
        assert!(fresh(&d, later, &["moved.md".to_string()], Some(&known), u64::MAX, 10).is_empty());
        // too many to list
        assert!(names(&d, 1).is_none());
    }

    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("nh-folders-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }
    fn no_docs(_: &str, _: &[u8]) -> Option<String> {
        None
    }

    #[test]
    fn words() {
        assert_eq!(tokens("readFileSync parses JSON_files"), vec!["readfilesync", "read", "file", "sync", "parse", "json", "file"]);
        assert_eq!(tokens("The cats and the HTTPServer"), vec!["cat", "httpserver", "http", "server"]);
        assert!(tokens("a I to of").is_empty());
        assert_eq!(tokens("libraries"), vec!["library"]);
    }

    #[test]
    fn pieces_keep_line_numbers() {
        let text: String = (1..=120).map(|i| format!("line number {i} has some words in it\n")).collect();
        let c = chunk(&text, true);
        assert!(c.len() >= 4, "{}", c.len());
        assert_eq!(c[0].line, 1);
        assert!(c.iter().all(|p| p.text.len() <= MAX_PIECE));
        let second = c[1].line as usize;
        assert!(c[1].text.starts_with(&format!("line number {second} ")));
        // One huge line is cut at spaces.
        let long = "word ".repeat(1000);
        let c = chunk(&long, false);
        assert!(c.len() >= 4 && c.iter().all(|p| p.line == 0 && p.text.len() <= TARGET));
    }

    #[test]
    fn bm25_ranks_the_right_file_first() {
        let root = tmp("rank");
        std::fs::write(root.join("cooking.md"), "Pasta recipe: boil water, add salt, cook the pasta for nine minutes.\n").unwrap();
        std::fs::write(root.join("garden.md"), "Tomatoes need sun and water. Water the garden every morning.\n").unwrap();
        std::fs::write(root.join("trip.txt"), "Packing list for the trip: passport, charger, water bottle.\n").unwrap();
        let (s, sum) = update(&root, None, &no_docs, &mut |_, _, _| {}, &AtomicBool::new(false)).unwrap();
        assert_eq!((sum.files, sum.changed), (3, 3));
        let idx = Index::build(s);
        let hits = idx.search("how long do I cook pasta?", 5);
        assert_eq!(hits[0].rel, "cooking.md");
        assert_eq!(hits[0].line, 1);
        // "water" is in every file, so a rarer word decides.
        let hits = idx.search("water for my tomatoes", 5);
        assert_eq!(hits[0].rel, "garden.md");
        assert!(idx.search("zebra", 5).is_empty());
        // File names count a little.
        let hits = idx.search("trip", 5);
        assert_eq!(hits[0].rel, "trip.txt");
    }

    #[test]
    fn updates_only_what_changed_and_skips_junk() {
        let root = tmp("update");
        std::fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::create_dir_all(root.join("notes")).unwrap();
        std::fs::write(root.join("node_modules/pkg/index.js"), "dependency code").unwrap();
        std::fs::write(root.join(".git/config"), "secret").unwrap();
        std::fs::write(root.join("photo.png"), [0u8, 1, 2, 3]).unwrap();
        std::fs::write(root.join("weird.dat"), [0u8; 100]).unwrap();
        std::fs::write(root.join("notes/a.md"), "alpha notes about rockets").unwrap();
        std::fs::write(root.join("notes/b.md"), "beta notes about boats").unwrap();
        std::fs::write(root.join("report.pdf"), b"%PDF-1.4 fake").unwrap();
        let docs = |name: &str, _: &[u8]| if name.ends_with(".pdf") { Some("quarterly report about submarines".to_string()) } else { None };
        let mut seen = vec![];
        let (s, sum) = update(&root, None, &docs, &mut |_, _, f| seen.push(f.to_string()), &AtomicBool::new(false)).unwrap();
        let rels: Vec<&str> = s.files.iter().map(|f| f.rel.as_str()).collect();
        assert_eq!(rels, vec!["notes/a.md", "notes/b.md", "report.pdf"], "{seen:?}");
        assert_eq!(sum.skipped, 2); // the picture and the binary file
        assert_eq!(s.files[2].kind, "pdf");
        assert_eq!(s.files[2].chunks[0].line, 0);
        assert!(Index::build(s).search("submarines", 3)[0].rel == "report.pdf");

        // Change one file, delete another: only the changed one is read again.
        let (s, _) = update(&root, None, &docs, &mut |_, _, _| {}, &AtomicBool::new(false)).unwrap();
        std::fs::write(root.join("notes/a.md"), "alpha notes about rockets and the moon landing").unwrap();
        std::fs::remove_file(root.join("notes/b.md")).unwrap();
        let (s2, sum) = update(&root, Some(s), &docs, &mut |_, _, _| {}, &AtomicBool::new(false)).unwrap();
        assert_eq!((sum.changed, sum.removed, sum.files), (1, 1, 2));
        let idx = Index::build(s2);
        assert_eq!(idx.search("moon landing", 3)[0].rel, "notes/a.md");
        assert!(idx.search("boats", 3).is_empty());

        // Stopping early keeps the old pieces.
        let stop = AtomicBool::new(true);
        let (s3, sum) = update(&root, Some(idx.stored), &docs, &mut |_, _, _| {}, &stop).unwrap();
        assert!(sum.cancelled);
        assert_eq!(s3.files.len(), 2);
    }

    #[test]
    fn fits_the_room() {
        let h = |rel: &str, n: usize| Hit { rel: rel.into(), line: 1, kind: "text".into(), text: "x".repeat(n), score: 1.0 };
        let out = fit(vec![h("a", 1000), h("b", 1000), h("c", 1000)], 2500);
        assert_eq!(out.len(), 3);
        assert!(out[2].text.len() < 600 && out[2].text.ends_with('…'));
        assert_eq!(fit(vec![h("a", 1000)], 200).len(), 0);
        assert_ne!(store_name(Path::new("/a")), store_name(Path::new("/b")));
    }
}
