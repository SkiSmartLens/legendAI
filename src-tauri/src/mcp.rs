//! A small client for local MCP servers (the plugin standard Cline and Claude use).
//! Servers are listed in `mcp.json` in the app's config folder:
//!
//! { "servers": { "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:/Notes"] } } }
//!
//! Each server runs as a child process speaking JSON-RPC over stdin/stdout, except built-in plugins
//! (`"command": "nh-builtin"`, builtin.rs), whose tools run inside the app. 0.7.0: `npx`, `node` and
//! `uvx` run on the app's own Node.js and uv (runtimes.rs), fetched the first time one is needed, and
//! `{data}` in arguments and settings stands for the app's data folder.
//!
//! Servers start only when needed: when a plugin is switched on in the Tools menu, when Workspace
//! mode first uses its tools, or when one of its tools is called. One switched off (Tools menu or
//! Manage plugins), removed or changed in the settings is stopped.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const TIMEOUT: Duration = Duration::from_secs(60);
/// The first start can download the plugin, and Python for uvx ones.
const FIRST_START: Duration = Duration::from_secs(300);

#[derive(Deserialize, Serialize, Clone, Default, PartialEq, Debug)]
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

#[derive(Deserialize, Serialize, Clone, Default)]
pub struct Config {
    #[serde(default)]
    pub servers: HashMap<String, ServerConfig>,
}

pub const EXAMPLE_CONFIG: &str = r#"{
  "servers": {
  }
}
"#;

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

/// Is `program` installed where New Horizon can start it? (Tests: is python3 or node there.)
#[cfg(test)]
pub fn has_program(program: &str) -> bool {
    let path = fuller_path().unwrap_or_default();
    let names: Vec<String> = if cfg!(windows) { vec![format!("{program}.cmd"), format!("{program}.exe"), program.to_string()] } else { vec![program.to_string()] };
    std::env::split_paths(&path).any(|d| names.iter().any(|n| d.join(n).is_file()))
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

/// A running plugin. The list of plugins (`Servers`) is locked only to find one; a tool call locks
/// just that plugin's connection, so a slow plugin doesn't hold up the others (n-fixes).
pub struct Server {
    /// The settings it was started with (a change in mcp.json restarts it).
    cfg: ServerConfig,
    /// None for a built-in plugin (its tools run in the app).
    conn: Option<Arc<Mutex<Conn>>>,
    builtin: Option<String>,
    pub tools: Vec<Value>,
}

/// The child process and its pipes. Stopped when the last handle goes (a plugin removed from the
/// list while one of its tools runs stops once that call is over).
struct Conn {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    next_id: u64,
    /// The plugin's last lines on stderr, to say why it didn't start.
    errors: Arc<Mutex<std::collections::VecDeque<String>>>,
}

impl Server {
    pub fn start(cfg: &ServerConfig) -> Result<Server, String> {
        Self::start_named(None, cfg)
    }

    /// `name`: the server's name in the settings, so it is given only its own keys.
    pub fn start_named(name: Option<&str>, cfg: &ServerConfig) -> Result<Server, String> {
        if cfg.command == crate::builtin::COMMAND {
            let id = cfg.args.first().cloned().unwrap_or_default();
            let tools = crate::builtin::tools(&id).ok_or_else(|| format!("There's no built-in plugin called `{id}`."))?;
            return Ok(Server { cfg: cfg.clone(), conn: None, builtin: Some(id), tools });
        }
        let base = crate::runtimes::base();
        let expand = |t: &str| match base {
            Some(b) => t.replace("{data}", &b.to_string_lossy()),
            None => t.to_string(),
        };
        let mut args: Vec<String> = cfg.args.iter().map(|a| expand(a)).collect();
        let mut env: HashMap<String, String> = cfg.env.iter().map(|(k, v)| (k.clone(), expand(v))).collect();
        // Keys are in the password store; the settings only name them (secrets.rs, 0.7.1).
        let named = env.clone();
        crate::secrets::resolve_env(&mut env, name)?;
        // The keys just taken from the password store (kept out of any error message below).
        let secret_values: Vec<String> = env.iter().filter(|(k, v)| named.get(*k) != Some(*v)).map(|(_, v)| v.clone()).collect();
        // npx, node and uvx: the app's own copies, fetched the first time (runtimes.rs).
        let managed = match (base, crate::runtimes::needed_by(&cfg.command)) {
            (Some(b), Some(kind)) if crate::runtimes::build(kind).is_some() => {
                crate::runtimes::ensure(b, kind)?;
                let mut how = crate::runtimes::launch(b, kind, &cfg.command);
                let is_npx = std::path::Path::new(&cfg.command).file_stem().is_some_and(|s| s.eq_ignore_ascii_case("npx"));
                if let Some((spec, rest)) = is_npx.then(|| crate::runtimes::npx_package(&args)).flatten() {
                    // The package's own script, run with Node.js (npx would start it through `cmd` on Windows).
                    let script = crate::runtimes::npm_plugin(b, &spec)?;
                    how = crate::runtimes::launch(b, kind, "node");
                    how.1 = vec![script.to_string_lossy().into_owned()];
                    args = rest;
                }
                Some((b, how))
            }
            _ => None,
        };
        let mut cmd = match &managed {
            Some((_, (program, pre))) => {
                // Started directly, also on Windows (no `cmd /C`, so folder names with spaces are fine).
                let mut c = Command::new(program);
                c.args(pre).args(&args);
                c
            }
            None if cfg!(windows) => {
                // npx and similar are .cmd scripts on Windows.
                let mut c = Command::new("cmd");
                c.arg("/C").arg(cmd_safe(&cfg.command));
                for a in &args {
                    c.arg(cmd_safe(a));
                }
                c
            }
            None => {
                let mut c = Command::new(&cfg.command);
                c.args(&args);
                c
            }
        };
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        match &managed {
            Some((b, _)) => {
                for (k, v) in crate::runtimes::env_for(b) {
                    cmd.env(k, v);
                }
            }
            None => {
                if let Some(path) = fuller_path() {
                    cmd.env("PATH", path); // apps opened from the Dock or Start menu often get a short PATH
                }
            }
        }
        if let Some(b) = base {
            let _ = std::fs::create_dir_all(b.join("plugin-data"));
            cmd.current_dir(b.join("plugin-data")); // never the app's own folder
        }
        let mut child = cmd
            .envs(&env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Could not start `{}`: {e}", cfg.command))?;
        let stdin = child.stdin.take().ok_or("no stdin")?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let stderr = child.stderr.take().ok_or("no stderr")?;
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let errors: Arc<Mutex<std::collections::VecDeque<String>>> = Default::default();
        let e2 = errors.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                let mut q = e2.lock().unwrap_or_else(|e| e.into_inner());
                if q.len() >= 12 {
                    q.pop_front();
                }
                q.push_back(line.chars().take(400).collect());
            }
        });
        let mut conn = Conn { child, stdin, lines: rx, next_id: 1, errors };
        let started = (|| {
            // The first start may download the plugin (and Python, for uvx), so allow a few minutes.
            conn.request_within(
                "initialize",
                json!({
                    "protocolVersion": "2025-06-18",
                    "capabilities": {},
                    "clientInfo": { "name": "New Horizon", "version": "0.7.0" }
                }),
                FIRST_START,
            )?;
            conn.notify("notifications/initialized", json!({}))?;
            conn.request("tools/list", json!({}))
        })();
        let listed = match started {
            Ok(v) => v,
            Err(e) => {
                std::thread::sleep(Duration::from_millis(300)); // let its last words arrive
                let tail: Vec<String> = conn.errors.lock().unwrap_or_else(|e| e.into_inner()).iter().filter(|l| !l.trim().is_empty()).cloned().collect();
                let mut tail = tail.iter().rev().take(4).rev().cloned().collect::<Vec<_>>().join(" / ");
                // A plugin may print the key it was given ("bad token ghp_…"): never shown.
                for v in secret_values.iter().filter(|v| v.len() >= 6) {
                    tail = tail.replace(v.as_str(), "[key]");
                }
                return Err(if tail.is_empty() { e } else { format!("{e} The plugin said: {tail}") });
            }
        };
        let tools = listed["tools"].as_array().cloned().unwrap_or_default();
        Ok(Server { cfg: cfg.clone(), conn: Some(Arc::new(Mutex::new(conn))), builtin: None, tools })
    }

    /// Calls one of its tools (waits only for an earlier call to this same plugin). The app calls
    /// through `mcp_call`, which doesn't hold the plugin list while a tool runs; tests call this.
    #[cfg(test)]
    pub fn call_tool(&self, name: &str, args: Value) -> Result<String, String> {
        match (&self.conn, &self.builtin) {
            (Some(c), _) => call_tool(c, name, args),
            (None, Some(id)) => crate::builtin::call(id, name, &args),
            _ => Err("The plugin isn't running.".into()),
        }
    }
}

fn call_tool(conn: &Mutex<Conn>, name: &str, args: Value) -> Result<String, String> {
    let result = conn.lock().unwrap_or_else(|e| e.into_inner()).request("tools/call", json!({ "name": name, "arguments": args }))?;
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

impl Conn {
    fn send(&mut self, msg: &Value) -> Result<(), String> {
        let mut line = serde_json::to_string(msg).map_err(|e| e.to_string())?;
        line.push('\n');
        self.stdin.write_all(line.as_bytes()).map_err(|e| format!("The plugin stopped: {e}"))?;
        self.stdin.flush().map_err(|e| e.to_string())
    }

    fn notify(&mut self, method: &str, params: Value) -> Result<(), String> {
        self.send(&json!({ "jsonrpc": "2.0", "method": method, "params": params }))
    }

    fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.request_within(method, params, TIMEOUT)
    }

    fn request_within(&mut self, method: &str, params: Value, wait: Duration) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))?;
        loop {
            let line = self
                .lines
                .recv_timeout(wait)
                .map_err(|e| match e {
                    mpsc::RecvTimeoutError::Disconnected => "The plugin stopped.".to_string(),
                    mpsc::RecvTimeoutError::Timeout => format!("The plugin didn't answer within {} seconds ({method}).", wait.as_secs()),
                })?;
            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
            if msg.get("id").and_then(Value::as_u64) != Some(id) {
                continue; // a notification or log line
            }
            if let Some(err) = msg.get("error") {
                return Err(err["message"].as_str().unwrap_or("The plugin reported an error.").to_string());
            }
            return Ok(msg["result"].clone());
        }
    }
}

/// An argument passed through `cmd /C`: cmd's own operators (& | < > ^) are escaped with ^ so a folder
/// name like "A&B" stays one argument and never runs as a second command. Quotes are kept as they are.
fn cmd_safe(a: &str) -> String {
    // An argument with a space or tab is put in double quotes when the command line is made, and inside
    // quotes cmd takes & and | as they are (a ^ there would stay in the name).
    if a.is_empty() || a.contains(' ') || a.contains('\t') {
        return a.to_string();
    }
    let mut out = String::with_capacity(a.len());
    for ch in a.chars() {
        if matches!(ch, '&' | '|' | '<' | '>' | '^') {
            out.push('^');
        }
        out.push(ch);
    }
    out
}

impl Drop for Conn {
    fn drop(&mut self) {
        // Closing its input first lets a plugin (and, through cmd or a launcher, the program it started)
        // end on its own; a short wait, then it is ended.
        drop(self.child.stdin.take());
        for _ in 0..10 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(30));
        }
        let _ = self.child.kill();
        let _ = self.child.wait(); // no zombie process left behind
    }
}

// ---------------- starting only what's needed ----------------

pub type Servers = std::sync::Arc<std::sync::Mutex<HashMap<String, Server>>>;

/// The servers switched on in the settings, by name.
pub fn enabled(cfg: &Config) -> Vec<(String, ServerConfig)> {
    let mut v: Vec<(String, ServerConfig)> = cfg.servers.iter().filter(|(_, s)| !s.disabled).map(|(n, s)| (n.clone(), s.clone())).collect();
    v.sort_by(|a, b| a.0.cmp(&b.0));
    v
}

/// Stops running servers that were removed, switched off or changed in the settings.
pub fn prune(map: &mut HashMap<String, Server>, cfg: &Config) {
    map.retain(|name, s| cfg.servers.get(name).is_some_and(|c| !c.disabled && *c == s.cfg));
}

/// Starts the switched-on servers named in `only` (every one when None) that aren't running yet,
/// side by side, without holding the lock while they start. Returns the ones that failed.
pub fn ensure(servers: &Servers, cfg: &Config, only: Option<&[String]>) -> HashMap<String, String> {
    let wanted: Vec<(String, ServerConfig)> = {
        let mut map = servers.lock().unwrap_or_else(|e| e.into_inner());
        prune(&mut map, cfg);
        enabled(cfg)
            .into_iter()
            .filter(|(n, _)| !map.contains_key(n) && only.is_none_or(|o| o.iter().any(|x| x == n)))
            .collect()
    };
    let started: Vec<(String, Result<Server, String>)> = std::thread::scope(|scope| {
        let jobs: Vec<_> = wanted.iter().map(|(n, c)| (n.clone(), scope.spawn(move || Server::start_named(Some(n.as_str()), c)))).collect();
        jobs.into_iter().map(|(n, j)| (n, j.join().unwrap_or_else(|_| Err("The plugin crashed while starting.".into())))).collect()
    });
    let mut errors = HashMap::new();
    let mut map = servers.lock().unwrap_or_else(|e| e.into_inner());
    for (name, r) in started {
        match r {
            Ok(s) => {
                map.entry(name).or_insert(s); // started twice at once: keep the first
            }
            Err(e) => {
                errors.insert(name, e);
            }
        }
    }
    errors
}

/// Every switched-on server: running (with its tools), failed (with why), or not started yet.
pub fn report(servers: &Servers, cfg: &Config, errors: &HashMap<String, String>) -> Value {
    let map = servers.lock().unwrap_or_else(|e| e.into_inner());
    let list: Vec<Value> = enabled(cfg)
        .into_iter()
        .map(|(name, _)| match (map.get(&name), errors.get(&name)) {
            (Some(s), _) => json!({ "server": name, "running": true, "tools": s.tools.clone() }),
            (None, Some(e)) => json!({ "server": name, "running": false, "error": e }),
            (None, None) => json!({ "server": name, "running": false }),
        })
        .collect();
    json!(list)
}

fn read_config(app: &tauri::AppHandle) -> Result<Config, String> {
    let path = crate::config_file(app, "mcp.json")?;
    Ok(crate::store::read_file(&path).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default())
}

/// Starts the named servers (all switched-on ones when `servers` is missing) that aren't running,
/// stops ones switched off or changed in the settings, and lists them all.
#[tauri::command]
pub async fn mcp_start(app: tauri::AppHandle, state: tauri::State<'_, crate::AppState>, servers: Option<Vec<String>>) -> Result<Value, String> {
    let cfg = read_config(&app)?;
    let map = state.mcp.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let errors = ensure(&map, &cfg, servers.as_deref());
        // Starting can take minutes (a first download): what was removed or switched off meanwhile stops.
        let cfg = read_config(&app).unwrap_or(cfg);
        prune(&mut map.lock().unwrap_or_else(|e| e.into_inner()), &cfg);
        report(&map, &cfg, &errors)
    })
    .await
    .map_err(|e| e.to_string())
}

/// Stops the named servers (switched off in the Tools menu). They start again when needed.
#[tauri::command]
pub async fn mcp_stop(app: tauri::AppHandle, state: tauri::State<'_, crate::AppState>, servers: Vec<String>) -> Result<Value, String> {
    let cfg = read_config(&app)?;
    let map = state.mcp.clone();
    tauri::async_runtime::spawn_blocking(move || {
        {
            let mut m = map.lock().unwrap_or_else(|e| e.into_inner());
            for s in &servers {
                m.remove(s);
            }
            prune(&mut m, &cfg);
        }
        report(&map, &cfg, &HashMap::new())
    })
    .await
    .map_err(|e| e.to_string())
}

/// The switched-on servers and which are running, without starting any.
#[tauri::command]
pub async fn mcp_status(app: tauri::AppHandle, state: tauri::State<'_, crate::AppState>) -> Result<Value, String> {
    let cfg = read_config(&app)?;
    let map = state.mcp.clone();
    tauri::async_runtime::spawn_blocking(move || {
        prune(&mut map.lock().unwrap_or_else(|e| e.into_inner()), &cfg);
        report(&map, &cfg, &HashMap::new())
    })
    .await
    .map_err(|e| e.to_string())
}

/// Calls a plugin's tool, starting the plugin first if it isn't running (first use). Runs only what
/// the person allowed (permissions.rs): `grant` is what `mcp_grant` gave when they pressed Allow.
#[tauri::command]
pub async fn mcp_call(app: tauri::AppHandle, state: tauri::State<'_, crate::AppState>, server: String, tool: String, args: Value, grant: Option<String>) -> Result<String, String> {
    let cfg = read_config(&app)?;
    crate::permissions::check(&cfg, &server, &tool, &args, grant.as_deref())?;
    let map = state.mcp.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let only = [server.clone()];
        if let Some(e) = ensure(&map, &cfg, Some(&only[..])).remove(&server) {
            return Err(format!("Plugin `{server}` couldn't start: {e}"));
        }
        // Removed, switched off or changed while it started: stopped, and its tool isn't called.
        let now = read_config(&app)?;
        prune(&mut map.lock().unwrap_or_else(|e| e.into_inner()), &now);
        if now.servers.get(&server) != cfg.servers.get(&server) {
            return Err(format!("Plugin `{server}` was changed or switched off just now. Try again."));
        }
        call(&map, &now, &server, &tool, args)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Starts `server` if needed and calls its tool. The list is locked only to find the plugin, not
/// for the call, so other plugins (and starting, stopping, listing) don't wait for a slow tool.
pub fn call(map: &Servers, cfg: &Config, server: &str, tool: &str, args: Value) -> Result<String, String> {
    let only = [server.to_string()];
    if let Some(e) = ensure(map, cfg, Some(&only[..])).remove(server) {
        return Err(format!("Plugin `{server}` couldn't start: {e}"));
    }
    let (conn, builtin) = {
        let m = map.lock().unwrap_or_else(|e| e.into_inner());
        let s = m.get(server).ok_or_else(|| format!("Plugin `{server}` is switched off in Manage plugins."))?;
        (s.conn.clone(), s.builtin.clone())
    };
    match (conn, builtin) {
        (Some(c), _) => call_tool(&c, tool, args),
        (None, Some(id)) => crate::builtin::call(&id, tool, &args),
        _ => Err("The plugin isn't running.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cmd_operators_stay_inside_one_argument() {
        assert_eq!(cmd_safe(r"C:\Users\A&B\Notes"), r"C:\Users\A^&B\Notes");
        assert_eq!(cmd_safe("a|b<c>d^e"), "a^|b^<c^>d^^e");
        assert_eq!(cmd_safe("with space & more"), "with space & more"); // quoted on the command line
    }

    #[test]
    fn plugins_switch_off_and_on() {
        let none = HashMap::new();
        let t = crate::catalog::add("", "memory", None, &none).unwrap();
        let t = crate::catalog::add(&t, "filesystem", Some("/home/me/Notes"), &none).unwrap();
        let t = set_disabled(&t, "memory", true).unwrap();
        let cfg: Config = serde_json::from_str(&t).unwrap();
        assert!(cfg.servers["memory"].disabled && !cfg.servers["filesystem"].disabled);
        let t = set_disabled(&t, "memory", false).unwrap();
        assert!(!t.contains("disabled"));
        assert!(set_disabled(&t, "nope", true).is_err());
    }

    #[test]
    fn builtin_plugins_run_in_the_app() {
        let cfg = ServerConfig { command: "nh-builtin".into(), args: vec!["calculator".into()], ..Default::default() };
        let s = Server::start(&cfg).unwrap();
        assert_eq!(s.tools[0]["name"], "calculate");
        assert_eq!(s.call_tool("calculate", json!({ "expression": "6*7" })).unwrap(), "42");
        let mut c = Config::default();
        c.servers.insert("calculator".into(), cfg);
        let servers: Servers = Default::default();
        assert_eq!(call(&servers, &c, "calculator", "calculate", json!({ "expression": "2^10" })).unwrap(), "1024");
        assert!(Server::start(&ServerConfig { command: "nh-builtin".into(), args: vec!["nope".into()], ..Default::default() }).is_err());
    }

    /// A tiny MCP server in Python (one tool, `echo`), so starting and stopping can be tested
    /// without Node.js or the internet. Skipped where python3 isn't installed.
    fn fake_server(extra: &str) -> Option<ServerConfig> {
        if cfg!(windows) {
            return None;
        }
        if !has_program("python3") {
            assert!(std::env::var_os("CI").is_none(), "python3 should be on the CI machine, so this test runs there");
            return None;
        }
        let script = r#"
import sys, json, time
for line in sys.stdin:
    m = json.loads(line)
    if "id" not in m: continue
    meth = m.get("method")
    if meth == "initialize": r = {"protocolVersion": "2025-06-18", "capabilities": {}, "serverInfo": {"name": "fake", "version": "1"}}
    elif meth == "tools/list": r = {"tools": [{"name": "echo", "description": "Echo", "inputSchema": {"type": "object"}}]}
    elif meth == "tools/call":
        time.sleep(m["params"]["arguments"].get("sleep", 0))
        r = {"content": [{"type": "text", "text": "echo " + json.dumps(m["params"]["arguments"])}]}
    else: r = {}
    print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}), flush=True)
"#;
        Some(ServerConfig { command: "python3".into(), args: vec!["-c".into(), script.into(), extra.into()], env: HashMap::new(), disabled: false })
    }

    #[test]
    fn plugins_start_only_when_needed() {
        let Some(fake) = fake_server("a") else { return };
        let mut cfg = Config::default();
        cfg.servers.insert("alpha".into(), fake.clone());
        cfg.servers.insert("beta".into(), fake_server("b").unwrap());
        cfg.servers.insert("off".into(), ServerConfig { disabled: true, ..fake.clone() });
        cfg.servers.insert("broken".into(), ServerConfig { command: "nh-no-such-program-xyz".into(), ..Default::default() });
        let servers: Servers = Default::default();
        // Nothing runs until asked; the list shows the switched-on ones, not started.
        let r = report(&servers, &cfg, &HashMap::new());
        let names: Vec<&str> = r.as_array().unwrap().iter().map(|x| x["server"].as_str().unwrap()).collect();
        assert_eq!(names, ["alpha", "beta", "broken"]);
        assert!(r.as_array().unwrap().iter().all(|x| x["running"] == false));
        // Switching one on starts only that one.
        let errors = ensure(&servers, &cfg, Some(&["alpha".to_string()]));
        assert!(errors.is_empty(), "{errors:?}");
        assert_eq!(servers.lock().unwrap().keys().collect::<Vec<_>>(), ["alpha"]);
        let r = report(&servers, &cfg, &errors);
        assert_eq!(r[0]["running"], true);
        assert_eq!(r[0]["tools"][0]["name"], "echo");
        assert_eq!(r[1]["running"], false);
        // Asking again doesn't restart it; a tool call works.
        let pid = servers.lock().unwrap()["alpha"].conn.as_ref().unwrap().lock().unwrap().child.id();
        ensure(&servers, &cfg, Some(&["alpha".to_string()]));
        assert_eq!(servers.lock().unwrap()["alpha"].conn.as_ref().unwrap().lock().unwrap().child.id(), pid);
        let out = servers.lock().unwrap().get_mut("alpha").unwrap().call_tool("echo", json!({ "x": 1 })).unwrap();
        assert!(out.contains("echo {\"x\": 1}"), "{out}");
        // Workspace mode: everything switched on; the broken one says why, the switched-off one never starts.
        let errors = ensure(&servers, &cfg, None);
        assert!(errors["broken"].contains("nh-no-such-program-xyz") || !errors["broken"].is_empty());
        assert!(servers.lock().unwrap().contains_key("beta") && !servers.lock().unwrap().contains_key("off"));
        assert!(report(&servers, &cfg, &errors)[2]["error"].is_string());
        // Switched off in Manage plugins, or changed in the settings: stopped.
        cfg.servers.get_mut("beta").unwrap().disabled = true;
        cfg.servers.get_mut("alpha").unwrap().args.push("changed".into());
        prune(&mut servers.lock().unwrap(), &cfg);
        assert!(servers.lock().unwrap().is_empty());
    }

    /// A slow tool in one plugin doesn't hold up another plugin's tools, or listing and stopping
    /// plugins: the list is locked only to find the plugin (n-fixes).
    #[test]
    fn a_slow_plugin_does_not_block_the_others() {
        let Some(fake) = fake_server("a") else { return };
        let mut cfg = Config::default();
        cfg.servers.insert("slow".into(), fake);
        cfg.servers.insert("quick".into(), fake_server("b").unwrap());
        let servers: Servers = Default::default();
        assert!(ensure(&servers, &cfg, None).is_empty());
        let (s2, c2) = (servers.clone(), cfg.clone());
        let slow = std::thread::spawn(move || call(&s2, &c2, "slow", "echo", json!({ "sleep": 3 })));
        std::thread::sleep(Duration::from_millis(400)); // the slow call is under way
        let t0 = std::time::Instant::now();
        let out = call(&servers, &cfg, "quick", "echo", json!({ "x": 2 })).unwrap();
        assert!(out.contains("echo {\"x\": 2}"), "{out}");
        let _ = report(&servers, &cfg, &HashMap::new());
        let took = t0.elapsed();
        assert!(took < Duration::from_millis(1500), "the quick plugin waited for the slow one: {took:?}");
        assert!(!slow.is_finished(), "the slow call is still running");
        // Stopped while its tool runs: the call still gets its answer, then the plugin stops.
        assert!(servers.lock().unwrap()["slow"].conn.as_ref().unwrap().try_lock().is_err(), "the slow plugin's connection is busy with its call");
        servers.lock().unwrap().remove("slow");
        assert!(slow.join().unwrap().unwrap().contains("sleep"));
        assert!(call(&servers, &cfg, "slow", "echo", json!({})).is_ok(), "it starts again when needed");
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
        let s = Server::start(&cfg).expect("server starts");
        let names: Vec<String> = s.tools.iter().filter_map(|t| t["name"].as_str().map(String::from)).collect();
        println!("tools: {names:?}");
        assert!(names.iter().any(|n| n == "read_text_file" || n == "read_file"));
        let tool = if names.iter().any(|n| n == "read_text_file") { "read_text_file" } else { "read_file" };
        let text = s.call_tool(tool, json!({ "path": format!("{dir}/notes.txt") })).expect("call works");
        println!("{text}");
        assert!(text.contains("Friday"));
    }
}
