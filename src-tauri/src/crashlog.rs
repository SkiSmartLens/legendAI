//! A short note for every crash of the app itself (not the AI engine, whose output is in engine_log),
//! so a crash on someone's computer can be traced: `crash-log.txt` in the app's data folder.
//! Only the time, the app version, the computer kind and where it broke; never chats or files.

use std::io::Write;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, Runtime};

/// The file never grows past this; older notes are dropped first.
const KEEP: usize = 32 * 1024;

pub fn install<R: Runtime>(app: &AppHandle<R>) {
    let Ok(dir) = app.path().app_data_dir() else { return };
    let path: PathBuf = dir.join("crash-log.txt");
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let message = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "(no message)".into());
        let place = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        let thread = std::thread::current().name().unwrap_or("unnamed").to_string();
        let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        add(&path, &note(secs, &message, &place, &thread));
        previous(info);
    }));
}

/// One note: "2026-12-11 14:03:22 UTC  New Horizon 0.5.4 (macos aarch64)  thread main at src/x.rs:10: message".
pub fn note(unix_secs: u64, message: &str, place: &str, thread: &str) -> String {
    let message: String = redact(message).chars().take(600).collect();
    format!(
        "{} UTC  New Horizon {} ({} {})  thread {thread} at {place}: {message}\n",
        utc(unix_secs),
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH,
    )
}

/// A panic message can quote the text it broke on (Rust's "byte index 5 is not a char boundary; it is
/// inside 'é' (bytes 4..6) of `<the text>`", or a long quoted string in an error): that text may come
/// from a chat or a file, so it is left out (n-security).
fn redact(message: &str) -> String {
    let mut out = String::with_capacity(message.len());
    let mut rest = message;
    while let Some(i) = rest.find(['`', '"']) {
        let q = rest[i..].chars().next().unwrap();
        out.push_str(&rest[..=i]);
        let after = &rest[i + 1..];
        match after.find(q) {
            Some(j) if q == '`' || after[..j].chars().count() > 40 => {
                out.push_str("(text left out)");
                out.push(q);
                rest = &after[j + 1..];
            }
            Some(j) => {
                out.push_str(&after[..=j]);
                rest = &after[j + 1..];
            }
            None if q == '`' || after.chars().count() > 40 => {
                out.push_str("(text left out)");
                rest = "";
            }
            None => {
                out.push_str(after);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out
}

/// Adds a note, keeping the file small. Never panics (it runs while the app is already crashing).
pub fn add(path: &Path, note: &str) {
    let old = std::fs::read(path).unwrap_or_default();
    let mut text = String::from_utf8_lossy(&old).into_owned();
    text.push_str(note);
    if text.len() > KEEP {
        let mut cut = text.len() - KEEP;
        while !text.is_char_boundary(cut) {
            cut += 1;
        }
        // Start at a whole note.
        let cut = text[cut..].find('\n').map(|i| cut + i + 1).unwrap_or(cut);
        text = text[cut..].to_string();
    }
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut f) = std::fs::File::create(path) {
        let _ = f.write_all(text.as_bytes());
    }
}

/// Seconds since 1970 as "YYYY-MM-DD HH:MM:SS" (UTC), without a date library.
fn utc(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Howard Hinnant's days-to-civil.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}", rem / 3600, rem % 3600 / 60, rem % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_right() {
        assert_eq!(utc(0), "1970-01-01 00:00:00");
        assert_eq!(utc(951_782_400), "2000-02-29 00:00:00");
        assert_eq!(utc(1_797_000_000), "2026-12-11 14:40:00");
    }

    #[test]
    fn notes_leave_out_quoted_text() {
        let m = "byte index 5 is not a char boundary; it is inside 'é' (bytes 4..6) of `my secret chat text`[...]";
        let n = note(0, m, "src/a.rs:1", "main");
        assert!(!n.contains("secret") && n.contains("of `(text left out)`[...]"), "{n}");
        let long = format!("called `Result::unwrap()` on an `Err` value: Custom {{ error: \"{}\" }}", "x".repeat(60));
        let n = note(0, &long, "a.rs:1", "main");
        assert!(!n.contains("xxxxx") && n.contains("\"(text left out)\""), "{n}");
        assert!(note(0, "short \"ok\" text", "a.rs:1", "main").contains("short \"ok\" text"));
        assert!(!note(0, "cut `off here", "a.rs:1", "main").contains("off here"));
    }

    #[test]
    fn notes_stay_small_and_whole() {
        let dir = std::env::temp_dir().join(format!("nh-crash-{}", std::process::id()));
        let path = dir.join("crash-log.txt");
        let _ = std::fs::remove_dir_all(&dir);
        let one = note(0, "boom é", "src/lib.rs:1", "main");
        assert!(one.contains("thread main at src/lib.rs:1: boom é") && one.ends_with('\n'));
        for i in 0..400 {
            add(&path, &note(i, &"x".repeat(200), "a.rs:1", "main"));
        }
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.len() <= KEEP);
        assert!(text.lines().all(|l| l.starts_with("1970-01-01")), "starts at a whole note");
        assert!(text.contains("1970-01-01 00:06:39"), "keeps the newest note");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
