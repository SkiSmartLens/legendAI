// Preview only: a pretend New Horizon app behind the page, so the layout can be looked at in a browser.
(() => {
  const providers = { local_only: false, where_kept: "system",
    presets: [["openai","openai","OpenAI"],["anthropic","anthropic","Anthropic"],["gemini","gemini","Google Gemini"],["openrouter","compatible","OpenRouter"],["ollama","compatible","Ollama (this computer)"],["custom","compatible","Other (OpenAI-compatible)"]].map(([id,kind,name]) => ({ id, kind, name, base_url: "https://example.com/v1", needs_key: id !== "ollama", key_help: "" })),
    providers: [{ id: "anthropic", kind: "anthropic", name: "Anthropic", base_url: "https://api.anthropic.com", enabled: true, needs_key: true, has_key: true, key_tail: "a1b2", spent_month: 1.37, monthly_limit: 10, preset: "anthropic",
      models: [{ id: "claude-best", name: "Claude Best", tier: "best", tools: true, vision: true, context: 200000, price_in: 3, price_out: 15 }, { id: "claude-fast", name: "Claude Fast", tier: "fast", tools: true, vision: true, context: 200000, price_in: 0.8, price_out: 4 }] }] };
  class Channel { constructor() { this.onmessage = null; } }
  const say = (ch, body, text) => { const b = JSON.parse(body || "{}"); setTimeout(() => { ch.onmessage({ status: 200, type: b.stream ? "text/event-stream" : "application/json" }); if (b.stream) { for (const w of text.split(/(?<= )/)) ch.onmessage({ data: `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: w } }] })}\n\n` }); ch.onmessage({ data: `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 120, completion_tokens: 40 } })}\n\ndata: [DONE]\n\n` }); } else ch.onmessage({ data: JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: text } }] }) }); ch.onmessage({ end: true }); }, 200); };
  const invoke = async (cmd, a = {}) => {
    switch (cmd) {
      case "engine_info": return { model: "pro", port: 4321, tools: true, context: 8192, vision: false, traits: { qwen: false, depth: null, stop: [] } };
      case "list_models": return { models: [{ id: "pro", name: "New Horizon Pro", base: "Ternary Bonsai 2 (Qwen3.5)", params: "9B", detail: "Smart and fast", installed: true, tools: true, size: 2.6e9, min_ram_gb: 8, uses_gb: 3 }, { id: "legend", name: "New Horizon", base: "BitNet b1.58", params: "2B", detail: "Fast and light", installed: true, size: 1.2e9, min_ram_gb: 4, uses_gb: 1.5 }], ram_gb: 16, recommended: "pro", free_bytes: 1.2e11 };
      case "providers_get": return JSON.parse(JSON.stringify(providers));
      case "usage_get": return { days: 30, month_cost: 1.37, by_model: [{ provider: "anthropic", provider_name: "Anthropic", model: "claude-best", requests: 42, input: 120000, output: 34000, cost: 0.87, unpriced: 0, estimated: 0 }, { provider: "anthropic", provider_name: "Anthropic", model: "claude-fast", requests: 120, input: 300000, output: 50000, cost: 0.44, unpriced: 0, estimated: 0 }], recent: [] };
      case "cloud_fetch": return say(a.onEvent, a.body, "Here is an answer from a **cloud model**, with its provider and cost shown above.");
      case "engine_fetch": if (a.path === "/health") { setTimeout(() => { a.onEvent.onmessage({ status: 200 }); a.onEvent.onmessage({ end: true }); }, 10); return; } return say(a.onEvent, a.body, "An answer from the model **on this computer**.");
      case "store_load": return new Uint8Array(0);
      case "store_kv_get": return null;
      case "store_search": return [];
      case "mcp_get_config": return { text: "{}", path: "mcp.json", servers: [] };
      case "mcp_status": return { servers: [] };
      case "plugin_catalog": return { yours: [], catalog: [], categories: [], found: [] };
      case "web_search_get": return { enabled: false };
      case "folder_list": return [];
      default: return null;
    }
  };
  window.__TAURI__ = { core: { invoke, Channel }, event: { listen: async () => () => {} } };
  try { localStorage.setItem("nh-seen-080", "1"); } catch {}
})();
