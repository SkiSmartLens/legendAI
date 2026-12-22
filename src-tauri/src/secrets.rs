//! Keys kept in the computer's own password store (0.7.1): the Keychain on a Mac, Credential Manager
//! on Windows and the Secret Service (GNOME Keyring, KWallet) on Linux.
//!
//! Before 0.7.1 a plugin's API key sat as plain text in mcp.json (and the Cloudflare tunnel token in
//! share.json). Now those files hold only a marker, `{keychain:plugin/<server>/<NAME>}`, and the key
//! itself is in the password store under the service "New Horizon". A plugin's key is read back only
//! when the plugin starts (mcp.rs), and kept in memory for the session so a Mac asks at most once.
//!
//! Keys already in mcp.json are moved at startup (`sweep_saved`), whenever the settings file is saved
//! (`sweep`), and when a plugin is added from the Plugins page. Removing a plugin removes its keys.
//!
//! A Linux computer without a password store (no Secret Service running) gets a private file instead,
//! `secrets.json` in the app's data folder, readable only by this user: the keys still never sit in
//! mcp.json, which people open, copy and share. `where_kept()` says which one is used.
//!
//! The Mac app is signed ad hoc (no Apple certificate yet), so after an update macOS may ask once
//! whether New Horizon may read its own keys again; "Always Allow" answers it until the next update.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use serde_json::{Map, Value};

/// The password store's service name for every key New Horizon keeps.
pub const SERVICE: &str = "New Horizon";
const MARK_START: &str = "{keychain:";

/// The marker that stands in a settings file where a key was.
pub fn marker(account: &str) -> String {
    format!("{MARK_START}{account}}}")
}

/// The account a value names when it is a marker.
pub fn account_of(value: &str) -> Option<&str> {
    value.strip_prefix(MARK_START)?.strip_suffix('}').filter(|a| !a.is_empty() && !a.contains('}'))
}

/// Where keys go: the system's password store, or the private-file fallback (and an in-memory one for tests).
pub trait Vault: Send + Sync {
    fn get(&self, account: &str) -> Result<Option<String>, String>;
    fn set(&self, account: &str, value: &str) -> Result<(), String>;
    fn delete(&self, account: &str) -> Result<(), String>;
    /// "system" or "file" (shown in Settings → Plugins).
    fn kind(&self) -> &'static str;
}

/// The operating system's password store.
pub struct System;

impl Vault for System {
    fn get(&self, account: &str) -> Result<Option<String>, String> {
        let e = keyring::Entry::new(SERVICE, account).map_err(plain)?;
        match e.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(plain(err)),
        }
    }
    fn set(&self, account: &str, value: &str) -> Result<(), String> {
        keyring::Entry::new(SERVICE, account).and_then(|e| e.set_password(value)).map_err(plain)
    }
    fn delete(&self, account: &str) -> Result<(), String> {
        match keyring::Entry::new(SERVICE, account).and_then(|e| e.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(plain(err)),
        }
    }
    fn kind(&self) -> &'static str {
        "system"
    }
}

fn plain(e: keyring::Error) -> String {
    format!("The computer's password store didn't answer ({e}).")
}

/// A private file (only this user may read it), for a computer with no password store.
pub struct File {
    path: PathBuf,
    lock: Mutex<()>,
}

impl File {
    pub fn new(path: PathBuf) -> File {
        File { path, lock: Mutex::new(()) }
    }
    fn read(&self) -> Map<String, Value> {
        crate::store::read_file(&self.path)
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default()
    }
    fn write(&self, m: &Map<String, Value>) -> Result<(), String> {
        let text = serde_json::to_vec_pretty(m).map_err(|e| e.to_string())?;
        crate::store::write_file(&self.path, &text, true).map_err(|e| format!("Couldn't save the key ({e})."))
    }
}

impl Vault for File {
    fn get(&self, account: &str) -> Result<Option<String>, String> {
        let _g = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        Ok(self.read().get(account).and_then(|v| v.as_str()).map(String::from))
    }
    fn set(&self, account: &str, value: &str) -> Result<(), String> {
        let _g = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut m = self.read();
        m.insert(account.to_string(), Value::String(value.to_string()));
        self.write(&m)
    }
    fn delete(&self, account: &str) -> Result<(), String> {
        let _g = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut m = self.read();
        if m.remove(account).is_some() {
            self.write(&m)?;
        }
        Ok(())
    }
    fn kind(&self) -> &'static str {
        "file"
    }
}

/// Keys in memory only (tests, and a Linux start before the data folder is known: kept for this run only).
#[derive(Default)]
pub struct Memory(Mutex<HashMap<String, String>>);

impl Vault for Memory {
    fn get(&self, account: &str) -> Result<Option<String>, String> {
        Ok(self.0.lock().unwrap().get(account).cloned())
    }
    fn set(&self, account: &str, value: &str) -> Result<(), String> {
        self.0.lock().unwrap().insert(account.into(), value.into());
        Ok(())
    }
    fn delete(&self, account: &str) -> Result<(), String> {
        self.0.lock().unwrap().remove(account);
        Ok(())
    }
    fn kind(&self) -> &'static str {
        "memory"
    }
}

// ---------------- the vault this app uses ----------------

static FALLBACK: OnceLock<PathBuf> = OnceLock::new();
static VAULT: OnceLock<Box<dyn Vault>> = OnceLock::new();
/// Keys read this session (a Mac asks at most once per key per launch).
static READ: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

/// Called once at startup with the app's data folder (where the fallback file would go).
pub fn init(data_dir: PathBuf) {
    let _ = FALLBACK.set(data_dir.join("secrets.json"));
}

/// The vault, picked the first time a key is needed: the system's password store when it answers
/// (a test key is written, read back and removed), else the private file.
pub fn vault() -> &'static dyn Vault {
    VAULT
        .get_or_init(|| {
            // Windows and Mac always have a password store: a failed test there (a locked keychain, Deny) must
            // not send keys to a file that the next launch doesn't look in. The file is for Linux without one.
            if !cfg!(target_os = "linux") || system_works() {
                Box::new(System)
            } else {
                match FALLBACK.get().cloned() {
                    Some(path) => Box::new(File::new(path)),
                    // No data folder known yet: not the shared temporary folder, where another account could read it.
                    None => Box::new(Memory::default()),
                }
            }
        })
        .as_ref()
}

fn system_works() -> bool {
    if cfg!(test) {
        return false;
    }
    let probe = "new-horizon/probe";
    let s = System;
    let ok = s.set(probe, "ok").is_ok() && s.get(probe).ok().flatten().as_deref() == Some("ok");
    let _ = s.delete(probe);
    ok
}

/// "system" (the computer's password store) or "file" (a private file on a Linux computer without one).
pub fn where_kept() -> &'static str {
    vault().kind()
}

fn cache() -> &'static Mutex<HashMap<String, String>> {
    READ.get_or_init(Default::default)
}

/// Reads a key (from this session's memory when it was read before).
pub fn read(account: &str) -> Result<Option<String>, String> {
    if let Some(v) = cache().lock().unwrap().get(account) {
        return Ok(Some(v.clone()));
    }
    let v = vault().get(account)?;
    if let Some(v) = &v {
        cache().lock().unwrap().insert(account.to_string(), v.clone());
    }
    Ok(v)
}

pub fn write(account: &str, value: &str) -> Result<(), String> {
    vault().set(account, value)?;
    cache().lock().unwrap().insert(account.to_string(), value.to_string());
    Ok(())
}

pub fn forget(account: &str) -> Result<(), String> {
    cache().lock().unwrap().remove(account);
    vault().delete(account)
}

// ---------------- plugin settings (mcp.json) ----------------

/// The account name of plugin `server`'s variable `name`.
pub fn plugin_account(server: &str, name: &str) -> String {
    format!("plugin/{server}/{name}")
}

/// Does a variable's name say it holds a secret? (API keys, tokens, passwords.)
pub fn secret_name(name: &str) -> bool {
    let n = name.to_ascii_uppercase();
    let plainly_not = ["_URL", "_URI", "_DIR", "_PATH", "_HOST", "_PORT", "_FILE", "_REGION", "_MODEL", "_MODE", "_ID"];
    if plainly_not.iter().any(|s| n.ends_with(s)) && !n.ends_with("CLIENT_ID") {
        return false;
    }
    ["KEY", "TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "AUTH", "COOKIE", "SESSION"].iter().any(|w| n.contains(w))
        || n.split('_').any(|p| p == "PAT" || p == "PASS" || p == "PWD")
}

/// Moves the keys in a plugin settings text (mcp.json) into `v`: each server's `env` variable that is
/// in `also` (keys typed in the Plugins page) or whose name says it is a secret, and whose value is a
/// real value (not empty, not already a marker, not a `{data}` path). Returns the new text and how many
/// moved. Nothing is changed in the text unless every key was stored.
pub fn sweep_with(text: &str, v: &dyn Vault, also: &[String]) -> Result<(String, usize), String> {
    let mut doc: Value = match serde_json::from_str(text) {
        Ok(d) => d,
        Err(_) => return Ok((text.to_string(), 0)), // not ours to fix here; mcp.rs says what's wrong
    };
    let mut moved = 0;
    if let Some(servers) = doc.get_mut("servers").and_then(|s| s.as_object_mut()) {
        for (server, cfg) in servers.iter_mut() {
            let Some(env) = cfg.get_mut("env").and_then(|e| e.as_object_mut()) else { continue };
            for (name, val) in env.iter_mut() {
                let Some(s) = val.as_str() else { continue };
                if s.trim().is_empty() || account_of(s).is_some() || s.contains("{data}") {
                    continue;
                }
                if !(also.iter().any(|a| a == name) || secret_name(name)) {
                    continue;
                }
                let account = plugin_account(server, name);
                v.set(&account, s)?;
                *val = Value::String(marker(&account));
                moved += 1;
            }
        }
    }
    if moved == 0 {
        return Ok((text.to_string(), 0));
    }
    Ok((serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?, moved))
}

/// `sweep_with` on this app's vault.
pub fn sweep(text: &str, also: &[String]) -> Result<(String, usize), String> {
    let (next, n) = sweep_with(text, vault(), also)?;
    if n > 0 {
        cache().lock().unwrap().clear(); // values may have changed under the same names
    }
    Ok((next, n))
}

/// Turns the markers in a plugin's environment back into its keys, just before it starts.
/// Only accounts under `plugin/` are read. A missing key gives a plain message.
pub fn resolve_env(env: &mut HashMap<String, String>, server: Option<&str>) -> Result<(), String> {
    resolve_for(env, server, &|a| read(a))
}

#[cfg(test)]
pub fn resolve_with(env: &mut HashMap<String, String>, get: &dyn Fn(&str) -> Result<Option<String>, String>) -> Result<(), String> {
    resolve_for(env, None, get)
}

/// With `server`: only that plugin's own keys (plugin/<server>/…), so one plugin's settings can't name
/// another plugin's key and be handed it.
pub fn resolve_for(env: &mut HashMap<String, String>, server: Option<&str>, get: &dyn Fn(&str) -> Result<Option<String>, String>) -> Result<(), String> {
    for (name, val) in env.iter_mut() {
        let Some(account) = account_of(val).map(String::from) else { continue };
        if !account.starts_with("plugin/") {
            return Err(format!("The plugin setting {name} names a key New Horizon doesn't keep."));
        }
        if let Some(s) = server {
            if !account.starts_with(&format!("plugin/{s}/")) {
                return Err(format!("The plugin setting {name} names another plugin's key, so it wasn't given. Add the key to this plugin itself."));
            }
        }
        match get(&account)? {
            Some(k) => *val = k,
            None => return Err(format!("The key for {name} isn't saved on this computer any more. Remove the plugin and add it again with its key.")),
        }
    }
    Ok(())
}

/// The accounts a server's settings name (to remove them with the plugin).
pub fn accounts_in(cfg: &Value) -> Vec<String> {
    cfg.get("env")
        .and_then(|e| e.as_object())
        .map(|e| e.values().filter_map(|v| v.as_str().and_then(account_of)).filter(|a| a.starts_with("plugin/")).map(String::from).collect())
        .unwrap_or_default()
}

/// Startup: moves keys still in mcp.json (from 0.7.0 and before, or a hand edit) into the vault.
pub fn sweep_saved(path: &std::path::Path) {
    let Some(text) = crate::store::read_file(path) else { return };
    match sweep(&text, &[]) {
        Ok((next, n)) if n > 0 => {
            if let Err(e) = crate::store::write_file(path, next.as_bytes(), false) {
                eprintln!("plugin keys were stored but the settings file couldn't be saved: {e}");
            } else {
                crate::store::drop_copies(path); // the older copy still has the keys in plain text
            }
        }
        Ok(_) => {}
        Err(e) => eprintln!("plugin keys stay where they were: {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markers_round_trip() {
        let m = marker("plugin/brave/BRAVE_API_KEY");
        assert_eq!(m, "{keychain:plugin/brave/BRAVE_API_KEY}");
        assert_eq!(account_of(&m), Some("plugin/brave/BRAVE_API_KEY"));
        assert_eq!(account_of("sk-123"), None);
        assert_eq!(account_of("{keychain:}"), None);
        assert_eq!(account_of("{data}/x"), None);
    }

    #[test]
    fn secret_names() {
        for n in ["BRAVE_API_KEY", "TAVILY_API_KEY", "NOTION_TOKEN", "GITHUB_PERSONAL_ACCESS_TOKEN", "DB_PASSWORD", "GH_PAT", "CLIENT_SECRET", "SLACK_BOT_TOKEN", "AUTHORIZATION"] {
            assert!(secret_name(n), "{n}");
        }
        for n in ["MCP_REMOTE_CONFIG_DIR", "BASE_URL", "TOKEN_URL", "TIMEZONE", "KEY_FILE", "MODEL_ID", "REGION"] {
            assert!(!secret_name(n), "{n}");
        }
    }

    #[test]
    fn sweep_moves_keys_and_leaves_the_rest() {
        let v = Memory::default();
        let text = r#"{"servers":{
            "brave":{"command":"npx","args":["-y","x"],"env":{"BRAVE_API_KEY":"bk-1","REGION":"eu"}},
            "notes":{"command":"uvx","env":{"MCP_REMOTE_CONFIG_DIR":"{data}/plugin-data","ACCOUNT":"me"}},
            "done":{"command":"node","env":{"API_TOKEN":"{keychain:plugin/done/API_TOKEN}"}}
          },"plugins":{"brave":{"name":"Brave"}}}"#;
        let (next, n) = sweep_with(text, &v, &["ACCOUNT".to_string()]).unwrap();
        assert_eq!(n, 2);
        assert!(!next.contains("bk-1") && !next.contains("\"me\""), "{next}");
        assert_eq!(v.get("plugin/brave/BRAVE_API_KEY").unwrap().as_deref(), Some("bk-1"));
        assert_eq!(v.get("plugin/notes/ACCOUNT").unwrap().as_deref(), Some("me"));
        let doc: Value = serde_json::from_str(&next).unwrap();
        assert_eq!(doc["servers"]["brave"]["env"]["REGION"], "eu");
        assert_eq!(doc["servers"]["notes"]["env"]["MCP_REMOTE_CONFIG_DIR"], "{data}/plugin-data");
        assert_eq!(doc["plugins"]["brave"]["name"], "Brave");
        // The result still reads as plugin settings, and a second sweep changes nothing.
        serde_json::from_str::<crate::mcp::Config>(&next).unwrap();
        assert_eq!(sweep_with(&next, &v, &[]).unwrap(), (next.clone(), 0));
    }

    #[test]
    fn a_failing_store_leaves_the_file_as_it_was() {
        struct Broken;
        impl Vault for Broken {
            fn get(&self, _: &str) -> Result<Option<String>, String> { Err("no".into()) }
            fn set(&self, _: &str, _: &str) -> Result<(), String> { Err("no".into()) }
            fn delete(&self, _: &str) -> Result<(), String> { Err("no".into()) }
            fn kind(&self) -> &'static str { "broken" }
        }
        let text = r#"{"servers":{"a":{"command":"x","env":{"API_KEY":"k"}}}}"#;
        assert!(sweep_with(text, &Broken, &[]).is_err());
    }

    #[test]
    fn resolve_reads_only_plugin_keys() {
        let v = Memory::default();
        v.set("plugin/a/API_KEY", "secret").unwrap();
        let mut env: HashMap<String, String> = [("API_KEY".to_string(), marker("plugin/a/API_KEY")), ("PLAIN".to_string(), "x".to_string())].into();
        resolve_with(&mut env, &|a| v.get(a)).unwrap();
        assert_eq!(env["API_KEY"], "secret");
        assert_eq!(env["PLAIN"], "x");
        let mut gone: HashMap<String, String> = [("K".to_string(), marker("plugin/a/OTHER"))].into();
        assert!(resolve_with(&mut gone, &|a| v.get(a)).unwrap_err().contains("isn't saved"));
        let mut other: HashMap<String, String> = [("K".to_string(), marker("share/token"))].into();
        assert!(resolve_with(&mut other, &|a| v.get(a)).is_err());
    }

    #[test]
    fn file_vault_is_private_and_round_trips() {
        let dir = std::env::temp_dir().join(format!("nh-secrets-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = File::new(dir.join("secrets.json"));
        f.set("plugin/a/K", "v1").unwrap();
        f.set("share/token", "t").unwrap();
        assert_eq!(f.get("plugin/a/K").unwrap().as_deref(), Some("v1"));
        f.delete("plugin/a/K").unwrap();
        assert_eq!(f.get("plugin/a/K").unwrap(), None);
        assert_eq!(f.get("share/token").unwrap().as_deref(), Some("t"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.join("secrets.json")).unwrap().permissions().mode();
            assert_eq!(mode & 0o077, 0, "only this user may read it");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn accounts_of_a_server() {
        let cfg: Value = serde_json::json!({ "env": { "A": marker("plugin/s/A"), "B": "plain", "C": marker("share/token") } });
        assert_eq!(accounts_in(&cfg), vec!["plugin/s/A".to_string()]);
    }
}
