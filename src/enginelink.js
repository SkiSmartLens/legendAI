// Engine requests from the app window (n-enginekey).
// The AI engine only answers requests that carry its private key: a new random one at every start, kept by
// the app and never given to this page (src-tauri/src/enginekey.rs). So in the app, requests to the engine
// (http://127.0.0.1:<port>/...) go through the app, which adds the key and passes the answer back piece by
// piece, so streamed words still arrive as they are written. Everything else (and the page in a normal
// browser, which talks to the app's own server) uses the browser's fetch. Loaded before main.js.
(() => {
  const T = window.__TAURI__?.core;
  const ENGINE = /^http:\/\/127\.0\.0\.1:\d+(\/[^\s]*)$/;
  const NO_BODY = [101, 103, 204, 205, 304];
  // Request ids start at a random number, so a reloaded window never reuses one the app may still know.
  let seq = Math.floor(Math.random() * 1e9);
  // This page's id. A reload (or a new page) tells the app, which stops any answer the old page
  // was still getting, so the engine is free again (n-quitmac). Every request names its page too.
  // The page's id is random, not the time: a clock that went back must not make a new page look older.
  // The app orders pages by when it first hears from them (n-fixes3).
  const PAGE = 1 + Math.floor(Math.random() * (Number.MAX_SAFE_INTEGER - 1));
  if (T?.invoke && T.Channel) T.invoke("engine_page_started", { page: PAGE }).catch(() => {});
  const stopped = () => new DOMException("The request was stopped.", "AbortError");

  /** fetch() for the engine: same arguments, and a Response whose body streams. */
  function engineFetch(url, init = {}) {
    const m = typeof url === "string" && url.match(ENGINE);
    if (!m || !T?.invoke || !T.Channel) return fetch(url, init);
    const signal = init.signal;
    if (signal?.aborted) return Promise.reject(stopped());
    const id = (seq = (seq % 2000000000) + 1);
    const method = String(init.method || "GET").toUpperCase();
    const enc = new TextEncoder();
    let ctrl = null, answered = false, closed = false;
    const end = (fn) => { if (closed) return; closed = true; try { fn(); } catch { /* already closed */ } };
    const cancel = () => { T.invoke("engine_fetch_cancel", { id }).catch(() => {}); };
    return new Promise((resolve, reject) => {
      const body = new ReadableStream({ start(c) { ctrl = c; }, cancel() { closed = true; cancel(); } });
      const onAbort = () => {
        // The reader sees the stop first; then the app is told (its last message is ignored).
        if (!answered) { answered = true; reject(stopped()); }
        end(() => ctrl.error(stopped()));
        cancel();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      const done = () => signal?.removeEventListener("abort", onAbort);
      const ch = new T.Channel();
      ch.onmessage = (msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.status != null) {
          if (answered) return;
          answered = true;
          const status = Number(msg.status);
          const empty = NO_BODY.includes(status) || method === "HEAD";
          if (empty) end(() => ctrl.close());
          try {
            resolve(new Response(empty ? null : body, { status, headers: { "Content-Type": msg.type || "application/json" } }));
          } catch (e) { reject(new TypeError(String(e?.message || e))); }
        } else if (msg.data != null) {
          if (!closed) ctrl.enqueue(enc.encode(String(msg.data)));
        } else if (msg.end) {
          end(() => ctrl.close());
          done();
        } else if (msg.error != null) {
          end(() => ctrl.error(new TypeError(String(msg.error))));
          done();
        }
      };
      T.invoke("engine_fetch", { id, method, path: m[1], body: init.body == null ? null : String(init.body), page: PAGE, onEvent: ch })
        .catch((e) => {
          const err = signal?.aborted ? stopped() : new TypeError(String(e?.message || e || "The AI engine didn't answer."));
          if (!answered) { answered = true; reject(err); }
          end(() => ctrl.error(err));
          done();
        });
    });
  }

  window.NHEngine = { fetch: engineFetch, page: PAGE };
})();
