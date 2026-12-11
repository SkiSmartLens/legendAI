//! Offline cheat sheets for New Horizon Coder: short notes with examples on HTML and CSS, the
//! browser DOM, canvas games, React hooks, Python's standard library and Node.js, written for this
//! app (src-tauri/coder-docs) and built into it (about 35 KB). The model looks a topic up with the
//! lookup_docs tool instead of guessing an API or using its memory on boilerplate.

use std::collections::HashMap;
use std::sync::OnceLock;

const FILES: &[(&str, &str)] = &[
    ("html-css", include_str!("../coder-docs/html-css.md")),
    ("javascript dom browser", include_str!("../coder-docs/js-dom.md")),
    ("canvas game", include_str!("../coder-docs/canvas.md")),
    ("react", include_str!("../coder-docs/react.md")),
    ("python", include_str!("../coder-docs/python.md")),
    ("node nodejs", include_str!("../coder-docs/node.md")),
];

struct Section {
    title: String,
    topic: &'static str,
    body: String,
    head_words: Vec<String>,
    words: HashMap<String, usize>,
}

fn sections() -> &'static Vec<Section> {
    static S: OnceLock<Vec<Section>> = OnceLock::new();
    S.get_or_init(|| {
        let mut out = vec![];
        for (topic, text) in FILES {
            let book = text.lines().next().unwrap_or("").trim_start_matches('#').trim();
            for part in text.split("\n## ").skip(1) {
                let (title, body) = part.split_once('\n').unwrap_or((part, ""));
                let title = format!("{book}: {}", title.trim());
                let mut words = HashMap::new();
                for w in crate::folders::tokens(body) {
                    *words.entry(w).or_insert(0) += 1;
                }
                let head_words = crate::folders::tokens(&format!("{title} {topic}"));
                out.push(Section { title, topic, body: body.trim().to_string(), head_words, words });
            }
        }
        out
    })
}

/// All section titles, for "what is there".
pub fn topics() -> String {
    let mut s = String::new();
    let mut last = "";
    for sec in sections() {
        if sec.topic != last {
            last = sec.topic;
            s.push('\n');
        }
        s.push_str(&format!("{}; ", sec.title.split(": ").nth(1).unwrap_or(&sec.title)));
    }
    s.trim().to_string()
}

/// The best one or two sections for `query`, at most `max_chars`.
pub fn lookup(query: &str, max_chars: usize) -> String {
    let q = crate::folders::tokens(query);
    let secs = sections();
    if q.is_empty() {
        return format!("Ask about a topic, like \"canvas collision\" or \"python json\". Topics:\n{}", topics());
    }
    let n = secs.len() as f32;
    let mut scored: Vec<(f32, &Section)> = secs
        .iter()
        .map(|s| {
            let mut score = 0.0;
            for w in &q {
                let df = secs.iter().filter(|x| x.words.contains_key(w) || x.head_words.contains(w)).count() as f32;
                if df == 0.0 {
                    continue;
                }
                let idf = (1.0 + n / df).ln();
                let head = s.head_words.iter().filter(|h| *h == w).count() as f32;
                let body = (*s.words.get(w).unwrap_or(&0) as f32).min(4.0);
                score += idf * (head * 3.0 + body);
            }
            (score, s)
        })
        .filter(|(sc, _)| *sc > 0.0)
        .collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    if scored.is_empty() {
        return format!("Nothing about {query:?} in the built-in notes. Topics:\n{}", topics());
    }
    let mut out = String::new();
    let best = scored[0].0;
    for (sc, s) in scored.iter().take(2) {
        if *sc < best * 0.6 && !out.is_empty() {
            break;
        }
        let part = format!("## {}\n{}\n\n", s.title, s.body);
        if !out.is_empty() && out.len() + part.len() > max_chars {
            break;
        }
        out.push_str(&part);
    }
    if out.len() > max_chars {
        let mut c = max_chars;
        while !out.is_char_boundary(c) {
            c -= 1;
        }
        out.truncate(c);
        out.push_str("\n…");
    }
    out.trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_right_notes() {
        let total: usize = FILES.iter().map(|f| f.1.len()).sum();
        assert!(total < 300_000, "keep the notes small: {total}");
        assert!(sections().len() > 50);
        assert!(lookup("canvas collision detection", 4000).starts_with("## Canvas and games: Collision detection"), "{}", lookup("canvas collision", 4000));
        assert!(lookup("react useEffect cleanup", 4000).starts_with("## React: useEffect"));
        assert!(lookup("python read csv file", 4000).contains("csv.DictReader"));
        assert!(lookup("node http server", 4000).starts_with("## Node.js: HTTP server"));
        assert!(lookup("flexbox center", 4000).contains("justify-content"));
        assert!(lookup("zzzqqq", 4000).starts_with("Nothing about"));
        assert!(lookup("python", 300).len() < 320);
    }
}
