//! Built-in workspace tools. Every path is resolved inside the folder the user
//! picked; anything that tries to leave it is refused. Writing files and running
//! commands are only called after the user approves them in the UI.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

const MAX_READ_BYTES: usize = 60_000;
const MAX_OUTPUT_BYTES: usize = 20_000;
const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", ".venv", "__pycache__", "dist", "build"];

/// Resolve `rel` inside `root`, refusing anything that escapes it, also through symlinks (a linked
/// folder, or a link that points at nothing yet). See coder::locate.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, String> {
    use crate::coder::{locate, Place};
    match locate(root, rel)? {
        Place::Inside(p) => Ok(p),
        Place::Outside(_) => {
            // Models often write "/src/main.js" for a path inside the folder.
            let trimmed = rel.trim().trim_start_matches(['/', '\\']);
            if trimmed != rel.trim() && !Path::new(trimmed).is_absolute() {
                if let Ok(Place::Inside(p)) = locate(root, trimmed) {
                    return Ok(p);
                }
            }
            Err("That path is outside the workspace folder.".into())
        }
    }
}

fn truncate(mut s: String, max: usize) -> String {
    if s.len() > max {
        let mut cut = max;
        while !s.is_char_boundary(cut) {
            cut -= 1;
        }
        s.truncate(cut);
        s.push_str("\n…(cut off)");
    }
    s
}

pub fn list_dir(root: &Path, rel: &str) -> Result<String, String> {
    let dir = resolve(root, rel)?;
    let mut entries: Vec<String> = std::fs::read_dir(&dir)
        .map_err(|e| format!("Cannot open folder: {e}"))?
        .filter_map(|e| e.ok())
        .map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            match e.metadata() {
                Ok(md) if md.is_dir() => format!("{name}/"),
                Ok(md) => format!("{name}  ({} bytes)", md.len()),
                Err(_) => name,
            }
        })
        .collect();
    entries.sort();
    if entries.is_empty() {
        return Ok("(empty folder)".into());
    }
    Ok(truncate(entries.join("\n"), MAX_OUTPUT_BYTES))
}

pub fn read_file(root: &Path, rel: &str) -> Result<String, String> {
    let path = resolve(root, rel)?;
    // A file only (not a pipe or a device), and only as much as is shown: a 20 GB model file isn't read whole.
    let md = std::fs::metadata(&path).map_err(|e| format!("Cannot read file: {e}"))?;
    if !md.is_file() {
        return Err("That isn't a regular file.".into());
    }
    let mut bytes = Vec::new();
    {
        use std::io::Read;
        std::fs::File::open(&path).and_then(|f| f.take((MAX_READ_BYTES as u64) * 4 + 4).read_to_end(&mut bytes)).map_err(|e| format!("Cannot read file: {e}"))?;
    }
    if bytes.iter().take(8000).any(|b| *b == 0) {
        return Err("That looks like a binary file, not text.".into());
    }
    Ok(truncate(String::from_utf8_lossy(&bytes).to_string(), MAX_READ_BYTES))
}

pub fn write_file(root: &Path, rel: &str, content: &str) -> Result<String, String> {
    let path = resolve(root, rel)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, content).map_err(|e| format!("Cannot write file: {e}"))?;
    Ok(format!("Wrote {} characters to {rel}", content.chars().count()))
}

/// Case-insensitive text search across the workspace.
pub fn search(root: &Path, query: &str) -> Result<String, String> {
    let needle = query.to_lowercase();
    if needle.trim().is_empty() {
        return Err("Give some text to search for.".into());
    }
    let started = Instant::now();
    let mut hits = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for entry in rd.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            // A link may lead out of the folder (to a key, a password file): never followed.
            if entry.file_type().map(|t| t.is_symlink()).unwrap_or(true) {
                continue;
            }
            let Ok(md) = entry.metadata() else { continue };
            if md.is_dir() {
                if !SKIP_DIRS.contains(&name.as_str()) && !name.starts_with('.') {
                    stack.push(path);
                }
                continue;
            }
            if !md.is_file() || md.len() > 2_000_000 {
                continue; // a pipe or a device would block the search
            }
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            for (i, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&needle) {
                    let rel = path.strip_prefix(root).unwrap_or(&path).display();
                    hits.push(format!("{rel}:{}: {}", i + 1, line.trim().chars().take(200).collect::<String>()));
                    if hits.len() >= 80 {
                        return Ok(hits.join("\n") + "\n…(more matches not shown)");
                    }
                }
            }
            if started.elapsed() > Duration::from_secs(10) {
                return Ok(hits.join("\n") + "\n…(search stopped after 10 seconds)");
            }
        }
    }
    if hits.is_empty() {
        Ok("No matches.".into())
    } else {
        Ok(hits.join("\n"))
    }
}

#[allow(dead_code)] // commands now run in the terminal (terminal.rs)
pub fn run_command(root: &Path, command: &str) -> Result<String, String> {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", command]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        c
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.current_dir(dunce::simplified(root)).output().map_err(|e| format!("Could not run it: {e}"))?;
    let mut text = String::new();
    text.push_str(&String::from_utf8_lossy(&out.stdout));
    if !out.stderr.is_empty() {
        text.push_str("\n[errors]\n");
        text.push_str(&String::from_utf8_lossy(&out.stderr));
    }
    text.push_str(&format!("\n[exit code {}]", out.status.code().unwrap_or(-1)));
    Ok(truncate(text, MAX_OUTPUT_BYTES))
}
