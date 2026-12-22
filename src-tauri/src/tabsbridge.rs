//! 0.6: the app uses your own Chrome through the New Horizon extension, not a separate Chrome window.
//!
//! The extension's background script asks the app's local server for work (`GET /nh/tabs/next`, held
//! open up to 20 seconds), does it in a tab of your browser, and sends the answer back
//! (`POST /nh/tabs/result`). Both need the app's key, which only the extension (paired from the app's
//! own page) has. Workspace and Coder use it through `chrome::call` when the extension is connected,
//! and fall back to the separate Chrome window when it isn't.
//!
//! Each step that opens, clicks or types is approved in the app before it gets here.

use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// How long the extension's request waits for work before it asks again.
pub const POLL: Duration = Duration::from_secs(20);
/// The extension counts as connected while it asked for work this recently.
const ALIVE: Duration = Duration::from_secs(25);

#[derive(Default)]
struct State {
    queue: VecDeque<(u64, Value)>,
    results: HashMap<u64, Result<String, String>>,
    /// Steps someone is still waiting for (only their answers are kept).
    pending: std::collections::HashSet<u64>,
    next_id: u64,
    seen: Option<Instant>,
}

#[derive(Default)]
pub struct Bridge {
    state: Mutex<State>,
    work: Condvar,
    done: Condvar,
}

pub fn bridge() -> &'static Bridge {
    static B: OnceLock<Bridge> = OnceLock::new();
    B.get_or_init(Bridge::default)
}

impl Bridge {
    /// Is the extension asking for work (connected and running in a browser now)?
    pub fn connected(&self) -> bool {
        self.state.lock().unwrap().seen.is_some_and(|t| t.elapsed() < ALIVE)
    }

    /// Give the extension one step and wait for its answer (up to `timeout`).
    pub fn call(&self, step: Value, timeout: Duration) -> Result<String, String> {
        let id = {
            let mut s = self.state.lock().unwrap();
            s.next_id += 1;
            let id = s.next_id;
            s.queue.push_back((id, step));
            s.pending.insert(id);
            id
        };
        self.work.notify_all();
        let until = Instant::now() + timeout;
        let mut s = self.state.lock().unwrap();
        loop {
            if let Some(r) = s.results.remove(&id) {
                s.pending.remove(&id);
                return r;
            }
            let now = Instant::now();
            if now >= until {
                s.queue.retain(|(i, _)| *i != id);
                s.pending.remove(&id); // a late answer is dropped
                return Err("Your browser didn't answer. Check that it's open with the New Horizon extension, then try again.".into());
            }
            s = self.done.wait_timeout(s, until - now).unwrap().0;
        }
    }

    /// The extension asks for work: the next step, or None after `wait` with nothing to do.
    pub fn next(&self, wait: Duration) -> Option<(u64, Value)> {
        let until = Instant::now() + wait;
        let mut s = self.state.lock().unwrap();
        loop {
            s.seen = Some(Instant::now());
            if let Some(step) = s.queue.pop_front() {
                return Some(step);
            }
            let now = Instant::now();
            if now >= until {
                return None;
            }
            s = self.work.wait_timeout(s, until - now).unwrap().0;
        }
    }

    /// The extension's answer to step `id`.
    /// Keeps the answer to a step that is still waited for; any other answer is dropped.
    pub fn answer(&self, id: u64, result: Result<String, String>) {
        let mut s = self.state.lock().unwrap();
        if s.pending.contains(&id) {
            s.results.insert(id, result);
        }
        drop(s);
        self.done.notify_all();
    }

    /// The extension's answer as it sends it: `{ "id": 3, "ok": true, "text": "..." }`.
    pub fn answer_json(&self, v: &Value) -> bool {
        let Some(id) = v["id"].as_u64() else { return false };
        let text = v["text"].as_str().unwrap_or("").chars().take(200_000).collect::<String>();
        self.answer(id, if v["ok"].as_bool() == Some(true) { Ok(text) } else { Err(text) });
        true
    }
}

/// The step as the extension receives it.
pub fn step_json(id: u64, step: &Value) -> Value {
    json!({ "id": id, "step": step })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn a_step_goes_to_the_extension_and_its_answer_comes_back() {
        let b = Arc::new(Bridge::default());
        assert!(!b.connected());
        let ext = b.clone();
        let worker = std::thread::spawn(move || {
            let (id, step) = ext.next(Duration::from_secs(5)).expect("a step");
            assert_eq!(step["tool"], "browser_read");
            ext.answer_json(&json!({ "id": id, "ok": true, "text": "Page: Example" }));
        });
        let r = b.call(json!({ "tool": "browser_read" }), Duration::from_secs(5));
        worker.join().unwrap();
        assert_eq!(r.unwrap(), "Page: Example");
        assert!(b.connected());
    }

    #[test]
    fn errors_come_back_as_errors() {
        let b = Arc::new(Bridge::default());
        let ext = b.clone();
        let worker = std::thread::spawn(move || {
            let (id, _) = ext.next(Duration::from_secs(5)).unwrap();
            ext.answer_json(&json!({ "id": id, "ok": false, "text": "No page" }));
        });
        assert_eq!(b.call(json!({}), Duration::from_secs(5)).unwrap_err(), "No page");
        worker.join().unwrap();
    }

    #[test]
    fn nobody_answering_times_out_and_drops_the_step() {
        let b = Bridge::default();
        assert!(b.call(json!({}), Duration::from_millis(50)).is_err());
        assert!(b.next(Duration::from_millis(10)).is_none());
    }
}
