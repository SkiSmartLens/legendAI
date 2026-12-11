//! A small client for local MCP servers (the plugin standard Cline and Claude use).
//! Servers are listed in `mcp.json` in the app's config folder:
//!
//! { "servers": { "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:/Notes"] } } }
//!
//! Each server runs as a child process speaking JSON-RPC over stdin/stdout.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Deserialize, Serialize, Clone, Default)]
pub struct ServerConfig {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    /// Kept in the list but not started (switched off in Manage plugins).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub disabled: bool,
}

#[derive(Deserialize, Serialize, Default)]
pub struct Config {
    #[serde(default)]
    pub servers: HashMap<String, ServerConfig>,
}

pub const EXAMPLE_CONFIG: &str = r#"{
  "servers": {
  }
}
"#;

/// Plugins that need no account and no key, added with one click in Manage plugins. They run with
/// Node.js (npx) or Python's uv (uvx), which the person may or may not have; the first start
/// downloads the plugin once. `{folder}` is replaced by a folder the person picks.
pub struct Preset {
    pub id: &'static str,
    pub name: &'static str,
    pub about: &'static str,
    /// "npx" or "uvx"
    pub runner: &'static str,
    pub args: &'static [&'static str],
    pub internet: bool,
}

pub const PRESETS: &[Preset] = &[
    Preset { id: "fetch", name: "Fetch web pages", about: "Reads a web page you name and turns it into text.", runner: "uvx", args: &["mcp-server-fetch"], internet: true },
    Preset { id: "filesystem", name: "Files in another folder", about: "Reads and changes files in one more folder you choose.", runner: "npx", args: &["-y", "@modelcontextprotocol/server-filesystem", "{folder}"], internet: false },
    Preset { id: "memory", name: "Memory notes", about: "Keeps notes about people and things across chats, on this computer.", runner: "npx", args: &["-y", "@modelcontextprotocol/server-memory"], internet: false },
    Preset { id: "time", name: "Time and time zones", about: "Tells the current time and converts between time zones.", runner: "uvx", args: &["mcp-server-time"], internet: false },
    Preset { id: "git", name: "Git", about: "Reads the history and changes of a git project you choose.", runner: "uvx", args: &["mcp-server-git", "--repository", "{folder}"], internet: false },
    Preset { id: "thinking", name: "Step-by-step thinking", about: "Helps the AI plan hard problems in steps.", runner: "npx", args: &["-y", "@modelcontextprotocol/server-sequential-thinking"], internet: false },
];

/// Folders where Node.js, uv and friends usually live, added to PATH when they're missing.
fn extra_dirs() -> Vec<std::path::PathBuf> {
    let mut v: Vec<std::path::PathBuf> = vec![];
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(std::path::PathBuf::from);
    if cfg!(windows) {
        for k in ["ProgramFiles", "APPDATA", "LOCALAPPDATA"] {
            if let Some(b) = std::env::var_os(k).map(std::path::PathBuf::from) {
                v.push(b.join("nodejs"));
                v.push(b.join("npm"));
            }
        }
        if let Some(h) = &home {
            v.push(h.join(".local").join("bin"));
            v.push(h.join(".cargo").join("bin"));
        }
    } else {
        for d in ["/usr/local/bin", "/opt/homebrew/bin", "/opt/local/bin", "/usr/bin", "/bin"] {
            v.push(d.into());
        }
        if let Some(h) = &home {
            v.push(h.join(".local/bin"));
            v.push(h.join(".cargo/bin"));
            v.push(h.join(".volta/bin"));
            // nvm: the newest installed Node.
            if let Ok(rd) = std::fs::read_dir(h.join(".nvm/versions/node")) {
                let mut vs: Vec<_> = rd.flatten().map(|e| e.path()).collect();
                vs.sort();
                if let Some(last) = vs.pop() {
                    v.push(last.join("bin"));
                }
            }
        }
    }
    v
}

fn fuller_path() -> Option<std::ffi::OsString> {
    let now = std::env::var_os("PATH").unwrap_or_default();
    let mut dirs: Vec<std::path::PathBuf> = std::env::split_paths(&now).collect();
    for d in extra_dirs() {
        if d.is_dir() && !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    std::env::join_paths(dirs).ok()
}

/// Is `program` (npx, uvx) installed where New Horizon can start it?
pub fn has_program(program: &str) -> bool {
    let path = fuller_path().unwrap_or_default();
    let names: Vec<String> = if cfg!(windows) { vec![format!("{program}.cmd"), format!("{program}.exe"), program.to_string()] } else { vec![program.to_string()] };
    std::env::split_paths(&path).any(|d| names.iter().any(|n| d.join(n).is_file()))
}

/// Add a preset to the settings JSON (keeping everything else), as server `id`.
pub fn add_preset(text: &str, id: &str, folder: Option<&str>) -> Result<String, String> {
    let p = PRESETS.iter().find(|p| p.id == id).ok_or("Unknown plugin.")?;
    let mut v: serde_json::Value = if text.trim().is_empty() { json!({}) } else { serde_json::from_str(text).map_err(|e| format!("Your plugin settings aren't valid JSON: {e}"))? };
    if !v.is_object() {
        v = json!({});
    }
    if !v["servers"].is_object() {
        v["servers"] = json!({});
    }
    let mut args = vec![];
    for a in p.args {
        if *a == "{folder}" {
            let f = folder.filter(|f| !f.trim().is_empty()).ok_or("Choose a folder for this plugin first.")?;
            args.push(f.to_string());
        } else {
            args.push(a.to_string());
        }
    }
    v["servers"][p.id] = json!({ "command": p.runner, "args": args });
    serde_json::to_string_pretty(&v).map_err(|e| e.to_string())
}

/// Switch a server on or off in the settings JSON without losing it.
pub fn set_disabled(text: &str, server: &str, disabled: bool) -> Result<String, String> {
    let mut v: serde_json::Value = serde_json::from_str(text).map_err(|e| format!("Your plugin settings aren't valid JSON: {e}"))?;
    let s = v["servers"].get_mut(server).ok_or("That plugin isn't in your settings.")?;
    if disabled {
        s["disabled"] = json!(true);
    } else if let Some(o) = s.as_object_mut() {
        o.remove("disabled");
    }
    serde_json::to_string_pretty(&v).map_err(|e| e.to_string())
}

pub struct Server {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    next_id: u64,
    pub tools: Vec<Value>,
}

impl Server {
    pub fn start(cfg: &ServerConfig) -> Result<Server, String> {
        let mut cmd = if cfg!(windows) {
            // npx and similar are .cmd scripts on Windows.
            let mut c = Command::new("cmd");
            c.arg("/C").arg(&cfg.command).args(&cfg.args);
            c
        } else {
            let mut c = Command::new(&cfg.command);
            c.args(&cfg.args);
            c
        };
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        if let Some(path) = fuller_path() {
            cmd.env("PATH", path); // apps opened from the Dock or Start menu often get a short PATH
        }
        let mut child = cmd
            .envs(&cfg.env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Could not start `{}`: {e}", cfg.command))?;
        let stdin = child.stdin.take().ok_or("no stdin")?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let mut server = Server { child, stdin, lines: rx, next_id: 1, tools: vec![] };
        server.request(
            "initialize",
            json!({
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": { "name": "New Horizon", "version": "0.2.0" }
            }),
        )?;
        server.notify("notifications/initialized", json!({}))?;
        let listed = server.request("tools/list", json!({}))?;
        server.tools = listed["tools"].as_array().cloned().unwrap_or_default();
        Ok(server)
    }

    fn send(&mut self, msg: &Value) -> Result<(), String> {
        let mut line = serde_json::to_string(msg).map_err(|e| e.to_string())?;
        line.push('\n');
        self.stdin.write_all(line.as_bytes()).map_err(|e| format!("Server stopped: {e}"))?;
        self.stdin.flush().map_err(|e| e.to_string())
    }

    fn notify(&mut self, method: &str, params: Value) -> Result<(), String> {
        self.send(&json!({ "jsonrpc": "2.0", "method": method, "params": params }))
    }

    pub fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))?;
        loop {
            let line = self
                .lines
                .recv_timeout(TIMEOUT)
                .map_err(|_| format!("No answer to {method} within {} seconds", TIMEOUT.as_secs()))?;
            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
            if msg.get("id").and_then(Value::as_u64) != Some(id) {
                continue; // a notification or log line
            }
            if let Some(err) = msg.get("error") {
                return Err(err["message"].as_str().unwrap_or("Server error").to_string());
            }
            return Ok(msg["result"].clone());
        }
    }

    pub fn call_tool(&mut self, name: &str, args: Value) -> Result<String, String> {
        let result = self.request("tools/call", json!({ "name": name, "arguments": args }))?;
        let mut text = String::new();
        for part in result["content"].as_array().cloned().unwrap_or_default() {
            if let Some(t) = part["text"].as_str() {
                text.push_str(t);
                text.push('\n');
            } else {
                text.push_str(&format!("[{} content]\n", part["type"].as_str().unwrap_or("other")));
            }
        }
        if result["isError"].as_bool() == Some(true) {
            return Err(text);
        }
        Ok(text)
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_add_and_switch_off() {
        let t = add_preset("", "memory", None).unwrap();
        let cfg: Config = serde_json::from_str(&t).unwrap();
        assert_eq!(cfg.servers["memory"].command, "npx");
        assert!(add_preset(&t, "filesystem", None).is_err()); // needs a folder
        let t = add_preset(&t, "filesystem", Some("/home/me/Notes")).unwrap();
        let cfg: Config = serde_json::from_str(&t).unwrap();
        assert_eq!(cfg.servers.len(), 2);
        assert_eq!(cfg.servers["filesystem"].args.last().unwrap(), "/home/me/Notes");
        let t = set_disabled(&t, "memory", true).unwrap();
        let cfg: Config = serde_json::from_str(&t).unwrap();
        assert!(cfg.servers["memory"].disabled && !cfg.servers["filesystem"].disabled);
        let t = set_disabled(&t, "memory", false).unwrap();
        assert!(!t.contains("disabled"));
        assert!(add_preset("{not json", "memory", None).is_err());
        assert!(add_preset("", "nope", None).is_err());
    }

    /// Runs only when LEGEND_MCP_TEST is set (needs Node.js and network for npx).
    #[test]
    fn filesystem_server_round_trip() {
        let Ok(dir) = std::env::var("LEGEND_MCP_TEST") else { return };
        let cfg = ServerConfig {
            command: "npx".into(),
            args: vec!["-y".into(), "@modelcontextprotocol/server-filesystem".into(), dir.clone()],
            env: HashMap::new(),
            disabled: false,
        };
        let mut s = Server::start(&cfg).expect("server starts");
        let names: Vec<String> = s.tools.iter().filter_map(|t| t["name"].as_str().map(String::from)).collect();
        println!("tools: {names:?}");
        assert!(names.iter().any(|n| n == "read_text_file" || n == "read_file"));
        let tool = if names.iter().any(|n| n == "read_text_file") { "read_text_file" } else { "read_file" };
        let text = s.call_tool(tool, json!({ "path": format!("{dir}/notes.txt") })).expect("call works");
        println!("{text}");
        assert!(text.contains("Friday"));
    }
}
