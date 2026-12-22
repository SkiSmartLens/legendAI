// New Horizon 0.8: requests to a cloud model (src-tauri/src/providers.rs).
// Works like enginelink.js: the app adds the key (the page never has it), sends the request, and passes the
// answer back piece by piece as an OpenAI-style stream, so ask.js reads a cloud answer exactly like one
// from the engine on this computer. Loaded after enginelink.js and before ask.js.
(() => {
  const T = window.__TAURI__?.core;
  let seq = Math.floor(Math.random() * 1e9);
  const stopped = () => new DOMException("The request was stopped.", "AbortError");

  /**
   * Sends `body` (an OpenAI chat-completions body) to `route` ({provider, model}). Returns a Response.
   * `opts.project`: the chat's project id (the app checks its privacy settings); `opts.purpose`: a word
   * for the usage log ("chat", "tools", "compare", "workflow", "summary").
   */
  function cloudFetch(route, body, signal, opts = {}) {
    if (!T?.invoke || !T.Channel) return Promise.reject(new TypeError("Cloud models work only in the New Horizon app."));
    if (signal?.aborted) return Promise.reject(stopped());
    const id = (seq = (seq % 2000000000) + 1);
    const enc = new TextEncoder();
    let ctrl = null, answered = false, closed = false;
    const end = (fn) => { if (closed) return; closed = true; try { fn(); } catch { /* closed */ } };
    const cancel = () => { T.invoke("cloud_fetch_cancel", { id }).catch(() => {}); };
    return new Promise((resolve, reject) => {
      const stream = new ReadableStream({ start(c) { ctrl = c; }, cancel() { closed = true; cancel(); } });
      const onAbort = () => {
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
          try { resolve(new Response(stream, { status: Number(msg.status), headers: { "Content-Type": msg.type || "application/json" } })); }
          catch (e) { reject(new TypeError(String(e?.message || e))); }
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
      // A project's privacy settings are checked by the app from its saved copy: a project that exists here
      // is saved first (a new one may still wait for its write); an id no project has any more isn't sent.
      const known = opts.project && typeof projects !== "undefined" && projects.some((p) => p.id === opts.project);
      // Before the projects file is read, the list here can't say a project is gone: its id goes, and the app
      // checks it (and refuses a project it can't find) rather than the project's privacy being skipped.
      const loading = typeof projectStore !== "undefined" && projectStore === "loading";
      const send = !!opts.project && (known || loading);
      (known ? Promise.resolve(window.NHStore?.flush?.("cloud")).catch(() => {}) : Promise.resolve()).then(() => T.invoke("cloud_fetch", {
        id, provider: route.provider, model: route.model, body: typeof body === "string" ? body : JSON.stringify(body),
        project: send ? opts.project : null, purpose: opts.purpose || null, onEvent: ch,
      })).catch((e) => {
        const text = String(e?.message || e || "The cloud model didn't answer.");
        const err = signal?.aborted ? stopped() : cloudError(text);
        if (!answered) { answered = true; reject(err); }
        end(() => ctrl.error(err));
        done();
      });
    });
  }

  /** The app's refusals start with a word saying why (LOCAL_ONLY, CONSENT, LIMIT, OFFLINE): keep it for the page. */
  function cloudError(text) {
    const m = text.match(/^(LOCAL_ONLY|CONSENT|LIMIT|OFFLINE): /);
    const e = new Error(m ? text.slice(m[0].length) : text);
    e.plain = true; // explainFailure shows it as it is
    if (m) e.code = m[1];
    return e;
  }

  window.NHCloud = { fetch: cloudFetch };
})();
