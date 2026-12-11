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

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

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
                && ["error", "invalid", "unknown", "unrecognized", "not supported"].iter().any(|w| l.contains(w))
        })
}
const QUICK: Duration = Duration::from_secs(30);

// ---------------- the app window's engine requests ----------------

/// Connections of requests the window may still stop (`engine_fetch_cancel`), by request id. An id
/// with no connection is a stop that came before its request started.
static OPEN: Mutex<Vec<(u32, Option<TcpStream>)>> = Mutex::new(Vec::new());

fn register(id: u32, stream: &TcpStream) -> bool {
    let mut open = OPEN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(i) = open.iter().position(|(x, s)| *x == id && s.is_none()) {
        open.remove(i);
        return false; // stopped already
    }
    if let Ok(clone) = stream.try_clone() {
        open.push((id, Some(clone)));
    }
    true
}

fn unregister(id: u32) {
    OPEN.lock().unwrap_or_else(|e| e.into_inner()).retain(|(x, _)| *x != id);
}

/// Stop a request: closing its connection also tells the engine to stop writing.
pub fn cancel(id: u32) {
    let mut open = OPEN.lock().unwrap_or_else(|e| e.into_inner());
    match open.iter().position(|(x, _)| *x == id) {
        Some(i) => {
            if let (_, Some(s)) = open.remove(i) {
                let _ = s.shutdown(Shutdown::Both);
            }
        }
        None => {
            open.push((id, None));
            // Stops for requests that never came are forgotten after a while.
            let stale = open.iter().filter(|(_, s)| s.is_none()).count();
            if stale > 64 {
                if let Some(i) = open.iter().position(|(_, s)| s.is_none()) {
                    open.remove(i);
                }
            }
        }
    }
}

/// The text of `buf` that is complete UTF-8; an unfinished character at the end stays for the next piece.
fn take_text(buf: &mut Vec<u8>) -> String {
    match std::str::from_utf8(buf) {
        Ok(s) => {
            let s = s.to_string();
            buf.clear();
            s
        }
        Err(e) if e.error_len().is_none() => {
            let n = e.valid_up_to();
            let s = String::from_utf8_lossy(&buf[..n]).into_owned();
            buf.drain(..n);
            s
        }
        Err(_) => {
            let s = String::from_utf8_lossy(buf).into_owned();
            buf.clear();
            s
        }
    }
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

/// One request from the window to the engine on `port`, answered piece by piece through `send`:
/// `{"status", "type"}` first, then `{"data"}` pieces of text, then `{"end": true}` (or `{"error"}` if the
/// answer broke off). An Err means the engine couldn't be reached and nothing was sent.
/// `send` returns false when the window no longer listens; the request then stops.
pub fn relay(
    port: u16,
    id: u32,
    method: &str,
    path: &str,
    body: Option<&str>,
    key: Option<&str>,
    mut send: impl FnMut(Value) -> bool,
) -> Result<(), String> {
    let request = request_text(port, method, path, body, key)?;
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let stream = TcpStream::connect_timeout(&addr, Duration::from_secs(5)).map_err(|e| format!("The AI engine didn't answer ({e})."))?;
    let _ = stream.set_nodelay(true);
    if !register(id, &stream) {
        return Err("Stopped.".into());
    }
    let result = relay_on(stream, &request, &mut send);
    unregister(id);
    result
}

fn relay_on(mut stream: TcpStream, request: &str, send: &mut impl FnMut(Value) -> bool) -> Result<(), String> {
    stream.write_all(request.as_bytes()).map_err(|e| format!("The AI engine didn't answer ({e})."))?;
    let mut r = BufReader::with_capacity(16 * 1024, stream);
    // Head: status line and headers.
    let mut line = String::new();
    fn read_line(r: &mut BufReader<TcpStream>, line: &mut String) -> Result<(), String> {
        line.clear();
        match r.by_ref().take(16 * 1024).read_line(line) {
            Ok(0) => Err("The AI engine closed the connection.".into()),
            Ok(_) => Ok(()),
            Err(e) => Err(format!("The AI engine didn't answer ({e}).")),
        }
    }
    read_line(&mut r, &mut line)?;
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
    // Body: as it arrives.
    let mut pending: Vec<u8> = Vec::new();
    let mut piece = |bytes: &[u8], pending: &mut Vec<u8>| -> bool {
        pending.extend_from_slice(bytes);
        let text = take_text(pending);
        text.is_empty() || send(json!({ "data": text }))
    };
    let outcome: Result<(), String> = (|| {
        let mut buf = vec![0u8; 16 * 1024];
        if chunked {
            loop {
                read_line(&mut r, &mut line)?;
                let size = u64::from_str_radix(line.trim().split(';').next().unwrap_or("").trim(), 16)
                    .map_err(|_| "The AI engine's answer broke off.".to_string())?;
                if size == 0 {
                    return Ok(());
                }
                let mut left = size;
                while left > 0 {
                    let want = left.min(buf.len() as u64) as usize;
                    r.read_exact(&mut buf[..want]).map_err(|_| "The AI engine's answer broke off.".to_string())?;
                    left -= want as u64;
                    if !piece(&buf[..want], &mut pending) {
                        return Ok(());
                    }
                }
                read_line(&mut r, &mut line)?; // the CRLF after each chunk
            }
        } else {
            let mut left = length.unwrap_or(u64::MAX);
            while left > 0 {
                let want = left.min(buf.len() as u64) as usize;
                let n = r.read(&mut buf[..want]).map_err(|_| "The AI engine's answer broke off.".to_string())?;
                if n == 0 {
                    return if length.is_some() { Err("The AI engine's answer broke off.".into()) } else { Ok(()) };
                }
                left -= n as u64;
                if !piece(&buf[..n], &mut pending) {
                    return Ok(());
                }
            }
            Ok(())
        }
    })();
    if !pending.is_empty() {
        let rest = String::from_utf8_lossy(&pending).into_owned();
        send(json!({ "data": rest }));
    }
    match outcome {
        Ok(()) => send(json!({ "end": true })),
        Err(e) => send(json!({ "error": e })),
    };
    Ok(())
}

/// The window's requests to the engine (src/enginelink.js): the app adds the key, so the page never has it.
#[tauri::command]
pub async fn engine_fetch(
    app: AppHandle,
    id: u32,
    method: String,
    path: String,
    body: Option<String>,
    on_event: Channel<Value>,
) -> Result<(), String> {
    let port = (*app.state::<crate::AppState>().port.lock().unwrap()).ok_or("The AI engine isn't running.")?;
    let key = current();
    tauri::async_runtime::spawn_blocking(move || {
        relay(port, id, &method, &path, body.as_deref(), key.as_deref(), |v| on_event.send(v).is_ok())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stop one of the window's engine requests (the Stop button, a new chat, a loop cut short).
#[tauri::command]
pub fn engine_fetch_cancel(id: u32) {
    cancel(id);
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
        let mut out = Vec::new();
        relay(port, 7, "POST", "/v1/chat/completions", Some("{}"), key, |v| {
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
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = s.read(&mut buf);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n");
            std::thread::sleep(Duration::from_secs(20));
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
        std::thread::sleep(Duration::from_millis(300));
        cancel(4242);
        let events = rx.recv_timeout(Duration::from_secs(5)).expect("the stop ended the request");
        assert_eq!(events[0]["status"], 200);
        // A stop that comes before its request: the request doesn't start.
        cancel(4343);
        assert_eq!(relay(port, 4343, "GET", "/health", None, None, |_| true), Err("Stopped.".to_string()));
    }
}
