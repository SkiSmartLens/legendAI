//! Runtimes for plugins, so adding a plugin never asks the person to install anything (0.7.0).
//!
//! Most MCP plugins are published for Node.js (`npx`) or Python (`uvx`). Before 0.7.0 the plugins
//! panel said "Needs Node.js on this computer" and left it to the person. Now New Horizon keeps its own
//! copies in app data `runtimes/`, fetched the first time a plugin needs one:
//!
//! - Node.js: the official build from nodejs.org (LTS, pinned below with its SHA-256 from
//!   SHASUMS256.txt). About 40-65 MB once.
//! - uv: Astral's single-file Python package runner from its GitHub release (pinned with the
//!   release's .sha256 files). uv fetches its own Python the first time a Python plugin starts
//!   (`UV_PYTHON_PREFERENCE=only-managed`), so the person's own Python, if any, is never touched.
//!
//! Every download is checked against the pinned SHA-256 before it is unpacked, and unpacked into a
//! temporary folder that gets its final name only when complete. Nothing outside app data is changed:
//! no PATH edits, no installers. The person's own Node.js or uv is never used (a known version every
//! time, and an old one on the computer can't break a plugin).
//!
//! Plugin processes get these first on PATH, and caches inside `runtimes/` (`env_for`).

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use sha2::{Digest, Sha256};

/// Where app data lives, set once at startup (lib.rs setup). Tests set their own.
static BASE: OnceLock<PathBuf> = OnceLock::new();
/// One download at a time per runtime (two plugins added at once wait for the same copy).
static LOCK: Mutex<()> = Mutex::new(());
/// Progress of the runtime being fetched: (name, bytes so far, total). Read by the plugins page.
static PROGRESS: Mutex<Option<(&'static str, u64, u64)>> = Mutex::new(None);

pub fn init(app_data: PathBuf) {
    let _ = BASE.set(app_data);
}

pub fn base() -> Option<&'static Path> {
    BASE.get().map(|p| p.as_path())
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Node,
    Uv,
}

pub struct Build {
    pub url: &'static str,
    pub sha256: &'static str,
    /// Approximate download size, for the page ("about 41 MB, once").
    pub mb: u32,
    /// The folder inside the archive that holds everything ("" = the archive's top level).
    pub inner: &'static str,
}

pub const NODE_VERSION: &str = "26.15.0";
pub const UV_VERSION: &str = "0.13.15";

// Node.js 26.15.0 LTS "Lithium" (Dec 7 2026). SHA-256 from https://nodejs.org/dist/v26.15.0/SHASUMS256.txt
// (read Dec 12 2026). Windows comes as .zip, the others as .tar.gz (we have gzip, not xz).
const NODE_WIN_X64: Build = Build { url: "https://nodejs.org/dist/v26.15.0/node-v26.15.0-win-x64.zip", sha256: "879421a4c4fc4c77a55c8e12ac1e1dadb3c4d4a52292d89d86a853468ba97f53", mb: 41, inner: "node-v26.15.0-win-x64" };
const NODE_WIN_ARM64: Build = Build { url: "https://nodejs.org/dist/v26.15.0/node-v26.15.0-win-arm64.zip", sha256: "bc314197252db356d936f0e3d9c5e6f7fe3440769d1e34360994dae99cbdf32b", mb: 38, inner: "node-v26.15.0-win-arm64" };
const NODE_MAC_ARM64: Build = Build { url: "https://nodejs.org/dist/v26.15.0/node-v26.15.0-darwin-arm64.tar.gz", sha256: "6de622de10ad1bd66a25d6d5d9cef09aafc9b9985a79e83dfa0d52f0c93be406", mb: 58, inner: "node-v26.15.0-darwin-arm64" };
const NODE_MAC_X64: Build = Build { url: "https://nodejs.org/dist/v26.15.0/node-v26.15.0-darwin-x64.tar.gz", sha256: "4cb7bb2d4757f21159359588d340a77df31c6055af4948e0891de910474f7f06", mb: 60, inner: "node-v26.15.0-darwin-x64" };
const NODE_LINUX_X64: Build = Build { url: "https://nodejs.org/dist/v26.15.0/node-v26.15.0-linux-x64.tar.gz", sha256: "a531f5c08156828506cb0db029ef0ed4c4411482a2961763bcb1408ff2dbc0c0", mb: 64, inner: "node-v26.15.0-linux-x64" };
const NODE_LINUX_ARM64: Build = Build { url: "https://nodejs.org/dist/v26.15.0/node-v26.15.0-linux-arm64.tar.gz", sha256: "7fee839b2ac4e5f1ed4cf56c2e484b317e9ca8e06b7829fa10ba465a98251e67", mb: 62, inner: "node-v26.15.0-linux-arm64" };

// uv 0.13.15 (the latest release on Dec 12 2026). SHA-256 from the release's <file>.sha256 assets.
const UV_WIN_X64: Build = Build { url: "https://github.com/astral-sh/uv/releases/download/0.13.15/uv-x86_64-pc-windows-msvc.zip", sha256: "acd56d3aa1f34368c52f7f5d3230abdf3e17f43247c396c0096821f5219b5c6c", mb: 21, inner: "" };
const UV_MAC_ARM64: Build = Build { url: "https://github.com/astral-sh/uv/releases/download/0.13.15/uv-aarch64-apple-darwin.tar.gz", sha256: "fd5de59c5e2bb987ee79ecfc4176973a0ad0befa8a8833e2dbf09a17678a6c21", mb: 18, inner: "uv-aarch64-apple-darwin" };
const UV_MAC_X64: Build = Build { url: "https://github.com/astral-sh/uv/releases/download/0.13.15/uv-x86_64-apple-darwin.tar.gz", sha256: "75e3ab5a3697d6dcc63c1a164d22e1737b7f3d14f81ee0a139eae6727f95def5", mb: 19, inner: "uv-x86_64-apple-darwin" };
const UV_LINUX_X64: Build = Build { url: "https://github.com/astral-sh/uv/releases/download/0.13.15/uv-x86_64-unknown-linux-gnu.tar.gz", sha256: "0bfe1e1319fcf977189b2cae1e39de6525f9412714a580b5c6d209d03e7dceab", mb: 20, inner: "uv-x86_64-unknown-linux-gnu" };
const UV_LINUX_ARM64: Build = Build { url: "https://github.com/astral-sh/uv/releases/download/0.13.15/uv-aarch64-unknown-linux-gnu.tar.gz", sha256: "9c7ffc5ef480251577f6388ef1c09b5d717a61df5b23bdbd03ebf63ee9102767", mb: 19, inner: "uv-aarch64-unknown-linux-gnu" };

/// The build for this computer, if there is one.
pub fn build(kind: Kind) -> Option<&'static Build> {
    let arm = cfg!(target_arch = "aarch64");
    Some(match (kind, std::env::consts::OS, arm) {
        (Kind::Node, "windows", false) => &NODE_WIN_X64,
        (Kind::Node, "windows", true) => &NODE_WIN_ARM64,
        (Kind::Node, "macos", true) => &NODE_MAC_ARM64,
        (Kind::Node, "macos", false) => &NODE_MAC_X64,
        (Kind::Node, "linux", false) => &NODE_LINUX_X64,
        (Kind::Node, "linux", true) => &NODE_LINUX_ARM64,
        (Kind::Uv, "windows", false) => &UV_WIN_X64,
        (Kind::Uv, "macos", true) => &UV_MAC_ARM64,
        (Kind::Uv, "macos", false) => &UV_MAC_X64,
        (Kind::Uv, "linux", false) => &UV_LINUX_X64,
        (Kind::Uv, "linux", true) => &UV_LINUX_ARM64,
        _ => return None,
    })
}

/// Which runtime a plugin command needs: `npx`/`node`/`npm` -> Node, `uvx`/`uv` -> uv.
pub fn needed_by(command: &str) -> Option<Kind> {
    let name = Path::new(command).file_stem().and_then(|s| s.to_str()).unwrap_or(command).to_ascii_lowercase();
    match name.as_str() {
        "npx" | "node" | "npm" => Some(Kind::Node),
        "uvx" | "uv" => Some(Kind::Uv),
        _ => None,
    }
}

fn label(kind: Kind) -> &'static str {
    match kind {
        Kind::Node => "Node.js",
        Kind::Uv => "Python tools",
    }
}

fn root(base: &Path) -> PathBuf {
    base.join("runtimes")
}

/// The folder a runtime is unpacked into (versioned: a new version sits beside the old one).
pub fn home(base: &Path, kind: Kind) -> PathBuf {
    match kind {
        Kind::Node => root(base).join(format!("node-{NODE_VERSION}")),
        Kind::Uv => root(base).join(format!("uv-{UV_VERSION}")),
    }
}

/// The folder with the runtime's programs (what goes first on PATH).
pub fn bin_dir(base: &Path, kind: Kind) -> PathBuf {
    let h = home(base, kind);
    match kind {
        Kind::Node if !cfg!(windows) => h.join("bin"),
        _ => h,
    }
}

/// The full path of `program` (npx, node, uvx...) inside our runtime.
pub fn program(base: &Path, kind: Kind, program: &str) -> PathBuf {
    let stem = Path::new(program).file_stem().and_then(|s| s.to_str()).unwrap_or(program).to_ascii_lowercase();
    let file = if cfg!(windows) {
        match (kind, stem.as_str()) {
            (Kind::Node, "node") => "node.exe".to_string(),
            (Kind::Node, s) => format!("{s}.cmd"), // npx.cmd, npm.cmd
            (Kind::Uv, s) => format!("{s}.exe"),
        }
    } else {
        stem
    };
    bin_dir(base, kind).join(file)
}

pub fn ready(base: &Path, kind: Kind) -> bool {
    home(base, kind).join(".nh-complete").is_file()
}

/// Bytes downloaded so far of the runtime being fetched, for the plugins page.
pub fn progress() -> Option<(&'static str, u64, u64)> {
    *PROGRESS.lock().unwrap_or_else(|e| e.into_inner())
}

/// Makes sure `kind` is unpacked in app data, downloading it first if needed. Blocks.
pub fn ensure(base: &Path, kind: Kind) -> Result<PathBuf, String> {
    if ready(base, kind) {
        return Ok(bin_dir(base, kind));
    }
    let _one = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if ready(base, kind) {
        return Ok(bin_dir(base, kind)); // fetched while we waited
    }
    let b = build(kind).ok_or_else(|| format!("New Horizon can't get {} for this kind of computer yet.", label(kind)))?;
    let dir = root(base);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let archive = dir.join(format!("download-{}", b.url.rsplit('/').next().unwrap_or("runtime")));
    let name = label(kind);
    let result = (|| {
        fetch(b.url, &archive, b.sha256, name)?;
        unpack(&archive, &dir, &home(base, kind), b.inner)
    })();
    let _ = std::fs::remove_file(&archive);
    *PROGRESS.lock().unwrap_or_else(|e| e.into_inner()) = None;
    result.map_err(|e| format!("Couldn't get {name} ready for plugins: {e}"))?;
    Ok(bin_dir(base, kind))
}

/// Downloads `url` to `to`, checking the SHA-256 as it goes.
fn fetch(url: &str, to: &Path, sha256: &str, name: &'static str) -> Result<(), String> {
    // A local test server is reached directly; everything else goes through any proxy the computer sets.
    let local = url.starts_with("http://127.0.0.1:");
    let resp = ureq::AgentBuilder::new()
        .try_proxy_from_env(!local)
        .timeout_connect(std::time::Duration::from_secs(30))
        .timeout_read(std::time::Duration::from_secs(60))
        .build()
        .get(url)
        .call()
        .map_err(|e| format!("the download didn't start ({e}). Check the internet connection and try again"))?;
    let total: u64 = resp.header("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    let mut reader = resp.into_reader();
    let mut file = std::fs::File::create(to).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    let mut done = 0u64;
    loop {
        let n = reader.read(&mut buf).map_err(|e| format!("the download stopped ({e})"))?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        *PROGRESS.lock().unwrap_or_else(|e| e.into_inner()) = Some((name, done, total));
    }
    file.flush().map_err(|e| e.to_string())?;
    let got = hex::encode(hash.finalize());
    if !got.eq_ignore_ascii_case(sha256) {
        return Err("the download didn't match its published checksum, so it wasn't used".into());
    }
    Ok(())
}

/// Unpacks a .zip or .tar.gz into a temporary folder, then renames `inner` to `dest`.
fn unpack(archive: &Path, dir: &Path, dest: &Path, inner: &str) -> Result<(), String> {
    let tmp = dir.join(format!(".unpack-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let name = archive.to_string_lossy().to_ascii_lowercase();
    if name.ends_with(".zip") {
        let f = std::fs::File::open(archive).map_err(|e| e.to_string())?;
        let mut z = zip::ZipArchive::new(f).map_err(|e| e.to_string())?;
        for i in 0..z.len() {
            let mut entry = z.by_index(i).map_err(|e| e.to_string())?;
            let Some(rel) = entry.enclosed_name() else { continue }; // never outside the folder
            let out = tmp.join(rel);
            if entry.is_dir() {
                std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
                continue;
            }
            if let Some(p) = out.parent() {
                std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }
            let mut w = std::fs::File::create(&out).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut w).map_err(|e| e.to_string())?;
            #[cfg(unix)]
            if let Some(mode) = entry.unix_mode() {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&out, std::fs::Permissions::from_mode(mode));
            }
        }
    } else {
        let f = std::fs::File::open(archive).map_err(|e| e.to_string())?;
        let mut t = tar::Archive::new(flate2::read::GzDecoder::new(f));
        t.set_preserve_permissions(true);
        // `unpack` refuses entries that would land outside the folder (absolute paths, "..").
        t.unpack(&tmp).map_err(|e| e.to_string())?;
    }
    let from = if inner.is_empty() { tmp.clone() } else { tmp.join(inner) };
    if !from.is_dir() {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err("the download wasn't laid out as expected".into());
    }
    std::fs::write(from.join(".nh-complete"), b"ok").map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(dest);
    std::fs::rename(&from, dest).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(&tmp);
    Ok(())
}

/// Environment for a plugin process: our runtimes first on PATH, their caches in app data.
pub fn env_for(base: &Path) -> Vec<(String, std::ffi::OsString)> {
    let r = root(base);
    let mut dirs: Vec<PathBuf> = vec![];
    for k in [Kind::Node, Kind::Uv] {
        if ready(base, k) {
            dirs.push(bin_dir(base, k));
        }
    }
    let now = std::env::var_os("PATH").unwrap_or_default();
    dirs.extend(std::env::split_paths(&now));
    let mut v: Vec<(String, std::ffi::OsString)> = vec![];
    if let Ok(p) = std::env::join_paths(dirs) {
        v.push(("PATH".into(), p));
    }
    let set = |v: &mut Vec<(String, std::ffi::OsString)>, k: &str, p: PathBuf| v.push((k.into(), p.into_os_string()));
    set(&mut v, "npm_config_cache", r.join("npm-cache"));
    v.push(("npm_config_update_notifier".into(), "false".into()));
    v.push(("npm_config_fund".into(), "false".into()));
    v.push(("npm_config_audit".into(), "false".into()));
    v.push(("npm_config_loglevel".into(), "error".into()));
    set(&mut v, "UV_CACHE_DIR", r.join("uv-cache"));
    set(&mut v, "UV_TOOL_DIR", r.join("uv-tools"));
    set(&mut v, "UV_PYTHON_INSTALL_DIR", r.join("python"));
    v.push(("UV_PYTHON_PREFERENCE".into(), "only-managed".into()));
    // Python 3.13 for every plugin: uv otherwise takes the newest Python (3.15 in Dec 2026), for which
    // many packages have no ready-made parts yet (markitdown's onnxruntime stops at 3.14), so the plugin
    // can't install. 3.13 is the version nearly every plugin is published and tested for.
    v.push(("UV_PYTHON".into(), "3.13".into()));
    v.push(("UV_NO_PROGRESS".into(), "1".into()));
    v
}

/// The program to start for a plugin's command, and arguments that go before the plugin's own:
/// `npx` is Node.js running npm's npx script (no .cmd shim, so nothing goes through `cmd /C` on
/// Windows), `node` is Node.js, `uvx`/`uv` are uv's programs.
pub fn launch(base: &Path, kind: Kind, command: &str) -> (PathBuf, Vec<String>) {
    let h = home(base, kind);
    let stem = Path::new(command).file_stem().and_then(|s| s.to_str()).unwrap_or(command).to_ascii_lowercase();
    match kind {
        Kind::Node => {
            let node = if cfg!(windows) { h.join("node.exe") } else { h.join("bin").join("node") };
            let npm_bin = if cfg!(windows) { h.join("node_modules").join("npm").join("bin") } else { h.join("lib").join("node_modules").join("npm").join("bin") };
            match stem.as_str() {
                "npx" => (node, vec![npm_bin.join("npx-cli.js").to_string_lossy().into_owned()]),
                "npm" => (node, vec![npm_bin.join("npm-cli.js").to_string_lossy().into_owned()]),
                _ => (node, vec![]),
            }
        }
        Kind::Uv => (program(base, kind, &stem), vec![]),
    }
}

/// What `npx -y <package> <args…>` asks for: the npm package and the plugin's own arguments.
/// None for anything else npx can be given (a path, a URL, a git repository, other flags); npx runs those.
pub fn npx_package(args: &[String]) -> Option<(String, Vec<String>)> {
    let mut i = 0;
    while args.get(i).is_some_and(|a| a == "-y" || a == "--yes") {
        i += 1;
    }
    let spec = args.get(i)?;
    let plain = !spec.is_empty()
        && !spec.starts_with(['-', '.', '/', '~'])
        && !spec.contains([':', '\\', ' '])
        && spec.matches('/').count() == usize::from(spec.starts_with('@'));
    plain.then(|| (spec.clone(), args[i + 1..].to_vec()))
}

/// "@scope/name@1.2.3" -> "@scope/name", "name@1.2.3" -> "name".
pub fn package_name(spec: &str) -> &str {
    match spec.get(1..).and_then(|s| s.find('@')) {
        Some(i) => &spec[..i + 1],
        None => spec,
    }
}

/// The program a package's package.json names to run, picked the way npx picks it:
/// its only one, or else the one named after the package.
pub fn pick_bin(pkg: &serde_json::Value, name: &str) -> Option<String> {
    match &pkg["bin"] {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Object(m) if m.len() == 1 => m.values().next()?.as_str().map(String::from),
        serde_json::Value::Object(m) => {
            let short = name.rsplit('/').next().unwrap_or(name);
            m.get(short)?.as_str().map(String::from)
        }
        _ => None,
    }
}

fn plugin_dir(base: &Path, spec: &str) -> PathBuf {
    root(base).join("npm-plugins").join(spec.replace(['/', '\\', ':'], "+"))
}

/// Installs an npm plugin into its own folder in app data (once; a package with no version is looked
/// at again after a week) and returns the script Node.js runs for it. This is what npx does, done by
/// the app itself: npx starts the plugin through `cmd` on Windows, which fails when a folder name has
/// a space in it (a user name like "Jane Smith"), so New Horizon runs the script with Node.js directly.
pub fn npm_plugin(base: &Path, spec: &str) -> Result<PathBuf, String> {
    let name = package_name(spec);
    let dir = plugin_dir(base, spec);
    let pkg_dir = |d: &Path| name.split('/').fold(d.join("node_modules"), |p, part| p.join(part));
    let pinned = spec.len() > name.len();
    let marker = dir.join(".nh-installed");
    let fresh = pkg_dir(&dir).join("package.json").is_file()
        && marker.is_file()
        && (pinned
            || std::fs::metadata(&marker)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age.as_secs() < 7 * 24 * 3600));
    if !fresh {
        if let Err(e) = npm_install(base, spec, &dir) {
            if !marker.is_file() {
                return Err(e); // nothing older to fall back on
            }
        }
    }
    let pd = pkg_dir(&dir);
    let pkg: serde_json::Value = std::fs::read_to_string(pd.join("package.json"))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .ok_or_else(|| format!("{name} didn't install properly."))?;
    let bin = pick_bin(&pkg, name).ok_or_else(|| format!("{name} has no program to start."))?;
    // The program it names must be inside its own package folder.
    let bp = std::path::Path::new(&bin);
    if bp.is_absolute() || bp.components().any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::Prefix(_) | std::path::Component::RootDir)) {
        return Err(format!("{name} names a program outside its own folder, so it wasn't started."));
    }
    Ok(pd.join(bin))
}

fn npm_install(base: &Path, spec: &str, dir: &Path) -> Result<(), String> {
    let parent = dir.parent().ok_or("no folder")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = parent.join(format!(".tmp-{}-{stamp}", std::process::id()));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let (node, pre) = launch(base, Kind::Node, "npm");
    let mut cmd = std::process::Command::new(node);
    cmd.args(pre)
        .args(["install", "--no-save", "--no-package-lock", "--omit=dev", "--no-audit", "--no-fund", "--loglevel=error", "--prefix"])
        .arg(&tmp)
        .arg(spec)
        .current_dir(&tmp)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped());
    for (k, v) in env_for(base) {
        cmd.env(k, v);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let fail = |msg: String| {
        let _ = std::fs::remove_dir_all(&tmp);
        Err(msg)
    };
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return fail(format!("Could not start npm: {e}")),
    };
    let mut err = child.stderr.take();
    let reader = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(e) = err.as_mut() {
            let _ = e.read_to_string(&mut s);
        }
        s
    });
    let start = std::time::Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) if start.elapsed().as_secs() > 600 => {
                let _ = child.kill();
                let _ = child.wait();
                return fail(format!("Installing {} took too long.", package_name(spec)));
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(200)),
            Err(e) => return fail(e.to_string()),
        }
    };
    let said = reader.join().unwrap_or_default();
    if !status.success() {
        let last: Vec<&str> = said.lines().filter(|l| !l.trim().is_empty()).rev().take(3).collect();
        let last: Vec<&str> = last.into_iter().rev().collect();
        return fail(format!("Could not install {}: {}", package_name(spec), last.join(" / ")));
    }
    let _ = std::fs::write(tmp.join(".nh-installed"), spec);
    let old = parent.join(format!(".old-{}-{stamp}", std::process::id()));
    let had_old = dir.exists() && std::fs::rename(dir, &old).is_ok();
    if std::fs::rename(&tmp, dir).is_err() {
        let _ = std::fs::remove_dir_all(&tmp); // another start installed it at the same time
    }
    if had_old {
        if dir.exists() {
            let _ = std::fs::remove_dir_all(&old);
        } else {
            let _ = std::fs::rename(&old, dir);
        }
    }
    Ok(())
}

/// Removes runtimes of older versions (a new app version may pin newer ones).
pub fn tidy(base: &Path) {
    let keep = [home(base, Kind::Node), home(base, Kind::Uv)];
    let Ok(rd) = std::fs::read_dir(root(base)) else { return };
    for e in rd.flatten() {
        let p = e.path();
        let n = e.file_name().to_string_lossy().to_string();
        if (n.starts_with("node-") || n.starts_with("uv-")) && !n.contains("cache") && !n.contains("tools") && !keep.contains(&p) && p.is_dir() {
            let _ = std::fs::remove_dir_all(p);
        }
        if n.starts_with(".unpack-") || n.starts_with("download-") {
            let _ = std::fs::remove_dir_all(e.path());
            let _ = std::fs::remove_file(e.path());
        }
    }
    // Half-finished plugin installs (the app was closed while one ran).
    let Ok(rd) = std::fs::read_dir(root(base).join("npm-plugins")) else { return };
    for e in rd.flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a.as_secs() > 3600);
        if (n.starts_with(".tmp-") || n.starts_with(".old-")) && old {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn npx_asks_for_a_package() {
        let a = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(npx_package(&a(&["-y", "@scope/pkg@1.2.3", "--x", "C:\\a b"])), Some(("@scope/pkg@1.2.3".into(), a(&["--x", "C:\\a b"]))));
        assert_eq!(npx_package(&a(&["--yes", "pkg"])), Some(("pkg".into(), vec![])));
        assert_eq!(npx_package(&a(&["pkg@2", "a"])), Some(("pkg@2".into(), a(&["a"]))));
        for odd in [&["-p", "pkg", "cmd"][..], &["./local"], &["user/repo"], &["git+https://x/y.git"], &["C:\\x"], &["-y"], &[]] {
            assert_eq!(npx_package(&a(odd)), None, "{odd:?}");
        }
        assert_eq!(package_name("@scope/pkg@1.2.3"), "@scope/pkg");
        assert_eq!(package_name("@scope/pkg"), "@scope/pkg");
        assert_eq!(package_name("pkg@1"), "pkg");
        assert_eq!(package_name("pkg"), "pkg");
    }

    #[test]
    fn the_program_is_picked_like_npx() {
        let j = |s: &str| serde_json::from_str::<serde_json::Value>(s).unwrap();
        assert_eq!(pick_bin(&j(r#"{"bin":"dist/index.js"}"#), "@a/b"), Some("dist/index.js".into()));
        assert_eq!(pick_bin(&j(r#"{"bin":{"mcp-server-x":"dist/x.js"}}"#), "@a/server-x"), Some("dist/x.js".into()));
        assert_eq!(pick_bin(&j(r#"{"bin":{"b":"1.js","other":"2.js"}}"#), "@a/b"), Some("1.js".into()));
        assert_eq!(pick_bin(&j(r#"{"bin":{"x":"1.js","y":"2.js"}}"#), "z"), None);
        assert_eq!(pick_bin(&j(r#"{}"#), "z"), None);
        let base = Path::new("/data");
        assert_eq!(plugin_dir(base, "@a/b@1"), Path::new("/data/runtimes/npm-plugins/@a+b@1"));
    }

    #[test]
    fn every_build_is_pinned_and_this_computer_has_one() {
        for k in [Kind::Node, Kind::Uv] {
            let b = build(k).expect("a build for this computer");
            assert_eq!(b.sha256.len(), 64);
            assert!(b.url.starts_with("https://nodejs.org/dist/v") || b.url.starts_with("https://github.com/astral-sh/uv/releases/download/"));
            assert!(b.url.contains(NODE_VERSION) || b.url.contains(UV_VERSION));
        }
        for b in [&NODE_WIN_X64, &NODE_WIN_ARM64, &NODE_MAC_ARM64, &NODE_MAC_X64, &NODE_LINUX_X64, &NODE_LINUX_ARM64] {
            assert!(b.url.ends_with(&format!("{}.zip", b.inner)) || b.url.ends_with(&format!("{}.tar.gz", b.inner)), "{}", b.url);
        }
    }

    #[test]
    fn commands_map_to_runtimes() {
        assert_eq!(needed_by("npx"), Some(Kind::Node));
        assert_eq!(needed_by("C:/x/npx.cmd"), Some(Kind::Node));
        assert_eq!(needed_by("uvx"), Some(Kind::Uv));
        assert_eq!(needed_by("python3"), None);
        let base = Path::new("/data");
        let p = program(base, Kind::Node, "npx");
        if cfg!(windows) {
            assert!(p.ends_with(format!("runtimes/node-{NODE_VERSION}/npx.cmd")));
        } else {
            assert!(p.ends_with(format!("runtimes/node-{NODE_VERSION}/bin/npx")));
        }
        let (node, pre) = launch(base, Kind::Node, "npx");
        assert!(node.to_string_lossy().contains("node") && pre[0].ends_with("npx-cli.js"));
        assert!(launch(base, Kind::Node, "node").1.is_empty());
    }

    /// A made-up .tar.gz is unpacked, its inner folder becomes the runtime, and a wrong checksum is refused.
    #[test]
    fn unpack_and_checksum() {
        let dir = std::env::temp_dir().join(format!("nh-rt-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let tgz = dir.join("x.tar.gz");
        {
            let f = std::fs::File::create(&tgz).unwrap();
            let gz = flate2::write::GzEncoder::new(f, flate2::Compression::fast());
            let mut t = tar::Builder::new(gz);
            let data = b"#!/bin/sh\necho hi\n";
            let mut h = tar::Header::new_gnu();
            h.set_size(data.len() as u64);
            h.set_mode(0o755);
            h.set_cksum();
            t.append_data(&mut h, "pkg-1/bin/npx", &data[..]).unwrap();
            t.into_inner().unwrap().finish().unwrap();
        }
        let dest = dir.join("node-test");
        unpack(&tgz, &dir, &dest, "pkg-1").unwrap();
        assert!(dest.join("bin/npx").is_file() && dest.join(".nh-complete").is_file());
        assert!(unpack(&tgz, &dir, &dir.join("other"), "missing").is_err());
        // Serve the archive locally and fetch it with the right and a wrong checksum.
        let bytes = std::fs::read(&tgz).unwrap();
        let good = hex::encode(Sha256::digest(&bytes));
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let b2 = bytes.clone();
        std::thread::spawn(move || {
            for _ in 0..2 {
                if let Ok(r) = server.recv() {
                    let _ = r.respond(tiny_http::Response::from_data(b2.clone()));
                }
            }
        });
        let url = format!("http://127.0.0.1:{port}/x.tar.gz");
        fetch(&url, &dir.join("a.tar.gz"), &good, "Node.js").unwrap();
        assert!(fetch(&url, &dir.join("b.tar.gz"), &"0".repeat(64), "Node.js").unwrap_err().contains("checksum"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The real downloads (CI only: set NH_RUNTIME_TEST): both runtimes fetched, checked and runnable.
    #[test]
    fn real_runtimes_download_and_run() {
        let Some(dir) = std::env::var_os("NH_RUNTIME_TEST").map(PathBuf::from) else { return };
        for k in [Kind::Node, Kind::Uv] {
            ensure(&dir, k).unwrap();
            assert!(ready(&dir, k));
        }
        let (node, _) = launch(&dir, Kind::Node, "node");
        let out = std::process::Command::new(&node).arg("--version").output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), format!("v{NODE_VERSION}"));
        let (node, pre) = launch(&dir, Kind::Node, "npx");
        let out = std::process::Command::new(&node).args(&pre).arg("--version").envs(env_for(&dir)).output().unwrap();
        assert!(out.status.success(), "npx: {}", String::from_utf8_lossy(&out.stderr));
        let uv = std::process::Command::new(program(&dir, Kind::Uv, "uv")).arg("--version").output().unwrap();
        assert!(String::from_utf8_lossy(&uv.stdout).contains(UV_VERSION));
    }
}
