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
    [/^sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}$/, "openai"],
    // A plain sk- key could be OpenAI's, DeepSeek's or several others': only its name can say which.
    [/^sk-[A-Za-z0-9_-]{20,}$/, null],
  ];
  // The name in front of a key in a .env file. Only names of API keys count (…_API_KEY, …_KEY, …_TOKEN), so a
  // client secret, an organization id or a maps key under the same company's name is never sent anywhere.
  const KEY_NAME = /(?:^|_)(?:API_?KEY|KEY|TOKEN)$/;
  const NOT_A_KEY = /SECRET|CLIENT|ORG|PROJECT|WORKSPACE|SESSION|MAPS|ADMIN|WEBHOOK/;
  const NAMES = [
    [/ANTHROPIC|CLAUDE/, "anthropic"],
    [/OPENROUTER/, "openrouter"],
    [/GROQ/, "groq"],
    [/GEMINI|^GOOGLE(?:_GENERATIVE)?(?:_AI)?_API_?KEY$|AI_STUDIO/, "gemini"],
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
      // A comment after the value (KEY=value  # note) is dropped.
      const line = raw.replace(/^\s*(?:export\s+|set\s+|\$env:)/i, "").replace(/\s+#.*$/, "").trim();
      if (!line || line[0] === "#") continue;
      // NAME=key, NAME: key, "NAME": "key"
      const named = /^["']?([A-Za-z][A-Za-z0-9_]*)["']?\s*[:=]\s*["']?([^"'\s,;]+)["']?\s*[,;]?\s*$/.exec(line);
      const pieces = named ? [[named[1].toUpperCase(), named[2]]] : line.split(/[\s,;]+/).map((w) => {
        const t = w.replace(/^["'`]+|["'`]+$/g, "");
        const eq = /^([A-Za-z][A-Za-z0-9_]*)[=:]["']?(.+?)["']?$/.exec(t);
        return eq ? [eq[1].toUpperCase(), eq[2]] : [null, t];
      });
      for (const [name, key] of pieces) {
        if (!key || seen.has(key) || !keyLike(key)) continue;
        seen.add(key);
        let preset = null, by = null;
        // A telling start wins over the name (OPENAI_API_KEY=sk-or-… is an OpenRouter key used through
        // OpenAI's format); the name wins over a plain sk- start, which several services share.
        const p = PREFIX.find(([re]) => re.test(key));
        if (p && p[1]) { preset = p[1]; by = "start"; }
        else if (name && KEY_NAME.test(name) && !NOT_A_KEY.test(name)) { const n = NAMES.find(([re]) => re.test(name)); if (n) { preset = n[1]; by = "name"; } }
        // Under a name that isn't an API key's (a client secret, an org id): not a key to try at all.
        if (!preset && name && (!KEY_NAME.test(name) || NOT_A_KEY.test(name))) continue;
        const tail = key.slice(-4);
        if (preset) found.push({ preset, key, tail, by });
        else unknown.push(tail);
      }
    }
    return { found, unknown };
  }

  window.NHKeys = { detect };
})();
