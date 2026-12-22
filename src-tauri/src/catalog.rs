//! The plugin catalog (0.7.0): what the Plugins page offers, how one click turns an entry into a
//! working plugin, and search in the official MCP Registry for more.
//!
//! Three kinds of plugin:
//! - built in (builtin.rs): nothing to download.
//! - downloaded: an npm or PyPI package, pinned to an exact version (n-verify), run on the app's own
//!   Node.js or uv (runtimes.rs). The first start downloads it once.
//! - sign-in: a service's own online plugin, reached through `mcp-remote`, which opens the service's
//!   sign-in page in the browser the first time.
//!
//! mcp.json keeps working as before (`servers`); 0.7.0 adds `plugins`, the page's name, icon and
//! source for each server, so a plugin found in the registry or made with the Plugin Maker shows
//! properly under Your plugins. Settings edited by hand keep everything else.
//!
//! Versions checked Dec 12 2026 on registry.npmjs.org (dist-tags.latest) and pypi.org (info.version).

use std::collections::HashMap;

use serde_json::{json, Value};

use crate::mcp::ServerConfig;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Builtin,
    /// npm package@version, run with npx
    Npm(&'static str),
    /// PyPI package@version, run with uvx
    Pypi(&'static str),
    /// A service's online MCP address, reached through mcp-remote (sign-in in the browser)
    Remote(&'static str),
}

pub struct Key {
    pub env: &'static str,
    pub label: &'static str,
    /// Where to get one (the service's own page).
    pub url: &'static str,
    pub optional: bool,
    /// Put before what the person types ("Bearer " for a token that goes in an Authorization header).
    pub prefix: &'static str,
}

pub struct Entry {
    pub id: &'static str,
    pub name: &'static str,
    pub about: &'static str,
    pub category: &'static str,
    pub icon: &'static str,
    pub kind: Kind,
    /// Arguments after the package. `{folder}` is a folder the person picks, `{data}` the app's data folder.
    pub args: &'static [&'static str],
    pub keys: &'static [Key],
    pub internet: bool,
    /// Rough first download (MB) for the plugin itself, not counting Node.js or Python.
    pub mb: u32,
    /// Kept for plugins added by 0.6, not offered on the page any more.
    pub hidden: bool,
    /// Python plugins only: packages pinned beside the plugin (`uvx --with`), where the plugin's own
    /// loose requirements would pull in a newer version that breaks it.
    pub with: &'static [&'static str],
}

pub const MCP_REMOTE: &str = "mcp-remote@0.18.3";

const fn e(id: &'static str, name: &'static str, about: &'static str, category: &'static str, icon: &'static str, kind: Kind) -> Entry {
    Entry { id, name, about, category, icon, kind, args: &[], keys: &[], internet: false, mb: 0, hidden: false, with: &[] }
}

pub const EVERYDAY: &str = "Everyday";
pub const RESEARCH: &str = "Search and research";
pub const FILES: &str = "Files and data";
pub const WORK: &str = "Work apps";
pub const DEV: &str = "For coders";
pub const MAKE: &str = "Make your own";

pub const CATALOG: &[Entry] = &[
    // Built in: nothing to download.
    e("calculator", "Calculator", "Works out math exactly instead of guessing.", EVERYDAY, "🧮", Kind::Builtin),
    e("units", "Unit converter", "Miles to km, cups to ml, °F to °C and more.", EVERYDAY, "📏", Kind::Builtin),
    e("clock", "Time and time zones", "The time anywhere, and converting times between cities.", EVERYDAY, "🕒", Kind::Builtin),
    Entry { internet: true, ..e("weather", "Weather", "Current weather and a 7-day forecast for any place.", EVERYDAY, "⛅", Kind::Builtin) },
    Entry { internet: true, ..e("currency", "Currency converter", "Today's exchange rates from the European Central Bank.", EVERYDAY, "💱", Kind::Builtin) },
    Entry { internet: true, ..e("dictionary", "Dictionary", "Meanings, examples and synonyms of English words.", EVERYDAY, "📖", Kind::Builtin) },
    e("notes", "Notes", "Saves notes on this computer that the AI can find again later.", EVERYDAY, "🗒️", Kind::Builtin),
    Entry { internet: true, ..e("wikipedia", "Wikipedia", "Searches and reads Wikipedia articles.", RESEARCH, "🌐", Kind::Builtin) },
    Entry { internet: true, ..e("webpage", "Read web pages", "Opens a web page you name and reads its text.", RESEARCH, "🔗", Kind::Builtin) },
    e("maker", "Plugin Maker", "Ask the AI for a new plugin and it writes, adds and switches it on for you.", MAKE, "🛠️", Kind::Builtin),
    // Downloaded once, then run on this computer.
    Entry { internet: true, mb: 30, ..e("duckduckgo", "DuckDuckGo search", "Searches the web with DuckDuckGo and reads the results.", RESEARCH, "🦆", Kind::Pypi("duckduckgo-mcp-server@0.7.0")) },
    Entry { internet: true, mb: 60, args: &["--storage-path", "{data}/plugin-data/arxiv"], ..e("arxiv", "arXiv papers", "Finds, downloads and reads science papers from arXiv.", RESEARCH, "🔬", Kind::Pypi("arxiv-mcp-server@0.8.2")) },
    // mcp-youtube-transcript 0.3.5 asks for mcp>=1.9 and imports mcp.server.FastMCP, which mcp 2 moved:
    // pinned to the last mcp 1.x (1.30.0).
    Entry { internet: true, mb: 25, with: &["mcp==1.30.0"], ..e("youtube", "YouTube transcripts", "Gets the transcript of a YouTube video so the AI can summarize it.", RESEARCH, "▶️", Kind::Pypi("mcp-youtube-transcript@0.3.5")) },
    Entry { internet: true, mb: 60, ..e("stocks", "Stock prices", "Stock quotes, history and company news from Yahoo Finance.", RESEARCH, "📈", Kind::Pypi("yfmcp@0.14.1")) },
    Entry { internet: true, mb: 20, ..e("airbnb", "Airbnb search", "Searches Airbnb listings and their details.", RESEARCH, "🏠", Kind::Npm("@openbnb/mcp-server-airbnb@0.4.0")) },
    Entry {
        internet: true,
        mb: 15,
        keys: &[Key { env: "BRAVE_API_KEY", label: "Brave Search API key", url: "https://brave.com/search/api/", optional: false, prefix: "" }],
        ..e("brave", "Brave web search", "Web, news and image search with Brave (free key from Brave).", RESEARCH, "🦁", Kind::Npm("@brave/brave-search-mcp-server@2.2.0"))
    },
    Entry {
        internet: true,
        mb: 15,
        keys: &[Key { env: "TAVILY_API_KEY", label: "Tavily API key", url: "https://app.tavily.com/", optional: false, prefix: "" }],
        ..e("tavily", "Tavily search", "Web search made for AI, with page extracts (free key from Tavily).", RESEARCH, "🔎", Kind::Npm("tavily-mcp@0.2.22"))
    },
    Entry { mb: 10, args: &["{folder}"], ..e("filesystem", "Files in another folder", "Reads and changes files in one more folder you choose.", FILES, "📁", Kind::Npm("@modelcontextprotocol/server-filesystem@2.4.3")) },
    Entry { mb: 60, args: &["stdio"], ..e("excel", "Excel files", "Creates, reads and edits Excel workbooks, with formulas and charts.", FILES, "📊", Kind::Pypi("excel-mcp-server@2.5.2")) },
    Entry { mb: 120, ..e("markitdown", "Read documents", "Turns PDF, Word, PowerPoint and Excel files into text the AI can read.", FILES, "📄", Kind::Pypi("markitdown-mcp@0.0.1a9")) },
    Entry { mb: 10, ..e("memory", "Memory notes", "Keeps notes about people and things across chats, on this computer.", FILES, "🧠", Kind::Npm("@modelcontextprotocol/server-memory@2.2.3")) },
    Entry { mb: 30, args: &["--repository", "{folder}"], ..e("git", "Git", "Reads the history and changes of a git project you choose.", DEV, "🌿", Kind::Pypi("mcp-server-git@2026.12.11")) },
    Entry { mb: 10, ..e("thinking", "Step-by-step thinking", "Helps the AI plan hard problems in steps.", DEV, "🪜", Kind::Npm("@modelcontextprotocol/server-sequential-thinking@2.2.1")) },
    Entry {
        internet: true,
        mb: 15,
        keys: &[Key { env: "CONTEXT7_API_KEY", label: "Context7 API key (optional, for higher limits)", url: "https://context7.com/dashboard", optional: true, prefix: "" }],
        ..e("context7", "Coding docs (Context7)", "Up-to-date documentation and examples for code libraries.", DEV, "📚", Kind::Npm("@upstash/context7-mcp@4.9.9"))
    },
    // GitHub's own online server, with a token the person makes on GitHub (it has no sign-in for other apps).
    // mcp-remote sends the header and fills ${…} from the plugin's environment; no spaces in the argument
    // (Windows passes them on badly), so "Bearer " is part of the kept value instead.
    Entry {
        internet: true,
        mb: 20,
        args: &["--header", "Authorization:${GITHUB_AUTH_HEADER}"],
        keys: &[Key { env: "GITHUB_AUTH_HEADER", label: "GitHub personal access token", url: "https://github.com/settings/personal-access-tokens/new", optional: false, prefix: "Bearer " }],
        ..e("github", "GitHub", "Reads your repositories, issues and pull requests on GitHub, and can open issues and comment (with a token you make on GitHub).", DEV, "🐙", Kind::Remote("https://api.githubcopilot.com/mcp/"))
    },
    Entry { internet: true, mb: 20, ..e("huggingface", "Hugging Face", "Searches models, datasets, papers and Spaces on Hugging Face.", DEV, "🤗", Kind::Remote("https://huggingface.co/mcp")) },
    // Sign in once in the browser.
    Entry { internet: true, mb: 20, ..e("notion", "Notion", "Searches, reads and writes your Notion pages (sign in with Notion).", WORK, "📝", Kind::Remote("https://mcp.notion.com/mcp")) },
    Entry { internet: true, mb: 20, ..e("linear", "Linear", "Finds, creates and updates your Linear issues (sign in with Linear).", WORK, "📐", Kind::Remote("https://mcp.linear.app/mcp")) },
    // From 0.6's one-click list: kept working for people who added them, not offered (built in now).
    Entry { internet: true, hidden: true, ..e("fetch", "Fetch web pages", "Reads a web page you name and turns it into text.", RESEARCH, "🔗", Kind::Pypi("mcp-server-fetch@2026.12.11")) },
    Entry { hidden: true, ..e("time", "Time and time zones (Python)", "Tells the current time and converts between time zones.", EVERYDAY, "🕒", Kind::Pypi("mcp-server-time@2026.12.5")) },
];

pub fn entry(id: &str) -> Option<&'static Entry> {
    CATALOG.iter().find(|e| e.id == id)
}

impl Entry {
    pub fn runtime(&self) -> Option<crate::runtimes::Kind> {
        match self.kind {
            Kind::Builtin => None,
            Kind::Npm(_) | Kind::Remote(_) => Some(crate::runtimes::Kind::Node),
            Kind::Pypi(_) => Some(crate::runtimes::Kind::Uv),
        }
    }

    pub fn needs_folder(&self) -> bool {
        self.args.contains(&"{folder}")
    }

    pub fn sign_in(&self) -> bool {
        matches!(self.kind, Kind::Remote(_)) && self.id != "huggingface" && self.keys.is_empty()
    }

    pub fn source(&self) -> &'static str {
        match self.kind {
            Kind::Builtin => "builtin",
            Kind::Remote(_) => "online",
            _ => "download",
        }
    }

    /// The server settings for this entry.
    pub fn config(&self, folder: Option<&str>, keys: &HashMap<String, String>) -> Result<ServerConfig, String> {
        let mut args: Vec<String> = vec![];
        let command = match self.kind {
            Kind::Builtin => {
                args.push(self.id.into());
                crate::builtin::COMMAND
            }
            Kind::Npm(p) => {
                args.extend(["-y".to_string(), p.to_string()]);
                "npx"
            }
            Kind::Pypi(p) => {
                for w in self.with {
                    args.extend(["--with".to_string(), w.to_string()]);
                }
                args.push(p.to_string());
                "uvx"
            }
            Kind::Remote(url) => {
                args.extend(["-y".to_string(), MCP_REMOTE.to_string(), url.to_string()]);
                "npx"
            }
        };
        for a in self.args {
            if *a == "{folder}" {
                let f = folder.filter(|f| !f.trim().is_empty()).ok_or("Choose a folder for this plugin first.")?;
                args.push(f.to_string());
            } else {
                args.push(a.to_string());
            }
        }
        let mut env = HashMap::new();
        for k in self.keys {
            match keys.get(k.env).map(|v| v.trim()).filter(|v| !v.is_empty()) {
                Some(v) => {
                    // A token pasted with "Bearer " already in front keeps one.
                    let bare = if k.prefix.is_empty() { v } else { v.strip_prefix(k.prefix.trim_end()).map(str::trim_start).unwrap_or(v) };
                    env.insert(k.env.to_string(), format!("{}{}", k.prefix, bare));
                }
                None if k.optional => {}
                None => return Err(format!("{} needs a {} first.", self.name, k.label)),
            }
        }
        if matches!(self.kind, Kind::Remote(_)) {
            env.insert("MCP_REMOTE_CONFIG_DIR".into(), "{data}/plugin-data/sign-ins".into());
        }
        Ok(ServerConfig { command: command.into(), args, env, disabled: false })
    }

    pub fn meta(&self) -> Value {
        json!({ "catalog": self.id, "name": self.name, "about": self.about, "icon": self.icon, "source": self.source() })
    }
}

fn parse(text: &str) -> Result<Value, String> {
    let mut v: Value = if text.trim().is_empty() { json!({}) } else { serde_json::from_str(text).map_err(|e| format!("Your plugin settings aren't valid JSON: {e}"))? };
    if !v.is_object() {
        v = json!({});
    }
    if !v["servers"].is_object() {
        v["servers"] = json!({});
    }
    Ok(v)
}

/// Adds or replaces a server and its page details in the settings JSON, keeping everything else.
pub fn put_server(text: &str, name: &str, cfg: &ServerConfig, meta: Value) -> Result<String, String> {
    let mut v = parse(text)?;
    v["servers"][name] = serde_json::to_value(cfg).map_err(|e| e.to_string())?;
    if !v["plugins"].is_object() {
        v["plugins"] = json!({});
    }
    v["plugins"][name] = meta;
    serde_json::to_string_pretty(&v).map_err(|e| e.to_string())
}

/// Removes a server (and its page details) from the settings JSON.
pub fn remove_server(text: &str, name: &str) -> Result<String, String> {
    let mut v = parse(text)?;
    if let Some(o) = v["servers"].as_object_mut() {
        o.remove(name);
    }
    if let Some(o) = v["plugins"].as_object_mut() {
        o.remove(name);
    }
    serde_json::to_string_pretty(&v).map_err(|e| e.to_string())
}

/// Adds a catalog entry, switched on, under its own id.
pub fn add(text: &str, id: &str, folder: Option<&str>, keys: &HashMap<String, String>) -> Result<String, String> {
    let e = entry(id).ok_or("That plugin isn't in the catalog.")?;
    let cfg = e.config(folder, keys)?;
    put_server(text, e.id, &cfg, e.meta())
}

// ---------------- the official MCP Registry ----------------

pub const REGISTRY: &str = "https://registry.modelcontextprotocol.io/v0/servers";

fn ok_npm(s: &str) -> bool {
    regex::Regex::new(r"^(@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*$").unwrap().is_match(s)
}

fn ok_pypi(s: &str) -> bool {
    regex::Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._-]*$").unwrap().is_match(s)
}

fn ok_version(s: &str) -> bool {
    regex::Regex::new(r"^[0-9][0-9A-Za-z.+-]*$").unwrap().is_match(s)
}

/// Turns one registry entry into a card the page can show, or None when it can't run here
/// (Docker-only, a local program to install, or an online address with fill-in parts).
pub fn from_registry(item: &Value) -> Option<Value> {
    let s = &item["server"];
    let id = s["name"].as_str()?;
    let title = s["title"].as_str().map(String::from).unwrap_or_else(|| {
        let last = id.rsplit('/').next().unwrap_or(id).replace(['-', '_'], " ");
        let mut c = last.chars();
        c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
    });
    let about = s["description"].as_str().unwrap_or("").chars().take(200).collect::<String>();
    let version = s["version"].as_str().unwrap_or("");
    let keys = |vars: &Value| -> Vec<Value> {
        vars.as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(|v| {
                let name = v["name"].as_str()?;
                if !regex::Regex::new(r"^[A-Za-z_][A-Za-z0-9_]*$").unwrap().is_match(name) {
                    return None;
                }
                Some(json!({ "env": name, "label": v["description"].as_str().unwrap_or(name).chars().take(120).collect::<String>(), "optional": !v["isRequired"].as_bool().unwrap_or(false), "secret": v["isSecret"].as_bool().unwrap_or(true) }))
            })
            .collect()
    };
    for p in s["packages"].as_array().cloned().unwrap_or_default() {
        let t = p["registryType"].as_str().unwrap_or("");
        let ident = p["identifier"].as_str().unwrap_or("");
        let ver = p["version"].as_str().unwrap_or("");
        let stdio = p["transport"]["type"].as_str().is_none_or(|x| x == "stdio");
        // Packages that need arguments filled in can't be added with one click.
        let needs_args = p["packageArguments"].as_array().is_some_and(|a| a.iter().any(|x| x["isRequired"].as_bool() == Some(true)))
            || p["runtimeArguments"].as_array().is_some_and(|a| !a.is_empty());
        if !stdio || needs_args || !ok_version(ver) {
            continue;
        }
        let kind = match t {
            "npm" if ok_npm(ident) => "npm",
            "pypi" if ok_pypi(ident) => "pypi",
            _ => continue,
        };
        return Some(json!({
            "registry": id, "name": title, "about": about, "version": version,
            "kind": kind, "package": format!("{ident}@{ver}"), "keys": keys(&p["environmentVariables"]),
            "repository": s["repository"]["url"].as_str().unwrap_or(""),
        }));
    }
    for r in s["remotes"].as_array().cloned().unwrap_or_default() {
        let url = r["url"].as_str().unwrap_or("");
        let headers_needed = r["headers"].as_array().is_some_and(|h| h.iter().any(|x| x["isRequired"].as_bool() == Some(true)));
        if !url.starts_with("https://") || url.contains('{') || headers_needed || url::Url::parse(url).is_err() {
            continue;
        }
        return Some(json!({
            "registry": id, "name": title, "about": about, "version": version,
            "kind": "online", "url": url, "keys": [],
            "repository": s["repository"]["url"].as_str().unwrap_or(""),
        }));
    }
    None
}

/// Searches the official MCP Registry (latest versions only) and returns cards that can be added here.
pub fn search_registry(query: &str) -> Result<Vec<Value>, String> {
    let q: String = url::form_urlencoded::byte_serialize(query.trim().as_bytes()).collect();
    let url = format!("{REGISTRY}?search={q}&version=latest&limit=60");
    let v: Value = ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .get(&url)
        .call()
        .map_err(|e| format!("Couldn't reach the plugin registry ({e}). Is the internet connected?"))?
        .into_json()
        .map_err(|e| e.to_string())?;
    let mut seen = std::collections::HashSet::new();
    Ok(v["servers"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(from_registry)
        .filter(|c| seen.insert(c["registry"].as_str().unwrap_or("").to_string()))
        .take(30)
        .collect())
}

/// Adds a plugin found in the registry. The card is checked again here (it comes back from the page).
pub fn add_from_registry(text: &str, card: &Value, keys: &HashMap<String, String>) -> Result<(String, String), String> {
    let rid = card["registry"].as_str().ok_or("Missing plugin name.")?;
    let mut env = HashMap::new();
    for k in card["keys"].as_array().cloned().unwrap_or_default() {
        let name = k["env"].as_str().unwrap_or("");
        if !regex::Regex::new(r"^[A-Za-z_][A-Za-z0-9_]*$").unwrap().is_match(name) {
            continue;
        }
        match keys.get(name).map(|v| v.trim()).filter(|v| !v.is_empty()) {
            Some(v) => {
                env.insert(name.to_string(), v.to_string());
            }
            None if k["optional"].as_bool().unwrap_or(true) => {}
            None => return Err(format!("This plugin needs {name} filled in first.")),
        }
    }
    let (command, args) = match card["kind"].as_str() {
        Some("npm") => {
            let p = card["package"].as_str().unwrap_or("");
            let (name, ver) = p.rsplit_once('@').ok_or("Bad package.")?;
            if !ok_npm(name) || !ok_version(ver) {
                return Err("That package name isn't valid.".into());
            }
            ("npx", vec!["-y".to_string(), p.to_string()])
        }
        Some("pypi") => {
            let p = card["package"].as_str().unwrap_or("");
            let (name, ver) = p.rsplit_once('@').ok_or("Bad package.")?;
            if !ok_pypi(name) || !ok_version(ver) {
                return Err("That package name isn't valid.".into());
            }
            ("uvx", vec![p.to_string()])
        }
        Some("online") => {
            let u = card["url"].as_str().unwrap_or("");
            if !u.starts_with("https://") || url::Url::parse(u).is_err() {
                return Err("That plugin's address isn't valid.".into());
            }
            env.insert("MCP_REMOTE_CONFIG_DIR".into(), "{data}/plugin-data/sign-ins".into());
            ("npx", vec!["-y".to_string(), MCP_REMOTE.to_string(), u.to_string()])
        }
        _ => return Err("This plugin can't be added here.".into()),
    };
    // Another plugin from the registry with the same last name keeps its place: this one gets -2, -3, …
    // (put_server would replace it, and the new program would inherit its grants).
    let base = format!("reg-{}", crate::builtin::slug(rid.rsplit('/').next().unwrap_or(rid)));
    let current: Value = if text.trim().is_empty() { json!({}) } else { serde_json::from_str(text).unwrap_or(json!({})) };
    let taken = |name: &str| current["servers"].get(name).is_some() && current["plugins"][name]["registry"].as_str() != Some(rid);
    let mut server = base.clone();
    let mut n = 2;
    while taken(&server) {
        server = format!("{base}-{n}");
        n += 1;
    }
    let cfg = ServerConfig { command: command.into(), args, env, disabled: false };
    let meta = json!({
        "registry": rid, "name": card["name"].as_str().unwrap_or(rid), "about": card["about"].as_str().unwrap_or(""),
        "icon": "🧩", "source": "registry", "repository": card["repository"].as_str().unwrap_or(""),
    });
    Ok((put_server(text, &server, &cfg, meta)?, server))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_is_pinned_and_complete() {
        let mut ids = std::collections::HashSet::new();
        for e in CATALOG {
            assert!(ids.insert(e.id), "{} twice", e.id);
            match e.kind {
                Kind::Builtin => assert!(crate::builtin::tools(e.id).is_some(), "{}", e.id),
                Kind::Npm(p) | Kind::Pypi(p) => {
                    let (name, v) = p.rsplit_once('@').filter(|(n, _)| !n.is_empty()).unwrap_or_else(|| panic!("{p} not pinned"));
                    assert!(ok_version(v) && (ok_npm(name) || ok_pypi(name)), "{p}");
                }
                Kind::Remote(u) => assert!(u.starts_with("https://")),
            }
            assert!(!e.about.is_empty() && e.about.ends_with(')') || e.about.ends_with('.'), "{}", e.id);
        }
        for id in crate::builtin::IDS {
            assert!(entry(id).is_some(), "built-in {id} isn't offered");
        }
        // 0.6's one-click ids still mean the same plugins.
        for id in ["fetch", "filesystem", "memory", "time", "git", "thinking"] {
            assert!(entry(id).is_some());
        }
    }

    #[test]
    fn adding_builds_settings() {
        let none = HashMap::new();
        let t = add("", "calculator", None, &none).unwrap();
        let v: Value = serde_json::from_str(&t).unwrap();
        assert_eq!(v["servers"]["calculator"]["command"], "nh-builtin");
        assert_eq!(v["servers"]["calculator"]["args"][0], "calculator");
        assert_eq!(v["plugins"]["calculator"]["source"], "builtin");
        assert!(add(&t, "filesystem", None, &none).unwrap_err().contains("folder"));
        let t = add(&t, "filesystem", Some("/home/me/Notes"), &none).unwrap();
        let c: crate::mcp::Config = serde_json::from_str(&t).unwrap();
        assert_eq!(c.servers["filesystem"].args, ["-y", "@modelcontextprotocol/server-filesystem@2.4.3", "/home/me/Notes"]);
        assert!(add(&t, "brave", None, &none).unwrap_err().contains("API key"));
        let mut k = HashMap::new();
        k.insert("BRAVE_API_KEY".to_string(), " abc ".to_string());
        let t = add(&t, "brave", None, &k).unwrap();
        let c: crate::mcp::Config = serde_json::from_str(&t).unwrap();
        assert_eq!(c.servers["brave"].env["BRAVE_API_KEY"], "abc");
        let t = add(&t, "context7", None, &none).unwrap(); // optional key
        let t = add(&t, "notion", None, &none).unwrap();
        let c: crate::mcp::Config = serde_json::from_str(&t).unwrap();
        assert_eq!(c.servers["notion"].args, ["-y", MCP_REMOTE, "https://mcp.notion.com/mcp"]);
        assert!(c.servers["notion"].env.contains_key("MCP_REMOTE_CONFIG_DIR"));
        let t = add(&t, "arxiv", None, &none).unwrap();
        assert!(t.contains("{data}/plugin-data/arxiv"));
        // A Python plugin with a pinned helper package.
        let t = add(&t, "youtube", None, &none).unwrap();
        let c: crate::mcp::Config = serde_json::from_str(&t).unwrap();
        assert_eq!(c.servers["youtube"].command, "uvx");
        assert_eq!(c.servers["youtube"].args, ["--with", "mcp==1.30.0", "mcp-youtube-transcript@0.3.5"]);
        // GitHub: the token goes in the Authorization header, with Bearer once, and no browser sign-in
        let mut gk = HashMap::new();
        gk.insert("GITHUB_AUTH_HEADER".to_string(), "Bearer ghp_abc".to_string());
        let g = add(&t, "github", None, &gk).unwrap();
        let gc: crate::mcp::Config = serde_json::from_str(&g).unwrap();
        assert_eq!(gc.servers["github"].env["GITHUB_AUTH_HEADER"], "Bearer ghp_abc");
        assert_eq!(gc.servers["github"].args, ["-y", MCP_REMOTE, "https://api.githubcopilot.com/mcp/", "--header", "Authorization:${GITHUB_AUTH_HEADER}"]);
        assert!(!entry("github").unwrap().sign_in());
        gk.insert("GITHUB_AUTH_HEADER".to_string(), "ghp_abc".to_string());
        let g2: crate::mcp::Config = serde_json::from_str(&add(&t, "github", None, &gk).unwrap()).unwrap();
        assert_eq!(g2.servers["github"].env["GITHUB_AUTH_HEADER"], "Bearer ghp_abc");
        let t = remove_server(&t, "brave").unwrap();
        let v: Value = serde_json::from_str(&t).unwrap();
        assert!(v["servers"].get("brave").is_none() && v["plugins"].get("brave").is_none());
        // Settings edited by hand keep their other parts.
        let t = add(r#"{"servers":{"mine":{"command":"x"}},"note":"keep"}"#, "units", None, &none).unwrap();
        assert!(t.contains("\"note\": \"keep\"") && t.contains("\"mine\""));
        assert!(add("{nope", "units", None, &none).is_err());
    }

    #[test]
    fn registry_cards() {
        let npm = json!({ "server": { "name": "io.github.someone/weather-tool", "description": "Weather.", "version": "1.2.3",
            "packages": [ { "registryType": "npm", "identifier": "@someone/weather-mcp", "version": "1.2.3", "transport": { "type": "stdio" },
                "environmentVariables": [ { "name": "WEATHER_KEY", "description": "Your key", "isRequired": true, "isSecret": true } ] } ] } });
        let c = from_registry(&npm).unwrap();
        assert_eq!(c["kind"], "npm");
        assert_eq!(c["package"], "@someone/weather-mcp@1.2.3");
        assert_eq!(c["name"], "Weather tool");
        assert_eq!(c["keys"][0]["optional"], false);
        assert!(add_from_registry("", &c, &HashMap::new()).unwrap_err().contains("WEATHER_KEY"));
        let mut k = HashMap::new();
        k.insert("WEATHER_KEY".to_string(), "k".to_string());
        let (t, server) = add_from_registry("", &c, &k).unwrap();
        assert_eq!(server, "reg-weather-tool");
        let cfg: crate::mcp::Config = serde_json::from_str(&t).unwrap();
        assert_eq!(cfg.servers[&server].args, ["-y", "@someone/weather-mcp@1.2.3"]);
        // The same plugin again keeps its name; another one with the same last name gets its own.
        assert_eq!(add_from_registry(&t, &c, &k).unwrap().1, "reg-weather-tool");
        let mut other = c.clone();
        other["registry"] = json!("io.github.other/weather-tool");
        let (t2, s2) = add_from_registry(&t, &other, &k).unwrap();
        assert_eq!(s2, "reg-weather-tool-2");
        let both: crate::mcp::Config = serde_json::from_str(&t2).unwrap();
        assert!(both.servers.contains_key("reg-weather-tool") && both.servers.contains_key("reg-weather-tool-2"));
        // Docker only, fill-in addresses, required headers and bad names are left out.
        assert!(from_registry(&json!({ "server": { "name": "x/y", "version": "1", "packages": [ { "registryType": "oci", "identifier": "ghcr.io/x/y", "version": "1" } ] } })).is_none());
        assert!(from_registry(&json!({ "server": { "name": "x/y", "version": "1", "remotes": [ { "type": "streamable-http", "url": "https://{region}.x.com/mcp" } ] } })).is_none());
        assert!(from_registry(&json!({ "server": { "name": "x/y", "version": "1", "remotes": [ { "type": "streamable-http", "url": "https://x.com/mcp", "headers": [ { "name": "Authorization", "isRequired": true } ] } ] } })).is_none());
        assert!(from_registry(&json!({ "server": { "name": "x/y", "version": "1", "packages": [ { "registryType": "npm", "identifier": "--evil", "version": "1.0.0" } ] } })).is_none());
        let online = from_registry(&json!({ "server": { "name": "com.x/y", "version": "1", "remotes": [ { "type": "streamable-http", "url": "https://x.com/mcp" } ] } })).unwrap();
        assert_eq!(online["kind"], "online");
        // A card changed on the way back is checked again.
        let mut bad = c.clone();
        bad["package"] = json!("--registry=http://evil@1.0.0");
        assert!(add_from_registry("", &bad, &k).is_err());
    }

    /// The real registry (CI only, NH_NET_TEST).
    #[test]
    fn registry_search_works() {
        if std::env::var_os("NH_NET_TEST").is_none() {
            return;
        }
        let r = search_registry("weather").unwrap();
        println!("{} results: {:?}", r.len(), r.iter().map(|c| c["name"].as_str().unwrap_or("")).collect::<Vec<_>>());
        assert!(!r.is_empty());
    }

    /// Every catalog plugin that needs no key or sign-in really starts and lists its tools, with
    /// the app's own runtimes (NH_RUNTIME_TEST is the data folder). Run on all three systems in CI.
    #[test]
    fn every_plugin_starts() {
        if std::env::var_os("NH_PLUGIN_SMOKE").is_none() {
            return;
        }
        let base = std::path::PathBuf::from(std::env::var_os("NH_RUNTIME_TEST").expect("NH_RUNTIME_TEST"));
        let cfg = base.join("config");
        std::fs::create_dir_all(&cfg).unwrap();
        crate::builtin::init(base.clone(), cfg);
        crate::runtimes::init(base.clone());
        let folder = base.join("a folder");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("hello.txt"), "hi").unwrap();
        let _ = std::process::Command::new("git").arg("init").arg("-q").arg(&folder).status();
        let folder = folder.to_string_lossy().to_string();
        let mut bad = vec![];
        for e in CATALOG.iter().filter(|e| !matches!(e.kind, Kind::Remote(_)) && !e.keys.iter().any(|k| !k.optional)) {
            let t = std::time::Instant::now();
            let r = e.config(Some(&folder), &HashMap::new()).and_then(|c| crate::mcp::Server::start(&c));
            match r {
                Ok(s) if !s.tools.is_empty() => {
                    let names: Vec<&str> = s.tools.iter().filter_map(|t| t["name"].as_str()).collect();
                    println!("OK   {:<12} {:>5.1}s  {}", e.id, t.elapsed().as_secs_f32(), names.join(", "));
                }
                Ok(_) => bad.push(format!("{}: no tools", e.id)),
                Err(err) => bad.push(format!("{}: {err}", e.id)),
            }
        }
        for b in &bad {
            println!("FAIL {b}");
        }
        assert!(bad.is_empty(), "{} plugins didn't start", bad.len());
    }
}
