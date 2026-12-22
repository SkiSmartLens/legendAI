// New Horizon: keeps answers from repeating themselves (0.5.5).
// Two layers, for every request the app sends to the engine:
// 1. Settings that push the model off a loop before it starts (NHRepeat.options): llama.cpp's DRY
//    sampling for the llama.cpp models (Pro, Ultra, Titan, Coder), the classic repeat penalty for the
//    BitNet models (New Horizon, Plus), whose engine has no DRY. The engines also start with the same
//    defaults (lib.rs repeat_guard), so the API, the browser extension and shared links get them too.
// 2. A watch on the answer as it streams in (NHRepeat.watcher): when the same line, or the same piece of
//    text of 20 or more characters, comes back more than 4 times in a row, the request is stopped, the
//    copies are cut off and a small note under the answer offers Try again.
// Loaded after main.js and assist.js; main.js, assist.js, canvas.js and search.js reach it through
// window.NHRepeat, so a missing file never breaks a chat.
(() => {
  // The BitNet engine's models (see models.rs); every other model runs on llama.cpp.
  const BITNET = ["legend", "plus"];

  /** "bitnet" or "gguf" for a model id (from the model list when it says, else by id). */
  function engineKind(id) {
    const m = (typeof models !== "undefined" && Array.isArray(models) ? models : []).find((x) => x.id === id);
    if (m?.engine) return m.engine;
    return BITNET.includes(id) ? "bitnet" : "gguf";
  }

  /**
   * Request settings against repeats for the running model.
   * opts.copy: the answer is meant to copy text it was given (Canvas edits), so DRY stays off (it
   * would push the model away from text it must repeat word for word).
   * opts.think: the request lets the model think first (Qwen's advice: presence_penalty 0 then).
   * opts.json: the answer is JSON.
   */
  function options(opts = {}) {
    const id = typeof engine !== "undefined" ? engine.model : null;
    // A cloud model (router.js puts "cloud:…" in engine.model): these are settings for the engines on this
    // computer. presence_penalty 1.5 would reach OpenAI-style providers and make answers (and code) worse.
    if ((typeof engine !== "undefined" && engine.cloud) || String(id || "").startsWith("cloud:")) return {};
    if (engineKind(id) === "bitnet") {
      // The BitNet engine: repeat penalty over the last 64 tokens (its llama.cpp fork has no DRY).
      return { repeat_penalty: opts.copy ? 1.0 : 1.1, repeat_last_n: 64 };
    }
    // llama.cpp: DRY. Newline is one of its default sequence breakers, so it only acts on repeats
    // inside a line; allowed length 12 tokens leaves short repeats in normal writing and code alone.
    // repeat_penalty 1.0: the Qwen-based models' cards ask for no classic penalty (it hurts code).
    const o = {
      dry_multiplier: opts.copy ? 0 : 0.8,
      dry_base: 1.75,
      dry_allowed_length: 12,
      dry_penalty_last_n: 1024,
      repeat_penalty: 1.0,
    };
    // The model cards: presence_penalty 1.5 when not thinking (the published fix for endless repeats in
    // Qwen3.x instruct answers). When thinking: 1.0 for Mini, Lite and Pro (PrismML's Ternary Bonsai 2 cards), 0 for the
    // Qwen3.8 models (Ultra, Titan; Qwen3.8 and Bonsai 2.5 cards). Coder: 0, Qwen's setting for code (a
    // penalty on words already used hurts code, which reuses its names). Not for copying, which it would
    // hurt, nor for JSON answers (Study), whose keys must come back again and again.
    // Copying: 0 said out loud, because the engine's own default is now the card's thinking value (lib.rs
    // engine args from sampling.rs: 1.0 for Pro), which a copy must not get.
    // Qwen 4's 1- and 2-bit sizes (ids "qwen4-iq1" and "qwen4"): Unsloth's guide gives its 1- and 2-bit
    // files 1.5 in both modes, against loops. Qwen 4 Uncensored: 0, as its publisher's card sets none.
    o.presence_penalty = opts.copy || opts.json || id === "coder" || id === "qwen4-heretic" ? 0 : opts.think ? (["mini", "lite", "pro"].includes(id) ? 1.0 : ["qwen4", "qwen4-iq1"].includes(id) ? 1.5 : 0) : 1.5;
    return o;
  }

  // ---------------- spotting a loop ----------------
  const MIN_UNIT = 20;   // a repeated piece of at least this many characters...
  const COPIES = 5;      // ...that comes back more than 4 times in a row
  const SHORT_RUN = 300; // shorter pieces count only once their repeats fill this many characters
  const TAIL = 6000;     // only the end of the answer is looked at

  const hasWord = (s) => /[\p{L}\p{N}]/u.test(s);
  const distinct = (s) => new Set(s.replace(/\s/g, "")).size;

  /** The end of `t` repeats with period L: how many characters (including the first copy) repeat. */
  function periodicRun(t, L) {
    const n = t.length;
    let k = 0;
    while (k < n - L && t.charCodeAt(n - 1 - k) === t.charCodeAt(n - 1 - k - L)) k++;
    return k + L;
  }

  /** Same piece of text back to back at the end. Returns the index to cut at (after the first copy). */
  function phraseLoop(text) {
    const off = Math.max(0, text.length - TAIL);
    const t = text.slice(off);
    const maxL = Math.floor(t.length / 2);
    for (let L = 1; L <= maxL; L++) {
      const run = periodicRun(t, L);
      if (run < 2 * L) continue;
      const unit = t.slice(t.length - L);
      const enough = L >= MIN_UNIT ? run >= COPIES * L && distinct(unit) >= 6 : run >= SHORT_RUN && run >= COPIES * L && hasWord(unit);
      if (!enough) continue;
      // Keep everything before the repeats, plus the first copy.
      return off + t.length - run + L;
    }
    return -1;
  }

  /** The same line (20+ characters, spaces at the ends ignored) more than 4 times in a row. */
  function lineLoop(text) {
    const off = Math.max(0, text.length - TAIL);
    const lines = text.slice(off).split("\n");
    // The last line may still be arriving: leave it out.
    lines.pop();
    let pos = off; // start of the current line in `text`
    let same = 0, prev = null, firstEnd = -1;
    for (const line of lines) {
      const s = line.trim();
      const end = pos + line.length;
      if (s) {
        if (s === prev) {
          same++;
          if (same >= COPIES && s.length >= MIN_UNIT && hasWord(s)) return firstEnd;
        } else {
          prev = s;
          same = 1;
          firstEnd = end;
        }
      }
      pos = end + 1;
    }
    return -1;
  }

  /** Where a looping text should be cut (after its first copy), or -1 if it isn't looping. */
  function loopCut(text) {
    if (!text || text.length < 60) return -1;
    const a = phraseLoop(text);
    const b = lineLoop(text);
    if (a < 0) return b;
    if (b < 0) return a;
    return Math.min(a, b);
  }

  /** The text with its copies cut off (unchanged if it isn't looping). */
  function trim(text) {
    const cut = loopCut(text);
    return cut < 0 ? text : text.slice(0, cut).trimEnd();
  }

  /**
   * Watches a streaming answer. check(text) is cheap to call after every chunk: it looks again once
   * the text has grown a little. Returns true once the text is looping.
   */
  function watcher() {
    let seen = 0;
    return {
      check(text) {
        if (!text || text.length - seen < 24) return false;
        seen = text.length;
        return loopCut(text) >= 0;
      },
    };
  }

  const NOTE = "Stopped because it started repeating itself.";

  /** The small note under a stopped answer, with Try again (retry: what Try again does). */
  function note(retry) {
    const p = document.createElement("p");
    p.className = "loop-note";
    p.append(NOTE + " ");
    if (retry) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "Try again";
      b.onclick = retry;
      p.appendChild(b);
    }
    return p;
  }

  window.NHRepeat = { options, watcher, loopCut, trim, note, NOTE, engineKind };

  // Answers saved with looped: true show the note (also after the app restarts). Try again asks the
  // same question again, for the newest answer only.
  if (typeof nhDecorators !== "undefined") {
    nhDecorators.push((bubble, it) => {
      if (it.role !== "assistant" || !it.looped) return;
      const last = current.items[current.items.length - 1] === it && current.mode !== "work";
      bubble.appendChild(note(last && typeof retryLast === "function" ? () => retryLast() : null));
    });
  }
})();
