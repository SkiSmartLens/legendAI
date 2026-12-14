//! Plugin permissions, checked in the app itself (0.7.1). Before, the "Allow?" card in the page was
//! the only gate: `mcp_call` ran whatever plugin tool the page asked for, so a page bug, or later a
//! workflow running steps without a chat on screen, would have skipped the person's answer.
//!
//! Now `mcp_call` runs a tool only when one of these holds:
//! - It is a built-in plugin's look-up tool (`SAFE`: calculator, weather, reading notes...), the same
//!   list the page uses to skip the card (plugins.js PL_SAFE).
//! - The person pressed "Always allow this session" for that plugin's tool (until the app quits).
//! - The person pressed Allow for this exact call: the page asks `mcp_grant` when Allow is pressed and
//!   passes the grant it got back with the call. A grant is for one plugin, one tool and these exact
//!   arguments, is used once, and lapses after 10 minutes.
//! A plugin switched off in Manage plugins doesn't start at all (mcp.rs).

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::Value;

/// Built-in plugins' tools that only look something up (no files changed, nothing sent in the
/// person's name), keyed by the built-in plugin's id. Keep in step with plugins.js PL_SAFE.
pub const SAFE: &[(&str, &[&str])] = &[
    ("calculator", &["calculate"]),
    ("units", &["convert_units"]),
    ("clock", &["current_time", "convert_time"]),
    ("weather", &["weather"]),
    ("wikipedia", &["search_wikipedia", "read_wikipedia"]),
    ("dictionary", &["define_word"]),
    ("currency", &["convert_currency"]),
    ("notes", &["list_notes", "read_note"]),
    ("maker", &["list_made_plugins"]),
];
const LIFETIME: Duration = Duration::from_secs(600);

struct Once {
    server: String,
    tool: String,
    args: String,
    made: Instant,
}

#[derive(Default)]
struct Grants {
    once: HashMap<String, Once>,
    session: HashSet<(String, String)>,
}
static GRANTS: Mutex<Option<Grants>> = Mutex::new(None);

fn grants<T>(f: impl FnOnce(&mut Grants) -> T) -> T {
    let mut g = GRANTS.lock().unwrap_or_else(|e| e.into_inner());
    f(g.get_or_insert_with(Grants::default))
}

/// The arguments as JSON with every object's keys sorted, so the same call always reads the same.
fn canonical(v: &Value) -> String {
    fn sort(v: &Value) -> Value {
        match v {
            Value::Object(m) => {
                let mut keys: Vec<&String> = m.keys().collect();
                keys.sort();
                let mut out = serde_json::Map::new();
                for k in keys {
                    out.insert(k.clone(), sort(&m[k]));
                }
                Value::Object(out)
            }
            Value::Array(a) => Value::Array(a.iter().map(sort).collect()),
            other => other.clone(),
        }
    }
    let mut s = String::new();
    // serde_json keeps insertion order with some features on; write objects key by key ourselves.
    fn write(v: &Value, s: &mut String) {
        match v {
            Value::Object(m) => {
                s.push('{');
                for (i, (k, v)) in m.iter().enumerate() {
                    if i > 0 {
                        s.push(',');
                    }
                    s.push_str(&Value::String(k.clone()).to_string());
                    s.push(':');
                    write(v, s);
                }
                s.push('}');
            }
            Value::Array(a) => {
                s.push('[');
                for (i, v) in a.iter().enumerate() {
                    if i > 0 {
                        s.push(',');
                    }
                    write(v, s);
                }
                s.push(']');
            }
            other => s.push_str(&other.to_string()),
        }
    }
    write(&sort(v), &mut s);
    s
}

/// A built-in plugin's look-up tool, added under its own id (the page's rule: plugins.js nhPluginSafe).
pub fn is_safe(cfg: &crate::mcp::Config, server: &str, tool: &str) -> bool {
    let Some(s) = cfg.servers.get(server) else { return false };
    s.command == crate::builtin::COMMAND
        && s.args.first().map(String::as_str) == Some(server)
        && SAFE.iter().any(|(id, tools)| *id == server && tools.contains(&tool))
}

/// The person pressed Allow (`always`: Always allow this session) for this call. Answers the grant
/// the page passes with the call.
pub fn grant(server: &str, tool: &str, args: &Value, always: bool) -> String {
    let token = format!("nhg-{}", &crate::enginekey::new_key()[4..]);
    grants(|g| {
        let now = Instant::now();
        g.once.retain(|_, o| now.duration_since(o.made) < LIFETIME);
        if always {
            g.session.insert((server.to_string(), tool.to_string()));
        }
        g.once.insert(token.clone(), Once { server: server.into(), tool: tool.into(), args: canonical(args), made: now });
    });
    token
}

/// May this call run? Uses up a one-time grant.
pub fn check(cfg: &crate::mcp::Config, server: &str, tool: &str, args: &Value, grant: Option<&str>) -> Result<(), String> {
    if is_safe(cfg, server, tool) {
        return Ok(());
    }
    let ok = grants(|g| {
        if g.session.contains(&(server.to_string(), tool.to_string())) {
            return true;
        }
        let Some(o) = grant.and_then(|t| g.once.remove(t)) else { return false };
        o.server == server && o.tool == tool && o.args == canonical(args) && o.made.elapsed() < LIFETIME
    });
    if ok {
        Ok(())
    } else {
        Err(format!("New Horizon didn't run {tool} from the plugin `{server}`: it needs your Allow first."))
    }
}

/// A plugin removed or switched off loses what was allowed for it this session.
pub fn forget(server: &str) {
    grants(|g| {
        g.session.retain(|(s, _)| s != server);
        g.once.retain(|_, o| o.server != server);
    });
}

/// The page asks for a grant when the person presses Allow or Always allow this session.
#[tauri::command]
pub fn mcp_grant(server: String, tool: String, args: Value, always: bool) -> String {
    grant(&server, &tool, &args, always)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cfg() -> crate::mcp::Config {
        serde_json::from_value(json!({ "servers": {
            "calculator": { "command": "nh-builtin", "args": ["calculator"] },
            "notes": { "command": "nh-builtin", "args": ["notes"] },
            "fake-calculator": { "command": "node", "args": ["calculator"] },
            "renamed": { "command": "nh-builtin", "args": ["calculator"] },
            "files": { "command": "npx", "args": ["-y", "some-files-plugin"] }
        }}))
        .unwrap()
    }

    #[test]
    fn look_up_tools_of_built_in_plugins_need_no_grant() {
        let c = cfg();
        assert!(check(&c, "calculator", "calculate", &json!({ "expression": "2+2" }), None).is_ok());
        assert!(check(&c, "notes", "read_note", &json!({}), None).is_ok());
        assert!(check(&c, "notes", "write_note", &json!({}), None).is_err(), "writing isn't a look-up");
        assert!(check(&c, "fake-calculator", "calculate", &json!({}), None).is_err(), "only the real built-in");
        assert!(check(&c, "renamed", "calculate", &json!({}), None).is_err(), "only under its own name, as the page checks");
        assert!(check(&c, "files", "delete_file", &json!({ "path": "/" }), None).is_err());
    }

    #[test]
    fn a_grant_is_for_one_exact_call_once() {
        let c = cfg();
        let args = json!({ "path": "/home/me/a.txt", "opts": { "b": 1, "a": [1, { "y": 2, "x": 1 }] } });
        let t = grant("files", "delete_file", &args, false);
        // Other arguments, tool or plugin: refused (and the grant stays unused only for the right call).
        assert!(check(&c, "files", "delete_file", &json!({ "path": "/home/me/b.txt" }), Some(&t)).is_err());
        let t = grant("files", "delete_file", &args, false);
        // The same arguments with keys in another order are the same call.
        let same = json!({ "opts": { "a": [1, { "x": 1, "y": 2 }], "b": 1 }, "path": "/home/me/a.txt" });
        assert!(check(&c, "files", "delete_file", &same, Some(&t)).is_ok());
        assert!(check(&c, "files", "delete_file", &args, Some(&t)).is_err(), "used once");
        assert!(check(&c, "files", "delete_file", &args, Some("nhg-made-up")).is_err());
        assert!(check(&c, "files", "delete_file", &args, None).is_err());
    }

    #[test]
    fn always_allow_lasts_the_session_for_that_tool_only() {
        let c = cfg();
        let _ = grant("files", "read_file", &json!({ "path": "x" }), true);
        assert!(check(&c, "files", "read_file", &json!({ "path": "anything else" }), None).is_ok());
        assert!(check(&c, "files", "write_file", &json!({}), None).is_err());
        forget("files");
        assert!(check(&c, "files", "read_file", &json!({ "path": "x" }), None).is_err(), "forgotten when the plugin goes");
    }
}
