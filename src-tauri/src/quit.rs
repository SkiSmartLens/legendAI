//! Nothing typed or changed is lost when the app closes (n-quit).
//!
//! The page saves a moment after each change (src/store.js: 300 ms, at most 2 s while changes keep
//! coming), so a quit in that moment used to lose the last change. Now every way of quitting first
//! asks the page to write what's waiting (event "nh-store-flush"), waits until it says it has
//! (`store_flushed`), at most 2 s, and then goes on:
//! - the window's close button, Alt+F4, Cmd+W, "Close window" in the taskbar: `CloseRequested`;
//! - the last window gone, or `app.exit()` anywhere: `RunEvent::ExitRequested`;
//! - macOS Cmd+Q (the app menu's Quit), Quit in the Dock, logging out or shutting down: AppKit asks
//!   the app delegate `applicationShouldTerminate:`, which tao doesn't answer (it goes straight to
//!   `RunEvent::Exit`, too late to ask the page). `mac::install` adds that answer to tao's delegate.
//!   It holds the quit only while the page has changes not written yet (`store_dirty`), so logging
//!   out is never held up by an app that has nothing to save. Held means "later" (NSTerminateLater):
//!   macOS waits, and once the page has written (or after WAIT) the app says yes
//!   (`replyToApplicationShouldTerminate: YES`), so a log out or shut down goes on instead of being
//!   cancelled (n-quitmac). The decision is `mac_answer`, plain Rust, tested on every system.
//! - installing an update: the page writes everything before it asks for the restart (main.js), and
//!   `restart()` can't be held anyway.
//!
//! A crash or a power cut can't be asked: then the files' .tmp/.bak copies (store.rs) and the page's
//! saves on losing focus or being hidden (store.js) keep what they can.

use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, Runtime};

/// How long a quit waits for the page at most (a page that hangs mustn't stop the app closing).
pub const WAIT: Duration = Duration::from_secs(2);

#[derive(Default)]
pub struct Quit {
    /// The page keeps its data in the app's files (it read them), so it can be asked.
    page: AtomicBool,
    /// The page has changes it hasn't written yet (it says so with store_dirty).
    dirty: AtomicBool,
    /// The page and number of the newest store_dirty heard: the calls are async, so a quick false then
    /// true can be handled out of order, and an older one must not undo a newer one (n-fixes3).
    dirty_seq: Mutex<(String, u64)>,
    /// The page was asked; its answer or the time limit is awaited.
    waiting: AtomicBool,
    /// The page answered: everything is written.
    saved: AtomicBool,
    /// The page has written: the close or quit that follows goes straight through.
    pass: AtomicBool,
    /// Quits that came while the page was already asked and must hear back too (macOS waits for its
    /// "later" answer to be followed by a yes): run when the wait ends.
    joined: Mutex<Vec<Box<dyn FnOnce() + Send>>>,
}

/// The page read its saved chats: from now on a quit asks it first.
pub fn page_ready<R: Runtime>(app: &AppHandle<R>) {
    if let Some(q) = app.try_state::<Quit>() {
        q.page.store(true, SeqCst);
    }
}

/// Before the window closes or the app quits. `true`: hold it; the page is asked to write what's
/// waiting and `then` runs once it has (or after WAIT). `false`: nothing to wait for, go ahead now.
/// `only_if_dirty`: hold only when the page said it has unwritten changes (macOS quit, see above).
pub fn hold<R: Runtime>(app: &AppHandle<R>, only_if_dirty: bool, then: impl FnOnce(&AppHandle<R>) + Send + 'static) -> bool {
    hold_with(app, only_if_dirty, then, false)
}

/// `hold`, and with `join` a quit that comes while the page is being asked already gets its `then`
/// run too when that wait ends (without `join` the first quit finishes the job alone).
fn hold_with<R: Runtime>(
    app: &AppHandle<R>,
    only_if_dirty: bool,
    then: impl FnOnce(&AppHandle<R>) + Send + 'static,
    join: bool,
) -> bool {
    let Some(q) = app.try_state::<Quit>() else { return false };
    if q.pass.load(SeqCst) || !q.page.load(SeqCst) || app.get_webview_window("main").is_none() {
        return false;
    }
    if only_if_dirty && !q.dirty.load(SeqCst) {
        return false;
    }
    {
        // Under the lock, so a joined quit can't slip in just after the wait ended.
        let mut joined = q.joined.lock().unwrap_or_else(|e| e.into_inner());
        if q.waiting.swap(true, SeqCst) {
            if join {
                let app = app.clone();
                joined.push(Box::new(move || then(&app)));
            }
            return true; // asked already: the first quit finishes the job
        }
    }
    q.saved.store(false, SeqCst);
    if app.emit_to("main", "nh-store-flush", ()).is_err() {
        q.saved.store(true, SeqCst);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let q = app.state::<Quit>();
        let start = Instant::now();
        while !q.saved.load(SeqCst) && start.elapsed() < WAIT {
            std::thread::sleep(Duration::from_millis(15));
        }
        q.pass.store(true, SeqCst);
        let joined = {
            let mut j = q.joined.lock().unwrap_or_else(|e| e.into_inner());
            q.waiting.store(false, SeqCst);
            std::mem::take(&mut *j)
        };
        then(&app);
        for f in joined {
            f();
        }
    });
    true
}

/// macOS's answer to "may the app quit?" (`applicationShouldTerminate:`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MacAnswer {
    /// NSTerminateNow: nothing waits to be written.
    Now,
    /// NSTerminateLater: the page is writing; `reply` (yes) runs once it has, or after WAIT.
    Later,
}

/// Cmd+Q, Quit in the Dock, logging out or shutting down. With no change waiting: quit now, so a log
/// out is never held up. With one waiting: "later", the page writes it, then `reply` says yes and
/// macOS goes on (a log out or shut down is never cancelled). Also when a close is already waiting
/// for the page: `reply` runs when that wait ends.
pub fn mac_answer<R: Runtime>(app: &AppHandle<R>, reply: impl FnOnce() + Send + 'static) -> MacAnswer {
    if hold_with(app, true, move |_| reply(), true) {
        MacAnswer::Later
    } else {
        MacAnswer::Now
    }
}

/// The close button, Alt+F4, Cmd+W, the taskbar's Close window.
pub fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    let tauri::WindowEvent::CloseRequested { api, .. } = event else { return };
    if window.label() != "main" {
        return;
    }
    let w = window.clone();
    if hold(window.app_handle(), false, move |_| {
        let _ = w.close();
    }) {
        api.prevent_close();
    }
}

/// `RunEvent::ExitRequested`: the last window closed, or `app.exit(code)` was called. A restart
/// (the update) can't be held; the page saved before asking for it.
pub fn on_exit_requested<R: Runtime>(app: &AppHandle<R>, code: Option<i32>, api: &tauri::ExitRequestApi) {
    if code == Some(tauri::RESTART_EXIT_CODE) {
        return;
    }
    if hold(app, false, move |app| app.exit(code.unwrap_or(0))) {
        api.prevent_exit();
    }
}

/// The page wrote everything after "nh-store-flush"; the window may close.
#[tauri::command(async)] // off the window's thread, like the other commands called on load
pub fn store_flushed(app: AppHandle) {
    app.state::<Quit>().saved.store(true, SeqCst);
}

/// The page has changes not written yet (`true`, sent once when the first one waits) or has
/// written them all (`false`). `page` and `seq` (src/store.js): the page's random id and a number
/// that grows with each call, so an older call that is handled late is ignored.
#[tauri::command(async)] // off the window's thread, like the other commands called on load
pub fn store_dirty(app: AppHandle, dirty: bool, page: Option<String>, seq: Option<u64>) {
    note_dirty(&app.state::<Quit>(), dirty, page, seq);
}

/// `store_dirty`'s work. False: an older call than one already heard from the same page (ignored).
/// A page not heard from before (a reload) starts afresh.
fn note_dirty(q: &Quit, dirty: bool, page: Option<String>, seq: Option<u64>) -> bool {
    if let (Some(page), Some(seq)) = (page, seq) {
        let mut last = q.dirty_seq.lock().unwrap_or_else(|e| e.into_inner());
        if last.0 == page && seq <= last.1 {
            return false;
        }
        *last = (page, seq);
        // Held while the flags change, so a newer call can't slip in between.
        set_dirty(q, dirty);
    } else {
        set_dirty(q, dirty);
    }
    true
}

fn set_dirty(q: &Quit, dirty: bool) {
    q.dirty.store(dirty, SeqCst);
    if dirty && !q.waiting.load(SeqCst) {
        q.pass.store(false, SeqCst); // the page lives on (a quit was cancelled): ask it again next time
    }
}

/// macOS: Cmd+Q, Quit in the Dock and logging out reach the app as `applicationShouldTerminate:`.
#[cfg(target_os = "macos")]
pub mod mac {
    use std::sync::OnceLock;

    use std::ffi::c_void;

    use objc2::runtime::{AnyObject, Bool, Imp, Sel};
    use objc2::{class, msg_send, sel};
    use tauri::AppHandle;

    use super::MacAnswer;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    const TERMINATE_NOW: usize = 1;
    const TERMINATE_LATER: usize = 2;

    /// The main dispatch queue (libdispatch, part of libSystem). While macOS waits for the answer it
    /// runs the main run loop in its modal panel mode, which still serves this queue.
    #[repr(C)]
    struct DispatchQueue {
        _private: [u8; 0],
    }
    extern "C" {
        static _dispatch_main_q: DispatchQueue;
        fn dispatch_async_f(queue: *const DispatchQueue, context: *mut c_void, work: extern "C" fn(*mut c_void));
    }

    /// On the main thread: "yes, quit now" to the "later" answer.
    extern "C" fn reply_yes(_context: *mut c_void) {
        unsafe {
            let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            if !ns_app.is_null() {
                let _: () = msg_send![ns_app, replyToApplicationShouldTerminate: Bool::YES];
            }
        }
    }

    fn reply_yes_on_main_thread() {
        unsafe { dispatch_async_f(std::ptr::addr_of!(_dispatch_main_q), std::ptr::null_mut(), reply_yes) };
    }

    extern "C-unwind" fn should_terminate(_this: &AnyObject, _cmd: Sel, _sender: *mut AnyObject) -> usize {
        let Some(app) = APP.get() else { return TERMINATE_NOW };
        // Changes waiting: "later", the page writes them, then yes (macOS then quits as usual, so a
        // log out or shut down goes on).
        match super::mac_answer(app, reply_yes_on_main_thread) {
            MacAnswer::Now => TERMINATE_NOW,
            MacAnswer::Later => TERMINATE_LATER,
        }
    }

    /// Adds applicationShouldTerminate: to tao's application delegate. Call on the main thread
    /// (setup). Does nothing when the delegate already answers it.
    pub fn install(app: &AppHandle) {
        let _ = APP.set(app.clone());
        unsafe {
            let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            if ns_app.is_null() {
                return;
            }
            let delegate: *mut AnyObject = msg_send![ns_app, delegate];
            if delegate.is_null() {
                return;
            }
            let cls = (*delegate).class();
            let imp: Imp = std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> usize, Imp>(should_terminate);
            let added = objc2::ffi::class_addMethod(
                cls as *const objc2::runtime::AnyClass as *mut objc2::runtime::AnyClass,
                sel!(applicationShouldTerminate:),
                imp,
                c"Q@:@".as_ptr(),
            );
            if added.as_bool() {
                // AppKit notes which questions a delegate answers when it is set: set it again.
                let _: () = msg_send![ns_app, setDelegate: delegate];
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;
    use tauri::Listener;

    /// A mock app with the main window and the page's side of the conversation: `answer` is how
    /// long the page takes to write and say so (None: it never answers).
    fn app_with_page(answer: Option<u64>) -> (tauri::App<tauri::test::MockRuntime>, Arc<AtomicUsize>) {
        let app = tauri::test::mock_app();
        app.manage(Quit::default());
        tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        let asked = Arc::new(AtomicUsize::new(0));
        let (h, n) = (app.handle().clone(), asked.clone());
        app.listen_any("nh-store-flush", move |_| {
            n.fetch_add(1, SeqCst);
            if let Some(ms) = answer {
                let h = h.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(ms));
                    h.state::<Quit>().saved.store(true, SeqCst); // what store_flushed does
                });
            }
        });
        (app, asked)
    }

    fn done_flag() -> (Arc<AtomicBool>, impl Fn() -> bool) {
        let f = Arc::new(AtomicBool::new(false));
        let g = f.clone();
        (f, move || g.load(SeqCst))
    }

    fn wait_until(cond: impl Fn() -> bool, ms: u64) -> bool {
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(ms) {
            if cond() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        cond()
    }

    #[test]
    fn closing_waits_for_the_page_to_write() {
        let (app, asked) = app_with_page(Some(150));
        let h = app.handle();
        // Before the page read its chats there is nothing to ask (an old page, the browser version).
        assert!(!hold(h, false, |_| {}));
        page_ready(h);
        let (f, done) = done_flag();
        let start = Instant::now();
        assert!(hold(h, false, move |_| f.store(true, SeqCst)), "the close is held");
        assert!(wait_until(&done, 1500), "the window closes once the page has written");
        assert!(start.elapsed() >= Duration::from_millis(140), "not before: {:?}", start.elapsed());
        assert!(start.elapsed() < Duration::from_millis(1500), "and not after the time limit: {:?}", start.elapsed());
        assert_eq!(asked.load(SeqCst), 1);
        // The close that follows (and the exit after the last window) goes straight through.
        assert!(!hold(h, false, |_| {}));
        assert_eq!(asked.load(SeqCst), 1, "the page isn't asked twice");
    }

    #[test]
    fn a_page_that_never_answers_doesnt_stop_the_app_closing() {
        let (app, _) = app_with_page(None);
        let h = app.handle();
        page_ready(h);
        let (f, done) = done_flag();
        let start = Instant::now();
        assert!(hold(h, false, move |_| f.store(true, SeqCst)));
        assert!(wait_until(&done, 3000));
        let took = start.elapsed();
        assert!(took >= WAIT && took < WAIT + Duration::from_millis(800), "closes after the time limit: {took:?}");
    }

    #[test]
    fn a_second_quit_while_waiting_asks_once() {
        // Cmd+Q right after the close button, or Alt+F4 twice: one question, one finish.
        let (app, asked) = app_with_page(Some(100));
        let h = app.handle();
        page_ready(h);
        let finished = Arc::new(AtomicUsize::new(0));
        let (a, b) = (finished.clone(), finished.clone());
        assert!(hold(h, false, move |_| { a.fetch_add(1, SeqCst); }));
        assert!(hold(h, false, move |_| { b.fetch_add(1, SeqCst); }), "still held while the page writes");
        assert!(wait_until(|| finished.load(SeqCst) == 1, 1500));
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!((asked.load(SeqCst), finished.load(SeqCst)), (1, 1));
    }

    #[test]
    fn an_older_store_dirty_handled_late_is_ignored() {
        // store_dirty is async: the page's "all written" (false, 1) then "a change waits" (true, 2) can be
        // handled the other way round. The late false must not make the app think nothing waits (n-fixes3).
        let q = Quit::default();
        let p = |s: &str| Some(s.to_string());
        assert!(note_dirty(&q, true, p("a"), Some(2)));
        assert!(!note_dirty(&q, false, p("a"), Some(1)), "the older call is ignored");
        assert!(q.dirty.load(SeqCst), "a change still waits");
        assert!(note_dirty(&q, false, p("a"), Some(3)));
        assert!(!q.dirty.load(SeqCst));
        // A reloaded page starts its numbers again: it is heard.
        assert!(note_dirty(&q, true, p("b"), Some(1)));
        assert!(q.dirty.load(SeqCst));
        assert!(!note_dirty(&q, false, p("b"), Some(1)), "the same call twice counts once");
        // Without a number (an older page) every call counts, as before.
        assert!(note_dirty(&q, false, None, None));
        assert!(!q.dirty.load(SeqCst));
    }

    #[test]
    fn mac_quit_is_held_only_with_changes_waiting() {
        // Cmd+Q, the Dock, logging out: with nothing waiting the quit goes ahead at once (logging
        // out isn't held up); with a change from the last moment the page writes it first.
        let (app, asked) = app_with_page(Some(50));
        let h = app.handle();
        page_ready(h);
        assert!(!hold(h, true, |_| {}), "nothing waiting: quit now");
        assert_eq!(asked.load(SeqCst), 0);
        h.state::<Quit>().dirty.store(true, SeqCst); // store_dirty(true)
        let (f, done) = done_flag();
        assert!(hold(h, true, move |_| f.store(true, SeqCst)), "a change waiting: held");
        assert!(wait_until(&done, 1500));
        assert_eq!(asked.load(SeqCst), 1);
    }

    #[test]
    fn a_page_that_lives_on_is_asked_again() {
        // The quit went through on our side but the window stayed (another handler stopped it):
        // a new change from the page means the next quit asks again.
        let (app, asked) = app_with_page(Some(20));
        let h = app.handle();
        page_ready(h);
        let (f, done) = done_flag();
        assert!(hold(h, false, move |_| f.store(true, SeqCst)));
        assert!(wait_until(&done, 1500));
        assert!(!hold(h, false, |_| {}));
        let q = h.state::<Quit>();
        q.dirty.store(true, SeqCst);
        q.pass.store(false, SeqCst); // what store_dirty(true) does when no quit is waiting
        let (f, done) = done_flag();
        assert!(hold(h, false, move |_| f.store(true, SeqCst)));
        assert!(wait_until(&done, 1500));
        assert_eq!(asked.load(SeqCst), 2);
    }

    #[test]
    fn mac_quit_says_later_then_yes_once_written() {
        // macOS: "later" (never "cancel", which stopped a log out or shut down), then yes once the
        // page has written; with nothing waiting, "now" and no reply.
        let (app, asked) = app_with_page(Some(120));
        let h = app.handle();
        page_ready(h);
        let replies = Arc::new(AtomicUsize::new(0));
        let r = replies.clone();
        assert_eq!(mac_answer(h, move || { r.fetch_add(1, SeqCst); }), MacAnswer::Now);
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!((asked.load(SeqCst), replies.load(SeqCst)), (0, 0), "nothing waiting: quit now, no reply");
        h.state::<Quit>().dirty.store(true, SeqCst); // store_dirty(true)
        let r = replies.clone();
        let start = Instant::now();
        assert_eq!(mac_answer(h, move || { r.fetch_add(1, SeqCst); }), MacAnswer::Later);
        std::thread::sleep(Duration::from_millis(60));
        assert_eq!(replies.load(SeqCst), 0, "not before the page has written");
        assert!(wait_until(|| replies.load(SeqCst) == 1, 1500), "yes once written");
        assert!(start.elapsed() >= Duration::from_millis(110) && start.elapsed() < Duration::from_millis(1500));
        std::thread::sleep(Duration::from_millis(80));
        assert_eq!((asked.load(SeqCst), replies.load(SeqCst)), (1, 1), "asked once, one yes");
    }

    #[test]
    fn mac_quit_says_yes_after_the_time_limit_if_the_page_never_answers() {
        let (app, _) = app_with_page(None);
        let h = app.handle();
        page_ready(h);
        h.state::<Quit>().dirty.store(true, SeqCst);
        let replies = Arc::new(AtomicUsize::new(0));
        let r = replies.clone();
        let start = Instant::now();
        assert_eq!(mac_answer(h, move || { r.fetch_add(1, SeqCst); }), MacAnswer::Later);
        assert!(wait_until(|| replies.load(SeqCst) == 1, 3000));
        let took = start.elapsed();
        assert!(took >= WAIT && took < WAIT + Duration::from_millis(800), "yes after the time limit: {took:?}");
    }

    #[test]
    fn mac_quit_during_a_close_gets_its_yes_too() {
        // The close button first, then log out while the page writes: macOS was told "later", so it
        // must hear yes when that same wait ends (else the log out would hang).
        let (app, asked) = app_with_page(Some(150));
        let h = app.handle();
        page_ready(h);
        h.state::<Quit>().dirty.store(true, SeqCst);
        let closed = Arc::new(AtomicUsize::new(0));
        let c = closed.clone();
        assert!(hold(h, false, move |_| { c.fetch_add(1, SeqCst); }));
        let replies = Arc::new(AtomicUsize::new(0));
        let r = replies.clone();
        assert_eq!(mac_answer(h, move || { r.fetch_add(1, SeqCst); }), MacAnswer::Later);
        assert!(wait_until(|| replies.load(SeqCst) == 1 && closed.load(SeqCst) == 1, 1500));
        std::thread::sleep(Duration::from_millis(80));
        assert_eq!((asked.load(SeqCst), closed.load(SeqCst), replies.load(SeqCst)), (1, 1, 1));
        // A plain second close while waiting still adds nothing (one finish).
        let (app, _) = app_with_page(Some(80));
        let h = app.handle();
        page_ready(h);
        let n = Arc::new(AtomicUsize::new(0));
        let (a, b) = (n.clone(), n.clone());
        assert!(hold(h, false, move |_| { a.fetch_add(1, SeqCst); }));
        assert!(hold(h, false, move |_| { b.fetch_add(1, SeqCst); }));
        assert!(wait_until(|| n.load(SeqCst) == 1, 1500));
        std::thread::sleep(Duration::from_millis(80));
        assert_eq!(n.load(SeqCst), 1);
    }

    #[test]
    fn no_window_no_wait() {
        // The window is already gone (the exit after the last window closed): nothing to ask.
        let app = tauri::test::mock_app();
        app.manage(Quit::default());
        page_ready(app.handle());
        assert!(!hold(app.handle(), false, |_| {}));
    }
}
