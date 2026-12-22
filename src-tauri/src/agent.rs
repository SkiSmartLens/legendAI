//! Commands for New Horizon Coder (coder.rs, codeindex.rs, starters.rs, codedocs.rs), Ask a folder
//! (folders.rs) and one-click plugins (mcp.rs presets). The logic lives in those files; this one
//! connects it to the app window and keeps the per-session state (symbol indexes, undo).

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::codeindex::{self, SearchOpts, SymIndex};
use crate::coder::{self, Edit, How, Op, UndoFile};
use crate::folders;
use crate::mcp;

#[derive(Default)]
pub struct Agent {
    server: Mutex<Option<Running>>,
    indexes: Mutex<HashMap<String, Arc<folders::Index>>>,
    indexing: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Definitions per project folder (kept on disk too, refreshed for changed files only).
    symbols: Mutex<HashMap<String, SymIndex>>,
    /// Changes that can be undone this session: (id, files), newest last.
    undo: Mutex<Vec<(u64, Vec<UndoFile>)>>,
    undo_next: AtomicU64,
}

const UNDO_KEEP: usize = 80;

fn remember_undo(app: &AppHandle, files: Vec<UndoFile>) -> u64 {
    let agent = app.state::<Agent>();
    let id = agent.undo_next.fetch_add(1, Ordering::Relaxed) + 1;
    let mut list = agent.undo.lock().unwrap();
    list.push((id, files));
    let extra = list.len().saturating_sub(UNDO_KEEP);
    list.drain(..extra);
    id
}

struct Running {
    child: Child,
}

fn project(app: &AppHandle) -> Result<PathBuf, String> {
    app.state::<crate::AppState>().workspace.lock().unwrap().clone().ok_or_else(|| "Choose a project folder first.".to_string())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

// ---------------- New Horizon Coder ----------------

/// What the AI reads before it starts: tree, README, package files and a map of the main files.
#[tauri::command]
pub async fn coder_overview(app: AppHandle, task: String, budget: usize) -> Result<coder::Overview, String> {
    let root = project(&app)?;
    blocking(move || Ok(coder::overview(&root, &task, budget))).await
}

#[tauri::command]
pub async fn coder_read(app: AppHandle, path: String, start_line: Option<usize>, end_line: Option<usize>) -> Result<String, String> {
    let root = project(&app)?;
    blocking(move || coder::read_lines(&root, &path, start_line, end_line)).await
}

/// A whole text file of the project as it is (for the page checks after a change, coderfix.js).
#[tauri::command]
pub async fn coder_text(app: AppHandle, path: String) -> Result<String, String> {
    let root = project(&app)?;
    blocking(move || coder::read_text(&root, &path)).await
}

/// Preview (apply = false) or make (apply = true) a change to one file: the whole `content`,
/// search/replace `edits`, or a targeted `op` (one definition by name, or code inserted). Once
/// written it can be undone, and the file gets a quick syntax check. See coder::change_with.
#[tauri::command]
pub async fn coder_change(
    app: AppHandle,
    path: String,
    content: Option<String>,
    edits: Option<Vec<Edit>>,
    op: Option<Op>,
    apply: bool,
    allow_outside: Option<String>,
    expect: Option<String>,
) -> Result<coder::Change, String> {
    let root = project(&app)?;
    let app2 = app.clone();
    blocking(move || {
        let how = match (content, edits, op) {
            (Some(c), _, _) => How::Content(c),
            (None, Some(e), _) => How::Edits(e),
            (None, None, Some(o)) => How::Op(o),
            _ => return Err("Give the file's new content, the edits to make, or the code for one definition.".into()),
        };
        let mut c = coder::change_checked(&root, &path, how, apply, allow_outside.as_deref(), expect.as_deref())?;
        if apply {
            c.undo = Some(remember_undo(&app2, vec![UndoFile { full: c.full.clone(), before: c.before.clone(), after: c.after.clone() }]));
            if !c.outside {
                c.check = coder::quick_check(&root, &c.rel);
            }
        }
        Ok(c)
    })
    .await
}

/// Put back the files of one change (refused if they changed again since).
#[tauri::command]
pub async fn coder_undo(app: AppHandle, id: u64) -> Result<Vec<String>, String> {
    let root = project(&app).ok();
    let files = {
        let agent = app.state::<Agent>();
        let list = agent.undo.lock().unwrap();
        list.iter().find(|(i, _)| *i == id).map(|(_, f)| f.clone()).ok_or("That change can't be undone any more (only changes made since New Horizon started can be).")?
    };
    let done = blocking(move || coder::undo(&files)).await?;
    app.state::<Agent>().undo.lock().unwrap().retain(|(i, _)| *i != id);
    Ok(done.iter().map(|p| root.as_ref().map(|r| coder::rel(r, p)).unwrap_or_else(|| p.to_string_lossy().to_string())).collect())
}

/// Code search (plain text or regex, file filter, case, context lines), grouped per file.
#[tauri::command]
pub async fn coder_search(app: AppHandle, opts: SearchOpts) -> Result<codeindex::SearchOut, String> {
    let root = project(&app)?;
    blocking(move || codeindex::search(&root, &opts)).await
}

fn index_file(app: &AppHandle, root: &Path) -> Option<PathBuf> {
    let d = app.path().app_data_dir().ok()?.join("coder-index");
    std::fs::create_dir_all(&d).ok()?;
    Some(d.join(folders::store_name(root)))
}

/// The project's definitions, brought up to date (only changed files are read again).
fn symbols_for(app: &AppHandle, root: &Path) -> Result<SymIndex, String> {
    let key = root.to_string_lossy().to_string();
    let agent = app.state::<Agent>();
    let old = agent.symbols.lock().unwrap().get(&key).cloned().or_else(|| {
        let f = index_file(app, root)?;
        serde_json::from_slice::<SymIndex>(&std::fs::read(f).ok()?).ok().filter(|i| i.version == codeindex::INDEX_VERSION)
    });
    let (idx, read) = codeindex::refresh(root, old)?;
    if read > 0 {
        if let Some(f) = index_file(app, root) {
            let _ = std::fs::write(f, serde_json::to_vec(&idx).unwrap_or_default());
        }
    }
    agent.symbols.lock().unwrap().insert(key, idx.clone());
    Ok(idx)
}

/// Where a function, class or other name is defined and where it is used.
#[tauri::command]
pub async fn coder_find_symbol(app: AppHandle, name: String) -> Result<String, String> {
    let root = project(&app)?;
    blocking(move || {
        let idx = symbols_for(&app, &root)?;
        Ok(codeindex::find_symbol(&root, &idx, &name))
    })
    .await
}

/// One definition's code with line numbers.
#[tauri::command]
pub async fn coder_read_symbol(app: AppHandle, name: String, path: Option<String>) -> Result<String, String> {
    let root = project(&app)?;
    blocking(move || {
        let idx = symbols_for(&app, &root)?;
        codeindex::read_symbol(&root, &idx, &name, path.as_deref())
    })
    .await
}

#[derive(Serialize)]
pub struct ManyChange {
    files: Vec<Value>,
    diff: String,
    added: usize,
    removed: usize,
    count: usize,
    applied: bool,
    undo: Option<u64>,
    note: String,
    checks: Vec<coder::QuickCheck>,
}

/// Rename a name across the project's code files. Preview first (apply = false); `expect` is the
/// number of replacements the person saw, so nothing different is written.
#[tauri::command]
pub async fn coder_rename(app: AppHandle, old: String, new: String, glob: Option<String>, apply: bool, expect: Option<usize>) -> Result<ManyChange, String> {
    let root = project(&app)?;
    let app2 = app.clone();
    blocking(move || {
        let plan = codeindex::rename_plan(&root, &old, &new, glob.as_deref())?;
        let count: usize = plan.iter().map(|p| p.count).sum();
        if apply && expect.is_some_and(|e| e != count) {
            return Err("The files changed since the preview. Preview the rename again.".into());
        }
        let mut diff = String::new();
        let (mut added, mut removed) = (0, 0);
        for p in &plan {
            let d = coder::diff(&p.rel, &p.old_text, &p.new_text);
            added += d.added;
            removed += d.removed;
            if diff.len() < 40_000 {
                diff.push_str(&d.diff);
            }
        }
        let files: Vec<Value> = plan.iter().map(|p| json!({ "rel": p.rel, "count": p.count })).collect();
        let mut undo = None;
        let mut checks = vec![];
        if apply {
            let mut written = vec![];
            for p in &plan {
                let full = coder::inside(&root, &p.rel)?;
                if let Err(e) = std::fs::write(&full, &p.new_text) {
                    // Put back what was already written.
                    let _ = coder::undo(&written);
                    return Err(format!("Couldn't write {}: {e}. Nothing was changed.", p.rel));
                }
                written.push(UndoFile { full, before: Some(p.old_text.clone()), after: p.new_text.clone() });
            }
            undo = Some(remember_undo(&app2, written));
            checks = plan.iter().filter_map(|p| coder::quick_check(&root, &p.rel)).filter(|c| !c.ok).collect();
        }
        Ok(ManyChange { note: format!("{old} -> {new}: {count} place{} in {} file{}", if count == 1 { "" } else { "s" }, plan.len(), if plan.len() == 1 { "" } else { "s" }), files, diff, added, removed, count, applied: apply, undo, checks })
    })
    .await
}

/// Create a starter project (web page, canvas game, React page, Python script, Node tool, Python
/// web app) in one step. Preview first; never writes over a file that is already there.
#[tauri::command]
pub async fn coder_starter(app: AppHandle, kind: String, folder: Option<String>, title: Option<String>, apply: bool) -> Result<ManyChange, String> {
    let root = project(&app)?;
    let app2 = app.clone();
    blocking(move || {
        let title = title.unwrap_or_default();
        let (starter, files) = crate::starters::plan(&kind, folder.as_deref().unwrap_or(""), &title)?;
        let mut resolved: Vec<(String, PathBuf, Vec<u8>, bool)> = vec![];
        for (rel, body) in files {
            let full = coder::inside(&root, &rel)?;
            if full.exists() {
                return Err(format!("{rel} is already there. Give a new folder name (folder: \"my-game\"), or change the existing files instead."));
            }
            let (bytes, copied) = match body {
                Ok(text) => (text.into_bytes(), false),
                Err(name) => {
                    let asset = app2.asset_resolver().get(name.to_string()).ok_or_else(|| format!("{name} is missing from this build of New Horizon."))?;
                    (asset.bytes, true)
                }
            };
            resolved.push((rel, full, bytes, copied));
        }
        let mut diff = String::new();
        let mut added = 0;
        let mut list = vec![];
        for (rel, _, bytes, copied) in &resolved {
            list.push(json!({ "rel": rel, "copied": copied }));
            if *copied {
                diff.push_str(&format!("--- /dev/null\n+++ b/{rel}\n+(copied from New Horizon, {} KB)\n", bytes.len() / 1000));
                continue;
            }
            let d = coder::diff(rel, "", &String::from_utf8_lossy(bytes));
            added += d.added;
            diff.push_str(&d.diff);
        }
        let mut undo = None;
        let mut checks = vec![];
        if apply {
            let mut written: Vec<UndoFile> = vec![];
            for (rel, full, bytes, _) in &resolved {
                let res = full.parent().map(std::fs::create_dir_all).unwrap_or(Ok(())).and_then(|_| std::fs::write(full, bytes));
                if let Err(e) = res {
                    let _ = coder::undo(&written);
                    return Err(format!("Couldn't write {rel}: {e}. Nothing was kept."));
                }
                written.push(UndoFile { full: full.clone(), before: None, after: String::from_utf8_lossy(bytes).to_string() });
            }
            undo = Some(remember_undo(&app2, written));
            checks = resolved.iter().filter(|r| !r.3).filter_map(|r| coder::quick_check(&root, &r.0)).filter(|c| !c.ok).collect();
        }
        // What the model needs next: the files and their main definitions.
        let mut note = format!("Starter {} ({}). Run: {}\n", starter.id, starter.about, starter.run);
        for (rel, _, bytes, copied) in &resolved {
            if *copied {
                continue;
            }
            let syms = codeindex::outline(rel, &String::from_utf8_lossy(bytes));
            let names: Vec<&str> = syms.iter().filter(|s| !matches!(s.kind.as_str(), "selector" | "const")).map(|s| s.name.as_str()).take(16).collect();
            note.push_str(&format!("{rel}{}\n", if names.is_empty() { String::new() } else { format!(": {}", names.join(", ")) }));
        }
        Ok(ManyChange { files: list, diff, added, removed: 0, count: resolved.len(), applied: apply, undo, note, checks })
    })
    .await
}

/// The built-in notes on HTML/CSS, the DOM, canvas, React, Python and Node.
#[tauri::command]
pub fn coder_docs(query: String, max_chars: Option<usize>) -> String {
    crate::codedocs::lookup(&query, max_chars.unwrap_or(3000).clamp(500, 8000))
}

/// The starters, for the tool description.
#[tauri::command]
pub fn coder_starters() -> String {
    crate::starters::list()
}

/// The check to run after files changed: tests, build or a syntax check.
#[tauri::command]
pub async fn coder_checks(app: AppHandle, changed: Vec<String>) -> Result<Vec<coder::Check>, String> {
    let root = project(&app)?;
    blocking(move || Ok(coder::check_plan(&root, &changed))).await
}

/// Is this command allowed at all? (Blocked ones are refused before anyone is asked.)
#[tauri::command]
pub fn coder_command_check(app: AppHandle, command: String) -> Result<(), String> {
    let root = command_root(&app);
    coder::check_command(&root, &crate::terminal::cwd(&app), &command)
}

/// The folder the AI's commands must stay in: the project folder, or the terminal's home folder.
pub fn command_root(app: &AppHandle) -> PathBuf {
    project(app).unwrap_or_else(|_| crate::terminal::home_folder(app))
}

#[derive(Serialize, Clone)]
struct ServerLine {
    id: u64,
    text: String,
    err: bool,
}

#[derive(Serialize)]
pub struct ServerStarted {
    port: Option<u16>,
    output: String,
    running: bool,
}

fn server_shell(command: &str) -> Command {
    if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/D", "/S", "/C"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // As is, in one pair of quotes that /S takes off (through `arg`, Rust writes inner quotes as \",
            // which cmd doesn't understand: "my site" broke). The same as terminal.rs.
            c.raw_arg(format!("\"{command}\""));
            c.creation_flags(0x0800_0000);
        }
        #[cfg(not(windows))]
        c.arg(command);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            c.process_group(0);
        }
        c
    }
}

/// Start a local server (a dev server, `python -m http.server`) that keeps running in the project
/// folder. Waits up to about 25 seconds for it to print its address, then leaves it running.
#[tauri::command]
pub async fn coder_server_start(app: AppHandle, id: u64, command: String) -> Result<ServerStarted, String> {
    let root = project(&app)?;
    coder::check_command(&root, &root, &command)?;
    stop_server(&app);
    let app2 = app.clone();
    blocking(move || {
        let mut child = server_shell(&command)
            .current_dir(dunce::simplified(&root)) // the command prompt can't start in a "\\?\C:\..." folder
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env("NO_COLOR", "1")
            .env("FORCE_COLOR", "0")
            .env("BROWSER", "none") // dev servers shouldn't open a browser by themselves
            .spawn()
            .map_err(|e| format!("Couldn't start it: {e}"))?;
        let log = Arc::new(Mutex::new(Vec::<String>::new()));
        let read = |r: Box<dyn Read + Send>, err: bool| {
            let (log, app) = (log.clone(), app2.clone());
            std::thread::spawn(move || {
                for line in BufReader::new(r).lines().map_while(Result::ok) {
                    let _ = app.emit("coder-server-line", ServerLine { id, text: line.clone(), err });
                    let mut l = log.lock().unwrap();
                    if l.len() < 400 {
                        l.push(if err { format!("[err] {line}") } else { line });
                    }
                }
            });
        };
        read(Box::new(child.stdout.take().unwrap()), false);
        read(Box::new(child.stderr.take().unwrap()), true);
        let start = Instant::now();
        let mut port = None;
        let mut running = true;
        while start.elapsed() < Duration::from_secs(25) {
            std::thread::sleep(Duration::from_millis(200));
            if let Ok(Some(_)) = child.try_wait() {
                running = false;
                std::thread::sleep(Duration::from_millis(300));
                break;
            }
            if port.is_none() {
                port = coder::detect_port(&log.lock().unwrap().join("\n"));
            }
            if let Some(p) = port {
                // Printed its address: wait (a little) until it answers.
                let addr = std::net::SocketAddr::from(([127, 0, 0, 1], p));
                if TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok() || start.elapsed() > Duration::from_secs(20) {
                    break;
                }
            }
        }
        let output = log.lock().unwrap().join("\n");
        if running {
            // Another start may have finished meanwhile: that server ends, so none runs with nothing to stop it.
            let state = app2.state::<Agent>();
            let mut slot = state.server.lock().unwrap();
            if let Some(mut old) = slot.take() {
                crate::terminal::kill(&mut old.child);
            }
            *slot = Some(Running { child });
        } else {
            // The shell ended at once (`npm run dev &`): what it started in the background ends too.
            crate::terminal::kill(&mut child);
        }
        Ok(ServerStarted { port, output: tail(&output, 4000), running })
    })
    .await
}

fn tail(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut c = s.len() - max;
    while !s.is_char_boundary(c) {
        c += 1;
    }
    format!("…{}", &s[c..])
}

pub fn stop_server(app: &AppHandle) -> bool {
    let Some(mut r) = app.state::<Agent>().server.lock().unwrap().take() else { return false };
    crate::terminal::kill(&mut r.child);
    let _ = r.child.wait();
    true
}

#[tauri::command]
pub fn coder_server_stop(app: AppHandle) -> bool {
    stop_server(&app)
}

/// Open a local server's page in the person's browser (only this computer's addresses).
#[tauri::command]
pub fn coder_open_url(app: AppHandle, url: String) -> Result<(), String> {
    let mut u = url::Url::parse(&url).map_err(|_| "That isn't a web address.".to_string())?;
    if !matches!(u.scheme(), "http" | "https") {
        return Err("Only local web pages can be opened.".into());
    }
    match u.host_str() {
        Some("localhost") | Some("127.0.0.1") | Some("[::1]") => {}
        Some("0.0.0.0") | Some("[::]") => {
            let _ = u.set_host(Some("localhost"));
        }
        _ => return Err("Only pages on this computer (localhost) can be opened from here.".into()),
    }
    use tauri_plugin_shell::ShellExt;
    #[allow(deprecated)]
    app.shell().open(u.to_string(), None).map_err(|e| e.to_string())
}

// ---------------- Ask a folder ----------------

#[derive(Serialize, Clone)]
struct IndexProgress {
    path: String,
    done: usize,
    total: usize,
    file: String,
}

fn folders_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("folders");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn load_stored(app: &AppHandle, root: &Path) -> Option<folders::Stored> {
    let f = folders_dir(app).ok()?.join(folders::store_name(root));
    serde_json::from_slice(&std::fs::read(f).ok()?).ok()
}

fn registry(app: &AppHandle) -> Vec<Value> {
    folders_dir(app)
        .ok()
        .and_then(|d| std::fs::read(d.join("list.json")).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save_registry(app: &AppHandle, list: &[Value]) -> Result<(), String> {
    let d = folders_dir(app)?;
    std::fs::write(d.join("list.json"), serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn canonical(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path.trim()).canonicalize().map_err(|_| "That folder can't be found any more.".to_string())?;
    if !p.is_dir() {
        return Err("That isn't a folder.".into());
    }
    Ok(p)
}

fn index_for(app: &AppHandle, root: &Path) -> Result<Arc<folders::Index>, String> {
    let key = root.to_string_lossy().to_string();
    let agent = app.state::<Agent>();
    if let Some(i) = agent.indexes.lock().unwrap().get(&key) {
        return Ok(i.clone());
    }
    let stored = load_stored(app, root).filter(|s| s.version == folders::VERSION).ok_or("This folder hasn't been read yet. Open Ask a folder and press Update.")?;
    let idx = Arc::new(folders::Index::build(stored));
    agent.indexes.lock().unwrap().insert(key, idx.clone());
    Ok(idx)
}

#[tauri::command]
pub async fn folder_pick(app: AppHandle) -> Result<Option<String>, String> {
    let picked = app.dialog().file().set_title("Choose a folder").blocking_pick_folder();
    let Some(f) = picked else { return Ok(None) };
    let p = f.into_path().map_err(|e| e.to_string())?;
    Ok(Some(canonical(&p.to_string_lossy())?.to_string_lossy().to_string()))
}

/// Read the folder (only files that changed since last time) and keep its index.
/// Sends `folder-index` events while it works.
#[tauri::command]
pub async fn folder_index(app: AppHandle, path: String) -> Result<folders::Summary, String> {
    let root = canonical(&path)?;
    let key = root.to_string_lossy().to_string();
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let agent = app.state::<Agent>();
        let mut running = agent.indexing.lock().unwrap();
        if running.contains_key(&key) {
            return Err("This folder is already being read.".into());
        }
        running.insert(key.clone(), cancel.clone());
    }
    let app2 = app.clone();
    let key2 = key.clone();
    let result = blocking(move || {
        let old = load_stored(&app2, &root);
        let mut last = Instant::now() - Duration::from_secs(1);
        let mut progress = |done: usize, total: usize, file: &str| {
            if last.elapsed() > Duration::from_millis(150) || done == total {
                last = Instant::now();
                let _ = app2.emit("folder-index", IndexProgress { path: key2.clone(), done, total, file: file.to_string() });
            }
        };
        let extract = |name: &str, bytes: &[u8]| crate::docs::read(name, bytes).ok().filter(|d| !d.scanned).map(|d| d.text);
        let (stored, sum) = folders::update(&root, old, &extract, &mut progress, &cancel)?;
        let file = folders_dir(&app2)?.join(folders::store_name(&root));
        std::fs::write(&file, serde_json::to_vec(&stored).map_err(|e| e.to_string())?).map_err(|e| format!("Couldn't save the index: {e}"))?;
        let updated = stored.updated;
        let idx = Arc::new(folders::Index::build(stored));
        app2.state::<Agent>().indexes.lock().unwrap().insert(key2.clone(), idx);
        let mut list = registry(&app2);
        list.retain(|v| v["path"].as_str() != Some(key2.as_str()));
        let name = root.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| key2.clone());
        list.insert(0, json!({ "path": key2, "name": name, "files": sum.files, "chunks": sum.chunks, "skipped": sum.skipped, "updated": updated }));
        save_registry(&app2, &list)?;
        Ok(sum)
    })
    .await;
    app.state::<Agent>().indexing.lock().unwrap().remove(&key);
    result
}

#[tauri::command]
pub fn folder_cancel(app: AppHandle, path: String) {
    if let Some(flag) = app.state::<Agent>().indexing.lock().unwrap().get(path.trim()) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
pub fn folder_list(app: AppHandle) -> Vec<Value> {
    registry(&app)
}

#[tauri::command]
pub fn folder_forget(app: AppHandle, path: String) -> Result<(), String> {
    let mut list = registry(&app);
    list.retain(|v| v["path"].as_str() != Some(path.as_str()));
    save_registry(&app, &list)?;
    app.state::<Agent>().indexes.lock().unwrap().remove(&path);
    let _ = std::fs::remove_file(folders_dir(&app)?.join(folders::store_name(Path::new(&path))));
    Ok(())
}

/// The best pieces of the folder for a question, as many as fit in `max_chars`.
#[tauri::command]
pub async fn folder_search(app: AppHandle, path: String, query: String, max_chars: usize, k: Option<usize>) -> Result<Vec<folders::Hit>, String> {
    let root = canonical(&path)?;
    blocking(move || {
        let idx = index_for(&app, &root)?;
        Ok(folders::fit(idx.search(&query, k.unwrap_or(12).clamp(1, 40)), max_chars.clamp(500, 60_000)))
    })
    .await
}

/// The biggest file a watched-folder workflow reads (folder_new_files).
const NEW_FILE_MAX: u64 = 50 * 1024 * 1024;

/// One of the person's folders (one they added under Ask a folder), checked and made canonical.
fn added_folder(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let root = canonical(path)?;
    let added = registry(app).iter().filter_map(|v| v["path"].as_str().map(str::to_string)).any(|p| canonical(&p).ok().as_deref() == Some(root.as_path()));
    if !added {
        return Err("Add this folder under Ask a folder first.".into());
    }
    Ok(root)
}

/// The names of the readable files in one of the person's folders, or null when there are more than `max`
/// (a workflow keeps them, so that a file moved in later is new by its name: folder_new_files `known`).
#[tauri::command]
pub async fn folder_names(app: AppHandle, path: String, max: Option<usize>) -> Result<Option<Vec<String>>, String> {
    let root = added_folder(&app, &path)?;
    let max = max.unwrap_or(5000).clamp(1, 20_000);
    blocking(move || Ok(folders::names(&root, max))).await
}

/// 0.8 (workflows that start when files arrive): the readable files of one of the person's folders
/// (one they added under Ask a folder) that arrived or changed after `since` (ms; `done`: the ones already
/// handled at that very time), or whose names aren't in `known`, oldest first, at most 10. Files changed
/// in the last 5 seconds wait (they may still be being written). With `read`, each comes with its text
/// (PDF and Word read like the index does), up to 100,000 characters each.
#[tauri::command]
pub async fn folder_new_files(app: AppHandle, path: String, since: u64, done: Option<Vec<String>>, read: Option<bool>, known: Option<Vec<String>>) -> Result<Vec<Value>, String> {
    let root = added_folder(&app, &path)?;
    let read = read.unwrap_or(false);
    blocking(move || {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        let done = done.unwrap_or_default();
        let known: Option<std::collections::HashSet<String>> = known.map(|k| k.into_iter().collect());
        let list = folders::fresh(&root, since, &done, known.as_ref(), now.saturating_sub(5000), 10);
        Ok(list
            .into_iter()
            .map(|f| {
                let mut v = json!({ "rel": f.rel, "mtime": f.mtime, "size": f.size });
                if read {
                    // Checked again now, not only when the folder was listed: still inside the folder once
                    // links are followed, still a file, and not too big to read.
                    let bytes = coder::inside(&root, &f.rel)
                        .ok()
                        .filter(|p| std::fs::metadata(p).is_ok_and(|m| m.is_file() && m.len() <= NEW_FILE_MAX))
                        .and_then(|p| std::fs::read(p).ok())
                        .filter(|b| b.len() as u64 <= NEW_FILE_MAX);
                    let text = match bytes {
                        Some(bytes) if f.kind == "text" => Some(String::from_utf8_lossy(&bytes).into_owned()),
                        Some(bytes) => crate::docs::read(&f.rel, &bytes).ok().filter(|d| !d.scanned).map(|d| d.text),
                        None => None,
                    };
                    match text {
                        Some(t) => v["text"] = json!(t.chars().take(100_000).collect::<String>()),
                        None => v["unreadable"] = json!(true),
                    }
                }
                v
            })
            .collect())
    })
    .await
}

/// Open one of the folder's files in the app that normally opens it.
#[tauri::command]
pub fn folder_open_file(app: AppHandle, path: String, rel: String) -> Result<(), String> {
    // Only in a folder the person added (the page could otherwise open any file anywhere).
    let root = added_folder(&app, &path)?;
    let file = coder::inside(&root, &rel)?;
    if !file.is_file() {
        return Err("That file isn't there any more.".into());
    }
    // A program or script would run, not open: show it in its folder instead (n-security).
    if folders::runs_as_program(&file) {
        let dir = file.parent().unwrap_or(&root);
        open::that_detached(dir).map_err(|e| format!("Couldn't open its folder: {e}"))?;
        return Err("This file is a program or script, so New Horizon opened its folder instead of running it.".into());
    }
    open::that_detached(&file).map_err(|e| format!("Couldn't open it: {e}"))
}

// ---------------- the Plugins page (0.7.0) ----------------

fn mcp_text(app: &AppHandle) -> Result<(std::path::PathBuf, String), String> {
    let path = crate::config_file(app, "mcp.json")?;
    let text = crate::store::read_file(&path).unwrap_or_default();
    Ok((path, text))
}

fn save_mcp(path: &std::path::Path, text: &str) -> Result<(), String> {
    crate::store::write_file(path, text.as_bytes(), false).map_err(|e| e.to_string())
}

/// Everything the Plugins page shows: the catalog (with what's added) and the person's plugins.
#[tauri::command]
pub fn plugin_catalog(app: AppHandle) -> Result<Value, String> {
    let (_, text) = mcp_text(&app)?;
    let v: Value = serde_json::from_str(&text).unwrap_or(json!({}));
    let cfg: mcp::Config = serde_json::from_str(&text).unwrap_or_default();
    let base = crate::runtimes::base();
    let ready = |k: Option<crate::runtimes::Kind>| match (k, base) {
        (None, _) => true,
        (Some(k), Some(b)) => crate::runtimes::ready(b, k),
        _ => false,
    };
    let catalog: Vec<Value> = crate::catalog::CATALOG
        .iter()
        .filter(|e| !e.hidden)
        .map(|e| {
            let added = cfg.servers.get(e.id);
            let rt = e.runtime();
            // First download: the plugin, plus Node.js or uv (and Python) if the app doesn't have them yet.
            let first_mb = if matches!(e.kind, crate::catalog::Kind::Builtin) {
                0
            } else {
                e.mb + if ready(rt) { 0 } else { rt.and_then(crate::runtimes::build).map(|b| b.mb).unwrap_or(0) + if rt == Some(crate::runtimes::Kind::Uv) { 30 } else { 0 } }
            };
            json!({
                "id": e.id, "name": e.name, "about": e.about, "category": e.category, "icon": e.icon,
                "source": e.source(), "internet": e.internet, "needs_folder": e.needs_folder(), "sign_in": e.sign_in(),
                "keys": e.keys.iter().map(|k| json!({ "env": k.env, "label": k.label, "url": k.url, "optional": k.optional })).collect::<Vec<_>>(),
                "download_mb": first_mb,
                "added": added.is_some(), "on": added.map(|s| !s.disabled).unwrap_or(false),
            })
        })
        .collect();
    let mut yours: Vec<Value> = cfg
        .servers
        .iter()
        .map(|(name, s)| {
            let meta = &v["plugins"][name];
            let cat = crate::catalog::entry(meta["catalog"].as_str().unwrap_or(name));
            let label = meta["name"].as_str().map(String::from).or(cat.map(|c| c.name.to_string())).unwrap_or_else(|| name.clone());
            let about = meta["about"].as_str().map(String::from).or(cat.map(|c| c.about.to_string())).unwrap_or_else(|| "Added in the settings file.".into());
            let icon = meta["icon"].as_str().or(cat.map(|c| c.icon)).unwrap_or("🧩");
            let source = meta["source"].as_str().or(cat.map(|c| c.source())).unwrap_or("settings");
            json!({ "server": name, "name": label, "about": about, "icon": icon, "source": source, "on": !s.disabled, "catalog": cat.map(|c| c.id) })
        })
        .collect();
    yours.sort_by(|a, b| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase()));
    Ok(json!({ "catalog": catalog, "yours": yours }))
}

/// Adds a catalog plugin, switched on. Returns the server's name in the settings.
#[tauri::command]
pub fn plugin_add(app: AppHandle, id: String, folder: Option<String>, keys: Option<HashMap<String, String>>) -> Result<String, String> {
    let (path, text) = mcp_text(&app)?;
    let keys = keys.unwrap_or_default();
    let next = crate::catalog::add(&text, &id, folder.as_deref(), &keys)?;
    // The keys typed on the card go to the password store, not into mcp.json (secrets.rs, 0.7.1).
    let (next, _) = crate::secrets::sweep(&next, &keys.keys().cloned().collect::<Vec<_>>())?;
    save_mcp(&path, &next)?;
    crate::permissions::forget(&id); // a new program under this name asks again
    Ok(id)
}

/// Adds a plugin found in the MCP Registry, switched on. Returns the server's name in the settings.
#[tauri::command]
pub fn plugin_add_found(app: AppHandle, card: Value, keys: Option<HashMap<String, String>>) -> Result<String, String> {
    let (path, text) = mcp_text(&app)?;
    let keys = keys.unwrap_or_default();
    let (next, server) = crate::catalog::add_from_registry(&text, &card, &keys)?;
    // Every value typed on the card except ones the registry marks as not secret (a region, a name).
    let typed: Vec<String> = card["keys"]
        .as_array()
        .map(|a| a.iter().filter(|k| k["secret"].as_bool() != Some(false) || crate::secrets::secret_name(k["env"].as_str().unwrap_or(""))).filter_map(|k| k["env"].as_str().map(String::from)).collect())
        .unwrap_or_default();
    let (next, _) = crate::secrets::sweep(&next, &typed)?;
    save_mcp(&path, &next)?;
    crate::permissions::forget(&server); // a new program under this name asks again
    Ok(server)
}

/// Removes a plugin from the settings (a made plugin's file stays, so it can be added back by asking again).
#[tauri::command]
pub fn plugin_remove(app: AppHandle, state: tauri::State<'_, crate::AppState>, server: String) -> Result<(), String> {
    let (path, text) = mcp_text(&app)?;
    let accounts = serde_json::from_str::<Value>(&text).map(|v| crate::secrets::accounts_in(&v["servers"][&server])).unwrap_or_default();
    let next = crate::catalog::remove_server(&text, &server)?;
    save_mcp(&path, &next)?;
    // Its keys go too (secrets.rs). A key another plugin still names stays.
    let still: Value = serde_json::from_str(&next).unwrap_or_default();
    let named: Vec<String> = still["servers"].as_object().map(|m| m.values().flat_map(crate::secrets::accounts_in).collect()).unwrap_or_default();
    for a in accounts.iter().filter(|a| !named.contains(a)) {
        let _ = crate::secrets::forget(a);
    }
    state.mcp.lock().unwrap_or_else(|e| e.into_inner()).remove(&server);
    crate::permissions::forget(&server);
    Ok(())
}

/// Searches the official MCP Registry for more plugins.
#[tauri::command]
pub async fn plugin_search(query: String) -> Result<Vec<Value>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::catalog::search_registry(&query)).await.map_err(|e| e.to_string())?
}

/// Where a plugin's keys are kept (secrets.rs, 0.7.1): "system" (the computer's password store) or
/// "file" (a private file, on a Linux computer without one). Asked when a key form opens.
#[tauri::command(async)]
pub fn plugin_keys_where() -> &'static str {
    crate::secrets::where_kept()
}

/// While a plugin gets ready the first time: what is downloading, and how far along.
#[tauri::command]
pub fn plugin_progress() -> Value {
    match crate::runtimes::progress() {
        Some((name, done, total)) => json!({ "what": name, "done": done, "total": total }),
        None => Value::Null,
    }
}

#[tauri::command]
pub fn mcp_set_enabled(app: AppHandle, server: String, enabled: bool) -> Result<(), String> {
    let path = crate::config_file(&app, "mcp.json")?;
    let text = crate::store::read_file(&path).ok_or_else(|| "There are no plugin settings yet.".to_string())?;
    let next = mcp::set_disabled(&text, &server, !enabled)?;
    if !enabled {
        crate::permissions::forget(&server);
    }
    crate::store::write_file(&path, next.as_bytes(), false).map_err(|e| e.to_string())
}
