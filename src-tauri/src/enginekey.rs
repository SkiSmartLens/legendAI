//! The engine's private key (n-enginekey).
//!
//! The AI engine (bitnet-server or gguf-server) listens on a random 127.0.0.1 port. Without a key, a
//! website that found the port could use the model. So every engine start gets a new random key, given
//! to the engine in its `LLAMA_API_KEY` environment variable (not on the command line, where every
//! program on the computer could read it in the process list), kept only in memory here and never saved.
//! Both engines read that variable (common/arg.cpp `set_env("LLAMA_API_KEY")`: llama.cpp v1.1.1 and the
//! BitNet fork's llama.cpp, Eddie-Wang1120 merge-dev 1f86f05) and then answer every request except
//! `/health` (and `/models` on BitNet) with 401 unless it carries `Authorization: Bearer <key>`.
//!
//! Who sends the key:
//! - api.rs `forward` (the API, the browser page's server in browser.rs, the extension, Share's API) and
//!   share.rs add the header themselves.
//! - The app window does not get the key. A page can't send it to the BitNet engine at all: its CORS
//!   preflight (OPTIONS) goes through the key check too and gets 401, and its `Access-Control-Allow-Headers:
//!   *` does not cover Authorization in browsers. So the window's engine requests go through the app
//!   (`engine_fetch` below, src/enginelink.js), which adds the key and passes the answer back piece by
//!   piece over a Tauri channel, so streamed words still arrive as they are written.
//!
//! If an engine refuses the key (exits within a few seconds with an error about it), lib.rs starts it
//! again without one for the rest of the session and says so in the engine log.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

/// The environment variable both engines read their key from.
pub const ENV: &str = "LLAMA_API_KEY";

/// The running engine's key (None: started without one).
static KEY: Mutex<Option<String>> = Mutex::new(None);
/// The engine refused a key this session: start it without one from now on.
static REFUSED: AtomicBool = AtomicBool::new(false);

/// A new random key: 32 random bytes as hex.
pub fn new_key() -> String {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).expect("random numbers unavailable");
    format!("nhe-{}", hex::encode(bytes))
}

/// The key for the next engine start: a new one each time, or None after the engine refused one.
pub fn for_start() -> Option<String> {
    key_for(REFUSED.load(Ordering::Relaxed))
}

fn key_for(refused: bool) -> Option<String> {
    (!refused).then(new_key)
}

/// Remember the key the engine now running was started with.
pub fn set(key: Option<String>) {
    *KEY.lock().unwrap_or_else(|e| e.into_inner()) = key;
}

/// The running engine's key.
pub fn current() -> Option<String> {
    KEY.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// The `Authorization` header value for a request to the engine, if it has a key.
pub fn bearer() -> Option<String> {
    current().map(|k| format!("Bearer {k}"))
}

/// The way to the engine on this computer: never through a proxy set in the environment (HTTP_PROXY would
/// otherwise get the engine's key and the conversation; ureq 2 has no NO_PROXY). Waits up to 10 minutes
/// between bytes (a slow computer reading a long question), with no limit on a whole streamed answer.
pub fn local() -> ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT
        .get_or_init(|| {
            ureq::AgentBuilder::new()
                .try_proxy_from_env(false)
                .timeout_connect(Duration::from_secs(5))
                .timeout_read(Duration::from_secs(600))
                .build()
        })
        .clone()
}

/// Add the engine's key to a request (api.rs, share.rs).
pub fn with_key(req: ureq::Request) -> ureq::Request {
    match bearer() {
        Some(b) => req.set("Authorization", &b),
        None => req,
    }
}

/// The engine refused its key: start without one for the rest of the session.
pub fn refuse() {
    REFUSED.store(true, Ordering::Relaxed);
    set(None);
}

pub fn was_refused() -> bool {
    REFUSED.load(Ordering::Relaxed)
}

/// The line the engine log shows after a start without the key.
pub const REFUSED_NOTE: &str =
    "New Horizon: the engine didn't accept its private key, so it runs without one until the app restarts.";

/// Did an engine that was started with a key stop because of it? Only when it stopped right away (within
/// `QUICK`) and its last lines name the key with an error (an unknown option, or a bad environment value).
pub fn refused<'a>(ran_for: Duration, lines: impl IntoIterator<Item = &'a String>) -> bool {
    ran_for < QUICK
        && lines.into_iter().any(|l| {
            let l = l.to_lowercase();
            (l.contains("api-key") || l.contains("api_key") || l.contains("llama_api_key"))
                // The option or its value refused, not any error line that happens to name it.
                && ["unknown argument", "unknown option", "invalid argument", "invalid value", "unrecognized", "not supported", "error while handling environment variable"].iter().any(|w| l.contains(w))
        })
}
const QUICK: Duration = Duration::from_secs(30);

// ---------------- the app window's engine requests ----------------

/// Which page a request came from: the window's label and the page's id (`started`: a random number
/// from src/enginelink.js, so a clock that went back can't make a new page look older; n-fixes3). After a reload the old page's requests have nobody to read them, but its channel
/// still takes messages, so they would keep the engine's single slot busy until the answer ended: the
/// new page's first word (`engine_page_started`, or its first request) stops them (n-quitmac).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Page {
    pub window: String,
    pub started: u64,
}

/// The window's requests the app knows of, by request id (`engine_fetch_cancel`).
struct Requests {
    /// Requests running now, with their connection and page. A `None` connection is a stop that came
    /// before its request started (kept for `STOP_EARLY_FOR`).
    open: Vec<(u32, Option<TcpStream>, Instant, Option<Page>)>,
    /// The last requests that finished: a stop for one of them comes too late and is ignored (it must not
    /// stop a later request that happens to get the same id, as after the window reloads).
    done: VecDeque<u32>,
    /// The page each window shows now (its newest).
    pages: Vec<Page>,
    /// Pages that a newer one replaced (the last few): a late word from one of them is refused.
    gone: VecDeque<Page>,
}
static REQUESTS: Mutex<Requests> =
    Mutex::new(Requests { open: Vec::new(), done: VecDeque::new(), pages: Vec::new(), gone: VecDeque::new() });
/// How many replaced pages `gone` remembers.
const GONE_KEPT: usize = 32;
/// A stop that comes before its request waits this long for it (it comes within milliseconds).
const STOP_EARLY_FOR: Duration = Duration::from_secs(30);

fn requests() -> std::sync::MutexGuard<'static, Requests> {
    REQUESTS.lock().unwrap_or_else(|e| e.into_inner())
}

impl Requests {
    fn forget_old_stops(&mut self) {
        self.open.retain(|(_, s, at, _)| s.is_some() || at.elapsed() < STOP_EARLY_FOR);
        while self.open.iter().filter(|(_, s, _, _)| s.is_none()).count() > 64 {
            let i = self.open.iter().position(|(_, s, _, _)| s.is_none()).unwrap();
            self.open.remove(i);
        }
    }

    /// Is `page` the window's page now? A page the app hasn't heard of yet is newer (pages are told apart
    /// by the order their first word arrives, not by their ids or the clock): it takes over and stops
    /// every request of the window's older page. False: the word comes from a page that a newer one
    /// replaced (it was on its way when the window reloaded). `_started`: it says it has just loaded.
    fn see_page(&mut self, page: &Page, _started: bool) -> bool {
        if self.gone.contains(page) {
            return false;
        }
        let now = match self.pages.iter_mut().find(|p| p.window == page.window) {
            Some(p) if p.started == page.started => return true,
            Some(p) => {
                let old = std::mem::replace(&mut p.started, page.started);
                self.gone.push_back(Page { window: page.window.clone(), started: old });
                while self.gone.len() > GONE_KEPT {
                    self.gone.pop_front();
                }
                true
            }
            None => {
                self.pages.push(page.clone());
                true
            }
        };
        // Stop the window's requests from any other page: closing the connection stops the engine too.
        self.open.retain(|(_, s, _, from)| match (s, from) {
            (Some(s), Some(f)) if f.window == page.window && f.started != page.started => {
                let _ = s.shutdown(Shutdown::Both);
                false
            }
            _ => true,
        });
        now
    }

    fn is_current(&self, page: &Page) -> bool {
        self.pages.iter().any(|p| *p == *page)
    }
}

/// A new page loaded in `window` (src/enginelink.js at start): stop the requests the window's last page
/// left running.
pub fn page_started(page: &Page) {
    requests().see_page(page, true);
}

fn register(id: u32, stream: &TcpStream, page: Option<&Page>) -> bool {
    let mut r = requests();
    r.forget_old_stops();
    if let Some(i) = r.open.iter().position(|(x, s, _, _)| *x == id && s.is_none()) {
        r.open.remove(i);
        return false; // stopped already
    }
    if page.is_some_and(|p| !r.is_current(p)) {
        return false; // its page went away while it connected
    }
    if let Ok(clone) = stream.try_clone() {
        r.open.push((id, Some(clone), Instant::now(), page.cloned()));
    }
    true
}

/// The request is over (answered, failed or never started).
fn finish(id: u32) {
    let mut r = requests();
    r.open.retain(|(x, s, _, _)| *x != id || s.is_none());
    r.done.retain(|x| *x != id);
    r.done.push_back(id);
    if r.done.len() > 64 {
        r.done.pop_front();
    }
}

/// Stop a request: closing its connection also tells the engine to stop writing.
pub fn cancel(id: u32) {
    let mut r = requests();
    match r.open.iter().position(|(x, s, _, _)| *x == id && s.is_some()) {
        Some(i) => {
            if let (_, Some(s), _, _) = r.open.remove(i) {
                let _ = s.shutdown(Shutdown::Both);
            }
        }
        None if r.done.contains(&id) => {} // it finished already
        None => {
            r.open.push((id, None, Instant::now(), None));
            r.forget_old_stops();
        }
    }
}

/// The text of `buf` that is complete UTF-8; an unfinished character at the end stays for the next piece.
/// Bytes that can never be UTF-8 become U+FFFD, as `String::from_utf8_lossy` (and the window's
/// TextDecoder) would make them.
fn take_text(buf: &mut Vec<u8>) -> String {
    let mut out = String::new();
    let mut i = 0;
    while i < buf.len() {
        match std::str::from_utf8(&buf[i..]) {
            Ok(s) => {
                out.push_str(s);
                i = buf.len();
            }
            Err(e) => {
                let ok = e.valid_up_to();
                out.push_str(std::str::from_utf8(&buf[i..i + ok]).unwrap_or_default());
                i += ok;
                match e.error_len() {
                    Some(n) => {
                        out.push('\u{FFFD}');
                        i += n;
                    }
                    None => break, // unfinished: wait for the rest
                }
            }
        }
    }
    buf.drain(..i);
    out
}

/// The request the window asked for, as sent to the engine.
fn request_text(port: u16, method: &str, path: &str, body: Option<&str>, key: Option<&str>) -> Result<String, String> {
    if !matches!(method, "GET" | "POST") {
        return Err("Only GET and POST requests go to the engine.".into());
    }
    if !path.starts_with('/') || path.len() > 2048 || path.bytes().any(|b| b <= b' ' || b == 0x7f) {
        return Err("That isn't an engine address.".into());
    }
    let mut head = format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\nAccept: */*\r\n");
    if let Some(k) = key {
        head.push_str(&format!("Authorization: Bearer {k}\r\n"));
    }
    if let Some(b) = body {
        head.push_str(&format!("Content-Type: application/json\r\nContent-Length: {}\r\n", b.len()));
    }
    head.push_str("\r\n");
    if let Some(b) = body {
        head.push_str(b);
    }
    Ok(head)
}

/// While words pour in, the window gets a piece at most this often: the first piece goes at once, and
/// what comes in until the next one is due goes together. Each piece is one small script run in the
/// window (Tauri's channel), so an answer sent as thousands of tiny pieces would cost the window more
/// than the words do. A token that comes after a pause still goes at once.
pub const FLUSH_EVERY: Duration = Duration::from_millis(8);
/// The most text in one piece. Tauri runs a message of under 8 KB of JSON directly (a bigger one takes a
/// second trip), and JSON escaping makes the text a little longer.
pub const PIECE_MAX: usize = 6 * 1024;

/// One request from the window to the engine on `port`, answered piece by piece through `send`:
/// `{"status", "type"}` first, then `{"data"}` pieces of text (whole characters, sent together while
/// they pour in, see `FLUSH_EVERY`), then `{"end": true}` (or `{"error"}` if the answer broke off).
/// An Err means the engine couldn't be reached and nothing was sent.
/// `send` returns false when the window no longer listens; the request then stops.
#[cfg_attr(not(test), allow(dead_code))] // the window uses relay_from
pub fn relay(
    port: u16,
    id: u32,
    method: &str,
    path: &str,
    body: Option<&str>,
    key: Option<&str>,
    send: impl FnMut(Value) -> bool,
) -> Result<(), String> {
    relay_from(None, port, id, method, path, body, key, send)
}

/// `relay` for a request from `page`: a newer page in the same window stops it (see `Page`), and a
/// request from a page that has gone already doesn't start.
#[allow(clippy::too_many_arguments)]
pub fn relay_from(
    page: Option<&Page>,
    port: u16,
    id: u32,
    method: &str,
    path: &str,
    body: Option<&str>,
    key: Option<&str>,
    mut send: impl FnMut(Value) -> bool,
) -> Result<(), String> {
    let result = (|| {
        if page.is_some_and(|p| !requests().see_page(p, false)) {
            return Err("Stopped.".to_string());
        }
        let request = request_text(port, method, path, body, key)?;
        let addr = SocketAddr::from(([127, 0, 0, 1], port));
        let stream =
            TcpStream::connect_timeout(&addr, Duration::from_secs(5)).map_err(|e| format!("The AI engine didn't answer ({e})."))?;
        let _ = stream.set_nodelay(true);
        if !register(id, &stream, page) {
            return Err("Stopped.".to_string());
        }
        let tracked = still_open(id); // false only if the connection couldn't be kept for a stop
        relay_on(stream, &request, &mut send, || tracked && !still_open(id))
    })();
    finish(id);
    result
}

fn read_line(r: &mut BufReader<TcpStream>, line: &mut String) -> Result<(), String> {
    line.clear();
    match r.by_ref().take(16 * 1024).read_line(line) {
        Ok(0) => Err("The AI engine closed the connection.".into()),
        Ok(_) => Ok(()),
        Err(e) => Err(format!("The AI engine didn't answer ({e}).")),
    }
}

/// Whether request `id` is still wanted: a stop or a reload takes it out of the open list.
fn still_open(id: u32) -> bool {
    requests().open.iter().any(|(x, s, _, _)| *x == id && s.is_some())
}

fn relay_on(mut stream: TcpStream, request: &str, send: &mut impl FnMut(Value) -> bool, stopped: impl Fn() -> bool) -> Result<(), String> {
    stream.write_all(request.as_bytes()).map_err(|e| format!("The AI engine didn't answer ({e})."))?;
    let closer = stream.try_clone().ok();
    // While the head is awaited (the engine may read a long question for minutes first), a stop is seen.
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let mut r = BufReader::with_capacity(16 * 1024, stream);
    // Head: status line and headers.
    let mut line = String::new();
    line.clear();
    loop {
        match r.by_ref().take(16 * 1024).read_line(&mut line) {
            Ok(0) => return Err("The AI engine closed the connection.".into()),
            Ok(_) => break,
            Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {
                if stopped() {
                    return Ok(());
                }
            }
            Err(e) => return Err(format!("The AI engine didn't answer ({e}).")),
        }
    }
    let _ = r.get_ref().set_read_timeout(None); // the rest comes at once
    let status: u16 = line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .filter(|s| (100..600).contains(s))
        .ok_or("The AI engine gave an answer New Horizon couldn't read.")?;
    let (mut content_type, mut chunked, mut length) = (String::from("application/json"), false, None::<u64>);
    for _ in 0..200 {
        read_line(&mut r, &mut line)?;
        let l = line.trim_end();
        if l.is_empty() {
            break;
        }
        if let Some((name, value)) = l.split_once(':') {
            let value = value.trim();
            match name.trim().to_ascii_lowercase().as_str() {
                "content-type" => content_type = value.to_string(),
                "transfer-encoding" => chunked = value.to_ascii_lowercase().contains("chunked"),
                "content-length" => length = value.parse().ok(),
                _ => {}
            }
        }
    }
    if !send(json!({ "status": status, "type": content_type })) {
        return Ok(());
    }
    // Body: one thread reads it as it arrives, this one passes it on (together while it pours in). The reader
    // isn't waited for: after a stop it ends when the engine closes the connection (a blocked read on Windows
    // isn't woken by the shutdown), and the request is over for the window at once.
    let (tx, rx) = mpsc::sync_channel::<Body>(64);
    std::thread::spawn(move || {
        let outcome = read_body(&mut r, chunked, length, &mut |bytes| tx.send(Body::Bytes(bytes.to_vec())).is_ok());
        let _ = tx.send(Body::Done(outcome));
    });
    if !pass_on(&rx, send, &stopped) {
        // The window stopped listening: close the connection so the engine stops and the reader ends.
        if let Some(c) = &closer {
            let _ = c.shutdown(Shutdown::Both);
        }
    }
    drop(rx);
    Ok(())
}

enum Body {
    Bytes(Vec<u8>),
    Done(Result<(), String>),
}

/// Read the answer's body, giving each piece to `piece` as it comes (false from it: stop reading).
fn read_body(
    r: &mut BufReader<TcpStream>,
    chunked: bool,
    length: Option<u64>,
    piece: &mut impl FnMut(&[u8]) -> bool,
) -> Result<(), String> {
    const BROKE: &str = "The AI engine's answer broke off.";
    let mut buf = vec![0u8; 16 * 1024];
    let mut line = String::new();
    if chunked {
        loop {
            read_line(r, &mut line).map_err(|_| BROKE.to_string())?;
            let size = u64::from_str_radix(line.trim().split(';').next().unwrap_or("").trim(), 16).map_err(|_| BROKE.to_string())?;
            if size == 0 {
                return Ok(());
            }
            let mut left = size;
            while left > 0 {
                let want = left.min(buf.len() as u64) as usize;
                let n = r.read(&mut buf[..want]).map_err(|_| BROKE.to_string())?;
                if n == 0 {
                    return Err(BROKE.into());
                }
                left -= n as u64;
                if !piece(&buf[..n]) {
                    return Ok(());
                }
            }
            read_line(r, &mut line).map_err(|_| BROKE.to_string())?; // the CRLF after each chunk
        }
    } else {
        let mut left = length.unwrap_or(u64::MAX);
        while left > 0 {
            let want = left.min(buf.len() as u64) as usize;
            let n = r.read(&mut buf[..want]).map_err(|_| BROKE.to_string())?;
            if n == 0 {
                return if length.is_some() { Err(BROKE.into()) } else { Ok(()) };
            }
            left -= n as u64;
            if !piece(&buf[..n]) {
                return Ok(());
            }
        }
        Ok(())
    }
}

/// Pass the body on to the window: the first piece at once, then at most one piece per `FLUSH_EVERY`
/// (with everything that came in meanwhile), whole characters only, at most `PIECE_MAX` bytes each; then
/// `{end}` or `{error}`. False: the window stopped listening.
fn pass_on(rx: &mpsc::Receiver<Body>, send: &mut impl FnMut(Value) -> bool, stopped: &impl Fn() -> bool) -> bool {
    const BROKE: &str = "The AI engine's answer broke off.";
    let mut pending: Vec<u8> = Vec::new();
    let mut last_sent: Option<Instant> = None;
    loop {
        // A stop or a reload ends the answer here, between pieces, whatever the socket does: on Windows a
        // shut-down connection can go on delivering what the engine still sends.
        if stopped() {
            return false;
        }
        // Waited for in short steps, so a stop is seen while the engine sends nothing (on Windows a shut-down
        // socket doesn't wake a blocked read).
        let got = loop {
            match rx.recv_timeout(Duration::from_millis(250)) {
                Ok(b) => break Some(b),
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if stopped() {
                        return false;
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break None,
            }
        };
        let mut done = match got {
            Some(Body::Bytes(b)) => {
                pending.extend_from_slice(&b);
                None
            }
            Some(Body::Done(outcome)) => Some(outcome),
            None => Some(Err(BROKE.to_string())),
        };
        // Soon after the last piece: wait for the rest of this burst (never before the first piece).
        if let (None, Some(at)) = (&done, last_sent) {
            let due = at + FLUSH_EVERY;
            while pending.len() < PIECE_MAX {
                let now = Instant::now();
                if now >= due {
                    break;
                }
                match rx.recv_timeout(due - now) {
                    Ok(Body::Bytes(b)) => pending.extend_from_slice(&b),
                    Ok(Body::Done(outcome)) => {
                        done = Some(outcome);
                        break;
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => {
                        done = Some(Err(BROKE.to_string()));
                        break;
                    }
                }
            }
        }
        // Whatever else is here already goes along.
        while done.is_none() && pending.len() < PIECE_MAX {
            match rx.try_recv() {
                Ok(Body::Bytes(b)) => pending.extend_from_slice(&b),
                Ok(Body::Done(outcome)) => done = Some(outcome),
                Err(mpsc::TryRecvError::Empty) => break,
                Err(mpsc::TryRecvError::Disconnected) => done = Some(Err(BROKE.to_string())),
            }
        }
        let mut text = take_text(&mut pending);
        if done.is_some() && !pending.is_empty() {
            text.push_str(&String::from_utf8_lossy(&pending));
            pending.clear();
        }
        for part in split_text(&text, PIECE_MAX) {
            if !send(json!({ "data": part })) {
                return false;
            }
        }
        if !text.is_empty() {
            last_sent = Some(Instant::now());
        }
        if let Some(outcome) = done {
            return match outcome {
                Ok(()) => send(json!({ "end": true })),
                Err(e) => send(json!({ "error": e })),
            };
        }
    }
}

/// `text` in parts of at most `max` bytes, cut between characters.
pub(crate) fn split_text(text: &str, max: usize) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut rest = text;
    while rest.len() > max {
        let mut cut = max;
        while !rest.is_char_boundary(cut) {
            cut -= 1;
        }
        parts.push(&rest[..cut]);
        rest = &rest[cut..];
    }
    if !rest.is_empty() {
        parts.push(rest);
    }
    parts
}

/// The window's requests to the engine (src/enginelink.js): the app adds the key, so the page never has it.
/// `page`: the page's random id (src/enginelink.js), so a reload stops the old page's requests.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn engine_fetch(
    app: AppHandle,
    window: tauri::Window,
    id: u32,
    method: String,
    path: String,
    body: Option<String>,
    page: Option<u64>,
    on_event: Channel<Value>,
) -> Result<(), String> {
    let page = page.map(|started| Page { window: window.label().to_string(), started });
    let h = app.clone();
    let peek = move || *h.state::<crate::AppState>().port.lock().unwrap();
    // 0.6 (idle.rs): a question loads the model first if it was unloaded to save memory (and its picture
    // reader when the question has pictures). /health only looks: it never loads the model.
    let wake = path != "/health";
    let pictures = wake && body.as_deref().is_some_and(crate::idle::has_pictures);
    tauri::async_runtime::spawn_blocking(move || {
        let _busy = wake.then(crate::idle::Busy::new);
        let port = if wake { crate::idle::port(&peek, pictures) } else { peek() };
        let Some(port) = port else {
            if let Some(p) = &page {
                requests().see_page(p, false);
            }
            finish(id);
            return Err("The AI engine isn't running.".into());
        };
        let key = current();
        relay_from(page.as_ref(), port, id, &method, &path, body.as_deref(), key.as_deref(), |v| on_event.send(v).is_ok())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stop one of the window's engine requests (the Stop button, a new chat, a loop cut short).
#[tauri::command]
pub fn engine_fetch_cancel(id: u32) {
    cancel(id);
}

/// A new page loaded in the window (src/enginelink.js, at start): an answer the old page was still
/// getting (the window reloaded mid-answer) stops, so the engine is free for the new page.
#[tauri::command(async)]
pub fn engine_page_started(window: tauri::Window, page: u64) {
    page_started(&Page { window: window.label().to_string(), started: page });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::net::TcpListener;
    use std::sync::mpsc;

    #[test]
    fn keys_are_new_random_and_long() {
        let (a, b) = (new_key(), new_key());
        assert_ne!(a, b);
        assert!(a.starts_with("nhe-") && a.len() == 4 + 64, "{a}");
        assert!(a[4..].bytes().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn each_start_gets_a_new_key_until_one_is_refused() {
        let (a, b) = (key_for(false), key_for(false));
        assert!(a.is_some() && b.is_some() && a != b);
        assert_eq!(key_for(true), None);
    }

    #[test]
    fn refused_only_when_it_stopped_right_away_over_the_key() {
        let l = |s: &str| vec![s.to_string()];
        assert!(refused(Duration::from_secs(2), &l("error: invalid argument: --api-key")));
        assert!(refused(Duration::from_secs(2), &l("error while handling environment variable \"LLAMA_API_KEY\": bad")));
        assert!(refused(Duration::from_secs(1), &l("error: unknown argument: --api-key")));
        // The BitNet engine's own start line (it names the key's last 4 characters) is no refusal.
        assert!(!refused(Duration::from_secs(2), &l("main: api_key: ****1a2b")));
        // Something else went wrong: not the key's fault.
        assert!(!refused(Duration::from_secs(2), &l("error: failed to load model")));
        // Ran for a long time first: not refused at the start.
        assert!(!refused(Duration::from_secs(600), &l("error: invalid argument: --api-key")));
    }

    #[test]
    fn requests_carry_the_key_and_refuse_bad_paths() {
        let r = request_text(4321, "POST", "/v1/chat/completions", Some("{\"a\":1}"), Some("nhe-k")).unwrap();
        assert!(r.starts_with("POST /v1/chat/completions HTTP/1.1\r\nHost: 127.0.0.1:4321\r\n"), "{r}");
        assert!(r.contains("\r\nAuthorization: Bearer nhe-k\r\n") && r.contains("Content-Length: 7\r\n") && r.ends_with("\r\n\r\n{\"a\":1}"));
        let g = request_text(4321, "GET", "/health", None, None).unwrap();
        assert!(!g.contains("Authorization") && !g.contains("Content-Length"));
        assert!(request_text(1, "GET", "/health\r\nX: y", None, None).is_err());
        assert!(request_text(1, "GET", "http://evil.example/", None, None).is_err());
        assert!(request_text(1, "DELETE", "/slots", None, None).is_err());
    }

    #[test]
    fn unfinished_characters_wait_for_the_next_piece() {
        let mut b = "héllo".as_bytes().to_vec();
        let last = b.split_off(2); // cut inside "é"
        let mut pending = b;
        assert_eq!(take_text(&mut pending), "h");
        pending.extend_from_slice(&last);
        assert_eq!(take_text(&mut pending), "éllo");
        assert!(pending.is_empty());
    }

    /// A stand-in engine: checks the key, then answers with `answer` (raw HTTP after the head).
    fn fake(key: &'static str, answer: &'static [u8]) -> (u16, mpsc::Receiver<String>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for s in l.incoming().take(4) {
                let mut s = s.unwrap();
                let mut got = Vec::new();
                let mut buf = [0u8; 4096];
                loop {
                    let n = s.read(&mut buf).unwrap();
                    got.extend_from_slice(&buf[..n]);
                    if n == 0 || got.windows(4).any(|w| w == b"\r\n\r\n") {
                        break;
                    }
                }
                let text = String::from_utf8_lossy(&got).to_string();
                let ok = text.contains(&format!("Authorization: Bearer {key}\r\n"));
                let _ = tx.send(text);
                let reply: &[u8] = if ok {
                    answer
                } else {
                    b"HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: 27\r\n\r\n{\"error\":\"Invalid API Key\"}"
                };
                let _ = s.write_all(reply);
            }
        });
        (port, rx)
    }

    fn collect(port: u16, key: Option<&str>) -> Vec<Value> {
        // Each request its own number: tests run at the same time, and one request ending must not look
        // like another one's Stop (still_open).
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(100_000);
        let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let mut out = Vec::new();
        relay(port, id, "POST", "/v1/chat/completions", Some("{}"), key, |v| {
            out.push(v);
            true
        })
        .unwrap();
        out
    }

    #[test]
    fn relays_a_streamed_answer_with_the_key() {
        // Chunked, as llama-server streams; "é" is split across two chunks.
        let (port, rx) = fake(
            "nhe-k1",
            b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n\
             8\r\ndata: h\xc3\r\n6\r\n\xa9\n\nok\n\r\n0\r\n\r\n",
        );
        let out = collect(port, Some("nhe-k1"));
        assert!(rx.recv().unwrap().contains("Authorization: Bearer nhe-k1\r\n"));
        assert_eq!(out[0], json!({ "status": 200, "type": "text/event-stream" }));
        let text: String = out.iter().filter_map(|v| v["data"].as_str()).collect();
        assert_eq!(text, "data: hé\n\nok\n");
        assert_eq!(out.last().unwrap(), &json!({ "end": true }));
    }

    #[test]
    fn a_missing_key_gets_the_engines_401_and_plain_answers_pass() {
        let (port, _rx) = fake("nhe-k2", b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\n\r\n{\"ok\":true}");
        let out = collect(port, None);
        assert_eq!(out[0]["status"], 401);
        let out = collect(port, Some("nhe-k2"));
        assert_eq!(out[0]["status"], 200);
        let text: String = out.iter().filter_map(|v| v["data"].as_str()).collect();
        assert_eq!(text, "{\"ok\":true}");
        assert_eq!(out.last().unwrap(), &json!({ "end": true }));
    }

    #[test]
    fn a_broken_answer_says_so_and_no_engine_is_an_error() {
        let (port, _rx) = fake("k", b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{\"par");
        let out = collect(port, Some("k"));
        assert!(out.last().unwrap()["error"].is_string(), "{out:?}");
        let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert!(relay(free, 8, "GET", "/health", None, None, |_| true).is_err());
    }

    #[test]
    fn a_stop_closes_the_connection() {
        // An engine that sends its head and then nothing: the stop must end the wait.
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let (head_tx, head_rx) = mpsc::channel();
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = s.read(&mut buf);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n");
            let _ = head_tx.send(());
            // As llama-server does (it checks while it waits for words): when the app hangs up, close too.
            // On Windows that is what ends the app's read; Linux and macOS end it at the stop already.
            let _ = s.set_read_timeout(Some(Duration::from_secs(20)));
            let _ = s.read(&mut buf);
            drop(s);
            std::thread::sleep(Duration::from_secs(20)); // still listening for the next request below
        });
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut events = Vec::new();
            let _ = relay(port, 4242, "POST", "/v1/chat/completions", Some("{}"), None, |v| {
                events.push(v);
                true
            });
            tx.send(events).unwrap();
        });
        // Stop once the request is really under way (a busy Windows runner can take a while to get there).
        head_rx.recv_timeout(Duration::from_secs(15)).expect("the engine got the request");
        std::thread::sleep(Duration::from_millis(300));
        cancel(4242);
        let events = rx.recv_timeout(Duration::from_secs(30)).expect("the stop ended the request"); // a busy Windows runner can be slow
        assert_eq!(events[0]["status"], 200);
        // A stop that comes before its request: the request doesn't start.
        cancel(4343);
        assert_eq!(relay(port, 4343, "GET", "/health", None, None, |_| true), Err("Stopped.".to_string()));
    }

    // ---------------- streaming (n-stream) ----------------

    use std::sync::{Arc, Mutex as StdMutex};

    /// One server-sent event as llama-server writes it (about 200 bytes), numbered `n`.
    fn event(n: usize) -> String {
        format!(
            "data: {{\"choices\":[{{\"finish_reason\":null,\"index\":0,\"delta\":{{\"content\":\" word\"}}}}],\
             \"created\":1765400000,\"id\":\"chatcmpl-nh\",\"model\":\"legend\",\"system_fingerprint\":\"b1\",\
             \"object\":\"chat.completion.chunk\",\"n\":{n}}}\n\n"
        )
    }

    /// A stand-in engine that streams `events` events, each in its own chunk and write, `gap` apart
    /// (none: as fast as it can), noting when each went out. Serves `conns` connections, one at a time.
    fn streaming_engine(events: usize, gap: Duration, conns: usize) -> (u16, Arc<StdMutex<Vec<Instant>>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let sent = Arc::new(StdMutex::new(Vec::new()));
        let times = sent.clone();
        std::thread::spawn(move || {
            for s in l.incoming().take(conns) {
                let mut s = s.unwrap();
                let _ = s.set_nodelay(true);
                read_head(&mut s);
                times.lock().unwrap().clear();
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n");
                for n in 0..events {
                    let ev = event(n);
                    times.lock().unwrap().push(Instant::now());
                    if s.write_all(format!("{:x}\r\n{ev}\r\n", ev.len()).as_bytes()).is_err() {
                        break;
                    }
                    if !gap.is_zero() {
                        std::thread::sleep(gap);
                    }
                }
                let _ = s.write_all(b"0\r\n\r\n");
            }
        });
        (port, sent)
    }

    fn read_head(s: &mut TcpStream) {
        let mut got = Vec::new();
        let mut buf = [0u8; 4096];
        while !got.windows(4).any(|w| w == b"\r\n\r\n") {
            match s.read(&mut buf) {
                Ok(0) | Err(_) => return,
                Ok(n) => got.extend_from_slice(&buf[..n]),
            }
        }
    }

    /// Notes when each numbered event arrived, from text that comes in pieces.
    #[derive(Default)]
    struct Seen {
        buf: String,
        at: Vec<(usize, Instant)>,
    }
    impl Seen {
        fn see(&mut self, text: &str) {
            let now = Instant::now();
            self.buf.push_str(text);
            while let Some(p) = self.buf.find("\n\n") {
                let ev: String = self.buf.drain(..p + 2).collect();
                let n = ev.rsplit("\"n\":").next().and_then(|t| t.trim_end().trim_end_matches('}').parse().ok());
                self.at.push((n.expect("a numbered event"), now));
            }
        }
        /// Each event's wait from leaving the engine to arriving, in microseconds, sorted.
        fn waits(&self, sent: &[Instant]) -> Vec<u128> {
            let mut w: Vec<u128> = self.at.iter().map(|(n, t)| t.duration_since(sent[*n]).as_micros()).collect();
            w.sort();
            w
        }
    }

    struct Run {
        waits: Vec<u128>,
        total: Duration,
        messages: usize,
        first_wait: u128,
    }

    fn stats(name: &str, r: &Run) {
        let w = &r.waits;
        let avg = w.iter().sum::<u128>() / w.len().max(1) as u128;
        println!(
            "{name}: {} events, {} messages to the window, total {:.1} ms, wait per event avg {avg} us, p50 {} us, p99 {} us, max {} us, first {} us",
            w.len(),
            r.messages,
            r.total.as_secs_f64() * 1000.0,
            w[w.len() / 2],
            w[w.len() * 99 / 100],
            w[w.len() - 1],
            r.first_wait,
        );
    }

    /// Reading the engine's answer straight from the connection (no relay), for comparison.
    fn direct(port: u16, sent: &Arc<StdMutex<Vec<Instant>>>) -> Run {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let _ = s.set_nodelay(true);
        let start = Instant::now();
        s.write_all(b"POST /v1/chat/completions HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n{}").unwrap();
        let mut r = BufReader::new(s);
        let mut line = String::new();
        loop {
            read_line(&mut r, &mut line).unwrap();
            if line.trim_end().is_empty() {
                break;
            }
        }
        let mut seen = Seen::default();
        let mut messages = 0;
        read_body(&mut r, true, None, &mut |b| {
            messages += 1;
            seen.see(&String::from_utf8_lossy(b));
            true
        })
        .unwrap();
        let total = start.elapsed();
        let sent = sent.lock().unwrap();
        let first_wait = seen.at[0].1.duration_since(sent[0]).as_micros();
        Run { waits: seen.waits(&sent), total, messages, first_wait }
    }

    /// The same answer through the app's relay, as the window gets it. Each message is turned into its
    /// JSON text, as Tauri's channel does before it hands it to the window.
    fn relayed(port: u16, id: u32, sent: &Arc<StdMutex<Vec<Instant>>>) -> (Run, Vec<Value>) {
        let mut seen = Seen::default();
        let mut all = Vec::new();
        let start = Instant::now();
        relay(port, id, "POST", "/v1/chat/completions", Some("{}"), None, |v| {
            let _json = serde_json::to_string(&v).unwrap();
            if let Some(t) = v["data"].as_str() {
                seen.see(t);
            }
            all.push(v);
            true
        })
        .unwrap();
        let total = start.elapsed();
        let sent = sent.lock().unwrap();
        let first_wait = seen.at[0].1.duration_since(sent[0]).as_micros();
        let messages = all.iter().filter(|v| v.get("data").is_some()).count();
        (Run { waits: seen.waits(&sent), total, messages, first_wait }, all)
    }

    /// 4,000 small events as fast as the engine can write them: the relay sends them in a few hundred
    /// pieces, adds at most a few ms per event and about nothing to the whole answer.
    /// `cargo test --lib streaming_costs -- --nocapture` prints the numbers.
    #[test]
    fn streaming_costs_little_through_the_app() {
        for (label, gap) in [("burst", Duration::ZERO), ("4000/s", Duration::from_micros(250))] {
            let (port, sent) = streaming_engine(4000, gap, 2);
            let d = direct(port, &sent);
            let (r, all) = relayed(port, 5000, &sent);
            stats(&format!("{label} direct"), &d);
            stats(&format!("{label} relayed"), &r);
            assert_eq!(r.waits.len(), 4000, "every event arrived");
            assert_eq!(all.last().unwrap(), &json!({ "end": true }));
            let text: String = all.iter().filter_map(|v| v["data"].as_str()).collect();
            assert_eq!(text, (0..4000).map(event).collect::<String>(), "in order, nothing lost");
            assert!(all.iter().filter_map(|v| v["data"].as_str()).all(|t| t.len() <= PIECE_MAX));
            // Batched: far fewer messages than events (at most about one per FLUSH_EVERY, or per PIECE_MAX).
            assert!(r.messages * 4 < 4000, "{} messages", r.messages);
            // Little added wait (generous bounds: test machines are busy, and tests run unoptimized; a shared
            // macOS runner once took 180 ms here, so the bound is a quarter second).
            let p50_added = r.waits[2000] as i128 - d.waits[2000] as i128;
            assert!(p50_added < 250_000, "p50 added {p50_added} us");
            assert!(r.total < d.total + Duration::from_millis(500) || r.total < d.total * 2, "{:?} vs {:?}", r.total, d.total);
        }
    }

    /// Words at a normal pace (one every 20 ms): each goes on at once, nothing waits for a batch.
    #[test]
    fn tokens_at_a_normal_pace_go_on_at_once() {
        let (port, sent) = streaming_engine(40, Duration::from_millis(20), 1);
        let (r, _) = relayed(port, 5001, &sent);
        stats("20 ms apart relayed", &r);
        assert_eq!(r.waits.len(), 40);
        assert!(r.messages >= 36, "each word in its own piece: {} messages", r.messages);
        assert!(r.waits[20] < 4_000, "p50 wait {} us", r.waits[20]);
        assert!(r.first_wait < 20_000, "first word {} us", r.first_wait);
    }

    /// The first word of a burst goes before the rest arrive.
    #[test]
    fn the_first_piece_is_not_held_back() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            read_head(&mut s);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n");
            let _ = s.write_all(b"6\r\nfirst\n\r\n");
            std::thread::sleep(Duration::from_millis(400));
            let _ = s.write_all(b"5\r\nlast\n\r\n0\r\n\r\n");
        });
        let start = Instant::now();
        let mut first = None;
        relay(port, 5002, "POST", "/x", Some("{}"), None, |v| {
            if v["data"] == "first\n" {
                first = Some(start.elapsed());
            }
            true
        })
        .unwrap();
        let first = first.expect("first piece on its own");
        assert!(first < Duration::from_millis(300), "{first:?}");
    }

    /// The engine stops in the middle of an answer (restarted, crashed): what came is kept, then an error.
    /// A request to the engine that started again (another port) works.
    #[test]
    fn an_engine_that_stops_mid_answer_ends_with_an_error() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            read_head(&mut s);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n");
            let _ = s.write_all(b"9\r\ndata: a\n\n\r\n20\r\ndata: b"); // cut inside a chunk
            std::thread::sleep(Duration::from_millis(50));
            drop(s);
            drop(l); // the old engine is gone
        });
        let mut out = Vec::new();
        relay(port, 5003, "POST", "/x", Some("{}"), None, |v| {
            out.push(v);
            true
        })
        .unwrap();
        let text: String = out.iter().filter_map(|v| v["data"].as_str()).collect();
        assert_eq!(text, "data: a\n\ndata: b");
        assert_eq!(out.last().unwrap()["error"], "The AI engine's answer broke off.");
        let (port2, sent) = streaming_engine(5, Duration::ZERO, 1);
        let (r, all) = relayed(port2, 5004, &sent);
        assert_eq!(r.waits.len(), 5);
        assert_eq!(all.last().unwrap(), &json!({ "end": true }));
    }

    /// A chat answer and a second request (a Faster answers draft, Study) at the same time: each gets its
    /// own answer, and stopping one leaves the other running.
    #[test]
    fn two_requests_at_once_and_one_stopped() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for (i, s) in l.incoming().take(2).enumerate() {
                let mut s = s.unwrap();
                std::thread::spawn(move || {
                    read_head(&mut s);
                    let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n");
                    for n in 0..30 {
                        let ev = format!("data: {i}-{n}\n\n");
                        if s.write_all(format!("{:x}\r\n{ev}\r\n", ev.len()).as_bytes()).is_err() {
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    let _ = s.write_all(b"0\r\n\r\n");
                });
            }
        });
        let run = move |id: u32| {
            std::thread::spawn(move || {
                let mut out = Vec::new();
                relay(port, id, "POST", "/x", Some("{}"), None, |v| {
                    out.push(v);
                    true
                })
                .unwrap();
                out
            })
        };
        let (a, b) = (run(5005), run(5006));
        std::thread::sleep(Duration::from_millis(120));
        cancel(5006);
        let (a, b) = (a.join().unwrap(), b.join().unwrap());
        let ta: String = a.iter().filter_map(|v| v["data"].as_str()).collect();
        let tb: String = b.iter().filter_map(|v| v["data"].as_str()).collect();
        assert_eq!(a.last().unwrap(), &json!({ "end": true }), "the other one finished");
        assert_eq!(ta.matches("data: ").count(), 30, "{ta}");
        let who = |t: &str| t.split("data: ").nth(1).unwrap_or("").chars().next();
        assert!(ta.split("data: ").skip(1).all(|e| e.starts_with(who(&ta).unwrap())), "no mixing: {ta}");
        assert!(tb.matches("data: ").count() < 30 && b.last().unwrap().get("end").is_none(), "stopped: {tb}");
    }

    /// A stop that comes after the answer finished does nothing, not even to a later request that gets
    /// the same id (as after the window reloads and counts from the start again).
    #[test]
    fn a_stop_after_the_end_stops_nothing_later() {
        let (port, sent) = streaming_engine(3, Duration::ZERO, 3);
        relayed(port, 5007, &sent);
        cancel(5007);
        cancel(5007);
        let (r, all) = relayed(port, 5007, &sent);
        assert_eq!(r.waits.len(), 3);
        assert_eq!(all.last().unwrap(), &json!({ "end": true }));
        // A request that never reached the engine is over too.
        let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert!(relay(free, 5008, "GET", "/health", None, None, |_| true).is_err());
        cancel(5008);
        let (r, _) = relayed(port, 5008, &sent);
        assert_eq!(r.waits.len(), 3);
    }

    /// One very long line (a big answer with no line breaks): all of it, in pieces the window takes
    /// directly, cut between characters. Chunked and with a length.
    #[test]
    fn a_very_long_line_arrives_whole_in_small_pieces() {
        let line: String = "ab✓é".repeat(150_000); // 1.2 MB, characters of 1 to 3 bytes
        let body: &'static str = Box::leak(line.clone().into_boxed_str());
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for (i, s) in l.incoming().take(2).enumerate() {
                let mut s = s.unwrap();
                read_head(&mut s);
                if i == 0 {
                    let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\n\r\n", body.len()).as_bytes());
                    for part in body.as_bytes().chunks(7001) {
                        let _ = s.write_all(part);
                    }
                } else {
                    let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\n\r\n");
                    for part in body.as_bytes().chunks(100_003) {
                        let _ = s.write_all(format!("{:x}\r\n", part.len()).as_bytes());
                        let _ = s.write_all(part);
                        let _ = s.write_all(b"\r\n");
                    }
                    let _ = s.write_all(b"0\r\n\r\n");
                }
            }
        });
        for id in [5009, 5010] {
            let mut out = Vec::new();
            relay(port, id, "GET", "/x", None, None, |v| {
                out.push(v);
                true
            })
            .unwrap();
            let pieces: Vec<&str> = out.iter().filter_map(|v| v["data"].as_str()).collect();
            assert!(pieces.iter().all(|p| p.len() <= PIECE_MAX && !p.is_empty()));
            assert_eq!(pieces.concat(), line);
            assert!(pieces.iter().all(|p| serde_json::to_string(p).unwrap().len() < 8192), "each piece takes Tauri's direct path");
            assert_eq!(out.last().unwrap(), &json!({ "end": true }));
        }
    }

    /// Bytes that aren't UTF-8 and characters split across chunks (sent apart, so they land in
    /// different pieces): split characters arrive whole, bad bytes as U+FFFD, as TextDecoder shows them.
    #[test]
    fn split_and_broken_characters() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let parts: Vec<&'static [u8]> = vec![b"a\xf0", b"\x9f", b"\x98\x80 \xff b\xe2", b"\x9c\x93 c\xe2\x82"];
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            read_head(&mut s);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\n\r\n");
            for p in parts {
                let _ = s.write_all(format!("{:x}\r\n", p.len()).as_bytes());
                let _ = s.write_all(p);
                let _ = s.write_all(b"\r\n");
                std::thread::sleep(Duration::from_millis(30));
            }
            let _ = s.write_all(b"0\r\n\r\n");
        });
        let mut out = Vec::new();
        relay(port, 5011, "GET", "/x", None, None, |v| {
            out.push(v);
            true
        })
        .unwrap();
        let text: String = out.iter().filter_map(|v| v["data"].as_str()).collect();
        assert_eq!(text, String::from_utf8_lossy(b"a\xf0\x9f\x98\x80 \xff b\xe2\x9c\x93 c\xe2\x82"));
        assert_eq!(text, "a😀 \u{FFFD} b✓ c\u{FFFD}");
        assert!(out.iter().filter(|v| v.get("data").is_some()).count() >= 3, "sent as it came: {out:?}");
        // take_text keeps an unfinished character even after a bad byte.
        let mut b = b"x\xff y\xe2\x9c".to_vec();
        assert_eq!(take_text(&mut b), "x\u{FFFD} y");
        assert_eq!(b, b"\xe2\x9c");
    }

    /// The window stops listening (closed, reloaded): the relay ends and closes the connection, so the
    /// engine stops writing.
    /// The window reloaded mid-answer (n-quitmac): the old page's request stops when the new page
    /// starts (its channel still takes messages, so nothing else would end it and the engine's single
    /// slot stayed busy), a request of the old page that comes late doesn't start, and the new page's
    /// requests, and another window's, go on.
    #[test]
    fn a_reload_stops_the_old_pages_answer() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let (closed_tx, closed_rx) = mpsc::channel();
        std::thread::spawn(move || {
            for s in l.incoming().take(3) {
                let mut s = s.unwrap();
                let closed = closed_tx.clone();
                std::thread::spawn(move || {
                    let mut got = Vec::new();
                    let mut buf = [0u8; 4096];
                    while !got.windows(4).any(|w| w == b"\r\n\r\n") {
                        match s.read(&mut buf) {
                            Ok(0) | Err(_) => return,
                            Ok(n) => got.extend_from_slice(&buf[..n]),
                        }
                    }
                    let long = String::from_utf8_lossy(&got).starts_with("POST /long");
                    let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n");
                    let start = Instant::now();
                    let mut n = 0;
                    while start.elapsed() < Duration::from_secs(6) && (long || n < 3) {
                        if s.write_all(b"9\r\ndata: x\n\n\r\n").is_err() {
                            let _ = closed.send(());
                            return;
                        }
                        n += 1;
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    let _ = s.write_all(b"0\r\n\r\n");
                });
            }
        });
        let page = |window: &str, started: u64| Page { window: window.to_string(), started };
        let (old, new, other) = (page("reload-test", 1_000), page("reload-test", 2_000), page("reload-other", 1_000));
        let run = move |p: Page, id: u32, path: &'static str| {
            std::thread::spawn(move || {
                let mut out = Vec::new();
                let r = relay_from(Some(&p), port, id, "POST", path, Some("{}"), None, |v| {
                    out.push(v);
                    true
                });
                (r, out)
            })
        };
        let a = run(old.clone(), 6001, "/long");
        let b = run(other.clone(), 6002, "/long");
        std::thread::sleep(Duration::from_millis(250));
        assert!(!a.is_finished(), "the old page's answer is still coming");
        let start = Instant::now();
        page_started(&new); // the reloaded page says hello
        let (_, out) = a.join().unwrap();
        assert!(start.elapsed() < Duration::from_secs(3), "stopped at once: {:?}", start.elapsed());
        assert_eq!(out[0]["status"], 200);
        assert!(out.last().unwrap().get("end").is_none(), "cut short, not finished: {:?}", out.last());
        assert!(closed_rx.recv_timeout(Duration::from_secs(5)).is_ok(), "the engine saw the old page hang up");
        // A request the old page sent just before it went away arrives late: it doesn't start.
        let (r, out) = run(old.clone(), 6003, "/short").join().unwrap();
        assert_eq!((r, out.len()), (Err("Stopped.".to_string()), 0));
        // The new page's requests work.
        let (r, out) = run(new.clone(), 6004, "/short").join().unwrap();
        assert!(r.is_ok());
        assert_eq!(out.last().unwrap(), &json!({ "end": true }));
        // Another window's answer was left alone.
        assert!(!b.is_finished(), "another window's answer goes on");
        cancel(6002);
        let (_, out) = b.join().unwrap();
        assert!(out.iter().filter(|v| v.get("data").is_some()).count() > 10);
    }

    #[test]
    fn the_newest_page_of_a_window_wins() {
        let mut r = Requests { open: Vec::new(), done: VecDeque::new(), pages: Vec::new(), gone: VecDeque::new() };
        let page = |started: u64| Page { window: "main".into(), started };
        assert!(r.see_page(&page(5), false), "the first page seen");
        assert!(r.see_page(&page(5), false));
        assert!(r.see_page(&page(9), false), "a newer page's first request takes over");
        assert!(r.is_current(&page(9)) && !r.is_current(&page(5)));
        assert!(!r.see_page(&page(5), false), "the old page's late request is refused");
        // A page that says it has just started always takes over (even if the clock went back).
        assert!(r.see_page(&page(3), true));
        assert!(r.is_current(&page(3)));
        // A new page whose id is lower (ids are random, or the clock went back) and whose first request
        // comes before its "started": it takes over, not refused (n-fixes3).
        assert!(r.see_page(&page(1), false), "a new page's first request isn't refused");
        assert!(r.is_current(&page(1)));
        assert!(r.see_page(&page(1), true), "its own late \"started\" changes nothing");
        assert!(r.is_current(&page(1)));
        // Every replaced page stays refused, also its late "started".
        for old in [3, 5, 9] {
            assert!(!r.see_page(&page(old), false) && !r.see_page(&page(old), true), "page {old}");
        }
        assert!(r.is_current(&page(1)));
        // Windows are apart.
        assert!(r.see_page(&Page { window: "other".into(), started: 1 }, false));
        assert!(r.is_current(&page(1)));
    }

    #[test]
    fn a_window_that_stops_listening_ends_the_request() {
        let (tx, rx) = mpsc::channel();
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            read_head(&mut s);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n");
            let start = Instant::now();
            while start.elapsed() < Duration::from_secs(10) {
                if s.write_all(b"8\r\ndata: x\n\n\r\n").is_err() {
                    let _ = tx.send(true);
                    return;
                }
                std::thread::sleep(Duration::from_millis(2));
            }
            let _ = tx.send(false);
        });
        let mut n = 0;
        let start = Instant::now();
        relay(port, 5012, "POST", "/x", Some("{}"), None, |v| {
            n += 1;
            v.get("data").is_none() || n < 4
        })
        .unwrap();
        assert!(start.elapsed() < Duration::from_secs(3));
        assert!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), "the engine saw the connection close");
    }

    /// No engine running yet (still starting, or stopped): a quick error, as fetch gives.
    #[test]
    fn no_engine_yet_is_a_quick_error() {
        let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let start = Instant::now();
        let mut sent = 0;
        let r = relay(free, 5013, "GET", "/health", None, None, |_| {
            sent += 1;
            true
        });
        assert!(r.unwrap_err().starts_with("The AI engine didn't answer"));
        assert_eq!(sent, 0);
        // Windows tries a refused connection again for about 2 seconds (so does fetch there).
        let quick = if cfg!(windows) { Duration::from_secs(4) } else { Duration::from_secs(2) };
        assert!(start.elapsed() < quick, "took {:?}", start.elapsed());
    }
}
