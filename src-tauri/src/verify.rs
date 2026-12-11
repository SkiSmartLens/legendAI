//! Checking downloaded files (n-verify): every download is compared with its pinned size and SHA-256
//! before it is used, so a broken or tampered file is never loaded.
//!
//! - Downloads are hashed in the same pass that saves them (models.rs hashes while it joins the pieces,
//!   voice.rs and share.rs hash the bytes as they arrive; a resumed download hashes the part already on
//!   the drive first). A mismatch deletes the file and downloads it once more, then says `DAMAGED`.
//! - Files already on the drive (from earlier versions) are checked once, just before they are first
//!   loaded, and the result is remembered in `verified.json` next to them: file name, size, modified
//!   time and the SHA-256 it matched. Later starts compare only the size and the time, so starting stays
//!   fast. A file that is changed afterwards gets a new modified time and is checked again.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// What people see when a download doesn't match its SHA-256 or size (after one automatic retry).
pub const DAMAGED: &str = "The download came through damaged. Try again, or check your internet connection.";

/// The file that remembers which files were checked, kept next to them.
pub const RECORD: &str = "verified.json";

/// One read-change-write of the record at a time (the engine, voice and pictures can all check at once).
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
struct Seen {
    size: u64,
    /// Modified time in nanoseconds since 1970.
    modified: u64,
    sha256: String,
}

fn record_path(file: &Path) -> Option<PathBuf> {
    file.parent().map(|d| d.join(RECORD))
}

fn key(file: &Path) -> Option<String> {
    file.file_name().map(|n| n.to_string_lossy().into_owned())
}

/// (size, modified time) of a file.
fn stamp(file: &Path) -> Option<(u64, u64)> {
    let meta = std::fs::metadata(file).ok()?;
    let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_nanos();
    Some((meta.len(), u64::try_from(modified).unwrap_or(u64::MAX)))
}

fn load(rec: &Path) -> BTreeMap<String, Seen> {
    std::fs::read_to_string(rec).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(rec: &Path, map: &BTreeMap<String, Seen>) {
    let Ok(text) = serde_json::to_string_pretty(map) else { return };
    let tmp = rec.with_extension("json.tmp");
    if std::fs::write(&tmp, text).is_ok() {
        let _ = crate::fsretry::rename(&tmp, rec);
    }
}

/// Remembers that `file`, as it is on the drive now, matched `sha256` (call it after a checked
/// download has its final name, or after a check).
pub fn remember(file: &Path, sha256: &str) {
    let (Some(rec), Some(k), Some((size, modified))) = (record_path(file), key(file), stamp(file)) else { return };
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut map = load(&rec);
    map.insert(k, Seen { size, modified, sha256: sha256.to_string() });
    save(&rec, &map);
}

/// Forgets a file (it was deleted, or failed its check).
pub fn forget(file: &Path) {
    let (Some(rec), Some(k)) = (record_path(file), key(file)) else { return };
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut map = load(&rec);
    if map.remove(&k).is_some() {
        save(&rec, &map);
    }
}

/// Was this file checked before, and is it still the same size and modified time?
pub fn remembered(file: &Path, size: u64, sha256: &str) -> bool {
    let (Some(rec), Some(k), Some((len, modified))) = (record_path(file), key(file), stamp(file)) else { return false };
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    load(&rec).get(&k).is_some_and(|s| s.size == size && len == size && s.modified == modified && s.sha256 == sha256)
}

/// SHA-256 of a whole file, read in 1 MB parts.
pub fn sha256_file(file: &Path) -> std::io::Result<String> {
    let mut f = std::fs::File::open(file)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

/// Is this file the expected one? The size first; then the record (no reading at all when it was
/// checked before and hasn't changed); otherwise the whole file is hashed once and a good result
/// remembered. Ok(false) = wrong size or contents.
pub fn check(file: &Path, size: u64, sha256: &str) -> std::io::Result<bool> {
    if std::fs::metadata(file)?.len() != size {
        return Ok(false);
    }
    if remembered(file, size, sha256) {
        return Ok(true);
    }
    let good = sha256_file(file)? == sha256;
    if good {
        remember(file, sha256);
    }
    Ok(good)
}

/// Before a downloaded file is loaded: Ok when it checks out. A file that doesn't is deleted (it
/// can't be trusted) and the message says to download it again. `what` names it for people
/// ("New Horizon Ultra").
pub fn ensure(file: &Path, size: u64, sha256: &str, what: &str) -> Result<(), String> {
    match check(file, size, sha256) {
        Ok(true) => Ok(()),
        Ok(false) => {
            let _ = std::fs::remove_file(file);
            forget(file);
            Err(format!("{what} didn't pass its safety check (the file on this computer was damaged), so it was removed. Download it again to use it."))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(format!("{what} isn't downloaded yet.")),
        Err(e) => Err(format!("Couldn't read {what} to check it ({e}).")),
    }
}

/// For optional extras (a vision projector, a "Faster answers" draft): true when the file is there
/// and checks out. A file that fails is deleted, so it shows as not downloaded and can be fetched again.
pub fn usable(file: &Path, size: u64, sha256: &str) -> bool {
    match check(file, size, sha256) {
        Ok(good) => {
            if !good {
                let _ = std::fs::remove_file(file);
                forget(file);
            }
            good
        }
        Err(_) => false,
    }
}

/// SHA-256 of a download as its bytes arrive, carried across a resumed download.
pub struct Running {
    h: Sha256,
    n: u64,
}

impl Default for Running {
    fn default() -> Self {
        Running { h: Sha256::new(), n: 0 }
    }
}

impl Running {
    /// Starts from the part already on the drive (a resumed download): hashes what's there.
    /// No part yet: an empty start.
    pub fn resume(part: &Path) -> std::io::Result<Self> {
        let mut r = Running::default();
        let mut f = match std::fs::File::open(part) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(r),
            Err(e) => return Err(e),
        };
        let mut buf = vec![0u8; 1 << 20];
        loop {
            let n = f.read(&mut buf)?;
            if n == 0 {
                break;
            }
            r.update(&buf[..n]);
        }
        Ok(r)
    }

    pub fn update(&mut self, bytes: &[u8]) {
        self.h.update(bytes);
        self.n += bytes.len() as u64;
    }

    /// Bytes hashed so far.
    pub fn len(&self) -> u64 {
        self.n
    }

    /// Is everything hashed so far exactly the expected file (size and SHA-256)?
    pub fn matches(self, size: u64, sha256: &str) -> bool {
        self.n == size && hex::encode(self.h.finalize()) == sha256
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("nh-verify-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn hashes_a_file() {
        let d = dir("hash");
        let f = d.join("a.bin");
        std::fs::write(&f, b"abc").unwrap();
        assert_eq!(sha256_file(&f).unwrap(), ABC);
        assert!(check(&f, 3, ABC).unwrap());
        assert!(!check(&f, 4, ABC).unwrap(), "wrong size");
        assert!(!check(&f, 3, &"0".repeat(64)).unwrap(), "wrong contents");
        assert!(check(&d.join("missing.bin"), 3, ABC).is_err());
    }

    /// The first check hashes and remembers; later checks only compare size and modified time, so a
    /// file changed behind the record's back with the same size and time passes (proving no re-hash),
    /// and any new modified time makes it check again.
    #[test]
    fn remembers_a_good_check() {
        let d = dir("remember");
        let f = d.join("model.gguf");
        std::fs::write(&f, b"abc").unwrap();
        assert!(!remembered(&f, 3, ABC));
        assert!(check(&f, 3, ABC).unwrap());
        assert!(remembered(&f, 3, ABC));
        assert!(d.join(RECORD).exists());
        assert!(!remembered(&f, 3, &"1".repeat(64)), "the record is for one SHA-256 only");

        let when = std::fs::metadata(&f).unwrap().modified().unwrap();
        std::fs::write(&f, b"xyz").unwrap();
        std::fs::File::options().write(true).open(&f).unwrap().set_modified(when).unwrap();
        assert!(check(&f, 3, ABC).unwrap(), "same size and time: not read again");

        let later = when + std::time::Duration::from_secs(5);
        std::fs::File::options().write(true).open(&f).unwrap().set_modified(later).unwrap();
        assert!(!remembered(&f, 3, ABC));
        assert!(!check(&f, 3, ABC).unwrap(), "changed: checked again, and it no longer matches");

        forget(&f);
        std::fs::write(&f, b"abc").unwrap();
        assert!(!remembered(&f, 3, ABC));
    }

    #[test]
    fn a_bad_file_is_removed_before_loading() {
        let d = dir("ensure");
        let f = d.join("model.gguf");
        std::fs::write(&f, b"abd").unwrap();
        let e = ensure(&f, 3, ABC, "New Horizon Test").unwrap_err();
        assert!(e.starts_with("New Horizon Test didn't pass its safety check"), "{e}");
        assert!(!f.exists());
        assert!(ensure(&f, 3, ABC, "New Horizon Test").unwrap_err().contains("isn't downloaded"));
        std::fs::write(&f, b"abc").unwrap();
        assert!(ensure(&f, 3, ABC, "New Horizon Test").is_ok());
        assert!(remembered(&f, 3, ABC));

        let extra = d.join("extra.gguf");
        std::fs::write(&extra, b"abcd").unwrap();
        assert!(!usable(&extra, 3, ABC));
        assert!(!extra.exists());
        std::fs::write(&extra, b"abc").unwrap();
        assert!(usable(&extra, 3, ABC));
    }

    /// A resumed download hashes the part on the drive, then the rest as it arrives: the same SHA-256
    /// as hashing the whole file at once.
    #[test]
    fn a_resumed_hash_matches_the_whole() {
        let d = dir("resume");
        let body: Vec<u8> = (0..3_000_000u32).map(|i| (i * 7 % 251) as u8).collect();
        let sha = hex::encode(Sha256::digest(&body));
        let part = d.join("x.part");
        std::fs::write(&part, &body[..1_234_567]).unwrap();
        let mut r = Running::resume(&part).unwrap();
        assert_eq!(r.len(), 1_234_567);
        for chunk in body[1_234_567..].chunks(65_536) {
            r.update(chunk);
        }
        assert!(r.matches(body.len() as u64, &sha));

        let mut short = Running::resume(&d.join("none.part")).unwrap();
        short.update(&body[..10]);
        assert!(!short.matches(body.len() as u64, &sha));
        let mut wrong = Running::default();
        wrong.update(&body);
        wrong.update(b"!");
        assert!(!wrong.matches(body.len() as u64, &sha), "too many bytes");
    }

    #[test]
    fn the_message_is_plain() {
        assert_eq!(DAMAGED, "The download came through damaged. Try again, or check your internet connection.");
        assert!(!DAMAGED.contains('\u{2014}'));
    }
}
