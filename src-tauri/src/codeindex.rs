//! Shortcuts for New Horizon Coder, so a small local model needs fewer and shorter steps.
//!
//! - `search`: a ripgrep-style code search (plain text or regex, file filter like `*.js`, case,
//!   context lines), capped and grouped per file. Dependency, build and hidden folders, binaries,
//!   lock files and minified files are skipped.
//! - `outline`: the definitions in one file (functions, classes, methods, types, HTML ids, CSS
//!   selectors) with their line ranges, found with regular expressions per language. No parser.
//! - `SymIndex`: those outlines for the whole project, kept in the app's data folder and refreshed
//!   only for files whose size or time changed (like folders.rs). `find_symbol` answers "where is
//!   X defined and where is it used", `read_symbol` returns one definition with line numbers.
//! - `replace_symbol`, `insert_code`, `rename_plan`: small, targeted edits (one function by name,
//!   code after a line or a definition, one name across the project). They only work out the new
//!   text; writing, the diff, the person's OK and undo stay in coder.rs and coder.js.

use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, Instant, UNIX_EPOCH};

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

use crate::coder::SKIP_DIRS;
use crate::folders::{BINARY_EXT, SKIP_FILES};

const MAX_FILES: usize = 20_000;
const MAX_BYTES: u64 = 2 * 1024 * 1024;
/// Bump when `Sym` or the way definitions are found changes: older indexes are rebuilt.
pub const INDEX_VERSION: u32 = 1;

// ---------------- the project's text files ----------------

#[derive(Debug, Clone)]
pub struct TextFile {
    pub rel: String,
    pub size: u64,
    pub mtime: u64,
}

pub fn ext(rel: &str) -> String {
    Path::new(rel).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}

fn mtime_ms(md: &std::fs::Metadata) -> u64 {
    md.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Files that may hold text, under `under` ("" = the whole project; a file = just that file).
/// Judged by name only: the bytes are checked when a file is read.
pub fn text_files(root: &Path, under: &str) -> Result<Vec<TextFile>, String> {
    let start = if under.trim().is_empty() || under.trim() == "." { root.to_path_buf() } else { crate::coder::inside(root, under)? };
    let real_root = crate::coder::real_root(root)?;
    let mut out = vec![];
    if start.is_file() {
        let md = std::fs::metadata(&start).map_err(|e| e.to_string())?;
        out.push(TextFile { rel: crate::coder::rel(root, &start), size: md.len(), mtime: mtime_ms(&md) });
        return Ok(out);
    }
    if !start.is_dir() {
        return Err(format!("{under} isn't in the project."));
    }
    let mut stack = vec![(start, 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| std::cmp::Reverse(e.file_name()));
        for e in entries {
            let name = e.file_name().to_string_lossy().to_string();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() {
                continue; // links may lead out of the folder
            }
            let path = e.path();
            if ft.is_dir() {
                if depth < 20 && !SKIP_DIRS.contains(&name.as_str()) && !(name.starts_with('.') && name != ".github") {
                    stack.push((path, depth + 1));
                }
                continue;
            }
            let lower = name.to_lowercase();
            let x = ext(&lower);
            if BINARY_EXT.contains(&x.as_str()) || SKIP_FILES.contains(&name.as_str()) || lower.contains(".min.") || matches!(x.as_str(), "pdf" | "docx" | "odt" | "rtf" | "xlsx" | "pptx") {
                continue;
            }
            let Ok(md) = e.metadata() else { continue };
            if md.len() > MAX_BYTES {
                continue;
            }
            let rel = path.strip_prefix(&real_root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
            out.push(TextFile { rel, size: md.len(), mtime: mtime_ms(&md) });
            if out.len() >= MAX_FILES {
                break;
            }
        }
        if out.len() >= MAX_FILES {
            break;
        }
    }
    out.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok(out)
}

/// A file's text, or None for binary files. Windows line endings become \n.
pub fn read_text(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.iter().take(8000).any(|b| *b == 0) {
        return None;
    }
    Some(String::from_utf8_lossy(&bytes).replace("\r\n", "\n"))
}

// ---------------- file filters ("*.js", "src/**/*.ts", "*.{js,ts}") ----------------

pub struct Glob {
    parts: Vec<(Regex, bool)>,
}

impl Glob {
    /// Several patterns may be given, split by commas or spaces. A pattern without "/" is matched
    /// against the file name, one with "/" against the whole path in the project.
    pub fn new(spec: &str) -> Option<Glob> {
        let mut parts = vec![];
        // Split at commas, spaces and semicolons, but not inside {a,b}.
        let mut pieces: Vec<String> = vec![String::new()];
        let mut level = 0;
        for c in spec.chars() {
            match c {
                '{' => level += 1,
                '}' => level -= 1,
                ',' | ' ' | ';' if level <= 0 => {
                    pieces.push(String::new());
                    continue;
                }
                _ => {}
            }
            pieces.last_mut().unwrap().push(c);
        }
        for p in pieces.iter().map(|p| p.trim()).filter(|p| !p.is_empty()) {
            let p = p.trim_start_matches("./");
            let mut re = String::from("^");
            let chars: Vec<char> = p.chars().collect();
            let mut i = 0;
            let mut in_brace = false;
            while i < chars.len() {
                let c = chars[i];
                match c {
                    '*' if chars.get(i + 1) == Some(&'*') => {
                        // "**/" = any folders (or none)
                        if chars.get(i + 2) == Some(&'/') {
                            re.push_str("(?:.*/)?");
                            i += 3;
                        } else {
                            re.push_str(".*");
                            i += 2;
                        }
                        continue;
                    }
                    '*' => re.push_str("[^/]*"),
                    '?' => re.push_str("[^/]"),
                    '{' => {
                        in_brace = true;
                        re.push_str("(?:");
                    }
                    '}' if in_brace => {
                        in_brace = false;
                        re.push(')');
                    }
                    ',' if in_brace => re.push('|'),
                    c => re.push_str(&regex::escape(&c.to_string())),
                }
                i += 1;
            }
            re.push('$');
            let with_path = p.contains('/');
            if let Ok(r) = RegexBuilder::new(&re).case_insensitive(cfg!(windows) || cfg!(target_os = "macos")).build() {
                parts.push((r, with_path));
            }
        }
        if parts.is_empty() {
            None
        } else {
            Some(Glob { parts })
        }
    }

    pub fn matches(&self, rel: &str) -> bool {
        let name = rel.rsplit('/').next().unwrap_or(rel);
        self.parts.iter().any(|(r, with_path)| if *with_path { r.is_match(rel) } else { r.is_match(name) })
    }
}

// ---------------- search ----------------

#[derive(Deserialize, Default, Clone, Debug)]
pub struct SearchOpts {
    pub pattern: String,
    /// Treat `pattern` as a regular expression (otherwise plain text).
    #[serde(default)]
    pub regex: bool,
    /// None: "smart case" (ignore case unless the pattern has a capital letter).
    #[serde(default)]
    pub case_sensitive: Option<bool>,
    /// Only files matching this, like "*.py" or "src/**/*.ts".
    #[serde(default)]
    pub glob: Option<String>,
    /// Only under this folder or file.
    #[serde(default)]
    pub path: Option<String>,
    /// Lines shown before and after each match (0 to 5).
    #[serde(default)]
    pub context: Option<usize>,
    #[serde(default)]
    pub whole_word: bool,
    /// Most matches shown (default 50).
    #[serde(default)]
    pub max: Option<usize>,
}

#[derive(Serialize, Debug, Clone)]
pub struct SearchOut {
    pub text: String,
    pub matches: usize,
    pub files: usize,
    pub truncated: bool,
}

pub fn build_regex(opts: &SearchOpts) -> Result<Regex, String> {
    let pat = opts.pattern.trim_end_matches(['\n', '\r']);
    if pat.trim().is_empty() {
        return Err("Give some text to search for.".into());
    }
    let mut body = if opts.regex { pat.to_string() } else { regex::escape(pat) };
    if opts.whole_word {
        body = format!(r"\b(?:{body})\b");
    }
    let case = opts.case_sensitive.unwrap_or_else(|| pat.chars().any(|c| c.is_uppercase()));
    RegexBuilder::new(&body)
        .case_insensitive(!case)
        .multi_line(true) // ^ and $ at each line: the whole file is matched first, then each line
        .size_limit(4 << 20)
        .build()
        .map_err(|e| format!("That isn't a valid regular expression ({}). Search again with regex: false for plain text.", e.to_string().lines().last().unwrap_or("").trim()))
}

/// One line for the results: long lines are cut around the match.
fn show_line(line: &str, at: Option<(usize, usize)>) -> String {
    let line = line.trim_end();
    if line.chars().count() <= 200 {
        return line.to_string();
    }
    let (s, e) = at.unwrap_or((0, 0));
    let mut from = s.saturating_sub(80);
    while !line.is_char_boundary(from) {
        from -= 1;
    }
    let mut to = (e + 100).min(line.len()).max(from);
    while !line.is_char_boundary(to) {
        to += 1;
    }
    format!("{}{}{}", if from > 0 { "…" } else { "" }, &line[from..to], if to < line.len() { "…" } else { "" })
}

/// Search the project. Results come grouped per file:
///
/// ```text
/// src/app.js
/// 12: function addTodo(list) {
/// 13-   return [...list];
/// ```
/// (`:` marks a matching line, `-` a context line).
pub fn search(root: &Path, opts: &SearchOpts) -> Result<SearchOut, String> {
    let re = build_regex(opts)?;
    let glob = opts.glob.as_deref().and_then(Glob::new);
    let ctx = opts.context.unwrap_or(0).min(5);
    let max = opts.max.unwrap_or(50).clamp(1, 200);
    let per_file = if max <= 10 { max } else { 12 };
    let files = text_files(root, opts.path.as_deref().unwrap_or(""))?;
    let started = Instant::now();
    let mut out = String::new();
    let (mut total, mut shown, mut nfiles, mut truncated) = (0usize, 0usize, 0usize, false);
    let mut more_files: Vec<String> = vec![];
    for f in &files {
        if let Some(g) = &glob {
            if !g.matches(&f.rel) {
                continue;
            }
        }
        if started.elapsed() > Duration::from_secs(8) {
            truncated = true;
            out.push_str("…(search stopped after 8 seconds)\n");
            break;
        }
        let Some(text) = read_text(&root.join(&f.rel)) else { continue };
        if !re.is_match(&text) {
            continue;
        }
        let lines: Vec<&str> = text.split('\n').collect();
        let hits: Vec<(usize, (usize, usize))> = lines.iter().enumerate().filter_map(|(i, l)| re.find(l).map(|m| (i, (m.start(), m.end())))).collect();
        if hits.is_empty() {
            continue; // the match ran over a line break
        }
        nfiles += 1;
        total += hits.len();
        if shown >= max || out.len() > 14_000 {
            truncated = true;
            if more_files.len() < 15 {
                more_files.push(format!("{} ({})", f.rel, hits.len()));
            }
            continue;
        }
        out.push_str(&f.rel);
        out.push('\n');
        let take = hits.len().min(per_file).min(max - shown);
        let hit_at: HashMap<usize, (usize, usize)> = hits.iter().take(take).cloned().collect();
        let mut last_printed: Option<usize> = None;
        for &(i, _) in hits.iter().take(take) {
            let from = i.saturating_sub(ctx);
            let to = (i + ctx).min(lines.len().saturating_sub(1));
            if let Some(lp) = last_printed {
                if from > lp + 1 {
                    out.push_str("--\n");
                }
            }
            let begin = last_printed.map(|lp| (lp + 1).max(from)).unwrap_or(from);
            for (j, line) in lines.iter().enumerate().take(to + 1).skip(begin) {
                match hit_at.get(&j) {
                    Some(at) => out.push_str(&format!("{}: {}\n", j + 1, show_line(line, Some(*at)))),
                    None => out.push_str(&format!("{}- {}\n", j + 1, show_line(line, None))),
                }
            }
            last_printed = Some(to.max(last_printed.unwrap_or(0)));
        }
        shown += take;
        if hits.len() > take {
            out.push_str(&format!("…({} more in this file)\n", hits.len() - take));
            truncated = true;
        }
    }
    let head = if total == 0 {
        let mut s = format!("No matches for {:?}", opts.pattern);
        if let Some(g) = &opts.glob {
            s.push_str(&format!(" in {g}"));
        }
        s.push('.');
        if !opts.regex && opts.pattern.split_whitespace().count() > 2 {
            s.push_str(" Try one or two distinctive words.");
        }
        s.push_str(" To find where a function or class is defined, use find_symbol.");
        s
    } else {
        format!("{total} match{} in {nfiles} file{}{}", if total == 1 { "" } else { "es" }, if nfiles == 1 { "" } else { "s" }, if truncated { format!(", first {shown} shown") } else { String::new() })
    };
    let mut text = head + "\n" + &out;
    if !more_files.is_empty() {
        text.push_str(&format!("Also in: {}\n", more_files.join(", ")));
    }
    Ok(SearchOut { text: text.trim_end().to_string(), matches: total, files: nfiles, truncated })
}

// ---------------- definitions in one file ----------------

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Sym {
    pub name: String,
    /// function, method, class, type, const, macro, impl, id, selector
    pub kind: String,
    /// Line of the name (1-based).
    pub line: u32,
    /// First line, with decorators or attributes right above it.
    pub start: u32,
    /// Last line of the body.
    pub end: u32,
    /// The definition's first line, shortened.
    pub sig: String,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Lang {
    Js,
    Py,
    Rust,
    Go,
    CLike,
    Ruby,
    Lua,
    Html,
    Css,
    Other,
}

fn lang_of(rel: &str) -> Lang {
    match ext(rel).as_str() {
        "js" | "mjs" | "cjs" | "jsx" | "ts" | "tsx" | "mts" | "cts" | "vue" | "svelte" => Lang::Js,
        "py" | "pyw" => Lang::Py,
        "rs" => Lang::Rust,
        "go" => Lang::Go,
        "java" | "kt" | "kts" | "cs" | "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" | "hh" | "swift" | "dart" | "scala" | "php" | "m" | "mm" | "groovy" => Lang::CLike,
        "rb" => Lang::Ruby,
        "lua" => Lang::Lua,
        "html" | "htm" | "xhtml" => Lang::Html,
        "css" | "scss" | "less" => Lang::Css,
        _ => Lang::Other,
    }
}

/// Files whose definitions are indexed.
pub fn has_symbols(rel: &str) -> bool {
    lang_of(rel) != Lang::Other
}

/// (regex, kind, name group). Kind "*" takes the kind from group 1.
type Pat = (Regex, &'static str, usize);

fn pats(list: &[(&str, &'static str, usize)]) -> Vec<Pat> {
    list.iter().map(|(r, k, g)| (Regex::new(r).expect("symbol pattern"), *k, *g)).collect()
}

fn js_pats() -> &'static Vec<Pat> {
    static P: OnceLock<Vec<Pat>> = OnceLock::new();
    P.get_or_init(|| {
        pats(&[
            (r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[<(]", "function", 1),
            (r"^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)", "class", 1),
            (r"^\s*(?:export\s+)?(?:declare\s+)?(?:const\s+)?(?:interface|enum)\s+([A-Za-z_$][\w$]*)", "type", 1),
            (r"^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=", "type", 1),
            (r"^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>|\(\s*$)", "function", 1),
            (r"^\s*(?:[A-Za-z_$][\w$]*\.)+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)", "function", 1),
            (r"^\s+([A-Za-z_$][\w$]*)\s*:\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>)", "method", 1),
            (r"^\s+(?:(?:public|private|protected|static|readonly|override|async|get|set)\s+)*\*?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^)]*\)\s*(?::[^{]+)?\{\s*$", "method", 1),
            (r"^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=", "const", 1),
        ])
    })
}

fn py_pats() -> &'static Vec<Pat> {
    static P: OnceLock<Vec<Pat>> = OnceLock::new();
    P.get_or_init(|| {
        pats(&[
            (r"^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)", "function", 1),
            (r"^\s*class\s+([A-Za-z_]\w*)", "class", 1),
            (r"^([A-Z_][A-Z0-9_]*)\s*(?::[^=]+)?=[^=]", "const", 1),
        ])
    })
}

fn rust_pats() -> &'static Vec<Pat> {
    static P: OnceLock<Vec<Pat>> = OnceLock::new();
    P.get_or_init(|| {
        pats(&[
            (r#"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:default\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_]\w*)"#, "function", 1),
            (r"^\s*(?:pub(?:\([^)]*\))?\s+)?(struct|enum|trait|union|type|mod)\s+([A-Za-z_]\w*)", "*", 2),
            (r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const|static)\s+(?:mut\s+)?([A-Za-z_]\w*)\s*:", "const", 1),
            (r"^\s*(?:unsafe\s+)?impl(?:\s*<[^{]*?>)?\s+(?:[\w:<>, &']+?\s+for\s+)?&?([A-Za-z_][\w]*)", "impl", 1),
            (r"^\s*macro_rules!\s*([A-Za-z_]\w*)", "macro", 1),
        ])
    })
}

fn go_pats() -> &'static Vec<Pat> {
    static P: OnceLock<Vec<Pat>> = OnceLock::new();
    P.get_or_init(|| {
        pats(&[
            (r"^func\s+\([^)]*\)\s*([A-Za-z_]\w*)", "method", 1),
            (r"^func\s+([A-Za-z_]\w*)", "function", 1),
            (r"^type\s+([A-Za-z_]\w*)", "type", 1),
            (r"^(?:var|const)\s+([A-Za-z_]\w*)", "const", 1),
        ])
    })
}

fn clike_pats() -> &'static Vec<Pat> {
    static P: OnceLock<Vec<Pat>> = OnceLock::new();
    P.get_or_init(|| {
        pats(&[
            (r"^\s*(?:@\w+\s+)*(?:(?:public|private|protected|internal|static|final|abstract|sealed|partial|open|data|export|inline|readonly|ref)\s+)*(?:class|interface|enum|record|struct|union|namespace|protocol|extension|object|trait)\s+([A-Za-z_]\w*)", "class", 1),
            (r"^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|open|suspend|inline|mutating|async)\s+)*(?:fun|func|function|def)\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)", "function", 1),
            (r"^\s*#\s*define\s+([A-Za-z_]\w*)", "macro", 1),
            (r"^\s*(?:(?:public|private|protected|internal|static|final|abstract|virtual|override|async|synchronized|native|extern|inline|unsafe|constexpr|explicit|friend|new)\s+)*(?:[A-Za-z_][\w:<>,\[\]\*&\.\? ]*?[\s\*&>\]])([A-Za-z_~][\w]*)\s*\([^;]*$", "function", 1),
        ])
    })
}

fn ruby_pats() -> &'static Vec<Pat> {
    static P: OnceLock<Vec<Pat>> = OnceLock::new();
    P.get_or_init(|| pats(&[(r"^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)", "function", 1), (r"^\s*(?:class|module)\s+([A-Z]\w*)", "class", 1)]))
}

fn lua_pats() -> &'static Vec<Pat> {
    static P: OnceLock<Vec<Pat>> = OnceLock::new();
    P.get_or_init(|| pats(&[(r"^\s*(?:local\s+)?function\s+(?:[\w.]*[.:])?([A-Za-z_]\w*)", "function", 1), (r"^\s*(?:local\s+)?([A-Za-z_]\w*)\s*=\s*function\b", "function", 1)]))
}

fn html_id() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r#"<([A-Za-z][\w-]*)\b[^>]*?\bid\s*=\s*["']([^"']+)["']"#).unwrap())
}

fn css_selector() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^\s*([^\s@{}/;][^{};]*?)\s*\{").unwrap())
}

fn keyframes() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^\s*@(?:-\w+-)?keyframes\s+([\w-]+)").unwrap())
}

const NOT_NAMES: &[&str] = &[
    "if", "for", "while", "switch", "catch", "function", "return", "with", "else", "do", "try", "typeof", "await", "super", "this", "new",
    "delete", "throw", "sizeof", "case", "goto", "elif", "foreach", "using", "lock", "fixed", "match", "loop", "unless", "until", "defer",
];

fn indent(s: &str) -> usize {
    s.len() - s.trim_start().len()
}

fn sig_of(line: &str) -> String {
    let t = line.trim();
    let t = t.strip_suffix('{').unwrap_or(t).trim_end();
    if t.chars().count() > 110 {
        t.chars().take(110).collect::<String>() + "…"
    } else {
        t.to_string()
    }
}

/// Where a `{ … }` body that starts on line `i` ends. Strings and comments are skipped (roughly).
/// A definition without braces ends at its `;`, or at the end of its line.
fn brace_end(lines: &[&str], i: usize, lang: Lang) -> usize {
    let mut depth: i32 = 0; // all brackets
    let mut braces: i32 = 0;
    let mut opened = false;
    let mut in_str: Option<char> = None;
    let mut block_comment = false;
    let mut prev: Option<char> = None; // last character that wasn't space, for telling a regex from a division
    let mut raw_hashes: Option<usize> = None; // inside a Rust raw string r#"..."# with this many #
    for (j, line) in lines.iter().enumerate().skip(i).take(5000) {
        let chars: Vec<char> = line.chars().collect();
        let mut k = 0;
        while k < chars.len() {
            let c = chars[k];
            let next = chars.get(k + 1).copied();
            if let Some(h) = raw_hashes {
                if c == '"' && chars.len() >= k + 1 + h && chars[k + 1..k + 1 + h].iter().all(|x| *x == '#') {
                    raw_hashes = None;
                    k += h;
                }
                k += 1;
                continue;
            }
            // Rust raw strings: r"..." and r#"..."# (no escapes inside, quotes allowed with #).
            if lang == Lang::Rust && c == 'r' && (k == 0 || !(chars[k - 1].is_alphanumeric() || chars[k - 1] == '_')) {
                let h = chars[k + 1..].iter().take_while(|x| **x == '#').count();
                if chars.get(k + 1 + h) == Some(&'"') {
                    raw_hashes = Some(h);
                    k += h + 2;
                    continue;
                }
            }
            if block_comment {
                if c == '*' && next == Some('/') {
                    block_comment = false;
                    k += 1;
                }
                k += 1;
                continue;
            }
            if let Some(q) = in_str {
                if c == '\\' {
                    k += 2;
                    continue;
                }
                if c == q {
                    in_str = None;
                    prev = Some(q);
                }
                k += 1;
                continue;
            }
            match c {
                '/' if next == Some('/') => break,
                '#' if lang == Lang::CLike && line.trim_start().starts_with('#') => break,
                '/' if next == Some('*') => {
                    block_comment = true;
                    k += 1;
                }
                // A JavaScript regex like /\(/ or /[:(]/ holds brackets that don't count.
                '/' if lang == Lang::Js && regex_can_start(&chars, k, prev) => {
                    k = regex_end(&chars, k) + 1;
                    prev = Some('/');
                    continue;
                }
                '"' => in_str = Some('"'),
                '`' if matches!(lang, Lang::Js | Lang::Go) => in_str = Some('`'),
                '\'' => {
                    // Rust lifetimes ('a) are not strings; its char literals are short ('x', '\n').
                    let is_char = lang != Lang::Rust || chars.get(k + 2) == Some(&'\'') || (next == Some('\\') && chars.iter().skip(k + 2).take(10).any(|x| *x == '\''));
                    if is_char {
                        in_str = Some('\'');
                    }
                }
                '{' => {
                    depth += 1;
                    braces += 1;
                    opened = true;
                }
                '}' => {
                    depth -= 1;
                    braces -= 1;
                    if opened && braces <= 0 && depth <= 0 {
                        return j;
                    }
                }
                '(' | '[' => depth += 1,
                ')' | ']' => {
                    depth -= 1;
                    if opened && depth <= 0 {
                        return j; // foo(() => { ... }) and [{ ... }, { ... }]
                    }
                }
                ';' if !opened && depth <= 0 => return j,
                _ => {}
            }
            if !c.is_whitespace() {
                prev = Some(c);
            }
            k += 1;
        }
        // Template strings and Go raw strings run over lines; other quotes end with the line.
        if in_str.is_some() && !matches!(in_str, Some('`')) {
            in_str = None;
        }
        if !opened && depth <= 0 && in_str.is_none() && !block_comment && raw_hashes.is_none() {
            let t = line.trim_end();
            let goes_on = ["=", "=>", "(", ",", "+", "-", "*", "&&", "||", "?", ":", "->", "\\", "|"].iter().any(|e| t.ends_with(e)) || t.is_empty() || t.trim() == "where";
            let next_line = lines.get(j + 1).map(|l| l.trim_start()).unwrap_or("");
            let next_goes_on = ["{", "where", "->", ".", "?", ":", "=>", ")", "|", "&&", "||", "+"].iter().any(|s| next_line.starts_with(s));
            if !goes_on && !next_goes_on {
                return j;
            }
        }
    }
    lines.len().saturating_sub(1).min(i + 4999)
}

/// Whether a `/` at `k` starts a regex literal (not a division), going by what comes before it.
fn regex_can_start(chars: &[char], k: usize, prev: Option<char>) -> bool {
    let Some(p) = prev else { return true };
    if "(,=:[!&|?{};+-*%<>~^".contains(p) {
        return true;
    }
    if !p.is_alphanumeric() {
        return false;
    }
    let mut e = k;
    while e > 0 && chars[e - 1].is_whitespace() {
        e -= 1;
    }
    let mut b = e;
    while b > 0 && (chars[b - 1].is_alphanumeric() || chars[b - 1] == '_' || chars[b - 1] == '$') {
        b -= 1;
    }
    let word: String = chars[b..e].iter().collect();
    matches!(word.as_str(), "return" | "typeof" | "case" | "in" | "of" | "void" | "yield" | "await" | "delete" | "throw" | "new" | "else" | "do")
}

/// The index of the `/` that closes the regex starting at `k` (or the line's end).
fn regex_end(chars: &[char], k: usize) -> usize {
    let mut m = k + 1;
    let mut class = false;
    while m < chars.len() {
        match chars[m] {
            '\\' => {
                m += 2;
                continue;
            }
            ']' if class => class = false,
            '[' if !class => class = true,
            '/' if !class => return m,
            _ => {}
        }
        m += 1;
    }
    chars.len()
}

/// Python: the body is everything indented more than the `def` (after its signature).
fn indent_end(lines: &[&str], i: usize) -> usize {
    let base = indent(lines[i]);
    let mut paren: i32 = 0;
    let mut j = i;
    // The signature may run over lines.
    loop {
        for c in lines[j].chars() {
            match c {
                '(' | '[' | '{' => paren += 1,
                ')' | ']' | '}' => paren -= 1,
                '#' => break,
                _ => {}
            }
        }
        if paren <= 0 || j + 1 >= lines.len() {
            break;
        }
        j += 1;
    }
    let mut last = j;
    for (k, l) in lines.iter().enumerate().skip(j + 1) {
        if l.trim().is_empty() {
            continue;
        }
        if indent(l) <= base {
            break;
        }
        last = k;
    }
    last
}

/// Ruby and Lua: up to the `end` at the same indentation.
fn end_keyword(lines: &[&str], i: usize) -> usize {
    let base = indent(lines[i]);
    // "local function f() return 1 end", "def x = 1" (Ruby's endless method), "def x; 1; end": done here.
    let own = lines[i].trim_end();
    let own = own.split(" --").next().unwrap_or(own).split(" #").next().unwrap_or(own).trim_end();
    if own.ends_with(" end") || own.ends_with(";end") || own.ends_with("; end") || regex::Regex::new(r"^\s*def\s+[\w.?!]+(\([^)]*\))?\s*=[^=~>]").unwrap().is_match(own) {
        return i;
    }
    for (k, l) in lines.iter().enumerate().skip(i + 1) {
        let t = l.trim();
        if t.is_empty() {
            continue;
        }
        if indent(l) == base && (t == "end" || t.starts_with("end ") || t.starts_with("end)") || t.starts_with("end,")) {
            return k;
        }
        if indent(l) < base {
            return k.saturating_sub(1);
        }
    }
    lines.len() - 1
}

const VOID_TAGS: &[&str] = &["input", "img", "br", "hr", "meta", "link", "source", "area", "base", "col", "embed", "param", "track", "wbr"];

/// HTML: the line where the element that starts at `line[at..]` closes.
fn tag_end(lines: &[&str], i: usize, at: usize, tag: &str) -> usize {
    let tag = tag.to_lowercase();
    if VOID_TAGS.contains(&tag.as_str()) {
        return i;
    }
    let open = Regex::new(&format!(r"(?i)<{}[\s>/]|</{}\s*>|/>", regex::escape(&tag), regex::escape(&tag))).unwrap();
    let mut depth = 0i32;
    for (j, l) in lines.iter().enumerate().skip(i).take(3000) {
        let part = if j == i { &l[at..] } else { l };
        let mut last_open = false;
        for m in open.find_iter(part) {
            let s = m.as_str();
            if s == "/>" {
                if last_open && depth == 1 {
                    return j; // <div id="x" />
                }
                continue;
            }
            last_open = false;
            if s.starts_with("</") {
                depth -= 1;
                if depth <= 0 {
                    return j;
                }
            } else {
                depth += 1;
                last_open = true;
            }
        }
    }
    i
}

/// Decorators and attributes right above a definition belong to it.
fn with_attrs(lines: &[&str], i: usize) -> usize {
    let mut s = i;
    while s > 0 {
        let t = lines[s - 1].trim_start();
        if t.starts_with('@') || t.starts_with("#[") || (t.starts_with('[') && t.ends_with(']') && !t.contains('=')) {
            s -= 1;
        } else {
            break;
        }
    }
    s
}

fn match_line(p: &[Pat], line: &str) -> Option<(String, String)> {
    for (re, kind, g) in p {
        if let Some(c) = re.captures(line) {
            let name = c.get(*g)?.as_str().to_string();
            if NOT_NAMES.contains(&name.as_str()) {
                continue;
            }
            let kind = if *kind == "*" {
                match c.get(1).map(|m| m.as_str()) {
                    Some("struct") | Some("union") => "struct",
                    Some("enum") => "enum",
                    Some("trait") => "trait",
                    Some("mod") => "module",
                    _ => "type",
                }
            } else {
                kind
            };
            return Some((name, kind.to_string()));
        }
    }
    None
}

fn code_syms(lines: &[&str], range: std::ops::Range<usize>, lang: Lang, out: &mut Vec<Sym>) {
    let p = match lang {
        Lang::Js => js_pats(),
        Lang::Py => py_pats(),
        Lang::Rust => rust_pats(),
        Lang::Go => go_pats(),
        Lang::CLike => clike_pats(),
        Lang::Ruby => ruby_pats(),
        Lang::Lua => lua_pats(),
        _ => return,
    };
    let mut block_comment = false;
    // Helpers defined inside a function body are left out (the outline lists the function).
    let mut inside_fn_until = 0usize;
    for i in range.clone() {
        let line = lines[i];
        let t = line.trim_start();
        if i < inside_fn_until {
            continue;
        }
        // Skip comments, so commented-out code isn't listed.
        if block_comment {
            if t.contains("*/") {
                block_comment = false;
            }
            continue;
        }
        if t.starts_with("/*") && !t.contains("*/") {
            block_comment = true;
            continue;
        }
        if t.starts_with("//") || t.starts_with("* ") || (t.starts_with('#') && !matches!(lang, Lang::CLike | Lang::Rust)) || t.starts_with("--") && lang == Lang::Lua {
            continue;
        }
        if t.len() < 3 {
            continue;
        }
        let Some((name, mut kind)) = match_line(p, line) else { continue };
        // Methods: indented functions; C-like "functions" must have a body to be definitions.
        if kind == "function" && indent(line) > 0 && matches!(lang, Lang::Py | Lang::Rust | Lang::Ruby) {
            kind = "method".into();
        }
        if kind == "const" && lang == Lang::Js && indent(line) > 0 {
            continue;
        }
        if lang == Lang::CLike && kind == "function" {
            // A call or declaration, not a definition: no body follows.
            let rest: String = lines[i..(i + 4).min(range.end)].join("\n");
            let paren_close = rest.find(')').unwrap_or(rest.len());
            let after = &rest[paren_close..];
            let body_at = after.find('{');
            let semi_at = after.find(';');
            if body_at.is_none() || semi_at.map(|s| s < body_at.unwrap()).unwrap_or(false) || t.starts_with("else") || t.contains('=') && !t.contains("==") && t.find('=') < t.find('(') {
                continue;
            }
        }
        let end = match lang {
            Lang::Py => indent_end(lines, i),
            Lang::Ruby | Lang::Lua => end_keyword(lines, i),
            _ => brace_end(lines, i, lang),
        };
        let end = end.min(range.end.saturating_sub(1)).max(i);
        if matches!(kind.as_str(), "function" | "method") {
            inside_fn_until = end + 1;
        }
        out.push(Sym { name, kind, line: i as u32 + 1, start: with_attrs(lines, i) as u32 + 1, end: end as u32 + 1, sig: sig_of(line) });
    }
}

fn css_syms(lines: &[&str], range: std::ops::Range<usize>, out: &mut Vec<Sym>) {
    let mut in_comment = false;
    for i in range.clone() {
        let line = lines[i];
        let t = line.trim_start();
        if in_comment {
            if t.contains("*/") {
                in_comment = false;
            }
            continue;
        }
        if t.starts_with("/*") && !t.contains("*/") {
            in_comment = true;
            continue;
        }
        if let Some(c) = keyframes().captures(line) {
            let end = brace_end(lines, i, Lang::Css).min(range.end.saturating_sub(1));
            out.push(Sym { name: c[1].to_string(), kind: "keyframes".into(), line: i as u32 + 1, start: i as u32 + 1, end: end as u32 + 1, sig: sig_of(line) });
            continue;
        }
        if t.starts_with('@') || t.starts_with("//") {
            continue;
        }
        let Some(c) = css_selector().captures(line) else { continue };
        let sel = c[1].split_whitespace().collect::<Vec<_>>().join(" ");
        // "color: red; }" style lines and properties are not selectors.
        if sel.contains(';') || (sel.ends_with(':') && !sel.contains(' ')) || sel.len() > 120 {
            continue;
        }
        let end = brace_end(lines, i, Lang::Css).min(range.end.saturating_sub(1)).max(i);
        out.push(Sym { name: sel, kind: "selector".into(), line: i as u32 + 1, start: i as u32 + 1, end: end as u32 + 1, sig: sig_of(line) });
    }
}

/// The definitions in a file, in order, with their line ranges.
pub fn outline(rel: &str, text: &str) -> Vec<Sym> {
    let text = text.replace("\r\n", "\n");
    let lines: Vec<&str> = text.split('\n').collect();
    let mut out = vec![];
    match lang_of(rel) {
        Lang::Other => {}
        Lang::Css => css_syms(&lines, 0..lines.len(), &mut out),
        Lang::Html => {
            // Ids in the page; functions in <script>; selectors in <style>.
            let script_open = Regex::new(r"(?i)<script\b[^>]*>").unwrap();
            let style_open = Regex::new(r"(?i)<style\b[^>]*>").unwrap();
            let mut i = 0;
            while i < lines.len() {
                let l = lines[i];
                let block = if script_open.is_match(l) && !l.to_lowercase().contains("src=") {
                    Some(("</script", Lang::Js))
                } else if style_open.is_match(l) {
                    Some(("</style", Lang::Css))
                } else {
                    None
                };
                for c in html_id().captures_iter(l) {
                    let m = c.get(0).unwrap();
                    let end = tag_end(&lines, i, m.start(), &c[1]);
                    out.push(Sym { name: c[2].to_string(), kind: "id".into(), line: i as u32 + 1, start: i as u32 + 1, end: end as u32 + 1, sig: sig_of(&format!("<{} id=\"{}\">", &c[1], &c[2])) });
                }
                if let Some((close, lang)) = block {
                    let mut j = i;
                    while j < lines.len() && !(j > i && lines[j].to_lowercase().contains(close)) && !(j == i && lines[j].to_lowercase().matches(close).count() > 0) {
                        j += 1;
                    }
                    let inner = (i + 1)..j.min(lines.len());
                    if lang == Lang::Js {
                        code_syms(&lines, inner, Lang::Js, &mut out);
                    } else {
                        css_syms(&lines, inner, &mut out);
                    }
                    i = j.max(i + 1);
                    continue;
                }
                i += 1;
            }
        }
        lang => code_syms(&lines, 0..lines.len(), lang, &mut out),
    }
    out.sort_by_key(|s| s.line);
    out
}

/// "  L12-40 function addTodo(list, text)" lines for a file, at most `max` of them.
pub fn outline_text(syms: &[Sym], max: usize) -> String {
    let mut s = String::new();
    for (i, x) in syms.iter().enumerate() {
        if i >= max {
            s.push_str(&format!("  …({} more)\n", syms.len() - max));
            break;
        }
        let range = if x.end > x.line { format!("{}-{}", x.start, x.end) } else { x.line.to_string() };
        let ind = if x.kind == "method" { "    " } else { "  " };
        s.push_str(&format!("{ind}L{range} {}\n", x.sig));
    }
    s
}

// ---------------- the project's index ----------------

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SymFile {
    pub rel: String,
    pub mtime: u64,
    pub size: u64,
    pub syms: Vec<Sym>,
}

#[derive(Serialize, Deserialize, Default, Debug, Clone)]
pub struct SymIndex {
    pub version: u32,
    pub root: String,
    pub files: Vec<SymFile>,
}

/// Bring the index up to date: only files whose size or time changed are read again.
/// Returns the index and how many files were read.
pub fn refresh(root: &Path, old: Option<SymIndex>) -> Result<(SymIndex, usize), String> {
    let old_files: HashMap<String, SymFile> = old.filter(|o| o.version == INDEX_VERSION).map(|o| o.files.into_iter().map(|f| (f.rel.clone(), f)).collect()).unwrap_or_default();
    let mut files = vec![];
    let mut read = 0;
    for f in text_files(root, "")?.into_iter().filter(|f| has_symbols(&f.rel) && f.size < 1_000_000) {
        if let Some(o) = old_files.get(&f.rel) {
            if o.mtime == f.mtime && o.size == f.size {
                files.push(o.clone());
                continue;
            }
        }
        read += 1;
        let syms = read_text(&root.join(&f.rel)).map(|t| outline(&f.rel, &t)).unwrap_or_default();
        files.push(SymFile { rel: f.rel, mtime: f.mtime, size: f.size, syms });
    }
    Ok((SymIndex { version: INDEX_VERSION, root: root.to_string_lossy().to_string(), files }, read))
}

fn name_matches(sym: &Sym, want: &str, loose: bool) -> bool {
    if sym.kind == "selector" {
        // ".btn" or "btn" finds ".btn", ".btn:hover", "nav .btn".
        let w = want.trim_start_matches(['.', '#']);
        return sym.name.split(|c: char| !(c.is_alphanumeric() || c == '-' || c == '_')).any(|p| if loose { p.eq_ignore_ascii_case(w) } else { p == w });
    }
    let w = want.trim_start_matches('#');
    if loose {
        sym.name.eq_ignore_ascii_case(w)
    } else {
        sym.name == w
    }
}

/// Definitions named `name` ("Class.method" and "#id" work too), exact case first.
pub fn definitions<'a>(idx: &'a SymIndex, name: &str, path: Option<&str>) -> Vec<(&'a str, &'a Sym)> {
    let want = name.trim().trim_end_matches("()").rsplit(['.', ':']).next().unwrap_or(name).trim();
    let want = if name.trim().starts_with('.') || name.trim().starts_with('#') { name.trim() } else { want };
    let path = path.map(|p| p.trim().trim_start_matches("./").replace('\\', "/")).filter(|p| !p.is_empty());
    for loose in [false, true] {
        let found: Vec<(&str, &Sym)> = idx
            .files
            .iter()
            .filter(|f| path.as_deref().map(|p| f.rel == p || f.rel.starts_with(&format!("{p}/"))).unwrap_or(true))
            .flat_map(|f| f.syms.iter().filter(|s| name_matches(s, want, loose)).map(move |s| (f.rel.as_str(), s)))
            .collect();
        if !found.is_empty() {
            return found;
        }
    }
    vec![]
}

/// Names that look like `name`, for "did you mean".
pub fn similar_names(idx: &SymIndex, name: &str, max: usize) -> Vec<String> {
    let w = name.to_lowercase();
    let mut scored: Vec<(f32, String)> = vec![];
    let mut seen = std::collections::HashSet::new();
    for f in &idx.files {
        for s in &f.syms {
            if s.kind == "selector" || !seen.insert(s.name.clone()) {
                continue;
            }
            let n = s.name.to_lowercase();
            let r = if n.contains(&w) || w.contains(&n) && n.len() > 3 { 0.9 } else { similar::TextDiff::from_chars(w.as_str(), n.as_str()).ratio() };
            if r >= 0.6 {
                scored.push((r, s.name.clone()));
            }
        }
    }
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
    scored.into_iter().take(max).map(|s| s.1).collect()
}

fn word_regex(name: &str) -> Option<Regex> {
    let w = name.trim().trim_start_matches(['.', '#']);
    if w.is_empty() {
        return None;
    }
    let dash = w.contains('-');
    let class = if dash { r"[\w$-]" } else { r"[\w$]" };
    Regex::new(&format!(r"(?:^|[^{inner}]){}(?:$|[^{inner}])", regex::escape(w), inner = &class[1..class.len() - 1])).ok()
}

/// Where `name` is defined and where it is used.
pub fn find_symbol(root: &Path, idx: &SymIndex, name: &str) -> String {
    let defs = definitions(idx, name, None);
    let mut out = String::new();
    if defs.is_empty() {
        out.push_str(&format!("No definition of {name:?} found."));
        let sim = similar_names(idx, name, 6);
        if !sim.is_empty() {
            out.push_str(&format!(" Similar names: {}.", sim.join(", ")));
        }
        out.push('\n');
    } else {
        out.push_str(&format!("Defined in ({}):\n", defs.len()));
        for (rel, s) in defs.iter().take(12) {
            let range = if s.end > s.line { format!("{}-{}", s.line, s.end) } else { s.line.to_string() };
            // The signature usually names its kind already ("async function x", "class Y").
            let kind = if s.sig.split_whitespace().any(|w| w == s.kind || (s.kind == "function" && matches!(w, "fn" | "def" | "func"))) { String::new() } else { format!("{} ", s.kind) };
            out.push_str(&format!("  {rel}:{range} {kind}{}\n", s.sig));
        }
        if defs.len() > 12 {
            out.push_str(&format!("  …({} more)\n", defs.len() - 12));
        }
    }
    // Uses: the name as a whole word, outside its own definition lines.
    let Some(re) = word_regex(name.rsplit(['.']).next().filter(|_| !name.starts_with('.')).unwrap_or(name)) else { return out };
    let def_lines: std::collections::HashSet<(String, u32)> = defs.iter().map(|(r, s)| (r.to_string(), s.line)).collect();
    let mut uses = vec![];
    let mut total = 0;
    let started = Instant::now();
    if let Ok(files) = text_files(root, "") {
        for f in files {
            if started.elapsed() > Duration::from_secs(6) {
                break;
            }
            let Some(text) = read_text(&root.join(&f.rel)) else { continue };
            if !re.is_match(&text) {
                continue;
            }
            for (i, l) in text.split('\n').enumerate() {
                if re.is_match(l) && !def_lines.contains(&(f.rel.clone(), i as u32 + 1)) {
                    total += 1;
                    if uses.len() < 25 {
                        uses.push(format!("  {}:{}: {}", f.rel, i + 1, show_line(l.trim(), None)));
                    }
                }
            }
        }
    }
    if total == 0 {
        out.push_str("Not used anywhere else.\n");
    } else {
        out.push_str(&format!("Used in {total} place{}{}:\n", if total == 1 { "" } else { "s" }, if total > uses.len() { format!(" ({} shown)", uses.len()) } else { String::new() }));
        out.push_str(&uses.join("\n"));
        out.push('\n');
    }
    out.trim_end().to_string()
}

/// Lines `from..=to` (1-based) with line numbers ("12| code").
pub fn numbered(lines: &[&str], from: usize, to: usize) -> String {
    let mut s = String::new();
    for (i, l) in lines.iter().enumerate().take(to).skip(from.saturating_sub(1)) {
        s.push_str(&format!("{}| {}\n", i + 1, l));
    }
    s
}

/// One definition's code with line numbers. When several have the name, the first is shown and
/// the others are listed.
pub fn read_symbol(root: &Path, idx: &SymIndex, name: &str, path: Option<&str>) -> Result<String, String> {
    let defs = definitions(idx, name, path);
    let Some((rel, sym)) = defs.first() else {
        let sim = similar_names(idx, name, 6);
        let mut msg = format!("No definition of {name:?} found{}.", path.map(|p| format!(" in {p}")).unwrap_or_default());
        if !sim.is_empty() {
            msg.push_str(&format!(" Similar names: {}.", sim.join(", ")));
        }
        msg.push_str(" Try search_code.");
        return Err(msg);
    };
    let text = read_text(&crate::coder::inside(root, rel)?).ok_or("That file isn't text.")?;
    let lines: Vec<&str> = text.split('\n').collect();
    // The index may be a moment old: find the definition again in the file as it is now.
    let fresh = outline(rel, &text);
    let sym = fresh.iter().filter(|s| s.name == sym.name && s.kind == sym.kind).min_by_key(|s| (s.line as i64 - sym.line as i64).abs()).unwrap_or(sym);
    let (from, to) = (sym.start as usize, sym.end as usize);
    let cap = 300;
    let mut out = format!("{rel}:{from}-{to} ({} {})\n", sym.kind, sym.name);
    out.push_str(&numbered(&lines, from, to.min(from + cap - 1)));
    if to > from + cap - 1 {
        out.push_str(&format!("…(it goes on to line {to}: read_file with start_line {})\n", from + cap));
    }
    if defs.len() > 1 {
        out.push_str("Also defined in: ");
        out.push_str(&defs[1..].iter().take(8).map(|(r, s)| format!("{r}:{}", s.line)).collect::<Vec<_>>().join(", "));
        out.push('\n');
    }
    Ok(out)
}

// ---------------- targeted edits ----------------

fn reindent(body: &str, want: &str) -> Vec<String> {
    let lines: Vec<&str> = body.split('\n').collect();
    let first = lines.iter().find(|l| !l.trim().is_empty()).copied().unwrap_or("");
    let have = &first[..indent(first)];
    if have.len() >= want.len() || !want.starts_with(have) {
        return lines.iter().map(|s| s.to_string()).collect();
    }
    let add = &want[have.len()..];
    lines.iter().map(|l| if l.trim().is_empty() { String::new() } else { format!("{add}{l}") }).collect()
}

fn trim_blank_lines(s: &str) -> &str {
    let s = s.trim_end();
    let mut start = 0;
    for l in s.split_inclusive('\n') {
        if !l.trim().is_empty() {
            break;
        }
        start += l.len();
    }
    &s[start..]
}

/// Replace the definition named `name` in a file with `body` (the whole new definition).
/// Decorators above it stay unless the new body brings its own.
pub fn replace_symbol(rel: &str, text: &str, name: &str, body: &str) -> Result<String, String> {
    let crlf = text.contains("\r\n");
    let norm = text.replace("\r\n", "\n");
    let syms = outline(rel, &norm);
    let want = name.trim().trim_end_matches("()").rsplit(['.', ':']).next().unwrap_or(name).trim();
    let found: Vec<&Sym> = syms.iter().filter(|s| s.name == want).collect();
    let found = if found.is_empty() { syms.iter().filter(|s| s.name.eq_ignore_ascii_case(want)).collect() } else { found };
    let sym = match found.len() {
        0 => {
            let names: Vec<&str> = syms.iter().filter(|s| s.kind != "selector").map(|s| s.name.as_str()).take(30).collect();
            return Err(format!("There is no definition named {want:?} in {rel}.{}", if names.is_empty() { String::new() } else { format!(" It has: {}.", names.join(", ")) }));
        }
        1 => found[0],
        n => {
            let at: Vec<String> = found.iter().map(|s| s.line.to_string()).collect();
            return Err(format!("{rel} has {n} definitions named {want:?} (lines {}). Use edit_file for this one.", at.join(", ")));
        }
    };
    let body = trim_blank_lines(&body.replace("\r\n", "\n")).to_string();
    if body.is_empty() {
        return Err("The new code is empty. To delete it, use edit_file.".into());
    }
    let lines: Vec<&str> = norm.split('\n').collect();
    let own_attrs = body.trim_start().starts_with('@') || body.trim_start().starts_with("#[");
    let from = if own_attrs { sym.start } else { sym.line } as usize - 1;
    let to = sym.end as usize; // exclusive
    let want_indent = &lines[sym.line as usize - 1][..indent(lines[sym.line as usize - 1])];
    let mut out: Vec<String> = lines[..from].iter().map(|s| s.to_string()).collect();
    out.extend(reindent(&body, want_indent));
    out.extend(lines[to.min(lines.len())..].iter().map(|s| s.to_string()));
    let joined = out.join("\n");
    Ok(if crlf { joined.replace('\n', "\r\n") } else { joined })
}

/// Put `code` in a file: after line `after_line` (0 = at the top), after the definition named
/// `after_symbol` (with a blank line between), or at the end.
pub fn insert_code(rel: &str, text: &str, code: &str, after_line: Option<usize>, after_symbol: Option<&str>) -> Result<String, String> {
    let crlf = text.contains("\r\n");
    let norm = text.replace("\r\n", "\n");
    let code = code.replace("\r\n", "\n");
    let code = code.trim_end_matches('\n');
    if code.trim().is_empty() {
        return Err("The code to insert is empty.".into());
    }
    let mut lines: Vec<String> = norm.split('\n').map(String::from).collect();
    let had_final_newline = norm.ends_with('\n');
    if had_final_newline {
        lines.pop();
    }
    let (at, blank, ind) = if let Some(name) = after_symbol.filter(|s| !s.trim().is_empty()) {
        let syms = outline(rel, &norm);
        let want = name.trim().trim_end_matches("()").rsplit(['.', ':']).next().unwrap_or(name).trim();
        let s = syms.iter().find(|s| s.name == want).or_else(|| syms.iter().find(|s| s.name.eq_ignore_ascii_case(want))).ok_or_else(|| format!("There is no definition named {want:?} in {rel}."))?;
        let ind = lines.get(s.line as usize - 1).map(|l| l[..indent(l)].to_string()).unwrap_or_default();
        (s.end as usize, matches!(s.kind.as_str(), "function" | "method" | "class" | "struct" | "impl" | "selector" | "type" | "enum" | "trait"), ind)
    } else if let Some(n) = after_line {
        if n > lines.len() {
            return Err(format!("{rel} has only {} lines.", lines.len()));
        }
        (n, false, String::new())
    } else {
        (lines.len(), !lines.last().map(|l| l.trim().is_empty()).unwrap_or(true), String::new())
    };
    let mut new_lines: Vec<String> = vec![];
    if blank {
        new_lines.push(String::new());
    }
    new_lines.extend(reindent(code, &ind));
    let tail = lines.split_off(at);
    lines.extend(new_lines);
    lines.extend(tail);
    let mut joined = lines.join("\n");
    if had_final_newline || lines.len() > 1 {
        joined.push('\n');
    }
    Ok(if crlf { joined.replace('\n', "\r\n") } else { joined })
}

fn is_word_char(c: char, dash: bool) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$' || (dash && c == '-')
}

/// Replace `old` with `new` where it stands as a whole word. In HTML and CSS files a "-" is part of
/// a word (class names), elsewhere it isn't.
pub fn rename_in_text(rel: &str, text: &str, old: &str, new: &str) -> (String, usize) {
    let dash = matches!(ext(rel).as_str(), "css" | "scss" | "less" | "html" | "htm" | "vue" | "svelte") || old.contains('-');
    let mut out = String::with_capacity(text.len());
    let mut n = 0;
    let mut rest = text;
    let mut prev: Option<char> = None;
    while let Some(i) = rest.find(old) {
        let before = rest[..i].chars().next_back().or(if i == 0 { prev } else { None });
        let after = rest[i + old.len()..].chars().next();
        let ok = !before.map(|c| is_word_char(c, dash)).unwrap_or(false) && !after.map(|c| is_word_char(c, dash)).unwrap_or(false);
        out.push_str(&rest[..i]);
        out.push_str(if ok { new } else { old });
        if ok {
            n += 1;
        }
        prev = old.chars().next_back();
        rest = &rest[i + old.len()..];
    }
    out.push_str(rest);
    (out, n)
}

#[derive(Debug, Clone)]
pub struct RenamePlan {
    pub rel: String,
    pub count: usize,
    pub old_text: String,
    pub new_text: String,
}

fn ident_ok(s: &str) -> bool {
    let mut cs = s.chars();
    matches!(cs.next(), Some(c) if c.is_alphabetic() || c == '_' || c == '$') && cs.all(|c| c.is_alphanumeric() || c == '_' || c == '$' || c == '-')
}

/// Every file where `old` appears as a whole word, with its new text. Code, page and style files
/// only (not notes or data), optionally only those matching `glob`.
pub fn rename_plan(root: &Path, old: &str, new: &str, glob: Option<&str>) -> Result<Vec<RenamePlan>, String> {
    let (old, new) = (old.trim(), new.trim());
    if !ident_ok(old) || !ident_ok(new) {
        return Err("Both names must be single names (letters, digits, _ or $), like oldName and newName.".into());
    }
    if old == new {
        return Err("The new name is the same as the old one.".into());
    }
    let g = glob.and_then(Glob::new);
    let mut out = vec![];
    let mut total = 0;
    for f in text_files(root, "")? {
        if !(has_symbols(&f.rel) || matches!(ext(&f.rel).as_str(), "json" | "toml" | "yaml" | "yml")) {
            continue;
        }
        if let Some(g) = &g {
            if !g.matches(&f.rel) {
                continue;
            }
        }
        let Ok(bytes) = std::fs::read(root.join(&f.rel)) else { continue };
        if bytes.iter().take(8000).any(|b| *b == 0) {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes).to_string();
        if !text.contains(old) {
            continue;
        }
        let (new_text, n) = rename_in_text(&f.rel, &text, old, new);
        if n == 0 {
            continue;
        }
        total += n;
        out.push(RenamePlan { rel: f.rel, count: n, old_text: text, new_text });
        if out.len() > 300 || total > 3000 {
            return Err(format!("{old} appears in too many places ({total}+). Rename it in smaller steps (give glob, like \"src/*.js\")."));
        }
    }
    if out.is_empty() {
        return Err(format!("{old} wasn't found as a whole word in any code file."));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("nh-codeindex-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    fn names(rel: &str, text: &str) -> Vec<(String, String, u32, u32)> {
        outline(rel, text).into_iter().map(|s| (s.name, s.kind, s.line, s.end)).collect()
    }

    #[test]
    fn globs() {
        let g = Glob::new("*.js").unwrap();
        assert!(g.matches("src/app.js") && g.matches("app.js") && !g.matches("app.jsx"));
        let g = Glob::new("src/**/*.ts").unwrap();
        assert!(g.matches("src/a.ts") && g.matches("src/x/y/a.ts") && !g.matches("lib/a.ts"));
        let g = Glob::new("*.{js,ts}, *.py").unwrap();
        assert!(g.matches("a.ts") && g.matches("b/c.py") && !g.matches("a.rs"));
        assert!(Glob::new("  ").is_none());
    }

    #[test]
    fn search_groups_and_skips() {
        let root = tmp("search");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::create_dir_all(root.join("node_modules/x")).unwrap();
        std::fs::write(root.join("node_modules/x/i.js"), "addTodo()").unwrap();
        std::fs::write(root.join("src/app.js"), "import { addTodo } from './todo.js';\n\nfunction run() {\n  addTodo([], 'x');\n}\n").unwrap();
        std::fs::write(root.join("src/todo.js"), "export function addTodo(list, text) {\n  return [...list, text];\n}\n").unwrap();
        std::fs::write(root.join("notes.md"), "AddTodo is the main thing\n").unwrap();
        std::fs::write(root.join("pic.png"), [0u8, 1, 2, 3]).unwrap();
        let s = search(&root, &SearchOpts { pattern: "addTodo".into(), ..Default::default() }).unwrap();
        assert_eq!((s.matches, s.files), (3, 2), "{}", s.text);
        assert!(s.text.contains("src/app.js\n1: import") && s.text.contains("4:   addTodo([], 'x');"), "{}", s.text);
        assert!(!s.text.contains("node_modules"));
        // Smart case: all lower case ignores case.
        let s = search(&root, &SearchOpts { pattern: "addtodo".into(), ..Default::default() }).unwrap();
        assert_eq!(s.matches, 4, "{}", s.text);
        // Glob, regex, context.
        let s = search(&root, &SearchOpts { pattern: r"function \w+\(".into(), regex: true, glob: Some("todo.*".into()), context: Some(1), ..Default::default() }).unwrap();
        assert_eq!(s.matches, 1);
        assert!(s.text.contains("1: export function addTodo") && s.text.contains("2-   return"), "{}", s.text);
        let s = search(&root, &SearchOpts { pattern: "nothing-here".into(), ..Default::default() }).unwrap();
        assert!(s.text.starts_with("No matches") && s.matches == 0);
        assert!(search(&root, &SearchOpts { pattern: "(".into(), regex: true, ..Default::default() }).unwrap_err().contains("regex: false"));
        // Only under a folder; whole words.
        let s = search(&root, &SearchOpts { pattern: "list".into(), path: Some("src".into()), whole_word: true, ..Default::default() }).unwrap();
        assert_eq!((s.matches, s.files), (2, 1), "{}", s.text);
        // Capped.
        let many: String = (0..300).map(|i| format!("hit {i}\n")).collect();
        std::fs::write(root.join("many.txt"), many).unwrap();
        let s = search(&root, &SearchOpts { pattern: "hit".into(), max: Some(5), ..Default::default() }).unwrap();
        assert!(s.truncated && s.matches == 300 && s.text.contains("first 5 shown") && s.text.contains("295 more in this file"), "{}", s.text);
    }

    #[test]
    fn rust_raw_strings() {
        let rs = "fn pats() -> Vec<&'static str> {\n    vec![\n        r#\"^(?:extern\\s+\"[^\"]*\"\\s+)?fn\\s+(\\w+)\"#,\n        r\"^\\s*(struct|enum)\\s+(\\w+)\",\n    ]\n}\nfn after() {}\n";
        let o = outline("a.rs", rs);
        let got: Vec<(String, u32, u32)> = o.iter().map(|s| (s.name.clone(), s.line, s.end)).collect();
        assert_eq!(got, vec![("pats".into(), 1, 6), ("after".into(), 7, 7)], "{got:?}");
    }

    #[test]
    fn js_regex_literals() {
        let js = "function a(r) {\n  const m = /^([^\\s:]+):\\d+ \\(/.exec(r);\n  const e = /[:(]\\d+/.test(r) ? x / 2 : 1;\n  return m;\n}\nfunction b() {\n  return /[{]/;\n}\nconst half = (n) => n / 2 / 1;\nfunction c() {}\n";
        let o = outline("a.js", js);
        let got: Vec<(String, u32, u32)> = o.iter().map(|s| (s.name.clone(), s.line, s.end)).collect();
        assert_eq!(got, vec![("a".into(), 1, 5), ("b".into(), 6, 8), ("half".into(), 9, 9), ("c".into(), 10, 10)], "{got:?}");
    }

    #[test]
    fn js_outline() {
        let js = "import x from 'y';\nconst MAX = 5;\n\n/** Adds. */\nexport async function addTodo(list, text) {\n  if (!text) { return list; }\n  return [...list, text];\n}\n\nconst double = (n) => n * 2;\n\nclass Game {\n  constructor() {\n    this.score = 0;\n  }\n  update(dt) {\n    if (dt > 1) {\n      this.score++;\n    }\n  }\n}\nwindow.nhHook = (a) => {\n  return a;\n};\nconst str = \"}\";\nfunction later() { return `}${1}`; }\n";
        let n = names("a.js", js);
        assert!(n.contains(&("MAX".into(), "const".into(), 2, 2)), "{n:?}");
        assert!(n.contains(&("addTodo".into(), "function".into(), 5, 8)), "{n:?}");
        assert!(n.contains(&("double".into(), "function".into(), 10, 10)), "{n:?}");
        assert!(n.contains(&("Game".into(), "class".into(), 12, 21)), "{n:?}");
        assert!(n.contains(&("constructor".into(), "method".into(), 13, 15)), "{n:?}");
        assert!(n.contains(&("update".into(), "method".into(), 16, 20)), "{n:?}");
        assert!(n.contains(&("nhHook".into(), "function".into(), 22, 24)), "{n:?}");
        assert!(n.contains(&("later".into(), "function".into(), 26, 26)), "{n:?}");
        assert!(!n.iter().any(|x| x.0 == "if"), "{n:?}");
        let ts = "export interface Todo {\n  id: number;\n}\nexport type Id = string;\nenum Color { Red }\n";
        let n = names("a.ts", ts);
        assert!(n.contains(&("Todo".into(), "type".into(), 1, 3)) && n.contains(&("Id".into(), "type".into(), 4, 4)) && n.contains(&("Color".into(), "type".into(), 5, 5)), "{n:?}");
    }

    #[test]
    fn other_languages() {
        let py = "import os\nMAX_SIZE = 10\n\n@app.route('/')\ndef index(\n    a,\n    b,\n):\n    x = 1\n\n    return x\n\nclass Shop:\n    def buy(self, item):\n        return item\n\n    async def sell(self):\n        pass\nprint('done')\n";
        let n = names("a.py", py);
        assert!(n.contains(&("MAX_SIZE".into(), "const".into(), 2, 2)), "{n:?}");
        assert!(n.contains(&("index".into(), "function".into(), 5, 11)), "{n:?}");
        assert!(n.contains(&("Shop".into(), "class".into(), 13, 18)) && n.contains(&("buy".into(), "method".into(), 14, 15)) && n.contains(&("sell".into(), "method".into(), 17, 18)), "{n:?}");
        assert_eq!(outline("a.py", py).iter().find(|s| s.name == "index").unwrap().start, 4);

        let rs = "use std::fmt;\n\n#[derive(Debug)]\npub struct Point<'a> {\n    x: &'a str,\n}\n\nimpl<'a> fmt::Display for Point<'a> {\n    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {\n        write!(f, \"{}\", self.x)\n    }\n}\n\npub(crate) fn add(a: i32, b: i32) -> i32\nwhere\n    i32: Copy,\n{\n    let c = '{';\n    a + b\n}\nconst LIMIT: usize = 3;\n";
        let n = names("a.rs", rs);
        assert!(n.contains(&("Point".into(), "struct".into(), 4, 6)), "{n:?}");
        assert_eq!(outline("a.rs", rs).iter().find(|s| s.name == "Point" && s.kind == "struct").unwrap().start, 3);
        assert!(n.contains(&("Point".into(), "impl".into(), 8, 12)) && n.contains(&("fmt".into(), "method".into(), 9, 11)), "{n:?}");
        assert!(n.contains(&("add".into(), "function".into(), 14, 20)) && n.contains(&("LIMIT".into(), "const".into(), 21, 21)), "{n:?}");

        let go = "package main\n\ntype Server struct {\n\tport int\n}\n\nfunc (s *Server) Start() error {\n\treturn nil\n}\n\nfunc main() {\n\ts := Server{}\n\ts.Start()\n}\n";
        let n = names("main.go", go);
        assert!(n.contains(&("Server".into(), "type".into(), 3, 5)) && n.contains(&("Start".into(), "method".into(), 7, 9)) && n.contains(&("main".into(), "function".into(), 11, 14)), "{n:?}");

        let java = "public class Shop {\n    private int n;\n    public static void main(String[] args) {\n        System.out.println(\"hi\");\n        helper(1);\n    }\n    @Override\n    public String toString() {\n        return \"Shop\";\n    }\n}\n";
        let n = names("Shop.java", java);
        assert!(n.contains(&("Shop".into(), "class".into(), 1, 11)) && n.contains(&("main".into(), "function".into(), 3, 6)) && n.contains(&("toString".into(), "function".into(), 8, 10)), "{n:?}");
        assert!(!n.iter().any(|x| x.0 == "println" || x.0 == "helper"), "{n:?}");

        let c = "#include <stdio.h>\n#define MAX 10\n\nstruct node {\n  int v;\n};\n\nint add(int a, int b);\n\nint add(int a, int b) {\n  return a + b;\n}\n\nstatic void loop_it(void)\n{\n  for (int i = 0; i < MAX; i++) {\n    printf(\"%d\", i);\n  }\n}\n";
        let n = names("a.c", c);
        assert!(n.contains(&("MAX".into(), "macro".into(), 2, 2)) && n.contains(&("node".into(), "class".into(), 4, 6)), "{n:?}");
        assert!(n.contains(&("add".into(), "function".into(), 10, 12)) && n.contains(&("loop_it".into(), "function".into(), 14, 19)), "{n:?}");
        assert_eq!(n.iter().filter(|x| x.0 == "add").count(), 1, "the declaration isn't a definition: {n:?}");
    }

    #[test]
    fn html_and_css() {
        let html = "<!doctype html>\n<html>\n<head>\n<style>\n  body { margin: 0; }\n  .btn {\n    color: red;\n  }\n</style>\n</head>\n<body>\n  <div id=\"game\">\n    <canvas id=\"board\" width=\"400\"></canvas>\n    <div>\n      x\n    </div>\n  </div>\n  <input id=\"name\">\n  <script>\n    function start() {\n      draw();\n    }\n    const draw = () => {\n      return 1;\n    };\n  </script>\n</body>\n</html>\n";
        let n = names("index.html", html);
        assert!(n.contains(&("body".into(), "selector".into(), 5, 5)) && n.contains(&(".btn".into(), "selector".into(), 6, 8)), "{n:?}");
        assert!(n.contains(&("game".into(), "id".into(), 12, 17)) && n.contains(&("board".into(), "id".into(), 13, 13)) && n.contains(&("name".into(), "id".into(), 18, 18)), "{n:?}");
        assert!(n.contains(&("start".into(), "function".into(), 20, 22)) && n.contains(&("draw".into(), "function".into(), 23, 25)), "{n:?}");
        let css = "/* main */\n:root {\n  --blue: #00f;\n}\n.card,\n.card:hover {\n  color: var(--blue);\n}\n@media (max-width: 600px) {\n  .card { padding: 0; }\n}\n@keyframes spin {\n  to { transform: rotate(1turn); }\n}\n";
        let n = names("a.css", css);
        assert!(n.contains(&(":root".into(), "selector".into(), 2, 4)) && n.contains(&("spin".into(), "keyframes".into(), 12, 14)), "{n:?}");
        assert!(n.iter().any(|x| x.0 == ".card" && x.2 == 10), "{n:?}");
    }

    #[test]
    fn index_find_and_read() {
        let root = tmp("index");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/todo.js"), "export function addTodo(list, text) {\n  return [...list, text];\n}\n").unwrap();
        std::fs::write(root.join("src/app.js"), "import { addTodo } from './todo.js';\nfunction run() {\n  return addTodo([], 'a');\n}\n").unwrap();
        let (idx, read) = refresh(&root, None).unwrap();
        assert_eq!((idx.files.len(), read), (2, 2));
        // Unchanged files are not read again; a changed one is.
        let (idx2, read) = refresh(&root, Some(idx.clone())).unwrap();
        assert_eq!(read, 0);
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(root.join("src/app.js"), "import { addTodo } from './todo.js';\nfunction run() {\n  return addTodo([], 'a');\n}\nfunction stop() {}\n").unwrap();
        let (idx3, read) = refresh(&root, Some(idx2)).unwrap();
        assert_eq!(read, 1);
        let f = find_symbol(&root, &idx3, "addTodo");
        assert!(f.contains("src/todo.js:1-3 export function addTodo(list, text)"), "{f}");
        assert!(f.contains("Used in 2 places") && f.contains("src/app.js:3:"), "{f}");
        let f = find_symbol(&root, &idx3, "addTodos");
        assert!(f.contains("No definition") && f.contains("addTodo"), "{f}");
        let r = read_symbol(&root, &idx3, "run", None).unwrap();
        assert!(r.starts_with("src/app.js:2-4 (function run)\n2| function run() {\n3|   return addTodo"), "{r}");
        assert!(read_symbol(&root, &idx3, "nope", None).is_err());
        assert_eq!(definitions(&idx3, "stop", Some("src")).len(), 1);
        assert!(definitions(&idx3, "stop", Some("lib")).is_empty());
    }

    #[test]
    fn symbol_edits() {
        let js = "class Game {\n  update(dt) {\n    this.x += dt;\n  }\n\n  draw() {\n    clear();\n  }\n}\n";
        // The model sends the method without its indentation: it is put back.
        let out = replace_symbol("g.js", js, "Game.update", "update(dt) {\n  this.x += dt * 2;\n  this.t++;\n}").unwrap();
        assert_eq!(out, "class Game {\n  update(dt) {\n    this.x += dt * 2;\n    this.t++;\n  }\n\n  draw() {\n    clear();\n  }\n}\n");
        assert!(replace_symbol("g.js", js, "nothing", "x").unwrap_err().contains("It has: Game, update, draw"));
        let py = "@cache\ndef f(x):\n    return x\n\ndef g():\n    pass\n";
        let out = replace_symbol("a.py", py, "f", "def f(x):\n    return x + 1").unwrap();
        assert_eq!(out, "@cache\ndef f(x):\n    return x + 1\n\ndef g():\n    pass\n");
        let crlf = "function a() {\r\n  return 1;\r\n}\r\n";
        assert_eq!(replace_symbol("a.js", crlf, "a", "function a() {\n  return 2;\n}").unwrap(), "function a() {\r\n  return 2;\r\n}\r\n");
        // Inserting.
        let out = insert_code("g.js", js, "reset() {\n  this.x = 0;\n}", None, Some("update")).unwrap();
        assert!(out.contains("  }\n\n  reset() {\n    this.x = 0;\n  }\n\n  draw()"), "{out}");
        assert_eq!(insert_code("a.txt", "a\nb\n", "x", Some(1), None).unwrap(), "a\nx\nb\n");
        assert_eq!(insert_code("a.txt", "a\nb\n", "x", Some(0), None).unwrap(), "x\na\nb\n");
        assert_eq!(insert_code("a.py", "a = 1\n", "b = 2", None, None).unwrap(), "a = 1\n\nb = 2\n");
        assert!(insert_code("a.txt", "a\n", "x", Some(9), None).is_err());
    }

    #[test]
    fn renames() {
        let (t, n) = rename_in_text("a.js", "let score = 0; score++; scoreBoard(score); my_score;", "score", "points");
        assert_eq!((t.as_str(), n), ("let points = 0; points++; scoreBoard(points); my_score;", 3));
        let (t, n) = rename_in_text("a.css", ".btn { } .btn-big { } .btn:hover {}", "btn", "button");
        assert_eq!((t.as_str(), n), (".button { } .btn-big { } .button:hover {}", 2));
        let root = tmp("rename");
        std::fs::write(root.join("a.js"), "function score() {}\nscore();\n").unwrap();
        std::fs::write(root.join("b.py"), "x = score\n").unwrap();
        std::fs::write(root.join("notes.md"), "score\n").unwrap();
        let plan = rename_plan(&root, "score", "points", None).unwrap();
        let files: Vec<(&str, usize)> = plan.iter().map(|p| (p.rel.as_str(), p.count)).collect();
        assert_eq!(files, vec![("a.js", 2), ("b.py", 1)]);
        assert!(rename_plan(&root, "score", "two words", None).is_err());
        assert!(rename_plan(&root, "nothing", "x", None).is_err());
        assert_eq!(rename_plan(&root, "score", "points", Some("*.py")).unwrap().len(), 1);
    }

    #[test]
    fn one_line_ruby_and_lua_definitions_end_on_their_line() {
        let lua = ["local function f() return 1 end", "local function g()", "  return 2", "end"];
        assert_eq!(end_keyword(&lua, 0), 0);
        assert_eq!(end_keyword(&lua, 1), 3);
        let rb = ["def x = 1", "def y", "  2", "end"];
        assert_eq!(end_keyword(&rb, 0), 0);
        assert_eq!(end_keyword(&rb, 1), 3);
        // ^ and $ work on each line
        let re = build_regex(&SearchOpts { pattern: "^import".into(), regex: true, ..Default::default() }).unwrap();
        assert!(re.is_match("// note\nimport x"));
    }
}
