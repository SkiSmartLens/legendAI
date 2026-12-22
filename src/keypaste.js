"use strict";
// 0.8: Paste your keys (Models → Cloud providers). Several API keys pasted at once, or the lines of a .env file,
// are told apart by how each key starts (gsk_ is Groq, sk-ant- is Anthropic …) or by the name in front of it
// (MISTRAL_API_KEY=…). The page then tries each key with its provider before saving it (providers.rs
// provider_try_key), so a bad key never replaces a good one. Nothing here is sent anywhere.
(() => {
  // How a key starts, most specific first.
  const PREFIX = [
    [/^sk-ant-/, "anthropic"],
    [/^sk-or-/, "openrouter"],
    [/^gsk_/, "groq"],
    [/^AIza[0-9A-Za-z_-]{30,}$/, "gemini"],
    [/^xai-/, "xai"],
    [/^pplx-/, "perplexity"],
    [/^csk-/, "cerebras"],
    [/^fw_/, "fireworks"],
    [/^tgp_/, "together"],
    // DeepSeek keys are sk- and 32 hexadecimal characters; OpenAI's never are.
    [/^sk-[0-9a-f]{32}$/, "deepseek"],
    [/^sk-(?:proj-|svcacct-|admin-|None-)?[A-Za-z0-9_-]{20,}$/, "openai"],
  ];
  const GENERIC = new Set(["deepseek", "openai"]);
  // The name in front of a key in a .env file.
  const NAMES = [
    [/ANTHROPIC|CLAUDE/, "anthropic"],
    [/OPENROUTER/, "openrouter"],
    [/GROQ/, "groq"],
    [/GEMINI|GOOGLE|GOOGLE_AI|AI_STUDIO/, "gemini"],
    [/XAI|GROK/, "xai"],
    [/PERPLEXITY|PPLX/, "perplexity"],
    [/CEREBRAS/, "cerebras"],
    [/FIREWORKS/, "fireworks"],
    [/TOGETHER/, "together"],
    [/DEEPSEEK/, "deepseek"],
    [/MISTRAL/, "mistral"],
    [/OPENAI/, "openai"],
  ];
  const keyLike = (k) => k.length >= 16 && k.length <= 400 && /^[A-Za-z0-9_\-.:]+$/.test(k) && /[0-9]/.test(k) && /[A-Za-z]/.test(k);

  /**
   * The keys in pasted text: [{ preset, key, tail, by: "start" | "name" }] for the ones it can place, and
   * unknown: [tail] for the rest. A key pasted twice counts once.
   */
  function detect(text) {
    const found = [], unknown = [], seen = new Set();
    const lines = String(text || "").replace(/\r/g, "").split("\n");
    for (const raw of lines) {
      const line = raw.replace(/^\s*(?:export\s+|set\s+|\$env:)/i, "").trim();
      if (!line || line[0] === "#") continue;
      // NAME=key, NAME: key, "NAME": "key"
      const named = /^["']?([A-Za-z][A-Za-z0-9_]*)["']?\s*[:=]\s*["']?([^"'\s,;]+)["']?\s*[,;]?\s*$/.exec(line);
      const pieces = named ? [[named[1].toUpperCase(), named[2]]] : line.split(/[\s,;]+/).map((w) => [null, w.replace(/^["'`]+|["'`]+$/g, "")]);
      for (const [name, key] of pieces) {
        if (!key || seen.has(key) || !keyLike(key)) continue;
        seen.add(key);
        let preset = null, by = null;
        // A telling start wins over the name (OPENAI_API_KEY=sk-or-… is an OpenRouter key used through
        // OpenAI's format); the name wins over a plain sk- start, which several services share.
        const p = PREFIX.find(([re]) => re.test(key));
        if (p && !GENERIC.has(p[1])) { preset = p[1]; by = "start"; }
        if (!preset && name) { const n = NAMES.find(([re]) => re.test(name)); if (n) { preset = n[1]; by = "name"; } }
        if (!preset && p) { preset = p[1]; by = "start"; }
        const tail = key.slice(-4);
        if (preset) found.push({ preset, key, tail, by });
        else unknown.push(tail);
      }
    }
    return { found, unknown };
  }

  window.NHKeys = { detect };
})();
