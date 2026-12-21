// New Horizon: one way to ask the model (0.7.1, Stage 0 of the roadmap).
// Chat, Workspace and tool chats (main.js), Study, Memory, Canvas and Web search (assist.js) and Coder
// (coder.js) each build their own request body, but all of them send it here and read the answer with the
// same reader. So there is one place where a request leaves the page: the place where a cloud model
// (later stages) will be picked instead of the engine on this computer.
// Also here: each model's template switches (`nhTraits`), which the app sends with engine_info and
// list_models (src-tauri/src/models.rs `traits`), so the page keeps no lists of model ids of its own.
// Loaded after enginelink.js and before main.js; it uses main.js's globals (baseUrl, engineHeaders,
// engineFetch, engine, models) only when it is called.
(() => {
  const NONE = Object.freeze({ qwen: false, depth: null, stop: [] });

  /** Template switches of model `id` (the running model when left out): { qwen, depth, stop }. */
  function traits(id) {
    const e = typeof engine === "object" && engine ? engine : {};
    const want = id === undefined ? e.model : id;
    if (!want) return NONE;
    if (want === e.model && e.traits) return e.traits;
    const m = (typeof models !== "undefined" && Array.isArray(models) ? models : []).find((x) => x.id === want);
    return m?.traits || NONE;
  }

  /**
   * Sends one chat-completions request. Returns the Response (its body streams when body.stream is set).
   * 0.8: when the answering model is a cloud model (router.js puts it in `engine.cloud`, or `opts.route`
   * names one), the request goes to it through the app (cloudlink.js) instead of the engine here.
   * `opts.route`: "local" for this computer, or {provider, model}; `opts.purpose`: a word for the usage log.
   */
  async function post(body, signal, opts = {}) {
    const e = typeof engine === "object" && engine ? engine : {};
    const route = opts.route === "local" ? null : opts.route || e.cloud || null;
    if (route && window.NHCloud) return cloud(route, body, signal, opts);
    return local(body, signal);
  }

  async function cloud(route, body, signal, opts) {
    const project = opts.project !== undefined ? opts.project : (typeof current === "object" ? current?.project : null) || null;
    const b = { ...body, nh_effort: typeof effort === "string" ? effort : "medium" };
    const purpose = opts.purpose || (body.tools ? "tools" : "chat");
    // A question that may cost more than the amount set in Models → Routing is shown first (once per answer).
    const est = purpose === "chat" && !opts.quiet ? window.NHRoute?.estimate(b) : null;
    if (est != null && est > (window.NHRoute?.state.ask ?? 0.05) &&
        !confirm(`This question may cost about $${est < 0.1 ? est.toFixed(3) : est.toFixed(2)} with ${route.providerName || route.provider} (a long chat is sent again with every question). Send it?`)) {
      throw new DOMException("Not sent.", "AbortError");
    }
    try {
      return await NHCloud.fetch(route, b, signal, { project, purpose });
    } catch (err) {
      if (err?.code === "OFFLINE") return offline(err, route, body, signal, opts);
      // A project's files and memory go to a provider only after a yes for that project and provider.
      if (err?.code !== "CONSENT" || !project || typeof projects === "undefined") throw err;
      const p = projects.find((x) => x.id === project);
      const name = route.providerName || route.provider;
      if (!p || !confirm(`${err.message}\n\nSend this project's files and memory to ${name} for this and later chats in "${p.name}"? You can take this back in the project's settings.`)) {
        const e2 = new Error(`Not sent: "${p?.name || "This project"}" keeps its files and memory on this computer unless you allow ${name}. Pick a model on this computer, or allow it when asked.`);
        e2.plain = true;
        throw e2;
      }
      p.cloudOk = [...new Set([...(p.cloudOk || []), route.provider])];
      if (typeof saveProjects === "function") saveProjects();
      await window.NHStore?.flush?.("cloud");
      return NHCloud.fetch(route, b, signal, { project, purpose });
    }
  }

  /**
   * No connection to the cloud model: when the chat's own model was a cloud one (not a model picked for
   * this request, like Compare does) and a model is installed on this computer, that one answers instead.
   * The Response is marked (nhFellBack: the provider's name) so the answer says where it ran.
   */
  async function offline(err, route, body, signal, opts) {
    const e = typeof engine === "object" && engine ? engine : {};
    const here = e.local;
    if (opts.route || !here?.model || here.error || window.NHRoute?.state.fallback === false) throw err;
    const name = route.providerName || route.provider;
    const b = { ...body };
    delete b.nh_effort;
    const tr = window.NHAsk?.traits?.(here.model);
    if (tr?.stop?.length && !b.stop) b.stop = [...tr.stop];
    const res = await local(b, signal);
    try { res.nhFellBack = name; } catch { /* a frozen Response */ }
    if (!opts.quiet && typeof setToast === "function") setToast(`${name} couldn't be reached, so ${here.name || "the model on this computer"} answered instead.`, 7000);
    return res;
  }

  function local(body, signal) {
    const fetchIt = typeof engineFetch === "function" ? engineFetch : (window.NHEngine?.fetch || fetch);
    return fetchIt(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: typeof engineHeaders === "function" ? engineHeaders() : { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  }

  /**
   * Reads a streamed answer. `onData(json)` runs for every `data:` line (parsed); after each piece read,
   * `stop()` is asked whether to stop reading (repeat protection), and reading is cancelled if it says so.
   * Returns { sse: whether any data line came, raw: the text when none did (an engine that answered with
   * plain JSON after all, up to 2 MB), stopped }.
   * Only the newest piece is searched for line ends; the unfinished line waits (splitting the whole buffer
   * for every piece took about 90 ms for a 1.1 MB answer without line breaks).
   */
  async function read(res, onData, stop) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "", raw = "", sse = false, stopped = false;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const piece = decoder.decode(value, { stream: true });
      if (!sse && raw.length < 2e6) raw += piece;
      const end = piece.lastIndexOf("\n");
      let lines = [];
      if (end < 0) buffer += piece;
      else {
        lines = (buffer + piece.slice(0, end)).split("\n");
        buffer = piece.slice(end + 1);
      }
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        sse = true;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        let j;
        try { j = JSON.parse(data); } catch { continue; } // a partial line
        onData(j);
      }
      if (stop?.()) {
        stopped = true;
        Promise.resolve().then(() => reader.cancel()).catch(() => {});
        break;
      }
    }
    return { sse, raw: sse ? "" : raw, stopped };
  }

  window.NHAsk = { post, read, traits };
  window.nhTraits = traits;
})();
