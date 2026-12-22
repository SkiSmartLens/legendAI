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
    // Sent to this computer while a cloud model is picked: made to fit the model here (what it can read,
    // its stop words, and no thinking for a short helper answer), since the body was made for the cloud one.
    if (opts.route === "local" && e.cloud && e.local?.model) {
      body = fitLocal(body, e.local) || body;
      const tr = traits(e.local.model);
      if (tr?.stop?.length && !body.stop) body.stop = [...tr.stop];
      if (opts.quiet && e.local.tools && !body.chat_template_kwargs) body.chat_template_kwargs = { enable_thinking: false };
    }
    return local(body, signal);
  }

  async function cloud(route, body, signal, opts) {
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    // A chat kept on this computer never goes out (the chat menu), even when a cloud model was picked for it.
    // The chat named, else the one the question being answered belongs to, else the open one.
    const turnChat = window.NHRoute?.turnChat?.();
    const named = opts.chat !== undefined || turnChat !== undefined;
    const chat = opts.chat !== undefined ? opts.chat : turnChat !== undefined ? turnChat : typeof current === "object" ? current : null;
    // Set to the model on this computer (the chat's own choice, else its project's): kept here like a private chat.
    const chatProj = chat?.project && typeof projects !== "undefined" ? projects.find((x) => x.id === chat.project) : null;
    const keptHere = chat && (chat.model === "local" || (!chat.model && chatProj?.model === "local"));
    if ((named || opts.project === undefined) && keptHere) {
      const e = new Error("This chat uses the model on this computer, so it wasn't sent to a cloud model. Change that in the chat's menu (⋯) or the project's page.");
      e.plain = true;
      e.code = "LOCAL_ONLY";
      throw e;
    }
    if ((named || opts.project === undefined) && chat?.private) { // a chat named, or the open one when no project is
      const e = new Error("This chat is kept on this computer, so it wasn't sent to a cloud model. Pick a model on this computer, or let cloud models answer it in the chat's menu (⋯).");
      e.plain = true;
      e.code = "LOCAL_ONLY";
      throw e;
    }
    // The project of the chat being answered (which may not be the one open now), for the app's check.
    const project = opts.project !== undefined ? opts.project : (named ? chat?.project : typeof current === "object" ? current?.project : null) || null;
    const b = { ...body, nh_effort: typeof effort === "string" ? effort : "medium" };
    const purpose = opts.purpose || (body.tools ? "tools" : "chat");
    // A question that may cost more than the amount set in Models → Routing is shown first (once per answer).
    // With tools the same question is sent again at each step, so it's asked about once: at its first step.
    const firstStep = purpose !== "tools" || (b.messages || []).at(-1)?.role !== "tool";
    const est = (purpose === "chat" || purpose === "tools") && firstStep && !opts.quiet ? window.NHRoute?.estimate(b) : null;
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
      try { await window.NHStore?.flush?.("cloud"); } catch { /* checked below */ }
      try { return await NHCloud.fetch(route, b, signal, { project, purpose }); }
      catch (again) {
        // The app checks the saved project: a yes that wasn't written yet still reads as no.
        if (again?.code !== "CONSENT") throw again;
        const e3 = new Error("Your yes couldn't be saved just now, so nothing was sent. Try again in a moment.");
        e3.plain = true;
        throw e3;
      }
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
    if (typeof baseUrl !== "undefined" && !baseUrl) throw err; // the model here is still starting
    const name = route.providerName || route.provider;
    const b = fitLocal(body, here);
    if (!b) throw err;
    const tr = window.NHAsk?.traits?.(here.model);
    if (tr?.stop?.length && !b.stop) b.stop = [...tr.stop];
    const res = await local(b, signal);
    try { res.nhFellBack = name; } catch { /* a frozen Response */ }
    if (!opts.quiet && typeof setToast === "function") setToast(`${name} couldn't be reached, so ${here.name || "the model on this computer"} answered instead.`, 7000);
    return res;
  }

  /**
   * The request made for the cloud model, cut down for the model on this computer: no tools when it has none,
   * and only as much of the chat as fits what it can read (the system message first, then the newest turns,
   * whole). Null when not even the question fits.
   */
  function fitLocal(body, here) {
    const b = { ...body };
    delete b.nh_effort;
    const noTools = !here.tools;
    if (b.tools && noTools) { delete b.tools; delete b.tool_choice; }
    // A model with no tools can't read tool calls and their results, and one that can't see can't take pictures:
    // they become plain text (the earlier turns stay readable).
    if (Array.isArray(b.messages) && (noTools || !here.vision)) {
      b.messages = b.messages.map((m) => {
        let x = m;
        if (noTools && m.role === "tool") x = { role: "user", content: `(A tool's result: ${typeof m.content === "string" ? m.content : JSON.stringify(m.content)})` };
        else if (noTools && m.tool_calls) { const { tool_calls: calls, ...rest } = m; x = { ...rest, content: `${typeof m.content === "string" ? m.content : ""}${(calls || []).map((c) => `\n(Used ${c.function?.name || "a tool"})`).join("")}`.trim() || "(used a tool)" }; }
        if (!here.vision && Array.isArray(x.content)) {
          const pics = x.content.filter((c) => c?.type === "image_url").length;
          x = { ...x, content: x.content.filter((c) => c?.type !== "image_url").map((c) => c.text || "").join("\n") + (pics ? `\n(${pics} picture${pics === 1 ? "" : "s"} left out: the model on this computer can't see pictures)` : "") };
        }
        return x;
      });
    }
    const ctx = here.context || (here.tools ? 8192 : 4096);
    const answer = Math.min(Number(b.max_tokens) || 1024, Math.floor(ctx / 3));
    if (b.max_tokens) b.max_tokens = answer;
    let room = Math.floor((ctx - answer) * 3.2 * 0.9); // characters
    const partSize = (c) => (c?.type === "image_url" ? 3500 : String(c?.text || "").length + 20); // a picture: about 1,100 tokens
    const size = (m) => (typeof m.content === "string" ? m.content.length : Array.isArray(m.content) ? m.content.reduce((t, c) => t + partSize(c), 0) : JSON.stringify(m.content || "").length) + JSON.stringify(m.tool_calls || "").length + 20;
    const msgs = Array.isArray(b.messages) ? b.messages : [];
    const out = [];
    let sys = msgs[0]?.role === "system" ? { ...msgs[0] } : null;
    if (sys) {
      const most = Math.floor(room * 0.4);
      if (typeof sys.content === "string" && sys.content.length > most) sys.content = sys.content.slice(0, most) + "\n[cut: too long for the model on this computer]";
      room -= size(sys);
    }
    for (let i = msgs.length - 1; i >= (sys ? 1 : 0); i--) {
      const m = msgs[i];
      if (size(m) > room) break;
      room -= size(m);
      out.unshift(m);
    }
    // A tool's answer can't start the list without the call it answers.
    while (out.length && out[0].role === "tool") out.shift();
    if (!out.some((m) => m.role === "user")) return null;
    b.messages = sys ? [sys, ...out] : out;
    return b;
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
    if (!stopped) {
      const rest = (buffer + decoder.decode()).trim();
      if (rest.startsWith("data:")) {
        sse = true;
        const data = rest.slice(5).trim();
        if (data && data !== "[DONE]") { try { onData(JSON.parse(data)); } catch { /* cut short */ } }
      } else if (!sse && raw.length < 2e6) raw += decoder.decode();
    }
    return { sse, raw: sse ? "" : raw, stopped };
  }

  window.NHAsk = { fitLocal, post, read, traits };
  window.nhTraits = traits;
})();
