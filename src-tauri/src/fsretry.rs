//! Renames that try again on Windows. A virus scanner, the search indexer or a backup tool can hold
//! a file that was just written for a moment (often a few hundred milliseconds, longer for a big
//! freshly downloaded model), and a rename at that moment fails with "access denied" / "being used
//! by another process". On macOS and Linux a rename is tried once, as before.

use std::path::Path;
use std::time::Duration;

/// Short waits, for small files saved while something waits on them (chats, settings): 5 x 40 ms.
const QUICK: &[u64] = &[40, 40, 40, 40, 40];
/// Longer waits, for finished downloads (a scanner may read the whole file first): about 5 s in all.
const PATIENT: &[u64] = &[50, 100, 200, 400, 800, 1000, 1000, 1000, 1000];

fn worth_retrying(e: &std::io::Error) -> bool {
    // A missing source won't come back; anything else (sharing violation, access denied) may pass.
    cfg!(windows) && e.kind() != std::io::ErrorKind::NotFound
}

fn rename_with(from: &Path, to: &Path, waits: &[u64]) -> std::io::Result<()> {
    let mut waits = waits.iter();
    loop {
        match std::fs::rename(from, to) {
            Err(e) if worth_retrying(&e) => match waits.next() {
                Some(ms) => std::thread::sleep(Duration::from_millis(*ms)),
                None => return Err(e),
            },
            r => return r,
        }
    }
}

/// `std::fs::rename` that tries a few more times over 200 ms on Windows.
pub fn rename(from: &Path, to: &Path) -> std::io::Result<()> {
    rename_with(from, to, QUICK)
}

/// For a finished download: tries again for about 5 s on Windows, without blocking the async runtime.
pub async fn rename_download(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut waits = PATIENT.iter();
    loop {
        match tokio::fs::rename(from, to).await {
            Err(e) if worth_retrying(&e) => match waits.next() {
                Some(ms) => tokio::time::sleep(Duration::from_millis(*ms)).await,
                None => return Err(e),
            },
            r => return r,
        }
    }
}

/// The same for code that isn't async (the Cloudflare connector download runs on its own thread).
pub fn rename_download_blocking(from: &Path, to: &Path) -> std::io::Result<()> {
    rename_with(from, to, PATIENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("nh-fsretry-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn renames_and_gives_up_on_a_missing_file_at_once() {
        let d = tmp("plain");
        std::fs::write(d.join("a.part"), b"x").unwrap();
        rename(&d.join("a.part"), &d.join("a")).unwrap();
        assert_eq!(std::fs::read(d.join("a")).unwrap(), b"x");
        let start = std::time::Instant::now();
        assert!(rename_download_blocking(&d.join("missing"), &d.join("b")).is_err());
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        assert!(rt.block_on(rename_download(&d.join("missing"), &d.join("b"))).is_err());
        assert!(start.elapsed() < Duration::from_millis(500), "no waiting for a file that isn't there");
        std::fs::write(d.join("c.part"), b"y").unwrap();
        rt.block_on(rename_download(&d.join("c.part"), &d.join("c"))).unwrap();
        assert_eq!(std::fs::read(d.join("c")).unwrap(), b"y");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Windows: a file held open without delete sharing (as a scanner does) can't be renamed; the
    /// rename works once it is let go.
    #[cfg(windows)]
    #[test]
    fn waits_for_a_file_another_program_holds() {
        use std::os::windows::fs::OpenOptionsExt;
        let d = tmp("held");
        let hold = |name: &str, ms: u64| {
            let f = std::fs::OpenOptions::new().read(true).share_mode(0).open(d.join(name)).unwrap();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(ms));
                drop(f);
            })
        };
        std::fs::write(d.join("a.part"), b"x").unwrap();
        let h = hold("a.part", 600);
        assert!(std::fs::rename(d.join("a.part"), d.join("a")).is_err(), "a plain rename fails while it is held");
        rename_download_blocking(&d.join("a.part"), &d.join("a")).unwrap();
        h.join().unwrap();
        std::fs::write(d.join("b.part"), b"y").unwrap();
        let h = hold("b.part", 600);
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        rt.block_on(rename_download(&d.join("b.part"), &d.join("b"))).unwrap();
        h.join().unwrap();
        std::fs::write(d.join("c.tmp"), b"z").unwrap();
        let h = hold("c.tmp", 100);
        rename(&d.join("c.tmp"), &d.join("c")).unwrap();
        h.join().unwrap();
        assert_eq!(std::fs::read(d.join("c")).unwrap(), b"z");
        let _ = std::fs::remove_dir_all(&d);
    }
}
