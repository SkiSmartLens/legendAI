//! The app's database (0.7.1): one SQLite file, `<app data>/store/newhorizon.db`, for chats,
//! projects, memory facts and folder links. Before 0.7.1 chats and projects were two whole JSON
//! files (store.rs) and the rest sat in the web page's localStorage.
//!
//! - The page still sends and gets the same JSON lists (store.js is unchanged in what it sends): a save
//!   rewrites only the rows that changed, in one transaction, so a crash keeps the last whole save.
//! - Every chat's title and words are in a full-text index (`store_search`), so the sidebar search
//!   asks the database instead of reading every message of every chat in the page.
//! - Small lists that lived in localStorage (memory facts, folder links) are kept in `kv`.
//! - First start of 0.7.1: chats.json and projects.json are read once (with store.rs's crash
//!   recovery), written in, read back and counted, and only then renamed `<name>.json.pre-071`.
//! - A backup copy (`newhorizon.db.bak`) is made at most every 6 hours, on a thread of its own. If the
//!   database can't be opened or fails its check, it is kept as `newhorizon.db.damaged-<time>` and the
//!   backup is used; `restored_note` says so once, so the page can tell the person.
//! - WAL journal with synchronous=FULL: a save that returned is on the disk.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::value::RawValue;

const FILE: &str = "newhorizon.db";
/// The lists kept as rows (the third one the page saves, "settings", stays a file: store.rs).
pub const LISTS: &[&str] = &["chats", "projects", "workflows", "runs", "trash"];
/// What the page may keep in `kv`.
const KV_KEYS: &[&str] = &["memory", "folder-chats", "project-folders", "router", "saved", "cards"];
const BACKUP_EVERY: Duration = Duration::from_secs(6 * 3600);
const SCHEMA: i64 = 1;

/// One open database per folder (the app has one; the tests use a folder each).
static OPEN: Mutex<Option<HashMap<PathBuf, Connection>>> = Mutex::new(None);
/// "Your saved chats couldn't be read, so the backup from ... is in use", once per session.
static RESTORED: Mutex<Option<String>> = Mutex::new(None);
/// Started without the saved chats (a damaged database and no usable backup): the empty database must
/// never be copied over newhorizon.db.bak this session.
static STARTED_EMPTY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Whether an error opening the database means the file itself is damaged. Anything else (busy, locked by
/// another program, no permission, a disk error) is tried again and then reported, and the file is left
/// where it is: moving it aside would start the app without the chats it still holds.
fn is_damage(e: &rusqlite::Error) -> bool {
    matches!(e, rusqlite::Error::SqliteFailure(f, _) if matches!(f.code, rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase))
}

fn with<T>(dir: &Path, f: impl FnOnce(&mut Connection) -> Result<T, String>) -> Result<T, String> {
    let mut guard = OPEN.lock().unwrap_or_else(|e| e.into_inner());
    let map = guard.get_or_insert_with(HashMap::new);
    if !map.contains_key(dir) {
        let conn = open(dir)?;
        map.insert(dir.to_path_buf(), conn);
        backup_later(dir);
    }
    f(map.get_mut(dir).expect("just opened"))
}

fn setup(conn: &Connection) -> rusqlite::Result<()> {
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "FULL")?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS rows (
             rid INTEGER PRIMARY KEY,
             list TEXT NOT NULL,
             key TEXT NOT NULL,
             pos INTEGER NOT NULL,
             hash INTEGER NOT NULL,
             json TEXT NOT NULL,
             UNIQUE (list, key));
         CREATE INDEX IF NOT EXISTS rows_order ON rows (list, pos);
         CREATE VIRTUAL TABLE IF NOT EXISTS chat_text USING fts5 (title, body, tokenize = 'trigram');
         CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS usage (
             ts INTEGER NOT NULL,
             provider TEXT NOT NULL,
             provider_name TEXT NOT NULL,
             model TEXT NOT NULL,
             input INTEGER NOT NULL,
             output INTEGER NOT NULL,
             estimated INTEGER NOT NULL,
             cost REAL,
             project TEXT,
             purpose TEXT NOT NULL);
         CREATE INDEX IF NOT EXISTS usage_time ON usage (ts);",
    )?;
    conn.execute("INSERT OR IGNORE INTO meta (key, value) VALUES ('schema', ?1)", params![SCHEMA.to_string()])?;
    let ok: String = conn.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    if ok != "ok" {
        return Err(rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT), Some(ok)));
    }
    Ok(())
}

/// Opens (and if need be makes) the database; a damaged one is kept aside and the backup used.
fn open(dir: &Path) -> Result<Connection, String> {
    fs::create_dir_all(dir).map_err(|e| format!("Couldn't make the folder for saved chats: {e}"))?;
    let path = dir.join(FILE);
    let try_open = |p: &Path| -> rusqlite::Result<Connection> {
        let c = Connection::open(p)?;
        setup(&c)?;
        Ok(c)
    };
    let mut opened = try_open(&path);
    for wait in [200u64, 600, 1500] {
        match &opened {
            Err(e) if !is_damage(e) => {
                std::thread::sleep(Duration::from_millis(wait));
                opened = try_open(&path);
            }
            _ => break,
        }
    }
    match opened {
        Ok(c) => Ok(c),
        Err(first) if !is_damage(&first) => Err(format!("Couldn't open your saved chats ({first}). They were left as they are; restart New Horizon to try again.")),
        Err(first) => {
            eprintln!("The database couldn't be opened ({first}); keeping it aside.");
            let kept = format!("{FILE}.damaged-{}", crate::store::stamp());
            for ext in ["", "-wal", "-shm"] {
                let from = dir.join(format!("{FILE}{ext}"));
                if from.exists() {
                    let _ = crate::fsretry::rename(&from, &dir.join(format!("{kept}{ext}")));
                }
            }
            let bak = dir.join(format!("{FILE}.bak"));
            if bak.exists() && fs::copy(&bak, &path).is_ok() {
                if let Ok(c) = try_open(&path) {
                    let when = fs::metadata(&bak).and_then(|m| m.modified()).ok();
                    let ago = when.and_then(|w| SystemTime::now().duration_since(w).ok()).map(|d| d.as_secs() / 60).unwrap_or(0);
                    let age = if ago < 90 { format!("{ago} minutes") } else { format!("{} hours", ago / 60) };
                    *RESTORED.lock().unwrap_or_else(|e| e.into_inner()) = Some(format!(
                        "Your saved chats couldn't be read, so New Horizon used its backup from {age} ago. The damaged file was kept as {kept} in the app's data folder."
                    ));
                    return Ok(c);
                }
                let _ = fs::remove_file(&path);
            }
            *RESTORED.lock().unwrap_or_else(|e| e.into_inner()) = Some(format!(
                "Your saved chats couldn't be read, so New Horizon started without them. The damaged file was kept as {kept} in the app's data folder."
            ));
            STARTED_EMPTY.store(true, std::sync::atomic::Ordering::SeqCst);
            try_open(&path).map_err(|e| format!("Couldn't open the database: {e}"))
        }
    }
}

/// The note about a damaged database, once.
pub fn restored_note() -> Option<String> {
    RESTORED.lock().unwrap_or_else(|e| e.into_inner()).take()
}

/// A copy of the database as `newhorizon.db.bak` when the last one is older than 6 hours (its own
/// connection, so saving never waits for it).
fn backup_later(dir: &Path) {
    let dir = dir.to_path_buf();
    let bak = dir.join(format!("{FILE}.bak"));
    let fresh = fs::metadata(&bak).and_then(|m| m.modified()).ok().and_then(|m| SystemTime::now().duration_since(m).ok()).is_some_and(|age| age < BACKUP_EVERY);
    if fresh || cfg!(test) || STARTED_EMPTY.load(std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        if let Err(e) = backup(&dir) {
            eprintln!("Couldn't back up the database: {e}");
        }
    });
}

pub fn backup(dir: &Path) -> Result<(), String> {
    let tmp = dir.join(format!("{FILE}.bak.tmp"));
    let _ = fs::remove_file(&tmp);
    let c = Connection::open(dir.join(FILE)).map_err(|e| e.to_string())?;
    c.busy_timeout(Duration::from_secs(30)).map_err(|e| e.to_string())?;
    c.execute("VACUUM INTO ?1", params![tmp.to_string_lossy()]).map_err(|e| e.to_string())?;
    crate::fsretry::rename(&tmp, &dir.join(format!("{FILE}.bak"))).map_err(|e| e.to_string())
}

fn fnv(bytes: &[u8]) -> i64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h as i64
}

#[derive(Deserialize)]
struct Keyed {
    #[serde(default)]
    id: Option<serde_json::Value>,
}
#[derive(Deserialize)]
struct ChatText {
    #[serde(default)]
    title: Option<serde_json::Value>,
    #[serde(default)]
    items: Vec<ItemText>,
}
#[derive(Deserialize)]
struct ItemText {
    #[serde(default)]
    content: Option<serde_json::Value>,
}

/// The words of a chat the search looks at: its title, and every message written as text (the same
/// as the page's own search did).
fn chat_text(json: &str) -> (String, String) {
    let Ok(c) = serde_json::from_str::<ChatText>(json) else { return (String::new(), String::new()) };
    let title = match c.title {
        Some(serde_json::Value::String(s)) => s,
        _ => String::new(),
    };
    let body = c
        .items
        .into_iter()
        .filter_map(|i| match i.content {
            Some(serde_json::Value::String(s)) => Some(s),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n");
    (title, body)
}

fn check_list(list: &str) -> Result<(), String> {
    if LISTS.contains(&list) { Ok(()) } else { Err(format!("Unknown list `{list}`.")) }
}

/// Writes `bytes` (a JSON array) as `list`, changing only the rows that differ.
fn write_rows(tx: &rusqlite::Transaction, list: &str, bytes: &[u8]) -> Result<usize, String> {
    let items: Vec<&RawValue> = serde_json::from_slice(bytes).map_err(|_| "That isn't a valid list, so it wasn't saved.".to_string())?;
    let mut have: HashMap<String, (i64, i64, i64)> = HashMap::new(); // key -> (rid, pos, hash)
    {
        let mut q = tx.prepare("SELECT key, rid, pos, hash FROM rows WHERE list = ?1").map_err(|e| e.to_string())?;
        let rows = q.query_map(params![list], |r| Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?, r.get(3)?)))).map_err(|e| e.to_string())?;
        for r in rows {
            let (k, v) = r.map_err(|e| e.to_string())?;
            have.insert(k, v);
        }
    }
    let chats = list == "chats";
    let mut seen: HashSet<String> = HashSet::new();
    for (pos, raw) in items.iter().enumerate() {
        let text = raw.get();
        let id = serde_json::from_str::<Keyed>(text).ok().and_then(|k| k.id).map(|v| match v {
            serde_json::Value::String(s) => s,
            other => other.to_string(),
        });
        // A row without an id, or a second row with the same id, is kept under a key of its own.
        let mut key = id.unwrap_or_else(|| format!("#{pos}"));
        if seen.contains(&key) {
            key = format!("{key}#{pos}");
        }
        seen.insert(key.clone());
        let hash = fnv(text.as_bytes());
        let pos = pos as i64;
        match have.get(&key) {
            Some(&(_, p, h)) if h == hash && p == pos => {}
            Some(&(rid, _, h)) if h == hash => {
                tx.execute("UPDATE rows SET pos = ?1 WHERE rid = ?2", params![pos, rid]).map_err(|e| e.to_string())?;
            }
            Some(&(rid, _, _)) => {
                tx.execute("UPDATE rows SET pos = ?1, hash = ?2, json = ?3 WHERE rid = ?4", params![pos, hash, text, rid]).map_err(|e| e.to_string())?;
                if chats {
                    let (t, b) = chat_text(text);
                    tx.execute("DELETE FROM chat_text WHERE rowid = ?1", params![rid]).map_err(|e| e.to_string())?;
                    tx.execute("INSERT INTO chat_text (rowid, title, body) VALUES (?1, ?2, ?3)", params![rid, t, b]).map_err(|e| e.to_string())?;
                }
            }
            None => {
                tx.execute("INSERT INTO rows (list, key, pos, hash, json) VALUES (?1, ?2, ?3, ?4, ?5)", params![list, key, pos, hash, text]).map_err(|e| e.to_string())?;
                if chats {
                    let rid = tx.last_insert_rowid();
                    let (t, b) = chat_text(text);
                    tx.execute("INSERT INTO chat_text (rowid, title, body) VALUES (?1, ?2, ?3)", params![rid, t, b]).map_err(|e| e.to_string())?;
                }
            }
        }
    }
    for (key, (rid, _, _)) in &have {
        if !seen.contains(key) {
            tx.execute("DELETE FROM rows WHERE rid = ?1", params![rid]).map_err(|e| e.to_string())?;
            if chats {
                tx.execute("DELETE FROM chat_text WHERE rowid = ?1", params![rid]).map_err(|e| e.to_string())?;
            }
        }
    }
    tx.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?1, 'yes')", params![format!("saved:{list}")]).map_err(|e| e.to_string())?;
    Ok(items.len())
}

fn read_rows(conn: &Connection, list: &str) -> Result<Option<Vec<u8>>, String> {
    let saved: Option<String> = conn.query_row("SELECT value FROM meta WHERE key = ?1", params![format!("saved:{list}")], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    if saved.is_none() {
        return Ok(None);
    }
    let mut q = conn.prepare("SELECT json FROM rows WHERE list = ?1 ORDER BY pos").map_err(|e| e.to_string())?;
    let rows = q.query_map(params![list], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    let mut out = Vec::from(&b"["[..]);
    for (i, r) in rows.enumerate() {
        if i > 0 {
            out.push(b',');
        }
        out.extend_from_slice(r.map_err(|e| e.to_string())?.as_bytes());
    }
    out.push(b']');
    Ok(Some(out))
}

fn count(conn: &Connection, list: &str) -> Result<usize, String> {
    conn.query_row("SELECT COUNT(*) FROM rows WHERE list = ?1", params![list], |r| r.get::<_, i64>(0)).map(|n| n as usize).map_err(|e| e.to_string())
}

/// First use of `list` in this database: bring in `<list>.json` (store.rs format), once.
fn import(conn: &mut Connection, dir: &Path, list: &str) -> Result<(), String> {
    let flag = format!("imported:{list}");
    let done: Option<String> = conn.query_row("SELECT value FROM meta WHERE key = ?1", params![flag], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    if done.is_some() {
        return Ok(());
    }
    // Only chats and projects were ever files (store.rs); workflows and runs (0.8) start here.
    let old = if matches!(list, "chats" | "projects") { crate::store::load_file(dir, list) } else { Ok(None) };
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut wrote = None;
    let damaged = match &old {
        Ok(Some(bytes)) => {
            wrote = Some(write_rows(&tx, list, bytes)?);
            false
        }
        Ok(None) => false,
        Err(e) => e.starts_with("damaged"),
    };
    if let Err(e) = old {
        if !damaged {
            return Err(e);
        }
    }
    tx.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?1, 'yes')", params![flag]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    if let Some(n) = wrote {
        // Read back before the old file is moved: every row there, and the list whole.
        let back = read_rows(conn, list)?.unwrap_or_default();
        let ok = count(conn, list)? == n && serde_json::from_slice::<Vec<&RawValue>>(&back).map(|v| v.len() == n).unwrap_or(false);
        if !ok {
            return Err(format!("Couldn't move your saved {list} into the new store; the old file was kept."));
        }
        for ext in ["", ".bak"] {
            let from = dir.join(format!("{list}.json{ext}"));
            if from.exists() {
                let _ = crate::fsretry::rename(&from, &dir.join(format!("{list}.json{ext}.pre-071")));
            }
        }
    }
    if damaged {
        return Err("damaged: the saved file couldn't be read, and neither could its backup.".into());
    }
    Ok(())
}

/// What was saved as `list` (Ok(None): nothing yet).
pub fn load(dir: &Path, list: &str) -> Result<Option<Vec<u8>>, String> {
    check_list(list)?;
    with(dir, |conn| {
        import(conn, dir, list)?;
        read_rows(conn, list)
    })
}

/// Saves `bytes` (a JSON array) as `list`.
pub fn save(dir: &Path, list: &str, bytes: &[u8]) -> Result<(), String> {
    check_list(list)?;
    with(dir, |conn| {
        // A save before the first load (it never happens in the page) still brings the old file in first.
        if let Err(e) = import(conn, dir, list) {
            if !e.starts_with("damaged") {
                return Err(e);
            }
        }
        let tx = conn.transaction().map_err(|e| format!("Couldn't save: {e}"))?;
        write_rows(&tx, list, bytes)?;
        tx.commit().map_err(|e| format!("Couldn't save (is the disk full?): {e}"))
    })
}

/// Ids of the chats whose title or words contain `query` (any case), newest save order.
pub fn search(dir: &Path, query: &str) -> Result<Vec<String>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    with(dir, |conn| {
        import(conn, dir, "chats").ok();
        let mut out = Vec::new();
        if q.chars().count() >= 3 {
            // A trigram index finds any piece of text of three letters or more, in any case.
            let phrase = format!("\"{}\"", q.replace('"', "\"\""));
            let mut st = conn
                .prepare("SELECT rows.key FROM chat_text JOIN rows ON rows.rid = chat_text.rowid WHERE chat_text MATCH ?1 ORDER BY rows.pos")
                .map_err(|e| e.to_string())?;
            let rows = st.query_map(params![phrase], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        } else {
            let like = format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
            let mut st = conn
                .prepare("SELECT rows.key FROM chat_text JOIN rows ON rows.rid = chat_text.rowid WHERE chat_text.title LIKE ?1 ESCAPE '\\' OR chat_text.body LIKE ?1 ESCAPE '\\' ORDER BY rows.pos")
                .map_err(|e| e.to_string())?;
            let rows = st.query_map(params![like], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        }
        Ok(out)
    })
}

fn check_key(key: &str) -> Result<(), String> {
    if KV_KEYS.contains(&key) { Ok(()) } else { Err(format!("Unknown setting `{key}`.")) }
}

pub fn kv_get(dir: &Path, key: &str) -> Result<Option<String>, String> {
    check_key(key)?;
    with(dir, |conn| conn.query_row("SELECT value FROM kv WHERE key = ?1", params![key], |r| r.get(0)).optional().map_err(|e| e.to_string()))
}

pub fn kv_set(dir: &Path, key: &str, value: &str) -> Result<(), String> {
    check_key(key)?;
    if serde_json::from_str::<serde::de::IgnoredAny>(value).is_err() {
        return Err("That isn't valid JSON, so it wasn't saved.".into());
    }
    with(dir, |conn| conn.execute("INSERT OR REPLACE INTO kv (key, value) VALUES (?1, ?2)", params![key, value]).map(|_| ()).map_err(|e| e.to_string()))
}


/// One saved row's JSON (a project, to check its privacy settings in providers.rs).
pub fn row(dir: &Path, list: &str, key: &str) -> Result<Option<String>, String> {
    check_list(list)?;
    with(dir, |conn| {
        import(conn, dir, list).ok();
        conn.query_row("SELECT json FROM rows WHERE list = ?1 AND key = ?2", params![list, key], |r| r.get(0)).optional().map_err(|e| e.to_string())
    })
}

// ---------------- the cloud usage log (0.8.0, providers.rs) ----------------

pub struct UsageRow {
    pub provider: String,
    pub provider_name: String,
    pub model: String,
    pub input: u64,
    pub output: u64,
    pub estimated: bool,
    pub cost: Option<f64>,
    pub project: Option<String>,
    pub purpose: String,
}

fn now_secs() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

pub fn usage_add(dir: &Path, u: &UsageRow) -> Result<(), String> {
    with(dir, |conn| {
        conn.execute(
            "INSERT INTO usage (ts, provider, provider_name, model, input, output, estimated, cost, project, purpose) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![now_secs(), u.provider, u.provider_name, u.model, u.input as i64, u.output as i64, u.estimated as i64, u.cost, u.project, u.purpose],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
    })
}

/// The start of this calendar month (local time), as seconds since 1970.
fn month_start() -> i64 {
    use chrono::{Datelike, Local, TimeZone};
    let now = Local::now();
    Local.with_ymd_and_hms(now.year(), now.month(), 1, 0, 0, 0).single().map(|d| d.timestamp()).unwrap_or(0)
}

/// Dollars logged for `provider` since the start of this month (requests without prices count 0).
pub fn usage_month(dir: &Path, provider: &str) -> Result<f64, String> {
    let from = month_start();
    with(dir, |conn| {
        conn.query_row("SELECT COALESCE(SUM(cost), 0) FROM usage WHERE provider = ?1 AND ts >= ?2", params![provider, from], |r| r.get::<_, f64>(0)).map_err(|e| e.to_string())
    })
}

/// What all providers cost together this calendar month (dollars).
pub fn usage_month_all(dir: &Path) -> Result<f64, String> {
    let from = month_start();
    with(dir, |conn| conn.query_row("SELECT COALESCE(SUM(cost), 0) FROM usage WHERE ts >= ?1", params![from], |r| r.get::<_, f64>(0)).map_err(|e| e.to_string()))
}

/// Totals by provider and model for the last `days`, this month's total, and the newest 40 requests.
pub fn usage_summary(dir: &Path, days: u32) -> Result<serde_json::Value, String> {
    use serde_json::json;
    let from = now_secs() - days as i64 * 86400;
    let month = month_start();
    with(dir, |conn| {
        let e = |e: rusqlite::Error| e.to_string();
        let mut st = conn
            .prepare("SELECT provider, provider_name, model, COUNT(*), SUM(input), SUM(output), SUM(cost), SUM(cost IS NULL), SUM(estimated) FROM usage WHERE ts >= ?1 GROUP BY provider, model ORDER BY SUM(input) + SUM(output) DESC")
            .map_err(e)?;
        let rows = st
            .query_map(params![from], |r| {
                Ok(json!({
                    "provider": r.get::<_, String>(0)?, "provider_name": r.get::<_, String>(1)?, "model": r.get::<_, String>(2)?,
                    "requests": r.get::<_, i64>(3)?, "input": r.get::<_, i64>(4)?, "output": r.get::<_, i64>(5)?,
                    "cost": r.get::<_, Option<f64>>(6)?, "unpriced": r.get::<_, i64>(7)?, "estimated": r.get::<_, i64>(8)?,
                }))
            })
            .map_err(e)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e)?;
        let month_cost: f64 = conn.query_row("SELECT COALESCE(SUM(cost), 0) FROM usage WHERE ts >= ?1", params![month], |r| r.get(0)).map_err(e)?;
        let mut st = conn.prepare("SELECT ts, provider_name, model, input, output, cost, purpose, estimated FROM usage ORDER BY ts DESC LIMIT 40").map_err(e)?;
        let recent = st
            .query_map([], |r| {
                Ok(json!({
                    "ts": r.get::<_, i64>(0)?, "provider_name": r.get::<_, String>(1)?, "model": r.get::<_, String>(2)?,
                    "input": r.get::<_, i64>(3)?, "output": r.get::<_, i64>(4)?, "cost": r.get::<_, Option<f64>>(5)?,
                    "purpose": r.get::<_, String>(6)?, "estimated": r.get::<_, i64>(7)? != 0,
                }))
            })
            .map_err(e)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e)?;
        // Day by day (on this computer's calendar), for the chart.
        let mut st = conn
            .prepare("SELECT date(ts, 'unixepoch', 'localtime') AS d, COUNT(*), COALESCE(SUM(cost), 0), SUM(input) + SUM(output) FROM usage WHERE ts >= ?1 GROUP BY d ORDER BY d")
            .map_err(e)?;
        let by_day = st
            .query_map(params![from], |r| Ok(json!({ "day": r.get::<_, String>(0)?, "requests": r.get::<_, i64>(1)?, "cost": r.get::<_, f64>(2)?, "tokens": r.get::<_, i64>(3)? })))
            .map_err(e)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e)?;
        // By project (none: chats outside projects, and requests that weren't for a chat).
        let mut st = conn
            .prepare("SELECT COALESCE(project, ''), COUNT(*), COALESCE(SUM(cost), 0), SUM(input) + SUM(output) FROM usage WHERE ts >= ?1 GROUP BY COALESCE(project, '') ORDER BY SUM(cost) DESC")
            .map_err(e)?;
        let by_project = st
            .query_map(params![from], |r| Ok(json!({ "project": r.get::<_, String>(0)?, "requests": r.get::<_, i64>(1)?, "cost": r.get::<_, f64>(2)?, "tokens": r.get::<_, i64>(3)? })))
            .map_err(e)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(e)?;
        Ok(json!({ "days": days, "by_model": rows, "month_cost": month_cost, "recent": recent, "by_day": by_day, "by_project": by_project }))
    })
}

#[cfg(test)]
pub fn close(dir: &Path) {
    if let Some(map) = OPEN.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        map.remove(dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("nh-db-{tag}-{}", std::process::id()));
        close(&d);
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn saves_lists_as_rows_and_reads_them_back_in_order() {
        let d = temp_dir("rows");
        assert_eq!(load(&d, "chats").unwrap(), None, "nothing saved yet");
        save(&d, "chats", br#"[{"id":"a","title":"One","items":[]},{"id":"b","title":"Two","items":[]}]"#).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"a","title":"One","items":[]},{"id":"b","title":"Two","items":[]}]"#);
        // Reordered, one changed, one gone, one new: the list comes back exactly as saved.
        save(&d, "chats", br#"[{"id":"c","title":"Three","items":[]},{"id":"a","title":"One!","items":[]}]"#).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"c","title":"Three","items":[]},{"id":"a","title":"One!","items":[]}]"#);
        // Lists are separate; an empty list is "saved", not "nothing yet".
        save(&d, "projects", b"[]").unwrap();
        assert_eq!(load(&d, "projects").unwrap().unwrap(), b"[]");
        assert!(load(&d, "chats").unwrap().unwrap().starts_with(br#"[{"id":"c""#));
        // Unknown lists and broken JSON are refused and change nothing.
        assert!(save(&d, "../evil", b"[]").is_err() && load(&d, "secrets").is_err());
        assert!(save(&d, "chats", b"[{\"id\":").is_err());
        assert!(save(&d, "chats", br#"{"id":"not a list"}"#).is_err());
        assert!(load(&d, "chats").unwrap().unwrap().starts_with(br#"[{"id":"c""#));
        // Rows without an id, or with the same id twice, are all kept.
        save(&d, "chats", br#"[{"title":"x"},{"id":"a"},{"id":"a","n":2},{"id":7}]"#).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"title":"x"},{"id":"a"},{"id":"a","n":2},{"id":7}]"#);
        // A big save (about 30 MB).
        let big = format!("[{}]", (0..30_000).map(|i| format!("{{\"id\":\"x{i}\",\"text\":\"{}\"}}", "y".repeat(1000))).collect::<Vec<_>>().join(","));
        save(&d, "chats", big.as_bytes()).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap().len(), big.len());
        close(&d);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn search_finds_titles_and_words_in_any_case() {
        let d = temp_dir("search");
        save(
            &d,
            "chats",
            br#"[{"id":"a","title":"Trip to Lisbon","items":[{"role":"user","content":"Find me a hotel"}]},
                 {"id":"b","title":"Math","items":[{"role":"user","content":"What is the DERIVATIVE of x^2?"},{"role":"assistant","content":[{"type":"image"}]}]},
                 {"id":"c","title":"100% sure","items":[]}]"#,
        )
        .unwrap();
        assert_eq!(search(&d, "lisbon").unwrap(), vec!["a"]);
        assert_eq!(search(&d, "derivative").unwrap(), vec!["b"]);
        assert_eq!(search(&d, "HOTEL").unwrap(), vec!["a"]);
        assert_eq!(search(&d, "x^").unwrap(), vec!["b"], "short searches too");
        assert_eq!(search(&d, "0%").unwrap(), vec!["c"], "% is a letter, not a wildcard");
        assert_eq!(search(&d, "\"quoted\"").unwrap(), Vec::<String>::new());
        assert!(search(&d, "nothing like it").unwrap().is_empty());
        // The index follows changes and deletions.
        save(&d, "chats", br#"[{"id":"b","title":"Math","items":[{"role":"user","content":"integrals now"}]}]"#).unwrap();
        assert!(search(&d, "derivative").unwrap().is_empty());
        assert!(search(&d, "lisbon").unwrap().is_empty());
        assert_eq!(search(&d, "integral").unwrap(), vec!["b"]);
        close(&d);
        let _ = fs::remove_dir_all(&d);
    }

    /// First start of 0.7.1: the JSON files come in once, and are kept as .pre-071.
    #[test]
    fn moves_the_old_files_in_once() {
        let d = temp_dir("import");
        crate::store::save_file(&d, "chats", br#"[{"id":"k1","title":"Old"}]"#).unwrap();
        crate::store::save_file(&d, "chats", br#"[{"id":"k1","title":"Old chat"},{"id":"k2","title":"Two"}]"#).unwrap();
        crate::store::save_file(&d, "projects", br#"[{"id":"p1","name":"Class"}]"#).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"k1","title":"Old chat"},{"id":"k2","title":"Two"}]"#);
        assert!(!d.join("chats.json").exists() && d.join("chats.json.pre-071").exists() && d.join("chats.json.bak.pre-071").exists());
        assert!(d.join("projects.json").exists(), "each list moves when it is first used");
        assert_eq!(load(&d, "projects").unwrap().unwrap(), br#"[{"id":"p1","name":"Class"}]"#);
        assert!(d.join("projects.json.pre-071").exists());
        // Once only: an old file that turns up again isn't read over newer saves.
        save(&d, "chats", br#"[{"id":"k3"}]"#).unwrap();
        fs::write(d.join("chats.json"), br#"[{"id":"stale"}]"#).unwrap();
        close(&d);
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"k3"}]"#);
        close(&d);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_damaged_old_file_is_reported_once_and_kept() {
        let d = temp_dir("oldbroken");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("chats.json"), b"[{\"id\":\"brok").unwrap();
        assert!(load(&d, "chats").unwrap_err().starts_with("damaged"));
        assert!(d.join("chats.json.damaged").exists());
        assert_eq!(load(&d, "chats").unwrap(), None, "reported once; the page starts with no chats");
        save(&d, "chats", br#"[{"id":"new"}]"#).unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"new"}]"#);
        close(&d);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_damaged_database_is_kept_and_the_backup_used() {
        let d = temp_dir("broken");
        save(&d, "chats", br#"[{"id":"in-backup"}]"#).unwrap();
        backup(&d).unwrap();
        save(&d, "chats", br#"[{"id":"after-backup"}]"#).unwrap();
        close(&d);
        for ext in ["-wal", "-shm"] {
            let _ = fs::remove_file(d.join(format!("{FILE}{ext}")));
        }
        fs::write(d.join(FILE), b"this is not a database, it was cut short by the disk").unwrap();
        assert_eq!(load(&d, "chats").unwrap().unwrap(), br#"[{"id":"in-backup"}]"#);
        let note = restored_note().unwrap();
        assert!(note.contains("backup") && note.contains("damaged-"), "{note}");
        assert!(fs::read_dir(&d).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with("newhorizon.db.damaged-")));
        // No backup at all: start empty, and say so.
        close(&d);
        let _ = fs::remove_file(d.join(format!("{FILE}.bak")));
        fs::write(d.join(FILE), b"garbage again").unwrap();
        for ext in ["-wal", "-shm"] {
            let _ = fs::remove_file(d.join(format!("{FILE}{ext}")));
        }
        assert_eq!(load(&d, "chats").unwrap(), None);
        assert!(restored_note().unwrap().contains("started without them"));
        close(&d);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn small_settings_are_kept_as_json() {
        let d = temp_dir("kv");
        assert_eq!(kv_get(&d, "memory").unwrap(), None);
        kv_set(&d, "memory", r#"{"on":true,"facts":["I teach chemistry"]}"#).unwrap();
        assert_eq!(kv_get(&d, "memory").unwrap().unwrap(), r#"{"on":true,"facts":["I teach chemistry"]}"#);
        assert!(kv_set(&d, "memory", "{oops").is_err());
        assert!(kv_set(&d, "api-key", "{}").is_err() && kv_get(&d, "anything").is_err());
        close(&d);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn usage_log_adds_up() {
        let d = std::env::temp_dir().join(format!("nh-db-usage-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        let row = |cost| UsageRow { provider: "openai".into(), provider_name: "OpenAI".into(), model: "m".into(), input: 10, output: 20, estimated: false, cost, project: None, purpose: "chat".into() };
        usage_add(&d, &row(Some(0.5))).unwrap();
        usage_add(&d, &row(None)).unwrap();
        assert!((usage_month(&d, "openai").unwrap() - 0.5).abs() < 1e-9);
        assert_eq!(usage_month(&d, "other").unwrap(), 0.0);
        let s = usage_summary(&d, 30).unwrap();
        assert_eq!(s["by_model"][0]["requests"], 2);
        assert_eq!(s["by_model"][0]["unpriced"], 1);
        assert_eq!(s["recent"].as_array().unwrap().len(), 2);
        let other = UsageRow { provider: "anthropic".into(), provider_name: "Anthropic".into(), ..row(Some(0.25)) };
        usage_add(&d, &other).unwrap();
        assert!((usage_month_all(&d).unwrap() - 0.75).abs() < 1e-9);
        let days = usage_summary(&d, 30).unwrap()["by_day"].as_array().unwrap().clone();
        assert_eq!(days.len(), 1);
        assert_eq!(days[0]["requests"], 3);
        let projs = usage_summary(&d, 30).unwrap()["by_project"].as_array().unwrap().clone();
        assert_eq!(projs.len(), 1);
        assert_eq!(projs[0]["project"], "");
        assert!((days[0]["cost"].as_f64().unwrap() - 0.75).abs() < 1e-9);
        save(&d, "projects", br#"[{"id":"p1","name":"A","localOnly":true}]"#).unwrap();
        assert!(row(None).input == 10);
        assert!(super::row(&d, "projects", "p1").unwrap().unwrap().contains("localOnly"));
        close(&d);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn workflows_and_runs_are_kept() {
        let d = std::env::temp_dir().join(format!("nh-db-wf-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        assert_eq!(load(&d, "workflows").unwrap(), None);
        save(&d, "workflows", br#"[{"id":"w1","name":"Research","steps":[]}]"#).unwrap();
        save(&d, "runs", br#"[{"id":"r1","state":"done"}]"#).unwrap();
        assert!(String::from_utf8(load(&d, "workflows").unwrap().unwrap()).unwrap().contains("Research"));
        assert!(String::from_utf8(load(&d, "runs").unwrap().unwrap()).unwrap().contains("r1"));
        close(&d);
        let _ = fs::remove_dir_all(&d);
    }
}
