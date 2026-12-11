//! Commands for New Horizon Coder (coder.rs), Ask a folder (folders.rs) and one-click plugins
//! (mcp.rs presets). The logic lives in those files; this one connects it to the app window.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::coder::{self, Edit};
use crate::folders;
use crate::mcp;

#[derive(Default)]
pub struct Agent {
    server: Mutex<Option<Running>>,
    indexes: Mutex<HashMap<String, Arc<folders::Index>>>,
    indexing: Mutex<HashMap<String, Arc<AtomicBool>>>,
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

/// Preview (apply = false) or make (apply = true) a change to one file. See coder::change.
#[tauri::command]
pub async fn coder_change(
    app: AppHandle,
    path: String,
    content: Option<String>,
    edits: Option<Vec<Edit>>,
    apply: bool,
    allow_outside: Option<String>,
) -> Result<coder::Change, String> {
    let root = project(&app)?;
    blocking(move || coder::change(&root, &path, content, edits, apply, allow_outside.as_deref())).await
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
        c.args(["/D", "/S", "/C", command]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000);
        }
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
            *app2.state::<Agent>().server.lock().unwrap() = Some(Running { child });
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

#[tauri::command]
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

/// Open one of the folder's files in the app that normally opens it.
#[tauri::command]
pub fn folder_open_file(path: String, rel: String) -> Result<(), String> {
    let root = canonical(&path)?;
    let file = coder::inside(&root, &rel)?;
    if !file.is_file() {
        return Err("That file isn't there any more.".into());
    }
    open::that_detached(&file).map_err(|e| format!("Couldn't open it: {e}"))
}

// ---------------- one-click plugins ----------------

/// The plugins that can be added with one click, whether this computer can run each, and
/// whether it is already added (and switched on).
#[tauri::command]
pub fn mcp_presets(app: AppHandle) -> Result<Value, String> {
    let text = std::fs::read_to_string(crate::config_file(&app, "mcp.json")?).unwrap_or_default();
    let cfg: mcp::Config = serde_json::from_str(&text).unwrap_or_default();
    let mut runners: HashMap<&str, bool> = HashMap::new();
    let list: Vec<Value> = mcp::PRESETS
        .iter()
        .map(|p| {
            let has = *runners.entry(p.runner).or_insert_with(|| mcp::has_program(p.runner));
            let added = cfg.servers.get(p.id);
            json!({
                "id": p.id, "name": p.name, "about": p.about, "runner": p.runner, "internet": p.internet,
                "needs_folder": p.args.contains(&"{folder}"), "available": has,
                "added": added.is_some(), "on": added.map(|s| !s.disabled).unwrap_or(false),
            })
        })
        .collect();
    let servers: Vec<Value> = cfg.servers.iter().map(|(name, s)| json!({ "name": name, "on": !s.disabled })).collect();
    Ok(json!({ "presets": list, "servers": servers }))
}

#[tauri::command]
pub fn mcp_add_preset(app: AppHandle, id: String, folder: Option<String>) -> Result<(), String> {
    let path = crate::config_file(&app, "mcp.json")?;
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let next = mcp::add_preset(&text, &id, folder.as_deref())?;
    std::fs::write(path, next).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mcp_set_enabled(app: AppHandle, server: String, enabled: bool) -> Result<(), String> {
    let path = crate::config_file(&app, "mcp.json")?;
    let text = std::fs::read_to_string(&path).map_err(|_| "There are no plugin settings yet.".to_string())?;
    let next = mcp::set_disabled(&text, &server, !enabled)?;
    std::fs::write(path, next).map_err(|e| e.to_string())
}
