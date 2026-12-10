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

    /// Runs only when LEGEND_MCP_TEST is set (needs Node.js and network for npx).
    #[test]
    fn filesystem_server_round_trip() {
        let Ok(dir) = std::env::var("LEGEND_MCP_TEST") else { return };
        let cfg = ServerConfig {
            command: "npx".into(),
            args: vec!["-y".into(), "@modelcontextprotocol/server-filesystem".into(), dir.clone()],
            env: HashMap::new(),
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
