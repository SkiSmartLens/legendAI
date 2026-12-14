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

  /** Sends one chat-completions request. Returns the Response (its body streams when body.stream is set). */
  function post(body, signal) {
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
