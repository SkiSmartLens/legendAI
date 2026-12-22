//! New Horizon's own little terminal.
//!
//! Each command runs in a fresh shell (`sh -c` / `cmd /C`) that starts in the terminal's current
//! folder, so `cd` carries over from one command to the next. Output streams to the UI line by line
//! as `terminal-line` events, and a command that runs too long is stopped.
//! The AI's commands are approved in the UI before they get here; the person can type their own.

use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

const MARK: &str = "__NH_CWD__";
const MAX_KEEP: usize = 60_000; // characters of output kept for the answer

#[derive(Default)]
pub struct Terminal {
    pub cwd: Mutex<Option<PathBuf>>,
    running: Arc<Mutex<Option<Child>>>,
}

#[derive(Serialize, Clone)]
pub struct Line {
    pub id: u64,
    pub text: String,
    pub err: bool,
}

#[derive(Serialize, Clone)]
pub struct Done {
    pub output: String,
    pub code: Option<i32>,
    pub cwd: String,
    pub timed_out: bool,
}

/// Where the terminal starts when no workspace folder is chosen: Documents/New Horizon.
pub fn home_folder<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    let base = app.path().document_dir().or_else(|_| app.path().home_dir()).unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join("New Horizon");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn cwd<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    let t = app.state::<Terminal>();
    let mut c = t.cwd.lock().unwrap();
    match c.as_ref() {
        Some(p) if p.is_dir() => p.clone(),
        _ => {
            let p = home_folder(app);
            *c = Some(p.clone());
            p
        }
    }
}

pub fn set_cwd<R: Runtime>(app: &AppHandle<R>, dir: &Path) {
    *app.state::<Terminal>().cwd.lock().unwrap() = Some(dir.to_path_buf());
}

fn quoted(p: &Path) -> String {
    let s = p.to_string_lossy();
    if cfg!(windows) {
        format!("\"{}\"", s.replace('"', ""))
    } else {
        format!("'{}'", s.replace('\'', "'\\''"))
    }
}

/// This run's marker: the fixed start (MARK) and a random part, so output that happens to hold MARK (a file
/// being shown) can't end the output early or move the terminal to a folder it names.
fn new_mark() -> String {
    let mut b = [0u8; 12];
    let _ = getrandom::getrandom(&mut b);
    format!("{MARK}{}_", b.iter().map(|x| format!("{x:02x}")).collect::<String>())
}

/// The shell line: go to the folder, run the command, then print the marker with the command's exit code,
/// and where we ended up.
pub fn script(dir: &Path, command: &str, mark: &str) -> String {
    // Windows: a chosen folder comes back as "\\?\C:\..." (canonicalize), which `cd` in the command
    // prompt refuses, so the command would silently not run. Back to "C:\..." where that is the same folder.
    let dir = dunce::simplified(dir);
    if cfg!(windows) {
        // `cmd /C` runs the whole line; `&` keeps going after a failed command so the folder is still printed.
        // The folder comes from `cmd /U`, which writes it as UTF-16: the command prompt's own output is in
        // the old code page otherwise, where a folder like C:\Users\Иван becomes "?" and is lost.
        // `call echo …%^errorlevel%` reads the code when it runs, not when the line is read (cmd /C ends with
        // the last command's code, which was always the final `cd`'s 0). A failed `cd /d` gives its own code.
        format!("cd /d {} && ({}) & call echo {mark}%^errorlevel% & %ComSpec% /D /U /C cd", quoted(dir), command)
    } else {
        format!("cd {} || exit 1\n{}\n__nh_code=$?\necho\necho {mark}$__nh_code\npwd\nexit $__nh_code", quoted(dir), command)
    }
}

fn shell(script: &str) -> Command {
    if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/D", "/S", "/C"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // As is, in one pair of quotes that /S takes off. Through `arg`, Rust would write the quotes
            // around the folder as \", which cmd doesn't understand, so `cd /d` failed and nothing ran.
            c.raw_arg(format!("\"{script}\""));
            c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        #[cfg(not(windows))]
        c.arg(script);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", script]);
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            c.process_group(0); // so Stop ends everything the command started
        }
        c
    }
}

pub(crate) fn kill(child: &mut Child) {
    #[cfg(unix)]
    {
        // The command's process group (it was started with process_group(0), so the group's id is its
        // own). Called through libc, not the `kill` program: procps-ng 4's `kill -TERM -12345` reads
        // "-1" as an option and signals EVERY process of this user (0.7.1; it ended the test machine).
        let pid = child.id() as i32;
        if pid > 1 {
            // SAFETY: kill(2) with a negative id signals only that process group.
            unsafe { libc::kill(-pid, libc::SIGTERM) };
            std::thread::sleep(Duration::from_millis(150));
            // Whatever ignored that or was slow to end: ended now, the whole group.
            // SAFETY: as above, only that process group.
            unsafe { libc::kill(-pid, libc::SIGKILL) };
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill").args(["/T", "/F", "/PID", &child.id().to_string()]).creation_flags(0x0800_0000).status();
    }
    let _ = child.kill();
    let _ = child.wait(); // no zombie shell left behind
}

/// Adds one output line, noting where our marker is. `echo {MARK} & cd` in the command prompt prints the
/// space before `&` too, and on Windows output whose last line has no line end (`type notes.txt`,
/// `set /p`) runs into the marker: that text stays a line of its own (n-review3; before, the marker
/// was missed, so it and the folder showed in the output and a `cd` wasn't followed).
fn take_line(lines: &mut Vec<(String, bool)>, marker: &mut Option<usize>, item: (String, bool), mark: &str, code: &mut Option<i32>) {
    if marker.is_none() && !item.1 {
        let t = item.0.trim_end();
        // This run's marker, then the exit code, at the end of the line (output without a line end runs into it).
        if let Some(at) = t.rfind(mark) {
            let after = t[at + mark.len()..].trim();
            if after.is_empty() || after.parse::<i32>().is_ok() {
                *code = after.parse().ok();
                let before = &t[..at];
                if !before.is_empty() {
                    lines.push((before.to_string(), false));
                }
                *marker = Some(lines.len());
            }
        }
    }
    lines.push(item);
}

/// Run one command and stream its output through `on_line`. Blocks until it ends or times out.
pub fn run_with(
    running: &Arc<Mutex<Option<Child>>>,
    dir: &Path,
    command: &str,
    timeout: Duration,
    mut on_line: impl FnMut(&str, bool) + Send,
) -> Result<(Done, Option<PathBuf>), String> {
    // Checked and filled under one lock: two commands sent at once can't both start (the first would be
    // left running with nothing able to stop it).
    let mut slot = running.lock().unwrap_or_else(|e| e.into_inner());
    if slot.is_some() {
        return Err("The terminal is still busy with another command. Wait for it, or press Stop.".into());
    }
    let mark = new_mark();
    let mut command_line = shell(&script(dir, command, &mark));
    // Started in the folder too: a `cd` that fails can't leave the terminal in the app's own folder.
    if dir.is_dir() {
        command_line.current_dir(dunce::simplified(dir));
    }
    let mut child = command_line
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("TERM", "dumb")
        .env("NO_COLOR", "1")
        .spawn()
        .map_err(|e| format!("Could not start the terminal: {e}"))?;
    let out = child.stdout.take().unwrap();
    let err = child.stderr.take().unwrap();
    *slot = Some(child);
    drop(slot);

    let (tx, rx) = std::sync::mpsc::channel::<(String, bool)>();
    let tx2 = tx.clone();
    let read = |r: Box<dyn Read + Send>, is_err: bool, tx: std::sync::mpsc::Sender<(String, bool)>| {
        std::thread::spawn(move || {
            let mut r = BufReader::new(r);
            let mut buf = Vec::new();
            // UTF-16 lines (the folder from `cmd /U`) end with "\n\0", not at a "\n" byte inside a letter.
            while let Ok(n) = crate::winpath::read_line(&mut r, &mut buf) {
                if n == 0 {
                    break;
                }
                // Windows programs may write in the console's old code page (winpath.rs).
                let line = crate::winpath::decode_line(&buf).trim_end_matches(['\n', '\r']).to_string();
                buf.clear();
                if tx.send((line, is_err)).is_err() {
                    break;
                }
            }
        })
    };
    let h1 = read(Box::new(out), false, tx);
    let h2 = read(Box::new(err), true, tx2);

    let start = Instant::now();
    let mut lines: Vec<(String, bool)> = vec![];
    let mut marker: Option<usize> = None; // index of our marker line, once it arrives
    let mut sent = 0;
    let mut timed_out = false;
    let mut code = None;
    let mut marked_code: Option<i32> = None;
    let mut cut = false; // older output was let go while it ran (a command printing without end)
    let mut shown = 0usize; // lines sent to the window: past a few thousand, only some are
    let mut kept = 0usize;
    let take = |lines: &mut Vec<(String, bool)>, marker: &mut Option<usize>, item: (String, bool), code: &mut Option<i32>| take_line(lines, marker, item, &mark, code);
    #[cfg(unix)]
    let shell_pid = running.lock().unwrap().as_ref().map(|c| c.id() as i32).unwrap_or(0);
    loop {
        if let Ok(item) = rx.recv_timeout(Duration::from_millis(100)) {
            kept += item.0.len();
            take(&mut lines, &mut marker, item, &mut marked_code);
            while let Ok(item) = rx.try_recv() {
                kept += item.0.len();
                take(&mut lines, &mut marker, item, &mut marked_code);
            }
        }
        // Hold back a blank last line: on Unix it may be the one we print before the marker.
        let mut limit = marker.unwrap_or(lines.len());
        if !cfg!(windows) {
            if let Some(i) = lines[..limit].iter().rposition(|(_, e)| !e) {
                if lines[i].0.is_empty() {
                    limit = i;
                }
            }
        }
        while sent < limit {
            if shown < 3000 || shown % 100 == 0 {
                on_line(&lines[sent].0, lines[sent].1);
            } else if shown == 3000 {
                on_line("[a lot of output: only some of it is shown as it comes]", true);
            }
            shown += 1;
            sent += 1;
        }
        // Memory: what was shown already goes once there's far more than the answer keeps.
        if marker.is_none() && kept > MAX_KEEP * 4 && sent > 0 {
            lines.drain(..sent);
            sent = 0;
            kept = lines.iter().map(|(l, _)| l.len()).sum();
            cut = true;
        }
        let mut g = running.lock().unwrap();
        let Some(child) = g.as_mut() else { break }; // Stop was pressed
        if let Ok(Some(status)) = child.try_wait() {
            code = status.code();
            g.take();
            // What the command left running in the background (`server &`) ends with it: nothing could
            // stop it later otherwise. (Servers that should keep running are started as servers.)
            #[cfg(unix)]
            if shell_pid > 1 {
                // SAFETY: a negative id signals only that process group (the shell's own, process_group(0)).
                unsafe { libc::kill(-shell_pid, libc::SIGTERM) };
            }
            break;
        }
        if start.elapsed() > timeout {
            timed_out = true;
            if let Some(mut c) = g.take() {
                kill(&mut c);
            }
            break;
        }
    }
    // Collect what's left. Don't wait forever: a program started in the background can keep the
    // output open after the shell has ended.
    let until = Instant::now() + Duration::from_millis(if timed_out { 500 } else { 1500 });
    loop {
        let left = until.saturating_duration_since(Instant::now());
        match rx.recv_timeout(left) {
            Ok(item) => take(&mut lines, &mut marker, item, &mut marked_code),
            Err(_) => break, // both readers finished, or time is up
        }
    }
    drop((h1, h2));

    // The folder is printed after the marker; the blank line before it (Unix) is ours too.
    let mut new_cwd = None;
    if let Some(pos) = marker {
        let after: Vec<(String, bool)> = lines.drain(pos..).collect();
        if let Some((p, _)) = after.iter().skip(1).find(|(l, e)| !e && !l.trim().is_empty()) {
            let p = PathBuf::from(p.trim());
            if p.is_dir() {
                new_cwd = Some(p);
            }
        }
        // The blank line we print before the marker is the last normal line before it (Unix).
        if !cfg!(windows) {
            if let Some(i) = lines.iter().rposition(|(_, e)| !e) {
                if lines[i].0.is_empty() && i >= sent {
                    lines.remove(i);
                }
            }
        }
        // Error lines can arrive after the marker, because they come through their own pipe.
        lines.extend(after.into_iter().filter(|(_, e)| *e));
    }
    while sent < lines.len() {
        on_line(&lines[sent].0, lines[sent].1);
        sent += 1;
    }
    let mut output = String::new();
    for (l, e) in &lines {
        if *e {
            output.push_str("[err] ");
        }
        output.push_str(l);
        output.push('\n');
    }
    if timed_out {
        output.push_str(&format!("[stopped after {} seconds]\n", timeout.as_secs()));
    }
    if cut && !output.starts_with("[…") {
        output.insert_str(0, "[…earlier output cut…]\n");
    }
    if output.len() > MAX_KEEP {
        let mut cut = output.len() - MAX_KEEP;
        while !output.is_char_boundary(cut) {
            cut += 1;
        }
        output = format!("[…earlier output cut…]\n{}", &output[cut..]);
    }
    let cwd = new_cwd.clone().unwrap_or_else(|| dir.to_path_buf());
    // The code the marker carried is the command's own (on Windows the shell's is always the last cd's).
    let code = marked_code.or(code);
    Ok((Done { output, code, cwd: cwd.to_string_lossy().to_string(), timed_out }, new_cwd))
}

/// Run a command in the app's terminal, streaming lines to the UI as `terminal-line`.
pub fn run<R: Runtime>(app: &AppHandle<R>, id: u64, command: &str, timeout_secs: u64) -> Result<Done, String> {
    let dir = cwd(app);
    let running = app.state::<Terminal>().running.clone();
    if running.lock().unwrap().is_some() {
        return Err("Another command is still running in the terminal. Wait for it or press Stop.".into());
    }
    let app2 = app.clone();
    let (done, new_cwd) = run_with(&running, &dir, command, Duration::from_secs(timeout_secs.clamp(5, 600)), move |text, err| {
        let _ = app2.emit("terminal-line", Line { id, text: text.to_string(), err });
    })?;
    if let Some(p) = new_cwd {
        set_cwd(app, &p);
    }
    Ok(done)
}

/// Text for the AI: the output, then how it ended and where the terminal is now.
pub fn for_ai(d: &Done) -> String {
    let mut t = if d.output.trim().is_empty() { "(no output)".to_string() } else { d.output.clone() };
    if d.timed_out {
        t.push_str("\n[The command took too long and was stopped.]");
    } else {
        t.push_str(&format!("\n[exit code {}]", d.code.map(|c| c.to_string()).unwrap_or_else(|| "none (stopped)".into())));
    }
    t.push_str(&format!("\n[folder now: {}]", d.cwd));
    t
}

pub fn stop<R: Runtime>(app: &AppHandle<R>) -> bool {
    let running = app.state::<Terminal>().running.clone();
    let mut g = running.lock().unwrap();
    match g.take() {
        Some(mut c) => {
            kill(&mut c);
            true
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)] // shell commands; Windows has its own test below
    #[test]
    fn runs_keeps_folder_and_stops_slow_commands() {
        let dir = std::env::temp_dir().join(format!("nh-term-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let dir = dir.canonicalize().unwrap();
        let running = Arc::new(Mutex::new(None));
        let mut seen = vec![];
        let (d, cwd) = run_with(&running, &dir, "echo hello; echo oops >&2; cd sub; false", Duration::from_secs(10), |l, e| seen.push((l.to_string(), e))).unwrap();
        assert!(d.output.contains("hello") && d.output.contains("[err] oops"), "{}", d.output);
        assert!(!d.output.contains(MARK));
        assert_eq!(d.code, Some(1));
        assert_eq!(cwd.unwrap(), dir.join("sub"));
        assert!(seen.iter().any(|(l, e)| l == "hello" && !e) && seen.iter().any(|(l, e)| l == "oops" && *e), "{seen:?}");
        assert!(!seen.iter().any(|(l, _)| l.contains(MARK)));

        // Quotes in folder names are fine, and a slow command is stopped.
        let t = Instant::now();
        let (d, _) = run_with(&running, &dir, "echo start; sleep 30; echo never", Duration::from_secs(2), |_, _| {}).unwrap();
        assert!(d.timed_out && d.output.contains("start") && !d.output.contains("never"));
        assert!(t.elapsed() < Duration::from_secs(6));
        assert!(running.lock().unwrap().is_none());
    }

    #[test]
    fn marker_after_output_without_a_line_end() {
        let m = new_mark();
        let mut code = None;
        let (mut lines, mut marker) = (Vec::new(), None);
        let glued = format!("last line{m}3 ");
        for l in ["a", glued.as_str(), "/x"] {
            take_line(&mut lines, &mut marker, (l.to_string(), false), &m, &mut code);
        }
        assert_eq!(marker, Some(2), "{lines:?}");
        assert_eq!(lines[1], ("last line".to_string(), false));
        assert_eq!(code, Some(3));
        // The marker alone, with the space the command prompt adds; error lines never count.
        let (mut lines, mut marker) = (Vec::new(), None);
        take_line(&mut lines, &mut marker, (m.clone(), true), &m, &mut code);
        take_line(&mut lines, &mut marker, (format!("{m}0 "), false), &m, &mut code);
        assert_eq!((marker, lines.len()), (Some(1), 2));
        // The fixed part alone (in a file being shown) isn't this run's marker.
        let (mut lines, mut marker) = (Vec::new(), None);
        take_line(&mut lines, &mut marker, (format!("{MARK}"), false), &m, &mut code);
        assert_eq!(marker, None);
    }

    /// A folder named with non-English letters (C:\Users\Иван): commands run there and `cd` is followed.
    /// 上 (0A 4E in UTF-16) holds the byte "\n", which used to cut the folder line in two (n-review3).
    #[cfg(windows)]
    #[test]
    fn windows_folder_with_non_english_letters() {
        let dir = std::env::temp_dir().join(format!("nh-term-{}", std::process::id())).join("José Иван 张伟 上海");
        std::fs::create_dir_all(dir.join("Ünï 子")).unwrap();
        let dir = dunce::canonicalize(&dir).unwrap();
        let running = Arc::new(Mutex::new(None));
        let (d, cwd) = run_with(&running, &dir, "echo hello & cd \"Ünï 子\"", Duration::from_secs(20), |_, _| {}).unwrap();
        assert!(d.output.contains("hello") && !d.output.contains(MARK), "{}", d.output);
        let raw = shell(&script(&dir, "cd \"Ünï 子\"", &new_mark())).output().unwrap();
        assert_eq!(cwd.as_deref().map(dunce::simplified), Some(dir.join("Ünï 子").as_path()), "{}\nraw: {:?}\nerr: {:?}", d.output, raw.stdout, String::from_utf8_lossy(&raw.stderr));
        // Output whose last line has no line end runs into the marker: it still shows, and the folder is read.
        let (d, cwd) = run_with(&running, &dir, "set /p =no line end <nul", Duration::from_secs(20), |_, _| {}).unwrap();
        assert!(d.output.contains("no line end") && !d.output.contains(MARK), "{}", d.output);
        assert_eq!(cwd.as_deref().map(dunce::simplified), Some(dir.as_path()), "{}", d.output);
        // Letters in the console's code page come through (é is in every Western one).
        let (d, _) = run_with(&running, &dir, "echo José", Duration::from_secs(20), |_, _| {}).unwrap();
        assert!(d.output.contains("José"), "{}", d.output);
        // A failing command's own exit code comes through (cmd /C used to end with the final cd's 0).
        let (d, _) = run_with(&running, &dir, "cmd /c exit 3", Duration::from_secs(20), |_, _| {}).unwrap();
        assert_eq!(d.code, Some(3), "{}", d.output);
        let _ = std::fs::remove_dir_all(dir.parent().unwrap());
    }
}
