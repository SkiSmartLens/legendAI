//! Starter projects for New Horizon Coder: a working web page, canvas game, React page, Python
//! script, Node command line tool or Python web app in one step, so a small model doesn't spend
//! its time (and its memory) writing boilerplate. The files live in src-tauri/starters and are built
//! into the app; nothing is downloaded. The React starter copies the app's own React, ReactDOM and
//! Babel (src/vendor, MIT, with their licence file) into the project so it works offline.

pub enum Src {
    /// A template from src-tauri/starters ({{TITLE}} and {{NAME}} are filled in).
    Text(&'static str),
    /// A file copied from the app's own files (src/vendor/...).
    App(&'static str),
}

pub struct Starter {
    pub id: &'static str,
    pub about: &'static str,
    pub files: &'static [(&'static str, Src)],
    /// How to run it, told to the model.
    pub run: &'static str,
}

macro_rules! t {
    ($p:literal) => {
        Src::Text(include_str!(concat!("../starters/", $p)))
    };
}

pub const STARTERS: &[Starter] = &[
    Starter {
        id: "web-page",
        about: "a static web page (index.html, style.css, script.js)",
        files: &[("index.html", t!("web-page/index.html")), ("style.css", t!("web-page/style.css")), ("script.js", t!("web-page/script.js"))],
        run: "Open index.html in a browser, or start_server with: python -m http.server 8000",
    },
    Starter {
        id: "canvas-game",
        about: "a 2D canvas game with a game loop, keyboard input, score, lives, pause and restart (index.html, game.js, style.css)",
        files: &[("index.html", t!("canvas-game/index.html")), ("game.js", t!("canvas-game/game.js")), ("style.css", t!("canvas-game/style.css"))],
        run: "Open index.html in a browser, or start_server with: python -m http.server 8000",
    },
    Starter {
        id: "react-page",
        about: "a React page with no build step (index.html with the App component in JSX; React and Babel copied into vendor/)",
        files: &[
            ("index.html", t!("react-page/index.html")),
            ("vendor/react.production.min.js", Src::App("vendor/react.production.min.js")),
            ("vendor/react-dom.production.min.js", Src::App("vendor/react-dom.production.min.js")),
            ("vendor/babel.min.js", Src::App("vendor/babel.min.js")),
            ("vendor/LICENSES.txt", Src::App("vendor/LICENSES.txt")),
        ],
        run: "Open index.html in a browser, or start_server with: python -m http.server 8000",
    },
    Starter {
        id: "python-script",
        about: "a Python command line script with argparse and a main() (main.py)",
        files: &[("main.py", t!("python-script/main.py"))],
        run: "python main.py --help",
    },
    Starter {
        id: "node-cli",
        about: "a Node.js command line tool with no dependencies and tests with node --test (package.json, cli.js, test/cli.test.js)",
        files: &[("package.json", t!("node-cli/package.json")), ("cli.js", t!("node-cli/cli.js")), ("test/cli.test.js", t!("node-cli/test/cli.test.js"))],
        run: "node cli.js --help, and npm test for the tests",
    },
    Starter {
        id: "python-web",
        about: "a Python web app with a JSON API using only the standard library http.server (server.py, static/index.html, static/app.js)",
        files: &[("server.py", t!("python-web/server.py")), ("static/index.html", t!("python-web/static/index.html")), ("static/app.js", t!("python-web/static/app.js"))],
        run: "start_server with: python server.py   (then the page is at http://localhost:8000)",
    },
];

/// "web-page: a static web page (...)" lines, for the tool's description and errors.
pub fn list() -> String {
    STARTERS.iter().map(|s| format!("{}: {}", s.id, s.about)).collect::<Vec<_>>().join("\n")
}

pub fn find(id: &str) -> Option<&'static Starter> {
    let id = id.trim().to_lowercase().replace([' ', '_'], "-");
    STARTERS.iter().find(|s| s.id == id).or_else(|| {
        // Friendly names: "game", "react", "flask", "cli".
        let alias = match id.as_str() {
            "game" | "canvas" | "html-game" | "web-game" => "canvas-game",
            "react" | "react-app" => "react-page",
            "web" | "html" | "website" | "static" | "page" => "web-page",
            "python" | "script" | "py" => "python-script",
            "node" | "cli" | "javascript-cli" | "js-cli" => "node-cli",
            "flask" | "fastapi" | "python-server" | "server" | "api" | "web-app" => "python-web",
            _ => "",
        };
        STARTERS.iter().find(|s| s.id == alias)
    })
}

/// A title that is safe inside HTML, JavaScript, JSON and Python strings.
pub fn clean_title(title: &str) -> String {
    let t: String = title.chars().filter(|c| c.is_alphanumeric() || " -_.,!?".contains(*c)).collect();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let t: String = t.chars().take(60).collect();
    if t.is_empty() {
        "My project".into()
    } else {
        t
    }
}

/// A package name ("my-game") from the title.
pub fn slug(title: &str) -> String {
    let s: String = title.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let s = s.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-");
    if s.is_empty() {
        "my-project".into()
    } else {
        s.chars().take(40).collect()
    }
}

pub fn fill(text: &str, title: &str) -> String {
    text.replace("{{TITLE}}", &clean_title(title)).replace("{{NAME}}", &slug(&clean_title(title)))
}

/// The files to write: (path in the project, content or app file). `folder` "" = the project's top folder.
pub fn plan(id: &str, folder: &str, title: &str) -> Result<(&'static Starter, Vec<(String, Result<String, &'static str>)>), String> {
    let s = find(id).ok_or_else(|| format!("There is no starter called {id:?}. Starters:\n{}", list()))?;
    let folder = folder.trim().trim_matches(['/', '\\']).replace('\\', "/");
    if folder.split('/').any(|p| p == ".." || p.starts_with('.') && p.len() > 1) {
        return Err("The folder must be a plain folder name inside the project, like \"horse-game\".".into());
    }
    let files = s
        .files
        .iter()
        .map(|(rel, src)| {
            let path = if folder.is_empty() { rel.to_string() } else { format!("{folder}/{rel}") };
            let body = match src {
                Src::Text(t) => Ok(fill(t, title)),
                Src::App(name) => Err(*name),
            };
            (path, body)
        })
        .collect();
    Ok((s, files))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starters_fill_in() {
        assert_eq!(STARTERS.len(), 6);
        assert_eq!(find("Canvas Game").unwrap().id, "canvas-game");
        assert_eq!(find("flask").unwrap().id, "python-web");
        assert!(find("cobol").is_none());
        assert_eq!(clean_title("Horse <game> \"run\""), "Horse game run");
        assert_eq!(slug("Horse Game!"), "horse-game");
        let (s, files) = plan("node-cli", "tools/greeter", "Greeter").unwrap();
        assert_eq!(s.id, "node-cli");
        let pkg = files.iter().find(|f| f.0 == "tools/greeter/package.json").unwrap().1.as_ref().unwrap();
        let v: serde_json::Value = serde_json::from_str(pkg).unwrap();
        assert_eq!(v["name"], "greeter");
        let (_, files) = plan("react-page", "", "x").unwrap();
        assert!(files.iter().any(|f| f.0 == "vendor/react.production.min.js" && f.1 == Err("vendor/react.production.min.js")));
        assert!(plan("web-page", "../up", "x").is_err());
        for s in STARTERS {
            for (_, src) in s.files {
                if let Src::Text(t) = src {
                    assert!(!fill(t, "T").contains("{{"), "{} left a placeholder", s.id);
                    assert!(crate::coder::lazy_placeholder(&fill(t, "T")).is_none(), "{} looks like a placeholder to the edit check", s.id);
                }
            }
        }
    }
}
