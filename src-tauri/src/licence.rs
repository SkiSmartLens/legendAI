//! Licence keys and the 14-day free trial.
//!
//! SWITCHED OFF in this release (`ENFORCE = false`): the app behaves exactly as before, writes no
//! trial file and shows "Free version" in Settings. README.md "Before you sell it" has the steps
//! to switch it on.
//!
//! A licence key is a short signed token that the app checks offline, with no network call:
//!
//! ```text
//! payload  = [1: version = 1][2: issue day, days since 1970-01-01, big-endian]
//!            [1: plan length][plan][1: name length][name][1: email length][email]
//! key      = base32(payload || Ed25519 signature of (SIGN_CONTEXT || payload)), no padding,
//!            in groups of 5 letters joined by dashes ("ABCDE-FGHIJ-...")
//! ```
//!
//! Keys are made on the owner's own computer by `scripts/licence_keys.py`, which keeps the private
//! key outside the repository. The app holds only the public key below.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::ShellExt;

// ======================= THE SWITCH (one place) =======================
/// `false`: no trial, no key checks, nothing changes for anyone. `true`: 14-day trial, then a key.
pub const ENFORCE: bool = false;
/// The owner's PUBLIC key, 64 hex characters, printed by `python scripts/licence_keys.py make-keys`.
/// The app won't build with `ENFORCE = true` while this is still the placeholder.
pub const PUBLIC_KEY_HEX: &str = "PLACEHOLDER_PUBLIC_KEY_paste_the_64_hex_characters_here";
/// Where "Buy" sends people (https only). Empty = the Buy link is hidden.
pub const BUY_URL: &str = "";
/// Length of the free trial.
pub const TRIAL_DAYS: u64 = 14;
// ======================================================================

/// Signed together with the payload, so a signature can't be reused for anything else.
const SIGN_CONTEXT: &[u8] = b"NewHorizonLicence1";
const VERSION: u8 = 1;
/// Mixed into the trial file's check value. Only stops casual edits of the file (a light check).
const TRIAL_SALT: &str = "nh-trial-v1-7d2f1c9a";
const DAY: u64 = 86_400;

const fn is_hex64(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 64 {
        return false;
    }
    let mut i = 0;
    while i < b.len() {
        if !b[i].is_ascii_hexdigit() {
            return false;
        }
        i += 1;
    }
    true
}

// Refuse to build a release that enforces licences without a real public key.
const _: () = assert!(
    !ENFORCE || is_hex64(PUBLIC_KEY_HEX),
    "licence.rs: ENFORCE is true but PUBLIC_KEY_HEX is not a 64-character public key. Run scripts/licence_keys.py make-keys and paste the key."
);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Licence {
    pub name: String,
    pub email: String,
    pub plan: String,
    /// Issue date as days since 1970-01-01.
    pub issued: u16,
}

/// Puts a key into its canonical letters: upper case, no dashes or spaces, 0 read as O.
fn normalize(key: &str) -> String {
    key.chars()
        .map(|c| match c.to_ascii_uppercase() {
            '0' => 'O',
            c => c,
        })
        .filter(|c| c.is_ascii_uppercase() || ('2'..='7').contains(c))
        .collect()
}

/// Groups base32 letters in fives with dashes, the way keys are printed.
pub fn format_key(letters: &str) -> String {
    letters
        .as_bytes()
        .chunks(5)
        .map(|c| std::str::from_utf8(c).unwrap_or(""))
        .collect::<Vec<_>>()
        .join("-")
}

fn take<'a>(b: &mut &'a [u8], n: usize) -> Option<&'a [u8]> {
    if b.len() < n {
        return None;
    }
    let (head, rest) = b.split_at(n);
    *b = rest;
    Some(head)
}

fn take_str(b: &mut &[u8]) -> Option<String> {
    let n = *take(b, 1)?.first()? as usize;
    String::from_utf8(take(b, n)?.to_vec()).ok()
}

/// Checks a typed or pasted key against a public key (hex). Works fully offline.
pub fn verify(key: &str, public_key_hex: &str) -> Result<Licence, String> {
    const BAD: &str = "That key doesn't look right. Check that it was copied in full.";
    let pk: [u8; 32] = hex::decode(public_key_hex.trim())
        .ok()
        .and_then(|v| v.try_into().ok())
        .ok_or("Licence keys aren't set up in this version of New Horizon.")?;
    let vk = VerifyingKey::from_bytes(&pk).map_err(|_| "Licence keys aren't set up in this version of New Horizon.")?;
    let raw = data_encoding::BASE32_NOPAD.decode(normalize(key).as_bytes()).map_err(|_| BAD)?;
    if raw.len() < 64 + 6 {
        return Err(BAD.into());
    }
    let (payload, sig) = raw.split_at(raw.len() - 64);
    let sig = Signature::from_slice(sig).map_err(|_| BAD)?;
    let mut msg = SIGN_CONTEXT.to_vec();
    msg.extend_from_slice(payload);
    vk.verify(&msg, &sig).map_err(|_| "That key isn't a valid New Horizon licence key.")?;

    let mut b = payload;
    let parsed = (|| {
        if *take(&mut b, 1)?.first()? != VERSION {
            return None;
        }
        let d = take(&mut b, 2)?;
        let issued = u16::from_be_bytes([d[0], d[1]]);
        let plan = take_str(&mut b)?;
        let name = take_str(&mut b)?;
        let email = take_str(&mut b)?;
        b.is_empty().then_some(Licence { name, email, plan, issued })
    })();
    parsed.ok_or_else(|| "This key is for a newer version of New Horizon. Please update the app.".into())
}

// ---------------- trial ----------------

/// Saved in the app data folder (licence.json), with a copy in the local app data folder.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Stored {
    /// When the trial started (seconds since 1970).
    pub first_run: u64,
    /// The latest time the app has seen, so turning the clock back doesn't add days.
    pub last_seen: u64,
    /// The licence key the person entered, if any (checked again every time).
    #[serde(default)]
    pub key: String,
    /// Light tamper check over first_run and last_seen.
    pub check: String,
}

fn check_value(first_run: u64, last_seen: u64) -> String {
    hex::encode(Sha256::digest(format!("{TRIAL_SALT}|{first_run}|{last_seen}").as_bytes()))
}

impl Stored {
    pub fn new(now: u64) -> Stored {
        let mut s = Stored { first_run: now, last_seen: now, key: String::new(), check: String::new() };
        s.seal();
        s
    }
    fn seal(&mut self) {
        self.check = check_value(self.first_run, self.last_seen);
    }
    fn intact(&self) -> bool {
        crate::api::same(&self.check, &check_value(self.first_run, self.last_seen))
    }
    /// Notes that the app ran at `now`.
    pub fn touch(&mut self, now: u64) {
        if self.intact() && now > self.last_seen {
            self.last_seen = now;
            self.seal();
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Status {
    pub enforce: bool,
    /// "free" (switched off), "trial", "ended" or "licensed".
    pub state: &'static str,
    pub days_left: u64,
    pub name: String,
    pub email: String,
    pub plan: String,
    pub buy_url: String,
}

fn buy_url() -> String {
    if BUY_URL.starts_with("https://") { BUY_URL.to_string() } else { String::new() }
}

/// The licence state for a saved file at time `now` (seconds), checked with `public_key_hex`.
pub fn evaluate(stored: &Stored, now: u64, public_key_hex: &str) -> Status {
    let mut st = Status {
        enforce: true,
        state: "ended",
        days_left: 0,
        name: String::new(),
        email: String::new(),
        plan: String::new(),
        buy_url: buy_url(),
    };
    if !stored.key.is_empty() {
        if let Ok(l) = verify(&stored.key, public_key_hex) {
            st.state = "licensed";
            st.name = l.name;
            st.email = l.email;
            st.plan = l.plan;
            return st;
        }
    }
    if stored.intact() {
        let used = now.max(stored.last_seen).saturating_sub(stored.first_run);
        let left = (TRIAL_DAYS * DAY).saturating_sub(used);
        if left > 0 {
            st.state = "trial";
            st.days_left = left.div_ceil(DAY);
        }
    }
    st
}

fn free_status() -> Status {
    Status {
        enforce: false,
        state: "free",
        days_left: 0,
        name: String::new(),
        email: String::new(),
        plan: String::new(),
        buy_url: String::new(),
    }
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

struct Inner {
    files: Vec<PathBuf>,
    stored: Stored,
}

static STATE: Mutex<Option<Inner>> = Mutex::new(None);

fn read(path: &PathBuf) -> Option<Stored> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

fn write_all(inner: &Inner) {
    if let Ok(text) = serde_json::to_string(&inner.stored) {
        for f in &inner.files {
            if let Some(dir) = f.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(f, &text);
        }
    }
}

/// Combines the saved copies: the earliest intact trial start wins; a damaged copy counts as ended.
pub fn merge(copies: &[Stored], now: u64) -> Stored {
    let key = copies.iter().map(|s| s.key.clone()).find(|k| !k.is_empty()).unwrap_or_default();
    let mut out = if copies.is_empty() {
        Stored::new(now)
    } else if let Some(bad) = copies.iter().find(|s| !s.intact()) {
        bad.clone()
    } else {
        let first_run = copies.iter().map(|s| s.first_run).min().unwrap_or(now);
        let last_seen = copies.iter().map(|s| s.last_seen).max().unwrap_or(now);
        let mut s = Stored { first_run, last_seen, key: String::new(), check: String::new() };
        s.seal();
        s
    };
    out.key = key;
    out.touch(now);
    out
}

/// Called once at start. With the switch off it does nothing at all (no files written).
pub fn init(app: &AppHandle) {
    if !ENFORCE {
        return;
    }
    let mut files = Vec::new();
    if let Ok(d) = app.path().app_data_dir() {
        files.push(d.join("licence.json"));
    }
    if let Ok(d) = app.path().app_local_data_dir() {
        files.push(d.join(".nh-trial"));
    }
    let copies: Vec<Stored> = files.iter().filter_map(read).collect();
    let inner = Inner { stored: merge(&copies, now()), files };
    write_all(&inner);
    *STATE.lock().unwrap() = Some(inner);
}

pub fn status() -> Status {
    if !ENFORCE {
        return free_status();
    }
    match STATE.lock().unwrap().as_ref() {
        Some(inner) => evaluate(&inner.stored, now(), PUBLIC_KEY_HEX),
        None => evaluate(&Stored::default(), now(), PUBLIC_KEY_HEX),
    }
}

/// False only when licences are switched on and the trial has ended without a valid key.
/// Used by the chat screen, the API, Use in browser and Share online.
pub fn chat_allowed() -> bool {
    !ENFORCE || status().state != "ended"
}

pub const ENDED_MESSAGE: &str = "Your free trial has ended. Open New Horizon to enter a licence key.";

// ---------------- commands ----------------

#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
pub fn licence_status() -> Status {
    status()
}

#[tauri::command]
pub fn licence_enter(key: String) -> Result<Status, String> {
    if !ENFORCE {
        return Err("This version of New Horizon is free and doesn't need a key.".into());
    }
    verify(&key, PUBLIC_KEY_HEX)?;
    let mut guard = STATE.lock().unwrap();
    let inner = guard.as_mut().ok_or("Please restart New Horizon and try again.")?;
    inner.stored.key = format_key(&normalize(&key));
    write_all(inner);
    drop(guard);
    Ok(status())
}

#[tauri::command]
pub fn licence_buy(app: AppHandle) -> Result<(), String> {
    let url = buy_url();
    if url.is_empty() {
        return Err("No shop link yet.".into());
    }
    #[allow(deprecated)]
    app.shell().open(url, None).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    /// A throwaway key pair made inside the test (never saved).
    fn test_keys() -> (SigningKey, String) {
        let mut seed = [0u8; 32];
        getrandom::getrandom(&mut seed).unwrap();
        let sk = SigningKey::from_bytes(&seed);
        let pk = hex::encode(sk.verifying_key().to_bytes());
        (sk, pk)
    }

    /// Makes a key the same way scripts/licence_keys.py does.
    fn issue(sk: &SigningKey, name: &str, email: &str, plan: &str, issued: u16) -> String {
        let mut p = vec![VERSION];
        p.extend_from_slice(&issued.to_be_bytes());
        for s in [plan, name, email] {
            p.push(s.len() as u8);
            p.extend_from_slice(s.as_bytes());
        }
        let mut msg = SIGN_CONTEXT.to_vec();
        msg.extend_from_slice(&p);
        p.extend_from_slice(&sk.sign(&msg).to_bytes());
        format_key(&data_encoding::BASE32_NOPAD.encode(&p))
    }

    #[test]
    fn good_key_verifies() {
        let (sk, pk) = test_keys();
        let key = issue(&sk, "Jane Smith", "jane@example.com", "personal", 20_433);
        let l = verify(&key, &pk).unwrap();
        assert_eq!(l, Licence { name: "Jane Smith".into(), email: "jane@example.com".into(), plan: "personal".into(), issued: 20_433 });
        // Typed in lower case, with spaces instead of dashes, still works.
        assert_eq!(verify(&key.to_lowercase().replace('-', " "), &pk).unwrap(), l);
    }

    #[test]
    fn tampered_key_fails() {
        let (sk, pk) = test_keys();
        let key = issue(&sk, "Jane Smith", "jane@example.com", "personal", 20_433);
        // Change one letter in the payload part.
        let mut letters: Vec<char> = normalize(&key).chars().collect();
        letters[8] = if letters[8] == 'A' { 'B' } else { 'A' };
        let tampered = format_key(&letters.into_iter().collect::<String>());
        assert!(verify(&tampered, &pk).is_err());
        // A different name with the old signature also fails.
        let other = issue(&sk, "Jane Smyth", "jane@example.com", "personal", 20_433);
        let mut mixed = data_encoding::BASE32_NOPAD.decode(normalize(&other).as_bytes()).unwrap();
        let orig = data_encoding::BASE32_NOPAD.decode(normalize(&key).as_bytes()).unwrap();
        let n = mixed.len();
        mixed[n - 64..].copy_from_slice(&orig[orig.len() - 64..]);
        assert!(verify(&data_encoding::BASE32_NOPAD.encode(&mixed), &pk).is_err());
        // Cut short, or not a key at all.
        assert!(verify(&key[..key.len() - 10], &pk).is_err());
        assert!(verify("hello", &pk).is_err());
    }

    #[test]
    fn wrong_public_key_fails() {
        let (sk, _) = test_keys();
        let (_, other_pk) = test_keys();
        let key = issue(&sk, "Jane", "jane@example.com", "personal", 20_433);
        assert!(verify(&key, &other_pk).is_err());
        assert!(verify(&key, PUBLIC_KEY_HEX).is_err());
    }

    #[test]
    fn switched_off_in_this_release() {
        // Nothing changes for current users until the owner turns licences on.
        if !ENFORCE {
            assert_eq!(status().state, "free");
            assert!(chat_allowed());
            assert!(licence_enter("ABCDE".into()).is_err());
        } else {
            assert!(is_hex64(PUBLIC_KEY_HEX));
        }
    }

    #[test]
    fn trial_counts_down_and_ends() {
        let (sk, pk) = test_keys();
        let start = 1_800_000_000;
        let s = Stored::new(start);
        let st = evaluate(&s, start, &pk);
        assert_eq!((st.state, st.days_left), ("trial", 14));
        assert_eq!(evaluate(&s, start + DAY / 2, &pk).days_left, 14);
        assert_eq!(evaluate(&s, start + 13 * DAY + 1, &pk).days_left, 1);
        assert_eq!(evaluate(&s, start + 14 * DAY, &pk).state, "ended");
        // Turning the clock back doesn't give days back.
        let mut later = s.clone();
        later.touch(start + 20 * DAY);
        assert_eq!(evaluate(&later, start + DAY, &pk).state, "ended");
        // A licence key ends the trial question for good.
        let mut paid = later.clone();
        paid.key = issue(&sk, "Jane", "jane@example.com", "personal", 20_433);
        let st = evaluate(&paid, start + 400 * DAY, &pk);
        assert_eq!((st.state, st.name.as_str()), ("licensed", "Jane"));
        // A key for someone else's public key doesn't count.
        let (_, other_pk) = test_keys();
        assert_eq!(evaluate(&paid, start + 400 * DAY, &other_pk).state, "ended");
    }

    #[test]
    fn edited_trial_file_counts_as_ended() {
        let (_, pk) = test_keys();
        let start = 1_800_000_000;
        let mut s = Stored::new(start);
        s.first_run = start + 30 * DAY; // pushed forward by hand
        assert_eq!(evaluate(&s, start + 31 * DAY, &pk).state, "ended");
        // Merging copies: a damaged copy wins, otherwise the earliest start.
        let a = Stored::new(start);
        let b = Stored::new(start + 5 * DAY);
        let m = merge(&[b.clone(), a.clone()], start + 6 * DAY);
        assert_eq!(m.first_run, start);
        assert_eq!(m.last_seen, start + 6 * DAY);
        assert_eq!(evaluate(&m, start + 6 * DAY, &pk).days_left, 8);
        assert_eq!(evaluate(&merge(&[a, s], start + DAY), start + DAY, &pk).state, "ended");
        // No copies yet: a fresh 14-day trial.
        assert_eq!(evaluate(&merge(&[], start), start, &pk).days_left, 14);
    }

    #[test]
    fn key_made_by_the_python_script_verifies() {
        // Made with: python scripts/licence_keys.py make-keys --dir <temp> and
        // issue --name "Test Person" --email test@example.com --plan personal --date 2026-12-11.
        // The private half was a throwaway and was deleted.
        let pk = PY_PUBLIC;
        let l = verify(PY_KEY, pk).unwrap();
        assert_eq!((l.name.as_str(), l.email.as_str(), l.plan.as_str()), ("Test Person", "test@example.com", "personal"));
        assert_eq!(l.issued, 20_798); // 2026-12-11
    }

    const PY_PUBLIC: &str = "1ad71b72992b837bb0d1507b8639b9cccb20bf98989e2c0f146dff5af2900105";
    const PY_KEY: &str = "AFIT4-CDQMV-ZHG33-OMFWA-WVDFO-N2CAU-DFOJZ-W63QQ-ORSXG-5CAMV-4GC3L-QNRSS-4Y3PN-VU7NF-WKFHG-2BUPZ-J7S5V-UILQ3-URKKW-QGT3W-KQPWO-GSXK4-AFC4Z-EN6TF-V4AAD-PUQJO-KSD5O-ABAV2-PNWHN-6OCOS-R65OE-QHCAN-SYZHG-LYB";
}
