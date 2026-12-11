//! The model is loaded only while it's used (0.6). New Horizon no longer loads its model when the
//! app opens: it loads when you start typing (src/main.js calls `engine_wake`), or when a request
//! reaches the engine (the window's `engine_fetch`, the local API, the browser extension, shared links),
//! and it is stopped again after some minutes with no question (`minutes`, default 5, 0 = never),
//! which frees all of its memory, picture reader and Faster answers draft included.
//!
//! This module only keeps the counts; lib.rs owns the engine and registers how to wake it
//! (`set_waker`). In tests no waker is set and `port` simply returns the running engine's port.

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

/// Minutes without a question before the model is unloaded. 0 = keep it loaded.
pub const DEFAULT_MINUTES: u64 = 5;
/// What Settings offers (0 = never).
pub const CHOICES: [u64; 5] = [5, 15, 30, 60, 0];

static IN_FLIGHT: AtomicUsize = AtomicUsize::new(0);
static LAST_USE: AtomicU64 = AtomicU64::new(0);
static ASLEEP: AtomicBool = AtomicBool::new(false);
static MINUTES: AtomicU64 = AtomicU64::new(DEFAULT_MINUTES);

type Waker = Box<dyn Fn(bool) -> Result<u16, String> + Send + Sync>;
static WAKER: OnceLock<Waker> = OnceLock::new();

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// Something used the model just now (a request, typing, a Coder step).
pub fn touch() {
    LAST_USE.store(now(), Ordering::Relaxed);
}

/// Held while a request is with the engine: the model is never unloaded under an answer being written.
pub struct Busy(());

impl Busy {
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        IN_FLIGHT.fetch_add(1, Ordering::Relaxed);
        touch();
        Busy(())
    }
}

impl Drop for Busy {
    fn drop(&mut self) {
        touch();
        IN_FLIGHT.fetch_sub(1, Ordering::Relaxed);
    }
}

/// True while the model is chosen but not loaded (it loads on the next use).
pub fn asleep() -> bool {
    ASLEEP.load(Ordering::Relaxed)
}

pub fn set_asleep(on: bool) {
    ASLEEP.store(on, Ordering::Relaxed);
    if !on {
        touch();
    }
}

pub fn minutes() -> u64 {
    MINUTES.load(Ordering::Relaxed)
}

/// Only the values Settings offers; anything else becomes the default.
pub fn set_minutes(m: u64) -> u64 {
    let m = if CHOICES.contains(&m) { m } else { DEFAULT_MINUTES };
    MINUTES.store(m, Ordering::Relaxed);
    m
}

/// Should a loaded model be unloaded now? Never while a request is with it, never when the user
/// chose "Never", and only after `minutes` with no use.
pub fn should_sleep(now: u64, last_use: u64, in_flight: usize, minutes: u64) -> bool {
    minutes > 0 && in_flight == 0 && now.saturating_sub(last_use) >= minutes * 60
}

/// `should_sleep` for this moment.
pub fn time_to_sleep() -> bool {
    should_sleep(now(), LAST_USE.load(Ordering::Relaxed), IN_FLIGHT.load(Ordering::Relaxed), minutes())
}

/// lib.rs: how to load the model (true = with its picture reader) and get the engine's port.
pub fn set_waker(w: Waker) {
    let _ = WAKER.set(w);
}

/// The engine's port for a request that needs the model: the running engine, or the model loaded
/// first when it was asleep (or when `vision` asks for a picture reader it was started without).
pub fn port(peek: &dyn Fn() -> Option<u16>, vision: bool) -> Option<u16> {
    match WAKER.get() {
        Some(w) => w(vision).ok(),
        None => peek(),
    }
}

/// Does this request body carry pictures (OpenAI-style image_url parts)?
pub fn has_pictures(body: &str) -> bool {
    body.contains("\"image_url\"")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sleeps_only_when_idle_long_enough() {
        assert!(!should_sleep(1000, 900, 0, 5)); // 100 s
        assert!(should_sleep(1300, 1000, 0, 5)); // exactly 5 minutes
        assert!(!should_sleep(5000, 1000, 1, 5)); // an answer is being written
        assert!(!should_sleep(99_999, 0, 0, 0)); // "Never"
        assert!(should_sleep(4600, 1000, 0, 60));
        assert!(!should_sleep(4500, 1000, 0, 60));
        assert!(!should_sleep(10, 500, 0, 5)); // clock went back: no sleep
    }

    #[test]
    fn only_offered_choices() {
        assert_eq!(set_minutes(15), 15);
        assert_eq!(set_minutes(0), 0);
        assert_eq!(set_minutes(7), DEFAULT_MINUTES);
        set_minutes(DEFAULT_MINUTES);
    }

    #[test]
    fn busy_counts_and_touches() {
        let before = IN_FLIGHT.load(Ordering::Relaxed);
        {
            let _a = Busy::new();
            let _b = Busy::new();
            assert_eq!(IN_FLIGHT.load(Ordering::Relaxed), before + 2);
            assert!(now() - LAST_USE.load(Ordering::Relaxed) < 2);
        }
        assert_eq!(IN_FLIGHT.load(Ordering::Relaxed), before);
    }

    #[test]
    fn pictures_are_seen() {
        assert!(has_pictures(r#"{"messages":[{"content":[{"type":"image_url","image_url":{"url":"data:"}}]}]}"#));
        assert!(!has_pictures(r#"{"messages":[{"content":"image_url is a word"}]}"#));
    }

    #[test]
    fn without_a_waker_the_running_port_is_used() {
        assert_eq!(port(&|| Some(4242), false), Some(4242));
        assert_eq!(port(&|| None, true), None);
    }
}
