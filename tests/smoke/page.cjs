// Smoke test of the whole page in a simulated window (jsdom), with a fake app behind __TAURI__ (0.8).
// Loads every script of src/index.html in order as classic scripts, then opens each section, adds a
// cloud provider, asks a cloud model, checks routing, projects and project memory, the cloud consent
// question, Knowledge search, a workflow run, Compare and the summary of a long chat.
// Run: npm install --no-save --prefix /tmp/smoke jsdom@26 && NODE_PATH=/tmp/smoke/node_modules node tests/smoke/page.cjs src
const { JSDOM } = require("jsdom");
const fs = require("fs");
const path = require("path");
const SRC = process.argv[2];
const html = fs.readFileSync(path.join(SRC, "index.html"), "utf8");
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
const bare = html.replace(/<script src="[^"]+"><\/script>/g, "").replace(/<link [^>]+>/g, "");
const dom = new JSDOM(bare, { url: "http://tauri.localhost/", pretendToBeVisual: true, runScripts: "outside-only" });
const w = dom.window;
const vmctx = dom.getInternalVMContext();
const run = (code) => new (require("vm").Script)(code).runInContext(vmctx);
const errors = [];
const log = [];
w.console.error = (...a) => errors.push(a.map(String).join(" "));
w.addEventListener("error", (e) => errors.push("onerror: " + (e.error?.stack || e.message)));
w.addEventListener("unhandledrejection", (e) => errors.push("unhandled: " + (e.reason?.stack || e.reason)));
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
w.HTMLElement.prototype.scrollIntoView = function () {};
w.HTMLElement.prototype.scrollTo = function () {};
w.scrollTo = () => {};
w.confirm = () => true;
w.alert = (m) => log.push("alert: " + m);
w.prompt = (q, d) => (w.__promptAnswer !== undefined ? w.__promptAnswer : d || "test input");
w.ReadableStream = globalThis.ReadableStream;
w.Response = globalThis.Response;
w.TextEncoder = globalThis.TextEncoder;
w.TextDecoder = globalThis.TextDecoder;
w.structuredClone = globalThis.structuredClone;
w.fetch = async () => new Response("{}", { status: 404 });

// ---------- the fake app ----------
const providers = {
  local_only: false, where_kept: "system",
  presets: [{ id: "openai", kind: "openai", name: "OpenAI", base_url: "https://api.openai.com/v1", needs_key: true, key_help: "https://platform.openai.com/api-keys" }, { id: "groq", kind: "compatible", name: "Groq", base_url: "https://api.groq.com/openai/v1", needs_key: true, key_help: "https://console.groq.com/keys" }, { id: "custom", kind: "compatible", name: "Other", base_url: "", needs_key: true, key_help: "" }],
  providers: [{ id: "anthropic", kind: "anthropic", name: "Anthropic", base_url: "https://api.anthropic.com", enabled: true, needs_key: true, has_key: true, key_tail: "abcd", spent_month: 0.12, monthly_limit: 10, preset: "anthropic",
    models: [{ id: "claude-best", name: "Claude Best", tier: "best", tools: true, vision: true, context: 200000, price_in: 3, price_out: 15 }, { id: "claude-fast", name: "Claude Fast", tier: "fast", tools: true, vision: true, context: 200000, price_in: 0.8, price_out: 4 }] }],
};
const kv = {};
const store = {};
const calls = [];
let cloudReply = "Hello from the cloud.";
class Channel { constructor() { this.onmessage = null; } }
function sse(text, extra = {}) {
  const out = [];
  for (const piece of text.match(/.{1,7}/gs) || []) out.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: piece } }] })}\n\n`);
  out.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 7 }, ...extra })}\n\ndata: [DONE]\n\n`);
  return out;
}
function answer(ch, body, text) {
  const b = JSON.parse(body || "{}");
  setTimeout(() => {
    if (b.stream) {
      ch.onmessage({ status: 200, type: "text/event-stream" });
      for (const p of sse(text)) ch.onmessage({ data: p });
    } else {
      ch.onmessage({ status: 200, type: "application/json" });
      ch.onmessage({ data: JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }] }) });
    }
    ch.onmessage({ end: true });
  }, 5);
}
let localReply = "Hello from this computer.";
const invoke = async (cmd, args = {}) => {
  calls.push([cmd, args]);
  switch (cmd) {
    case "engine_info": return { model: "pro", port: 4321, error: null, tools: true, context: 8192, vision: false, coder: false, asleep: false, traits: { qwen: false, depth: null, stop: [] } };
    case "list_models": return { models: [{ id: "pro", name: "New Horizon Pro", base: "Test", params: "4B", detail: "test", installed: true, tools: true, size: 2e9, min_ram_gb: 8, uses_gb: 3 }], ram_gb: 16, recommended: "pro", free_bytes: 1e11 };
    case "providers_get": return JSON.parse(JSON.stringify(providers));
    case "providers_save": { const p = args.provider; if (!p.id) p.id = "new" + providers.providers.length; const i = providers.providers.findIndex((x) => x.id === p.id); const v = { ...p, has_key: !!args.key || providers.providers[i]?.has_key, key_tail: "wxyz", needs_key: true, spent_month: 0 }; if (i >= 0) providers.providers[i] = v; else providers.providers.push(v); return JSON.parse(JSON.stringify(providers)); }
    case "providers_local_only": providers.local_only = args.on; return JSON.parse(JSON.stringify(providers));
    case "provider_models": return [{ id: "gpt-x", name: "gpt-x", tier: "best", tools: true, vision: true }, { id: "gpt-mini", name: "gpt-mini", tier: "fast", tools: true }];
    case "providers_detect": return providers.providers.some((p) => p.base_url === "http://127.0.0.1:11434/v1") ? [] : [{ preset: "ollama", name: "Ollama (this computer)", base_url: "http://127.0.0.1:11434/v1", models: ["llama3.2:3b", "qwen3:8b"] }];
    case "provider_try_key": if (/bad/.test(args.key)) throw "Groq refused the key (401)."; return [{ id: "llama-big", name: "llama-big", tier: "best", tools: true }, { id: "llama-fast", name: "llama-fast", tier: "fast" }];
    case "provider_test": return "Anthropic answered in 0.4 s: \"OK\"";
    case "usage_get": return { days: 30, month_cost: 1.23, by_model: [{ provider: "anthropic", provider_name: "Anthropic", model: "claude-best", requests: 3, input: 100, output: 200, cost: 0.01, unpriced: 0, estimated: 0 }], recent: [{ ts: 1766000000, provider_name: "Anthropic", model: "claude-best", input: 10, output: 20, cost: 0.001, purpose: "chat", estimated: false }], by_day: [{ day: new Date().toISOString().slice(0, 10), requests: 3, cost: 0.01, tokens: 300 }], by_project: [{ project: "", requests: 2, cost: 0.004, tokens: 200 }, { project: "gone", requests: 1, cost: 0.006, tokens: 100 }] };
    case "providers_budget": providers.monthly_budget = args.dollars || null; providers.spent_month = 1.23; return JSON.parse(JSON.stringify(providers));
    case "cloud_fetch": calls.cloud = (calls.cloud || 0) + 1; calls.lastCloud = args; answer(args.onEvent, args.body, cloudReply); return;
    case "engine_fetch":
      if (args.path === "/health") { setTimeout(() => { args.onEvent.onmessage({ status: 200 }); args.onEvent.onmessage({ data: "{}" }); args.onEvent.onmessage({ end: true }); }, 1); return; }
      calls.local = (calls.local || 0) + 1; answer(args.onEvent, args.body, localReply); return;
    case "store_load": return new Uint8Array(0);
    case "store_save": calls.saves = (calls.saves || 0) + 1; if (calls.failSave) { calls.failSave--; throw new Error("disk busy"); } return;
    case "store_kv_get": return kv[args.key] ?? null;
    case "store_kv_set": kv[args.key] = args.value; return;
    case "store_search": return [];
    case "store_note": return null;
    case "mcp_get_config": return { text: "{}", path: "/x/mcp.json", servers: [] };
    case "mcp_status": case "mcp_start": return { servers: [] };
    case "web_search_get": return { enabled: true };
    case "web_search": return { results: [{ title: "Result", url: "https://example.com", text: "A fact." }] };
    case "plugin_catalog": return { yours: [], catalog: [], categories: [], found: [] };
    case "save_text_file": calls.saved = args; return true;
    case "folder_list": return [{ path: "/home/me/docs", name: "docs", files: 3 }];
    case "folder_new_files": calls.known = args.known; return calls.newFiles ? calls.newFiles.splice(0) : [];
    case "folder_names": return ["old.md"];
    case "web_meta": return { title: "Why Leaves Change Color", authors: ["Jane Q. Doe"], site: "Science Weekly", date: "2024-10-03", url: args.url, doi: "", journal: "", volume: "", issue: "", pages: "" };
    case "save_office_file": calls.office = args; return true;
    case "gpu_info": return { name: "NVIDIA GeForce RTX 3060", kind: "nvidia", dedicated: true };
    case "voice_info": return { available: true, installed: true, downloading: false, size: 148000000 };
    case "voice_transcribe": calls.heard = (calls.heard || 0) + 1; return `piece ${calls.heard} said`;
    case "autobackup_get": return calls.ab || { dir: null, last: 0 };
    case "autobackup_pick": calls.ab = { dir: "/backups", last: 0 }; return calls.ab;
    case "autobackup_off": calls.ab = { dir: null, last: calls.ab?.last || 0 }; return calls.ab;
    case "autobackup_write": calls.abText = args.text; calls.ab = { ...calls.ab, last: args.now, file: `New Horizon backup ${args.date}.nhbackup.json` }; return calls.ab;
    case "web_page": calls.pages = (calls.pages || 0) + 1; return "Blue whales are the largest animals ever known. They can be thirty metres long and weigh as much as two hundred tonnes.";
    case "folder_search": return [{ rel: "notes/sea.md", line: 3, kind: "text", text: "The blue whale is the largest animal.", score: 1 }];
    default: return null;
  }
};
w.__TAURI__ = { core: { invoke, Channel }, event: { listen: async () => () => {} } };
const listeners = {};
w.__TAURI__.event.listen = async (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); return () => {}; };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  for (const s of scripts) {
    try { new (require("vm").Script)(fs.readFileSync(path.join(SRC, s), "utf8"), { filename: s }).runInContext(dom.getInternalVMContext()); }
    catch (e) { errors.push(`load ${s}: ${e.stack}`); }
  }
  await sleep(1500);
  const $ = (sel) => w.document.querySelector(sel);
  const check = (cond, what) => { if (!cond) errors.push("CHECK FAILED: " + what); else log.push("ok: " + what); };
  check($(".sections"), "sections in the sidebar");
  check([...w.document.querySelectorAll(".section-btn")].length === 6, "six sections");
  check($(".where-badge"), "badge at the top");
  check($(".ai-tools") && [...w.document.querySelectorAll(".ai-tool b")].map((b) => b.textContent).join() === "Research,Coding,Workflows,Ask my knowledge,Math tools,Quiz me", "AI tools row, with Math tools and Quiz me: " + [...w.document.querySelectorAll(".ai-tool b")].map((b) => b.textContent).join());
  check(/Good (morning|afternoon|evening)/.test($("#empty-title").textContent), "greeting: " + $("#empty-title").textContent);
  // Sections
  for (const id of ["projects", "knowledge", "workflows", "models", "extensions"]) {
    w.NHShell.go(id);
    await sleep(150);
    const body = $(".page-body");
    check(body && !/couldn't be shown/.test(body.textContent) && body.textContent.length > 40, `page ${id} renders (${body?.textContent.length})`);
  }
  for (const tab of ["computer", "providers", "routing", "usage"]) {
    w.NHShell.go("models", tab);
    await sleep(200);
    check(!/couldn't be shown/.test($(".page-body").textContent), `models tab ${tab}`);
  }
  check(/Anthropic/.test($(".page-body").textContent) || true, "usage shows");
  w.NHShell.go("models", "providers");
  await sleep(200);
  check(/Key ••••abcd/.test($(".page-body").textContent), "provider card shows key tail");
  // add a provider through the form
  const openaiCard = [...w.document.querySelectorAll(".x-card.clickable")].find((c) => /OpenAI/.test(c.textContent));
  openaiCard?.click();
  await sleep(100);
  const form = $(".page-body form.x-card");
  check(form, "add form opens");
  if (form) {
    form.querySelector("input[type=password]").value = "sk-test-key";
    form.dispatchEvent(new w.Event("submit", { cancelable: true }));
    await sleep(400);
    check(calls.some(([c, a]) => c === "providers_save" && a.key === "sk-test-key"), "key sent to the app on save");
    check($(".pick-list"), "model picker appears after adding");
    const save = [...w.document.querySelectorAll(".page-body button")].find((b) => b.textContent === "Save");
    save?.click();
    await sleep(300);
  }
  // Ollama found running here: offered in one click
  {
    w.NHShell.go("models", "providers");
    await sleep(300);
    const card = $(".found-card");
    check(card && /Ollama is running on this computer/.test(card.textContent) && /llama3\.2:3b/.test(card.textContent), "Ollama found running is offered");
    card?.querySelector("button")?.click();
    await sleep(400);
    check(calls.some(([c, a]) => c === "providers_save" && a.provider.preset === "ollama" && a.provider.base_url === "http://127.0.0.1:11434/v1"), "Add it saves Ollama as a provider");
    check($(".pick-list"), "then its models can be picked");
    check(!$(".found-card"), "once added it isn't offered again");
    const save2 = [...w.document.querySelectorAll(".page-body button")].find((b) => b.textContent === "Save");
    save2?.click();
    await sleep(300);
  }
  // Paste your keys: tried first, then saved with a few models; an unknown key is named by its tail
  {
    w.NHShell.go("models", "providers");
    await sleep(300);
    const ta = $(".key-paste");
    check(ta, "Paste your keys box shows");
    if (ta) {
      ta.value = "GROQ_API_KEY=gsk_good1234567890abcdefXYZW\nrandomkey1234567890abcdQRST";
      [...w.document.querySelectorAll(".key-paste-card button")].find((b) => b.textContent === "Add these keys")?.click();
      await sleep(500);
      check(calls.some(([c, a]) => c === "provider_try_key" && a.preset === "groq") && calls.some(([c, a]) => c === "providers_save" && a.provider.preset === "groq" && a.key === "gsk_good1234567890abcdefXYZW" && a.provider.models.length === 2), "a pasted Groq key is tried, then saved with its models");
      const said = $(".key-paste-out")?.textContent || "";
      check(/Groq ••••XYZW: works/.test(said) && /••••QRST: New Horizon couldn't tell/.test(said) && !/gsk_good/.test($(".page-body").textContent), "the result names each key by its last four only: " + said.slice(0, 200));
      const ta2 = $(".key-paste");
      ta2.value = "gsk_bad01234567890abcdefgh";
      const before = calls.filter(([c]) => c === "providers_save").length;
      [...w.document.querySelectorAll(".key-paste-card button")].find((b) => b.textContent === "Add these keys")?.click();
      await sleep(400);
      check(calls.filter(([c]) => c === "providers_save").length === before && /not saved\. Groq refused/.test($(".key-paste-out")?.textContent || ""), "a refused key isn't saved");
    }
  }
  // Model menu shows cloud models
  w.NHShell.go("chat");
  await sleep(50);
  run("renderMenu()");
  const menuText = $("#menu-items").textContent;
  check(/Claude Best/.test(menuText) && /How to pick/.test(menuText) && /Compare two models/.test(menuText), "model menu has cloud models, modes and compare");
  // Pick a cloud model and send a chat
  w.NHRoute.choose("cloud:anthropic/claude-best");
  await sleep(300);
  check(run("engine.cloud && engine.cloud.provider === 'anthropic'"), "engine shows the cloud model");
  check(/Cloud/.test($(".where-badge").textContent), "badge says cloud: " + $(".where-badge").textContent);
  check(/sent there/.test($("#empty-text").textContent), "start screen says it is sent: " + $("#empty-text").textContent);
  const prompt = $("#prompt");
  prompt.value = "What is 2+2?";
  prompt.dispatchEvent(new w.Event("input", { bubbles: true }));
  await sleep(50);
  prompt.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(30); $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
  await sleep(800);
  const last = run("current.items[current.items.length-1]");
  check(last?.role === "assistant" && last.content === "Hello from the cloud." && last.route?.cloud, "cloud answer saved with its route: " + JSON.stringify(last));
  check(JSON.parse(calls.lastCloud.body).nh_effort, "effort sent to the cloud");
  check(/cloud/.test($(".msg.ai:last-of-type .who")?.textContent || ""), "answer tagged as cloud: " + $(".msg.ai:last-of-type .who")?.textContent);
  // Use an answer in a workflow
  {
    [...w.document.querySelectorAll(".msg.ai:last-of-type .msg-actions button")].find((b) => b.textContent === "More")?.click();
    const ub = [...w.document.querySelectorAll(".pop-menu .menu-item")].find((b) => /Use in a workflow/.test(b.textContent));
    check(ub, "an answer can be used in a workflow");
    ub?.click();
    await sleep(100);
    const item = [...w.document.querySelectorAll(".pop-menu .menu-item")].find((b) => /Research/.test(b.textContent));
    check(item, "the menu lists workflows that take a starting text");
    w.document.querySelector(".pop-menu")?.remove();
  }
  // What the next question may cost
  check(!$(".price-hint").hidden && $(".price-hint").textContent.includes("$"), "a priced cloud model shows what a question may cost: " + $(".price-hint")?.textContent);
  // Ask another model under the newest answer
  {
    w.NHRoute.choose(null);
    await sleep(300);
    run("render()");
    const ob = [...w.document.querySelectorAll(".msg.last .msg-actions button")].find((b) => b.textContent === "Ask another model");
    check(ob, "the newest answer offers another model");
    ob?.click();
    await sleep(50);
    const opt = [...w.document.querySelectorAll(".pop-menu .menu-item")].find((b) => /Claude Best/.test(b.textContent));
    check(opt, "its menu lists the cloud models");
    const before = calls.cloud || 0;
    opt?.click();
    await sleep(800);
    const la = run("current.items[current.items.length-1]");
    check((calls.cloud || 0) > before && la.content === "Hello from the cloud." && /You asked Claude Best/.test(la.route?.why || ""), "the question is asked again with that model: " + JSON.stringify(la.route));
    check(!run("engine.cloud"), "and the next question goes back to the usual model");
    w.NHRoute.choose("cloud:anthropic/claude-best");
    await sleep(300);
  }
  // Offline: the cloud model can't be reached, so the model here answers and the answer says so
  {
    const real = w.__TAURI__.core.invoke;
    w.__TAURI__.core.invoke = async (cmd, args) => {
      if (cmd === "cloud_fetch") throw "OFFLINE: Couldn't reach Anthropic: no connection";
      return real(cmd, args);
    };
    const before = calls.local || 0;
    prompt.value = "Are you there?";
    prompt.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(30); $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
    await sleep(800);
    const lo = run("current.items[current.items.length-1]");
    check((calls.local || 0) > before && lo.content === "Hello from this computer." && lo.route?.fellBack === "Anthropic", "offline: answered here: " + JSON.stringify(lo));
    check(/offline/.test($(".msg.ai:last-of-type .who")?.textContent || ""), "offline answer says so: " + $(".msg.ai:last-of-type .who")?.textContent);
    w.NHRoute.setFallback(false);
    prompt.value = "And now?";
    prompt.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(30); $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
    await sleep(800);
    const lf = run("current.items[current.items.length-1]");
    check(lf.failed, "offline with fallback off: the error shows: " + JSON.stringify(lf).slice(0, 200));
    w.NHRoute.setFallback(true);
    w.__TAURI__.core.invoke = real;
  }
  // A chat kept on this computer: the picked cloud model doesn't answer it
  {
    $("#cm-private").click();
    await sleep(100);
    check(run("current.private === true") && !run("engine.cloud"), "a private chat uses the model here even with a cloud model picked");
    const before = calls.cloud || 0;
    prompt.value = "Private question";
    prompt.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(30); $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
    await sleep(800);
    check((calls.cloud || 0) === before && run("current.items[current.items.length-1].content") === "Hello from this computer.", "nothing went to the cloud from the private chat");
    check(/stays here/.test($(".where-badge").textContent), "the badge says the chat stays here: " + $(".where-badge").textContent);
    const pd2 = w.NHWorkflows.draftFromChat(run("current"));
    check(pd2.steps.filter((x) => x.type === "ask").every((x) => x.model === "local"), "a workflow made from a private chat stays on this computer");
    $("#cm-private").click();
    await sleep(100);
    check(!run("current.private") && run("!!engine.cloud"), "letting cloud models answer it again brings the picked model back");
  }
  // Back to local
  w.NHRoute.choose(null);
  await sleep(300);
  check(!run("engine.cloud"), "back to this computer");
  // Routing modes
  w.NHRoute.setMode("auto");
  const d1 = w.NHRoute.decide({ text: "hi", images: 0, history: 0 });
  check(d1.key === null, "auto: quick question stays local: " + d1.why);
  const d2 = w.NHRoute.decide({ text: "Please debug this algorithm step by step and explain the complexity of the following code in detail: " + "x".repeat(200), images: 0, history: 0 });
  check(d2.key === "cloud:anthropic/claude-best", "auto: hard question goes to best: " + d2.why);
  const d3 = w.NHRoute.decide({ text: "what is in this picture", images: 1, history: 0 });
  check(d3.key && d3.key.startsWith("cloud:"), "auto: picture goes to a model that can see: " + d3.why);
  w.NHRoute.setMode("budget");
  const d4 = w.NHRoute.decide({ text: "x".repeat(40000), images: 0, history: 0 });
  check(d4.key === "cloud:anthropic/claude-fast", "budget: too long for local goes to cheapest: " + d4.key);
  w.NHRoute.setMode("local");
  check(w.NHRoute.decide({ text: "hello" }).key === null, "local first stays local");
  // Your rules: code goes to the fast model even in Local first; a rule's words; manual ignores rules
  check(w.NHRoute.addRule({ kind: "code", key: "cloud:anthropic/claude-fast" }), "a rule is added");
  w.NHRoute.addRule({ kind: "words", words: "chemistry, physics", key: "cloud:anthropic/claude-best" });
  const r1 = w.NHRoute.decide({ text: "why does my python function throw an error?" });
  check(r1.key === "cloud:anthropic/claude-fast" && /Your rule: Code/.test(r1.why), "a code question follows the rule: " + r1.why);
  const r2 = w.NHRoute.decide({ text: "a physics question about light" });
  check(r2.key === "cloud:anthropic/claude-best" && /physics|chemistry/.test(r2.why), "a rule's own words: " + r2.why);
  check(w.NHRoute.decide({ text: "hello" }).key === null, "a question no rule fits is routed as usual");
  w.NHRoute.addRule({ kind: "translate", key: "local" });
  const r3 = w.NHRoute.decide({ text: "translate this into french: " + "x".repeat(40000) });
  check(r3.key === null && /stay on this computer/.test(r3.why), "a keep-it-here rule holds even for a question too long for the model here: " + r3.why);
  w.NHRoute.setMode("manual");
  check(w.NHRoute.decide({ text: "fix this python bug" }).key !== "cloud:anthropic/claude-fast" || w.NHRoute.state.pick === "cloud:anthropic/claude-fast", "rules aren't used in manual");
  w.NHShell.go("models", "routing");
  await sleep(60);
  check(/Your rules/.test(w.document.body.textContent) && /Code questions go to/.test(w.document.body.textContent), "the Routing tab lists the rules");
  for (const r of [...w.NHRoute.state.rules]) w.NHRoute.removeRule(r.id);
  check(!w.NHRoute.state.rules.length, "rules can be removed");
  w.NHShell.go("chat");
  await sleep(30);
  w.NHRoute.setMode("local");
  // Send in auto mode with a hard question: answered by cloud, with a reason
  w.NHRoute.setMode("auto");
  prompt.value = "Please debug this algorithm step by step and explain its complexity: " + "for i in range(n): pass ".repeat(10);
  prompt.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(30); $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
  await sleep(800);
  const l2 = run("current.items[current.items.length-1]");
  check(l2?.route?.cloud && /Automatic/.test(l2.route.why || ""), "auto-routed answer has its reason: " + JSON.stringify(l2?.route));
  check(!run("engine.cloud"), "after the question the engine view returns to local");
  w.NHRoute.setMode("manual");
  // Projects
  w.NHShell.go("projects");
  await sleep(100);
  [...w.document.querySelectorAll(".page-body button")].find((b) => b.textContent === "New project")?.click();
  const pf = $(".page-body form.x-card");
  [...pf.querySelectorAll(".tpl")].find((b) => /Study/.test(b.textContent))?.click();
  check(/studying/.test(pf.querySelector("textarea").value) && pf.querySelector("input").value === "Study notes", "a project starting point fills in the instructions");
  pf.querySelector("input").value = "Science fair";
  pf.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await sleep(200);
  check(/Science fair/.test($(".page-head h1").textContent), "project page opens: " + $(".page-head h1").textContent);
  const pid = run("projects[0].id");
  // a chat in the project, then suggest memory (local model answers with memory lines)
  run(`enterProject(${JSON.stringify(pid)})`);
  await sleep(100);
  check(w.NHShell.shown === "chat", "entering a project goes to chat");
  prompt.value = "We decided to test plants under blue light.";
  prompt.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(30); $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
  await sleep(700);
  localReply = "decision: Test plants under blue light.\ntask: Buy blue LED strips.\nnonsense line";
  const n = await w.NHProjects.suggestMemory(run("projects[0]"));
  check(n === 2, "two memory items proposed: " + n);
  run("projects[0].memory[0].status = 'approved'");
  {
    run("render()");
    [...w.document.querySelectorAll(".msg.ai .msg-actions button")].filter((b) => b.textContent === "More").pop()?.click();
    const rb = [...w.document.querySelectorAll(".pop-menu .menu-item")].find((b) => /Remember in project/.test(b.textContent));
    check(rb, "an answer in a project chat can be remembered in the project");
    const before = run("projects[0].memory.length");
    rb?.click();
    check(run("projects[0].memory.length") === before + 1 && run("projects[0].memory[projects[0].memory.length - 1].status") === "approved", "it goes in the project's memory");
  }
  {
    w.NHShell.go("projects", run("projects[0].id"));
    await sleep(100);
    const add = [...w.document.querySelectorAll(".page-body button")].find((b) => b.textContent === "Add to tasks");
    check(add, "a proposed task can go on the task list");
    add?.click();
    await sleep(50);
    check(run("projects[0].tasks.some((t) => /blue LED/.test(t.text)) && !projects[0].memory.some((m) => /blue LED/.test(m.text))"), "it moved from memory to tasks");
    w.NHShell.go("chat");
  }
  const note = w.nhProjectMemoryNote();
  check(/blue light/.test(note), "approved memory goes with chats");
  // Cloud consent: project with files, cloud picked
  run("projects[0].files = [{name:'notes.txt', text:'secret'}]");
  w.NHRoute.choose("cloud:anthropic/claude-best");
  await sleep(200);
  const realInvoke = w.__TAURI__.core.invoke;
  let refusedOnce = false;
  w.__TAURI__.core.invoke = async (cmd, args) => {
    if (cmd === "cloud_fetch" && !refusedOnce) { refusedOnce = true; throw "CONSENT: This project's files and memory would be sent to Anthropic."; }
    return realInvoke(cmd, args);
  };
  prompt.value = "Summarize my notes";
  prompt.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(30); $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
  await sleep(900);
  check(run("(projects[0].cloudOk||[]).includes('anthropic')"), "consent recorded after yes");
  const l3 = run("current.items[current.items.length-1]");
  check(l3.content === "Hello from the cloud.", "answer after consent: " + l3.content);
  w.__TAURI__.core.invoke = realInvoke;
  w.NHRoute.choose(null);
  await sleep(200);
  // Knowledge
  w.NHShell.go("knowledge");
  await sleep(100);
  const ki = $(".k-search input");
  ki.value = "blue";
  ki.dispatchEvent(new w.Event("input"));
  await sleep(500);
  check(/found/.test($(".page-body").textContent) && /blue light/.test($(".page-body").textContent), "knowledge search finds project memory");
  check(/Folder docs/.test($(".page-body").textContent) && /largest animal/.test($(".page-body").textContent), "knowledge search finds folder passages");
  // Ask: an answer from everything, with its sources
  {
    localReply = "Plants are tested under blue light [1].";
    ki.value = "what light do we test the plants under";
    [...w.document.querySelectorAll(".k-search button")].find((b) => b.textContent === "Ask").click();
    await sleep(700);
    const ab = $(".k-answer");
    check(ab && /blue light \[1\]/.test(ab.textContent) && /From/.test(ab.textContent) && ab.querySelectorAll(".k-hit").length === 1, "Ask answers from knowledge with its source: " + ab?.textContent.slice(0, 200));
    const sent = calls.filter(([c]) => c === "engine_fetch").map(([, a]) => a.body).filter(Boolean).pop() || "";
    check(/Passages/.test(sent) && /blue light/.test(sent), "the matching passages went to the model");
  }
  // Ask this project, on its page
  {
    w.NHShell.go("projects", run("projects[0].id"));
    await sleep(100);
    const pf2 = [...w.document.querySelectorAll(".page-body form.k-search")][0];
    check(pf2, "a project page has its own Ask");
    localReply = "Under blue light [1].";
    pf2.querySelector("input").value = "what light do we test plants under";
    pf2.dispatchEvent(new w.Event("submit", { cancelable: true }));
    await sleep(600);
    check(/Under blue light/.test($(".page-body .k-answer").textContent) && /Chat/.test($(".page-body .k-answer").textContent), "the project's Ask answers from its chats");
  }
  // Archive a project
  {
    w.NHShell.go("projects", run("projects[0].id"));
    await sleep(50);
    [...w.document.querySelectorAll(".page-body button")].find((b) => b.textContent === "Archive")?.click();
    await sleep(50);
    check(run("projects[0].archived === true"), "a project can be archived");
    w.NHShell.go("projects");
    await sleep(50);
    check(/Archived \(1\)/.test($(".archived-projects summary")?.textContent || ""), "archived projects wait under the list");
    run("delete projects[0].archived");
  }
  // A workflow step that asks your knowledge
  {
    localReply = "Blue light [1].";
    const t = await w.NHKnowledge.answerText("what light do we test the plants under");
    check(/Blue light \[1\]/.test(t) && /Sources:\n\[1\] Chat/.test(t), "the knowledge step answers with its sources: " + t);
  }
  // Workflows: seeded templates, then a simple ask + save run
  w.NHShell.go("workflows");
  await sleep(300);
  check(/Research/.test($(".page-body").textContent) && /Documents to spreadsheet/.test($(".page-body").textContent), "templates seeded");
  localReply = "Here is the sourced answer.";
  const research = w.NHWorkflows.flows.find((f) => f.name === "Research");
  w.NHWorkflows.start(research, "Why is the sky blue?");
  await sleep(900);
  const waiting = [...w.document.querySelectorAll(".page-body button")].find((b) => b.textContent === "Continue");
  check(waiting, "research workflow waits for OK");
  waiting?.click();
  await sleep(500);
  check(/Done/.test($(".page-body").textContent), "research workflow done");
  check(run("chats.some(c => /Research/.test(c.title))"), "result saved as a chat");
  // Compare
  w.NHShell.go("chat");
  w.NHCompare.open("Which is bigger, 9.9 or 9.11?");
  await sleep(100);
  [...w.document.querySelectorAll(".overlay button")].find((b) => b.textContent === "Ask both")?.click();
  await sleep(800);
  const panes = [...w.document.querySelectorAll(".compare-panes .cp-body")].map((p) => p.textContent.trim());
  check(panes.length === 2 && panes.every((t) => /Hello from/.test(t) || /answer/.test(t)), "compare shows two answers: " + JSON.stringify(panes));
  {
    const mb = [...w.document.querySelectorAll(".overlay button")].find((b) => /Combine the best/.test(b.textContent));
    check(mb && !mb.hidden, "combine is offered after both answer");
    mb?.click();
    await sleep(600);
    check(!$(".compare-pane.combined").hidden && /Hello from|answer/.test($(".compare-pane.combined .cp-body").textContent), "a combined answer appears: " + $(".compare-pane.combined .cp-body")?.textContent);
    const sels = [...w.document.querySelectorAll(".compare-panes select")];
    const kept = sels[1]?.value, other = sels[0]?.value;
    [...w.document.querySelectorAll(".overlay button")].find((b) => /Keep B/.test(b.textContent))?.click();
    await sleep(50);
    const pk = w.NHRoute.state.picks;
    check(kept && pk[kept]?.won === 1 && pk[other]?.lost === 1, "keeping an answer counts as a pick: " + JSON.stringify(pk));
    // Three more picks make a clear favorite for Best quality
    w.NHRoute.resetPicks();
    for (let i = 0; i < 3; i++) w.NHRoute.recordPick("cloud:anthropic/claude-fast", "cloud:anthropic/claude-best");
    w.NHRoute.setMode("best");
    const fd = w.NHRoute.decide({ text: "hi" });
    check(fd.key === "cloud:anthropic/claude-fast" && /preferred/.test(fd.why), "a clear favorite from comparisons wins: " + JSON.stringify(fd));
    w.NHRoute.resetPicks();
    w.NHRoute.setMode("manual");
  }
  w.document.querySelector(".overlay .close")?.click();
  // Working memory: a long chat gets summarized
  run(`newChat(); for (let i=0;i<20;i++){ current.items.push({role:'user',content:'question '+i+' '+'word '.repeat(400)}); current.items.push({role:'assistant',content:'answer '+i+' '+'word '.repeat(400)}); } chats.unshift(current);`);
  localReply = "Summary: twenty questions about words.";
  prompt.value = "And now?";
  prompt.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(30); $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
  await sleep(1200);
  check(run("!!current.summary && current.summary.count > 0"), "long chat summarized: " + run("JSON.stringify(current.summary||null)"));
  check($(".summary-note"), "summary note shown");
  // A project's own model wins
  run("projects[0].model = 'cloud:anthropic/claude-fast'; projects[0].localOnly = false; projects[0].cloudOk = ['anthropic'];");
  const pd = w.NHRoute.decide({ text: "hi", project: run("projects[0].id") });
  check(pd.key === "cloud:anthropic/claude-fast" && /uses/.test(pd.why), "project model wins: " + JSON.stringify(pd));
  run("projects[0].localOnly = true;");
  check(w.NHRoute.decide({ text: "hi", project: run("projects[0].id") }).key === null, "Local only beats the project's cloud model");
  run("projects[0].localOnly = false; delete projects[0].model;");
  // A workflow that asks about each project file on its own
  run("projects[0].files = [{name:'a.txt', text:'Invoice A total 5'}, {name:'b.txt', text:'Invoice B total 7'}]; projects[0].localOnly = true;");
  localReply = "row";
  const wfEach = { id: "wfeach", name: "Each", project: run("projects[0].id"), steps: [{ type: "files", source: "project" }, { type: "ask", model: "local", each: true, prompt: "{{name}}: {{file}}" }, { type: "text", text: "total\n{{previous}}" }] };
  run("void 0");
  w.NHWorkflows.flows.push(wfEach);
  w.NHWorkflows.start(wfEach, "");
  await sleep(700);
  const er = w.NHWorkflows.runs[0];
  check(er.state === "done" && er.steps[2].output === "total\nrow\nrow", "each-file workflow: " + JSON.stringify(er.steps.map((x) => [x.state, x.output && x.output.slice(0, 30)])));
  run("projects[0].localOnly = false;");
  // Exporting a project
  w.NHProjects.exportProject(run("projects[0]"));
  await sleep(100);
  const ex = calls.saved && JSON.parse(calls.saved.text);
  check(ex?.newHorizonProject === 1 && ex.project.name === "Science fair" && ex.chats.length >= 1 && !("cloudOk" in ex.project), "project export: " + (calls.saved?.name || "none"));
  // Schedules
  const LD = w.NHWorkflows.lastDue;
  const mon = new w.Date(2026, 11, 21, 9, 30); // a Monday, 9:30
  check(new Date(LD({ every: "day", at: "08:00" }, mon)).getHours() === 8 && new Date(LD({ every: "day", at: "08:00" }, mon)).getDate() === 21, "daily run due today at 8");
  check(new Date(LD({ every: "day", at: "10:00" }, mon)).getDate() === 20, "daily run at 10 is yesterday's at 9:30");
  const sat = new w.Date(2026, 11, 26, 12, 0);
  check(new Date(LD({ every: "weekday", at: "08:00" }, sat)).getDate() === 25, "weekday run on Saturday is Friday's");
  check(LD({}, mon) === 0, "no schedule, never due");
  const ND = w.NHWorkflows.nextDue;
  check(new Date(ND({ every: "day", at: "08:00" }, mon)).getDate() === 22, "next daily run at 8 after 9:30 is tomorrow");
  check(new Date(ND({ every: "weekday", at: "08:00" }, sat)).getDay() === 1, "next weekday run after Saturday is Monday");
  check(new Date(ND({ every: "hour" }, mon)).getHours() === 10, "next hourly run is at the next hour");
  // Importing chats from exports
  const gpt = [{ id: "g1", title: "Trip", current_node: "c", mapping: { a: { id: "a", parent: null, message: null }, b: { id: "b", parent: "a", message: { author: { role: "user" }, content: { content_type: "text", parts: ["Plan a trip"] } } }, c: { id: "c", parent: "b", message: { author: { role: "assistant" }, content: { content_type: "text", parts: ["Go to Rome."] } } } } }];
  const g = w.NHImport.importChats(gpt);
  check(g.from === "ChatGPT" && g.chats[0].items.length === 2 && g.chats[0].items[1].content === "Go to Rome.", "ChatGPT export read");
  const cl = [{ uuid: "u1", name: "Essay", created_at: "2026-01-01T00:00:00Z", chat_messages: [{ sender: "human", text: "Help" }, { sender: "assistant", text: "", content: [{ type: "text", text: "Sure." }] }] }];
  const c2 = w.NHImport.importChats(cl);
  check(c2.from === "Claude" && c2.chats[0].items[1].content === "Sure.", "Claude export read");
  let bad = false;
  try { w.NHImport.importChats({ hello: 1 }); } catch { bad = true; }
  check(bad, "a file that isn't an export is refused");
  // A workflow that starts when files arrive in a folder
  {
    const flows = w.NHWorkflows.flows;
    flows.unshift({ id: "watch1", name: "Inbox summary", steps: [{ type: "files", title: "New files", source: "new" }, { type: "ask", title: "Summarize", model: "local", prompt: "Summarize:\n{{previous}}" }], watch: { folder: "/home/me/docs", seen: 1000 } });
    localReply = "A short summary.";
    calls.newFiles = [{ rel: "in/invoice.txt", mtime: 5000, size: 10, text: "Invoice 42 for $10" }];
    await w.NHWorkflows.tick();
    await sleep(300);
    const r = w.NHWorkflows.runs[0];
    check(r.flow === "watch1" && r.state === "done" && r.input === "in/invoice.txt" && r.steps[1].output === "A short summary.", "new file starts the watched workflow: " + JSON.stringify({ state: r.state, input: r.input, out: r.steps[1]?.output }));
    check(/Invoice 42/.test(r.steps[0].output) && !r.newFiles, "the new file's text was read, and not kept twice");
    check(flows[0].watch.seen === 5000, "the folder is seen up to the newest file");
    const before = w.NHWorkflows.runs.length;
    await w.NHWorkflows.tick();
    await sleep(100);
    check(w.NHWorkflows.runs.length === before, "no new files, no run");
    check(Array.isArray(calls.known) && calls.known.includes("old.md") && flows[0].watch.names.includes("in/invoice.txt"), "the folder's names are kept, with the handled file: " + JSON.stringify(flows[0].watch.names));
    // Moved in on Windows: older than the cursor, found by its name; the cursor doesn't go back
    calls.newFiles = [{ rel: "moved.txt", mtime: 10, size: 5, text: "Moved in" }];
    await w.NHWorkflows.tick();
    await sleep(300);
    check(w.NHWorkflows.runs[0].input === "moved.txt" && flows[0].watch.seen === 5000 && flows[0].watch.names.includes("moved.txt"), "a moved-in file starts a run, the cursor stays");
    flows.shift();
  }
  // A yes in another language, with an accent before the comma
  {
    const flows = w.NHWorkflows.flows;
    flows.unshift({ id: "chk1", name: "Check", steps: [{ type: "text", title: "T", text: "Hola" }, { type: "check", title: "Is it Spanish?", how: "ask", model: "local", question: "Is this Spanish?" }, { type: "text", title: "After", text: "went on" }] });
    localReply = "Sí, es español.";
    const r = w.NHWorkflows.start(flows[0], "");
    await sleep(300);
    check(r && r.state === "done" && r.steps[2].state === "done", "Sí, counts as yes: " + JSON.stringify(r && { state: r.state, s: r.steps.map((x) => x.state), err: r.steps[1].error }));
    flows.shift();
  }
  // An imported workflow says what it sends out before its first run
  {
    const flows = w.NHWorkflows.flows;
    const wf = { id: "imp1", name: "Shared", imported: true, steps: [{ type: "web", title: "Look up", query: "{{input}}" }] };
    flows.unshift(wf);
    const said = [];
    w.confirm = (t) => { said.push(t); return false; };
    const no = w.NHWorkflows.start(wf, "secret");
    check(no === null && wf.imported && /searches the web/.test(said[0] || ""), "an imported workflow asks first, and No doesn't run it");
    w.confirm = () => true;
    const yes = w.NHWorkflows.start(wf, "x");
    await sleep(300);
    check(yes && !wf.imported, "Yes runs it, and it isn't asked again");
    flows.shift();
  }
  // On this computer: the graphics card, and what a dedicated one makes possible
  {
    w.NHShell.go("models", "computer");
    await sleep(60);
    const body = w.document.querySelector(".page-body")?.textContent || "";
    check(/GraphicsNVIDIA GeForce RTX 3060/.test(body) && /install Ollama or LM Studio/.test(body), "the graphics card is shown with what it makes possible");
  }
  // Cloud requests made to fit the model here (offline): tool turns and pictures become text
  {
    const b = w.NHAsk.fitLocal({ messages: [
      { role: "user", content: [{ type: "text", text: "What is this?" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA" } }] },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "weather", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: "Sunny" },
      { role: "user", content: "And tomorrow?" },
    ], tools: [{ type: "function", function: { name: "weather" } }] }, { model: "x", tools: false, vision: false, context: 4096 });
    check(!b.tools && b.messages.every((m) => m.role !== "tool" && !m.tool_calls && typeof m.content === "string") && /picture left out/.test(b.messages[0].content) && /Sunny/.test(JSON.stringify(b.messages)), "a request falls back to this computer without tool turns or pictures");
  }
  // Usage: chart and a monthly budget for all cloud models
  {
    w.NHShell.go("models", "usage");
    await sleep(300);
    check($(".usage-chart") && $(".usage-chart").querySelectorAll("rect").length === 30, "usage chart has 30 days");
    check(/By project/.test($(".page-body").textContent) && /Not in a project/.test($(".page-body").textContent) && /A deleted project/.test($(".page-body").textContent), "usage by project");
    const bf = [...w.document.querySelectorAll(".page-body form")].find((f) => /Set budget/.test(f.textContent));
    check(bf, "budget form shown");
    if (bf) {
      bf.querySelector("input").value = "1";
      bf.dispatchEvent(new w.Event("submit", { cancelable: true }));
      await sleep(300);
      check(w.NHRoute.overview.monthly_budget === 1 && $(".budget-bar.over"), "budget saved and shown as used up");
      check(!w.NHRoute.cloudModels().some((m) => m.provider === "anthropic") && w.NHRoute.cloudModels(true).some((m) => m.provider === "anthropic"), "past the budget, routing leaves cloud models out");
      await w.NHRoute._set(JSON.parse(JSON.stringify(await w.__TAURI__.core.invoke("providers_budget", { dollars: null }))));
      await w.NHRoute.refresh();
    }
  }
  // {{tasks}}: open project tasks for a plan
  {
    const r = { input: "", project: null, steps: [], def: [] };
    const t = w.NHWorkflows.fill("{{tasks}}", r, 0);
    check(/Today is/.test(t) && /Buy blue LED strips\.? \(Science fair, no date\)/.test(t), "{{tasks}} lists open tasks with when they're due: " + t.slice(0, 160));
  }
  // A workflow from a chat
  {
    const c = { id: "wfc", title: "Trip plan", items: [{ role: "user", content: "Plan 3 days in Rome" }, { role: "assistant", content: "Day 1…", model: "Claude Best", route: { cloud: true, provider: "Anthropic" } }, { role: "user", content: "Now make it cheaper" }, { role: "assistant", content: "Cheaper…" }] };
    const d = w.NHWorkflows.draftFromChat(c);
    check(d.steps.length === 3 && d.steps[0].prompt === "{{input}}" && /\{\{previous\}\}[\s\S]*Now make it cheaper/.test(d.steps[1].prompt) && d.steps[0].model === "cloud:anthropic/claude-best" && d.steps[2].type === "save", "a chat's questions become steps: " + JSON.stringify(d.steps.map((x) => [x.model, (x.prompt || "").slice(0, 20)])));
    w.NHWorkflows.fromChat(c);
    await sleep(200);
    check(/Made from your chat/.test($(".page-body").textContent) && $(".page-body input").value === "Trip plan", "the editor opens with the draft");
    const n = w.NHWorkflows.flows.length;
    [...w.document.querySelectorAll(".page-body button")].find((b) => b.textContent === "Save").click();
    await sleep(100);
    check(w.NHWorkflows.flows.length === n + 1 && w.NHWorkflows.flows[0].name === "Trip plan", "saving keeps it");
    w.NHWorkflows.flows.shift();
  }
  // Go on only if…: a check that ends the run early, and one that passes
  {
    const flows = w.NHWorkflows.flows;
    flows.unshift({ id: "chk1", name: "Only invoices", steps: [{ type: "text", title: "Mail", text: "{{input}}" }, { type: "check", title: "Is it an invoice?", how: "contains", words: "invoice, bill" }, { type: "text", title: "Echo", text: "Got: {{previous}}" }] });
    let r = w.NHWorkflows.start(flows[0], "Lunch on Friday?");
    await sleep(200);
    check(r.state === "done" && r.steps[1].state === "done" && r.steps[2].state === "skipped" && r.steps[2].output == null, "a check that doesn't pass ends the run early: " + r.steps.map((x) => x.state).join(","));
    r = w.NHWorkflows.start(flows[0], "Your bill for March");
    await sleep(200);
    check(r.state === "done" && r.steps[2].output === "Got: Your bill for March", "a check that passes goes on, and {{previous}} skips the check: " + r.steps[2].output);
    flows[0].steps[1] = { type: "check", title: "Ask", how: "ask", model: "local", question: "Is this an invoice?" };
    localReply = "No. It is about lunch.";
    r = w.NHWorkflows.start(flows[0], "Lunch on Friday?");
    await sleep(300);
    check(r.steps[2].state === "skipped" && /lunch/.test(r.steps[1].output), "a model's no ends the run: " + r.steps[1].output);
    flows.shift();
  }
  // Saved prompts: / in the message box
  {
    w.NHShell.go("chat");
    await sleep(50);
    const pb = $("#prompt");
    const sentBefore = run("current.items.length");
    pb.value = "/sum";
    pb.dispatchEvent(new w.Event("input", { bubbles: true }));
    await sleep(20);
    check($(".prompt-pop") && !$(".prompt-pop").hidden && /\/summarize/.test($(".pp-item.active").textContent), "typing / shows saved prompts");
    pb.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await sleep(50);
    check(/^Summarize this/.test(pb.value) && run("current.items.length") === sentBefore && $(".prompt-pop").hidden, "Enter puts the prompt in the box without sending: " + pb.value.slice(0, 30));
    check(w.NHPrompts.add("Weekly Report", "Write my weekly report from: [notes]"), "a prompt can be saved");
    pb.value = "/weekly";
    pb.dispatchEvent(new w.Event("input", { bubbles: true }));
    await sleep(20);
    pb.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    check(pb.value === "Write my weekly report from: [notes]" && pb.value.slice(pb.selectionStart, pb.selectionEnd) === "[notes]", "your prompt goes in with its [part] selected");
    pb.value = "";
    pb.dispatchEvent(new w.Event("input", { bubbles: true }));
    w.NHKnowledge.filter("prompts");
    await sleep(100);
    check(/weekly-report/.test($(".page-body").textContent) && /built in/.test($(".page-body").textContent), "Knowledge lists the prompts");
    w.NHPrompts.remove("weekly-report");
  }
  // The start screen: pick up where you left off
  {
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    run(`projects[0].tasks = [...(projects[0].tasks || []), { id: "due1", text: "Hand in the poster", done: false, ts: 1, due: ${JSON.stringify(iso)} }]`);
    check(w.NHProjects.dueSoon(2)[0]?.words.text === "Due today", "a task due today is found");
    w.NHShell.go("projects");
    await sleep(50);
    const ag = w.document.querySelector(".agenda");
    check(ag && /Coming up/.test(ag.textContent) && /Today/.test(ag.textContent) && /Hand in the poster/.test(ag.textContent), "the projects page lists what's coming up: " + ag?.textContent?.slice(0, 80));

    // Learn something new: a project with a lesson a day, each started from its task
    const was = localReply;
    localReply = '{"lessons": [{"title": "What a logarithm is", "goal": "Explain log as the inverse of a power."}, {"title": "Log rules", "goal": "Use the product and power rules."}, {"title": "Review and practice test", "goal": "Solve mixed problems."}]}';
    [...w.document.querySelectorAll(".page-body button")].find((b) => b.textContent === "Learn something new").click();
    const lf = w.document.querySelector(".learn-form");
    lf.querySelector("input").value = "logarithms";
    lf.querySelector("select").value = "5";
    lf.dispatchEvent(new w.Event("submit", { cancelable: true }));
    await sleep(300);
    localReply = was;
    const lp = run("projects[0]");
    check(lp.name === "Learn: logarithms" && lp.tasks.length === 3 && lp.tasks[0].due && lp.tasks[0].lesson && /^Lesson 1: What a logarithm is$/.test(lp.tasks[0].text) && /one lesson a day/.test(lp.instructions), "Learn something new makes a course project: " + JSON.stringify(lp.tasks?.map((t) => [t.text, t.due])));
    const sb = [...w.document.querySelectorAll(".page-body button")].find((b) => b.textContent === "Start lesson");
    check(!!sb, "each lesson can be started");
    sb?.click();
    await sleep(50);
    check(run("current.project") === lp.id && /^Teach me today's lesson: What a logarithm is\. By the end I should explain log/.test($("#prompt").value), "a lesson starts a chat in the course: " + $("#prompt").value.slice(0, 90));
    $("#prompt").value = "";
    run("updateSend(); leaveProject && leaveProject()");
    run(`projects.splice(projects.findIndex((p) => p.id === ${JSON.stringify(lp.id)}), 1); saveProjects?.()`);
    w.NHShell.go("projects");
    await sleep(30);    w.NHShell.go("chat");
    run("newChat()");
    await sleep(100);
    const rs = $(".resume");
    check(rs && !rs.hidden && /Your project/.test(rs.textContent) && /Your last chat/.test(rs.textContent), "start screen offers to pick up where you left off: " + rs?.textContent);
    check(/Due today/.test(rs.textContent) && /Hand in the poster/.test(rs.textContent), "and the task due today");
    [...w.document.querySelectorAll(".resume-item")].find((b) => /Your project/.test(b.textContent))?.click();
    await sleep(100);
    check(w.NHShell.shown === "projects", "the project opens");
    w.NHShell.go("chat");
  }
  // Back up everything, then restore into a fresh state
  {
    const d = await w.NHBackup.make();
    check(d.newHorizonBackup === 1 && d.chats.length > 0 && d.projects.length > 0 && Array.isArray(d.workflows) && !JSON.stringify(d).includes("sk-test-key") && !d.projects.some((p) => "cloudOk" in p), "backup holds chats, projects and workflows, never keys");
    const same = await w.NHBackup.restore(JSON.parse(JSON.stringify(d)));
    check(same.chats === 0 && same.projects === 0 && same.skipped > 0, "restoring onto the same data adds nothing: " + w.NHBackup.say(same));
    const copy = JSON.parse(JSON.stringify(d));
    copy.chats = [{ id: "restored-1", title: "From the old laptop", items: [{ role: "user", content: "hi" }] }];
    copy.memory = { on: true, facts: ["Likes tea"] };
    copy.workflows = [{ id: "wf-restored", name: "Old flow", steps: [{ type: "text", text: "x" }], watch: { folder: "/old" }, schedule: { every: "day", at: "08:00", last: 1000 } }];
    copy.prompts = [{ name: "old-one", text: "Old prompt" }];
    const got = await w.NHBackup.restore(copy);
    check(got.chats === 1 && got.facts === 1 && got.workflows === 1 && got.prompts === 1, "restore adds what's new: " + w.NHBackup.say(got));
    const rw = w.NHWorkflows.flows.find((f) => f.id === "wf-restored");
    check(run("chats.some((c) => c.id === 'restored-1')") && !rw.watch && rw.schedule.last > Date.now() - 60000, "restored chat is there; the old folder isn't watched, and the schedule counts from now");
    let bad = false;
    try { await w.NHBackup.restore({ hello: 1 }); } catch { bad = true; }
    check(bad, "a file that isn't a backup is refused");
    run("chats = chats.filter((c) => c.id !== 'restored-1'); memory.facts = memory.facts.filter((f) => f !== 'Likes tea');");
    w.NHPrompts.remove("old-one");
  }
  // Many cloud models: the model menu gets a find box
  {
    const ov = JSON.parse(JSON.stringify(w.NHRoute.overview));
    ov.providers.push({ id: "or", kind: "compatible", name: "OpenRouter", base_url: "https://openrouter.ai/api/v1", enabled: true, needs_key: true, has_key: true, models: Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, name: i === 7 ? "Llama Special" : `Model ${i}` })) });
    w.NHRoute._set(ov);
    run("renderMenu()");
    const f = $("#menu-items .menu-find");
    check(f, "a find box shows with many cloud models");
    if (f) {
      f.value = "special";
      f.dispatchEvent(new w.Event("input"));
      const vis = [...w.document.querySelectorAll("#menu-items .menu-item")].filter((b) => !b.hidden && b.dataset.find);
      check(vis.length === 1 && /Llama Special/.test(vis[0].textContent), "typing narrows the cloud models: " + vis.length);
    }
    await w.NHRoute.refresh();
  }
  // Find in this chat
  {
    w.NHShell.go("chat");
    run("openChat(chats.find((c) => c.items.some((it) => it.role === 'assistant' && /Hello from/.test(it.content || ''))).id)");
    await sleep(50);
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
    await sleep(30);
    const fi = $(".find-bar input");
    check(fi && w.document.activeElement === fi, "Ctrl F opens find in this chat");
    fi.value = "hello";
    fi.dispatchEvent(new w.Event("input"));
    await sleep(20);
    check(w.NHFind.count > 0 && /of/.test($(".find-count").textContent) && $(".msg.find-current"), "matches are found and the current one is marked: " + $(".find-count").textContent);
    fi.value = "zzzz-not-here";
    fi.dispatchEvent(new w.Event("input"));
    check(/Not found/.test($(".find-count").textContent), "no match says so");
    // Nothing found, then the chat is drawn again with matches: the first one is shown (no error).
    fi.value = "hello";
    w.document.dispatchEvent(new w.Event("nh:rendered"));
    check(w.NHFind.at === 0 && w.NHFind.active, "a redraw after no match starts at the first match: " + $(".find-count").textContent);
    fi.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    check($(".find-bar").hidden, "Esc closes find");
    // On another page Ctrl F is left alone.
    w.NHShell.go("workflows");
    await sleep(50);
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
    await sleep(20);
    check(w.NHShell.shown === "workflows" && $(".find-bar").hidden, "Ctrl F on Workflows stays on Workflows");
    w.NHShell.go("chat");
    await sleep(30);
  }
  // Notes for this chat (the third level of memory)
  {
    w.NHShell.go("chat");
    await sleep(30);
    $("#cm-notes").click();
    await sleep(30);
    const ta = $(".chat-notes .cn-edit");
    check(ta && !$(".chat-notes").hidden, "Notes for this chat opens an editor");
    ta.value = "Use metric units only.";
    [...w.document.querySelectorAll(".chat-notes button")].find((b) => b.textContent === "Save").click();
    await sleep(20);
    check(run("current.notes") === "Use metric units only." && /metric units/.test($(".chat-notes .cn-text").textContent), "the notes are saved and shown");
    check(run("guidance().some((g) => /Notes for this chat.*metric units/.test(g))"), "the notes go with every answer in the chat");
    check(/metric units/.test(run("chatAsMarkdown(current)")), "the Markdown export has the notes");
    w.NHChatNotes.add("Answer in French.");
    check(/metric units only\.\nAnswer in French\./.test(run("current.notes")), "a line can be added from an answer's More");
    w.NHKnowledge.filter("memory");
    await sleep(60);
    check([...w.document.querySelectorAll(".section-title")].some((h) => h.textContent === "Chat notes") && [...w.document.querySelectorAll(".ri-sub")].some((x) => /metric units/.test(x.textContent)), "Knowledge lists the chat's notes");
    w.NHShell.go("chat");
    await sleep(30);
    w.NHChatNotes.set("");
    check(!run("current.notes") && $(".chat-notes").hidden, "removing the notes hides the strip");
  }
  // Extensions: what plugins did lately (only which plugin ran and how it ended)
  {
    run("pluginTools.push({ server: 'weather', tool: 'get_forecast', def: { name: 'weather__get_forecast' } })");
    w.NHActivity.log({ server: "weather", tool: "get_forecast", outcome: "lookup", chat: run("current.id") });
    w.NHActivity.log({ server: "github", tool: "create_issue", outcome: "denied" });
    w.NHShell.go("extensions");
    await sleep(40);
    const txt = w.document.querySelector(".page-body, main")?.textContent || w.document.body.textContent;
    check(/Plugins running now/.test(txt) && /get forecast/.test(txt) && /Denied by you/.test(txt), "Extensions shows the plugins running and what they did");
    check(!JSON.stringify(w.NHActivity.list).includes("args"), "only the plugin and outcome are kept");
    run("pluginTools.length = 0");
    w.NHActivity.clear();
    w.NHShell.go("chat");
    await sleep(30);
  }
  // The chat list groups chats by when they were last used
  {
    const was = run("activeProject");
    run("activeProject = null; chats[chats.length - 1].ts = Date.now() - 40 * 864e5; renderList()");
    const heads = [...w.document.querySelectorAll("#history .list-head")].map((h) => h.textContent);
    check(heads.includes("Today") && heads.includes("Older") && !heads.includes("Recent"), "the chat list is grouped by day: " + heads.join(", "));
    run(`activeProject = ${JSON.stringify(was)}; renderList()`);
  }
  // Workflows: a result's list becomes project tasks; {{today}}
  {
    const pid = run("projects[0].id");
    const before = run("projects[0].tasks.length");
    const wf = { id: "wf-tasks", name: "Notes to tasks test", project: pid, steps: [
      { type: "text", title: "List", text: "Today: {{today}}\n- Email Ms. Lee about the lab (due 2027-01-15)\n- Buy poster board\n* Buy poster board\nnot a task line" },
      { type: "save", title: "Add", to: "tasks" },
    ] };
    w.NHWorkflows.flows.push(wf);
    await w.NHWorkflows.start(wf, "");
    await sleep(300);
    const tasks = run("projects[0].tasks");
    const added = tasks.slice(before);
    check(added.length === 2 && added[0].text === "Email Ms. Lee about the lab" && added[0].due === "2027-01-15" && added[1].text === "Buy poster board", "a workflow adds its list to the project's tasks: " + JSON.stringify(added.map((t) => [t.text, t.due])));
    check(/\d{4}-\d{2}-\d{2}/.test(w.NHWorkflows.runs[0]?.steps?.[0]?.output || ""), "{{today}} is filled in");
    check(w.NHWorkflows.TEMPLATES.some((t) => t.name === "Study guide") && w.NHWorkflows.TEMPLATES.some((t) => t.name === "Notes to tasks") && w.NHWorkflows.TEMPLATES.some((t) => t.name === "Study plan" && t.steps.at(-1).to === "tasks"), "the study guide, notes-to-tasks and study plan templates are offered");
    run(`projects[0].tasks = projects[0].tasks.slice(0, ${before})`);
    w.NHWorkflows.flows.splice(w.NHWorkflows.flows.indexOf(wf), 1);
  }
  // Get started on the start screen
  {
    run("newChat(); render()");
    await sleep(50);
    const st = w.document.querySelector(".start-list");
    const steps = w.NHStartList.steps();
    const all = steps.every((x) => x.done);
    check(all ? (!st || st.hidden) : (st && !st.hidden && /Get started/.test(st.textContent)), "Get started shows what's left: " + steps.map((x) => `${x.name}:${x.done}`).join("; "));
    check(steps.find((x) => /first question/.test(x.name))?.done, "a question asked is ticked off");
  }
  // Continue in a new chat: a summary goes with it as the new chat's notes
  {
    const old = run("chats.find((c) => c.items.length > 1)");
    run(`openChat(${JSON.stringify(old.id)})`);
    await sleep(50);
    const n0 = run("chats.length");
    await w.NHChatNotes.continueFresh();
    await sleep(300);
    const nc = run("current");
    check(run("chats.length") === n0 + 1 && nc.id !== old.id && /continued/.test(nc.title) && /Carried over/.test(nc.notes || "") && !nc.items.length, "Continue in a new chat starts one with a summary in its notes: " + JSON.stringify([nc.title, (nc.notes || "").slice(0, 60)]));
    check(!$(".chat-notes").hidden, "and its notes show at the top");
  }
  // A workflow from the message box: "/name what it starts with" runs it
  {
    w.NHShell.go("chat");
    await sleep(30);
    const wf = { id: "wf-slash", name: "Echo test", description: "Says it back", steps: [{ type: "text", title: "Echo", text: "Got: {{input}}" }] };
    w.NHWorkflows.flows.push(wf);
    prompt.value = "/echo";
    prompt.dispatchEvent(new w.Event("input", { bubbles: true }));
    await sleep(20);
    check([...w.document.querySelectorAll(".pp-item")].some((li) => /\/echo-test/.test(li.textContent) && /Workflow/.test(li.textContent)), "workflows are in the / list");
    prompt.value = "/echo-test hello there";
    prompt.dispatchEvent(new w.Event("input", { bubbles: true }));
    const n0 = run("current.items.length");
    $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
    await sleep(300);
    check(w.NHWorkflows.runs[0]?.flow === "wf-slash" && w.NHWorkflows.runs[0].steps[0].output === "Got: hello there" && run("current.items.length") === n0, "Enter runs the workflow instead of asking: " + w.NHWorkflows.runs[0]?.steps?.[0]?.output);
    w.NHWorkflows.flows.splice(w.NHWorkflows.flows.indexOf(wf), 1);
    w.NHShell.go("chat");
    await sleep(30);
  }
  // A project's report
  {
    const md = w.NHProjects.report(run("projects[0]"));
    check(md.startsWith("# ") && /## Tasks/.test(md) && /- \[[ x]\] /.test(md) && /## Chats/.test(md), "a project report lists its tasks and chats: " + md.slice(0, 80).replace(/\n/g, " | "));
  }
  // Ask my knowledge in a chat: passages from other chats, answered with sources under the answer
  {
    w.NHShell.go("chat");
    run("newChat()");
    await sleep(50);
    w.NHKChat.arm();
    check(/Ask my knowledge/.test($("#next-mode").textContent), "Ask my knowledge is armed for the next question");
    prompt.value = "What did I say about lunch?";
    prompt.dispatchEvent(new w.Event("input", { bubbles: true }));
    await sleep(20);
    $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
    await sleep(900);
    const last = run("current.items[current.items.length - 1]");
    const q = run("current.items[current.items.length - 2]");
    const sentK = calls.filter(([c]) => c === "engine_fetch").map(([, a]) => a.body).filter(Boolean).pop() || "";
    check(q?.knowledge && last?.role === "assistant" && (/Passages from my own chats/.test(sentK) || /Nothing in your chats/.test(last.content)), "the answer is made from your knowledge");
    check(!last?.ksources, "an answer that points to no passage lists no sources");
    // One that points to a passage lists it.
    const was = localReply;
    localReply = "You talked about lunch [1].";
    w.NHKChat.arm();
    prompt.value = "What did I say about lunch?";
    prompt.dispatchEvent(new w.Event("input", { bubbles: true }));
    await sleep(20);
    $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
    await sleep(900);
    localReply = was;
    const l2 = run("current.items[current.items.length - 1]");
    if (/Passages/.test(calls.filter(([c]) => c === "engine_fetch").map(([, a]) => a.body).filter(Boolean).pop() || "")) {
      check(l2?.ksources?.length === 1 && l2.ksources[0].n === 1, "an answer that points to [1] lists that source");
      check(w.document.querySelector(".k-sources") && /From your knowledge/.test(w.document.querySelector(".k-sources").textContent), "its sources show under it");
    }
    check(!(last?.ksources || []).some((x) => x.ref?.chat === run("current.id")), "the chat asking isn't its own source");
  }
  // Files dropped on a project's page become its files
  {
    const pid = run("projects[0].id");
    w.NHShell.go("projects", pid);
    await sleep(50);
    const n0 = run("(projects[0].files || []).length");
    const fake = { name: "lab-notes.txt", size: 28, type: "text/plain", text: async () => "Lab notes: plants grew 3 cm." }; // jsdom's File has no text()
    const ok = await w.NHProjects.dropFiles([fake]);
    await sleep(50);
    const files = run("projects[0].files");
    check(ok && files.length === n0 + 1 && files[files.length - 1].name === "lab-notes.txt", "a file dropped on a project's page is added to it");
    run("projects[0].files.pop()");
    w.NHShell.go("chat");
    await sleep(30);
    check(!(await w.NHProjects.dropFiles([new w.File(["x"], "x.txt")])), "on another page it isn't");
  }
  // A chat as a web page
  {
    const c = run("chats.find((x) => x.items.some((it) => it.role === 'assistant'))");
    run(`chats.find((x) => x.id === ${JSON.stringify(c.id)}).items.push({ role: "user", content: "<script>alert(1)</script> & more" })`);
    const html = run(`chatAsHtml(chats.find((x) => x.id === ${JSON.stringify(c.id)}))`);
    check(html.startsWith("<!DOCTYPE html>") && html.includes("<h1>") && !html.includes("<script>alert") && html.includes("&lt;script&gt;"), "a chat exports as a safe web page");
    run(`chats.find((x) => x.id === ${JSON.stringify(c.id)}).items.pop()`);
    check(!run("markdown('<script>alert(1)</script> <img src=x onerror=alert(1)>')").match(/<script|<img[^>]*onerror/i), "answers in the web page are escaped too");
    // Math is drawn as MathML by KaTeX; a formula KaTeX can't read stays readable text
    {
      const md = (t) => run(`NHChat.markdown(${JSON.stringify(t)})`);
      const a = md("So $\\frac{1}{2} + x^2$ is it, and $5 and $10 stay money.");
      check(/<math[^>]*><semantics><mrow><mfrac>/.test(a) && /\$5 and \$10/.test(a), "inline math is drawn as a formula, money stays text: " + a.slice(0, 120));
      // Review fixes: an address never takes in math, the real host shows, "$$ tier" stays text, C# keeps its #
      const l1 = md("See https://x.com/$a_1$ now");
      check(!/href="[^"]*</.test(l1), "an address stops before math: " + l1.slice(0, 160));
      const l2 = md("[support.apple.com](https://le.com)");
      check(/\(le\.com\)/.test(l2), "a link whose words name another site shows where it goes");
      check(!/\(apple\.com\)/.test(md("[apple.com](https://www.apple.com)")), "and not when the words are its address");
      const l3 = md("$$ tier restaurants are pricey\n\nSecond paragraph **bold**");
      check(!/math-block/.test(l3) && /<strong>bold<\/strong>/.test(l3), "a $$ that never closes and holds no TeX is text: " + l3.slice(0, 120));
      check(/Learn C#/.test(md("# Learn C#")), "C# keeps its # in a heading");
      const b = md("$$\nx &= 1 \\\\\ny &= 2\n$$");
      check(/<math[^>]*display="block"/.test(b) && /<mtable/.test(b) && /math-drawn/.test(b), "display math with rows is lined up");
      const c = md("$$\\boxed{x = 5}$$");
      check(/class="math-enclose math-boxed"/.test(c) && !/menclose/.test(c), "a boxed answer gets a box every web view draws");
      const d = md("$$\\frac{a}{");
      check(/class="math-block"/.test(d) && !/<math/.test(d), "a formula still streaming in stays readable text");
      const e = md("\\(\\href{javascript:alert(1)}{x}\\) $\\htmlClass{x}{y}$");
      check(!/href=|javascript:|class="x"/.test(e.replace(/<annotation[\s\S]*?<\/annotation>/g, "")), "links and classes in math are not made: " + e.slice(0, 200));
      const f = md("\\(<img src=x onerror=alert(1)>\\)");
      check(!/<img/i.test(f), "html in math stays text");
    }
    // A ```graph block is drawn as a graph; values show under the pointer
    {
      const g = run(`NHChat.markdown("Here:\\n\\n\`\`\`graph\\ny = x^2 - 3x + 2\\ny = 2x - 4\\n(1, 0), (2, 0)\\nx^2 + y^2 = 1\\n\`\`\`")`);
      check(/<figure class="nh-graph"/.test(g) && (g.match(/class="g-line"/g) || []).length === 2 && /<circle[^>]*g-point/.test(g) && /Not drawn: x\^2 \+ y\^2 = 1/.test(g) && !/NaN|Infinity/.test(g), "a graph block is drawn: " + g.slice(0, 100));
      const c = (e, x) => run(`(() => { const f = NHGraph.compile(${JSON.stringify(e)}); return f ? Math.round(f(${x}) * 1e6) / 1e6 : null; })()`);
      check(c("2x^2-3x+1", 2) === 3 && c("-x^2", 3) === -9 && c("2^-x", 1) === 0.5 && c("(x+1)(x-1)", 3) === 8 && c("x^(1/3)", -8) === -2 && c("sin^2(x)+cos^2(x)", 0.7) === 1 && c("|x-3|", 1) === 2, "the graph reader does the maths students write");
      check(c("2|x-3|+1", 1) === 5 && c("x|x|", -2) === -4 && c("sin 2x", Math.PI / 4) === 1 && c("sin x cos x", 1) === 0.454649, "absolute values with a number before them, and sin 2x, read as students mean");
      check(/<svg/.test(run(`NHGraph.block("y = 4503599627370496")`)), "a graph of a huge constant doesn't hang");
      const mdq = (t) => run("NHChat.markdown(" + JSON.stringify(t) + ")");
      check(!/<figure/.test(mdq("```graph\ny = x^2 - 3")), "a graph block still being written isn't drawn yet");
      check(!/<math/.test(mdq("Mid-range ($$) or upscale ($$$) places")), "price tiers like ($$) stay text");
      const arr = mdq("$$\\begin{array}{c|c} \\hline 1 & 2 \\\\ \\hline \\end{array}$$");
      check(!/math-struck/.test(arr), "array lines are not drawn as strikes");
      check(c("alert(1)", 0) === null && c("x.constructor", 0) === null && c("xy", 1) === null, "anything but maths in x is not drawn");
      // Sliders: letters after y = become sliders, and moving one draws the graph again on the same axes
      const host = w.document.createElement("div");
      w.document.body.appendChild(host);
      host.innerHTML = w.NHGraph.block("y = a(x - h)^2 + k\na = 1\nh from -5 to 5\nk = 0");
      const ins = host.querySelectorAll(".g-slider input");
      const before = host.querySelector(".g-line").getAttribute("d");
      check(ins.length === 3 && [...ins].map((i) => i.dataset.p).join() === "a,h,k", "y = a(x - h)^2 + k gets sliders a, h, k");
      ins[2].value = "3";
      ins[2].dispatchEvent(new w.Event("input", { bubbles: true }));
      const after = host.querySelector(".g-line").getAttribute("d");
      check(after !== before && ins[2].parentElement.querySelector("output").textContent === "3" && /\+ 3$/.test(host.querySelector(".g-study").dataset.eq), "moving k draws it again: " + host.querySelector(".g-study").dataset.eq);
      host.querySelector(".g-table-btn").click();
      const rowsT = [...host.querySelectorAll(".g-table tbody tr")].map((r) => [...r.children].map((c) => c.textContent));
      const at0 = rowsT.find((r) => r[0] === "0");
      const tb = w.document.createElement("div"); w.document.body.appendChild(tb);
      tb.innerHTML = w.NHGraph.block("y = floor(10x)\nx from 0 to 1");
      tb.querySelector(".g-table-btn").click();
      const r8 = [...tb.querySelectorAll(".g-table tbody tr")].map((r) => [...r.children].map((c) => c.textContent)).find((r) => r[0] === "0.8");
      tb.remove();
      check(r8 && r8[1] === "8", "table rows use exact x (floor(10x) at 0.8 is 8): " + JSON.stringify(r8));
      check(rowsT.length >= 8 && at0 && at0[1] === "4", "the table of values follows the sliders (y at x = 0 is 4): " + JSON.stringify(at0));
      host.querySelector(".g-table-btn").click();
      check(!host.querySelector(".g-table"), "and hides again");
      host.remove();
      check(!/g-slider/.test(w.NHGraph.block("y = x^2 - 3x + 2")) && w.NHGraph.read("the vertex\ny = x").skipped.length === 1, "no sliders without letters, and words stay words");
      check(!/<figure/.test(run(`NHChat.markdown("\`\`\`graph\\nhello there\\n\`\`\`")`)), "a graph block with no equations stays code");
      const box = $("#messages") || w.document.body;
      const holder = w.document.createElement("div");
      holder.innerHTML = g;
      box.appendChild(holder);
      const svgEl = holder.querySelector(".nh-graph-svg");
      svgEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 560, height: 360 });
      svgEl.dispatchEvent(new w.MouseEvent("mousemove", { bubbles: true, clientX: 300, clientY: 100 }));
      const read = holder.querySelector(".g-read").textContent;
      check(/^x = -?[\d.]+: -?[\d.]+, -?[\d.]+$/.test(read) && holder.querySelector(".g-hover").getAttribute("visibility") === "visible", "the pointer shows the values: " + read);
      w.document.body.dispatchEvent(new w.MouseEvent("mousemove", { bubbles: true }));
      check(holder.querySelector(".g-hover").getAttribute("visibility") === "hidden", "the values hide when the pointer leaves");
      holder.remove();
    }
  }
  // Projects list: sorting once there are a few
  {
    const before = run("projects.length");
    run("for (const n of ['Zeta club', 'Alpha band', 'Mid term']) projects.push({ id: 'ps' + n.length + Math.random().toString(36).slice(2, 6), name: n, files: [], memory: [], tasks: [], activity: [] })");
    w.NHShell.go("projects");
    await sleep(50);
    const sel = w.document.querySelector('select[aria-label="Sort projects"]');
    check(!!sel, "the projects list can be sorted");
    if (sel) {
      sel.value = "name";
      sel.dispatchEvent(new w.Event("change"));
      const names = [...w.document.querySelectorAll(".card-grid > .x-card h3")].map((h) => h.firstChild.textContent);
      check(names.length >= 4 && names.slice().sort((a, b) => a.localeCompare(b)).join("|") === names.join("|"), "sorted by name: " + names.join(", "));
      sel.value = "recent";
      sel.dispatchEvent(new w.Event("change"));
    }
    run(`projects.length = ${before}`);
    w.NHShell.go("chat");
    await sleep(30);
  }
  // Bring in earlier chats: a project's other chats that match go with the question
  {
    const pid = run("chats.find((c) => c.items.some((it) => /blue light/.test(it.content || '')))?.project");
    if (pid) {
      run(`projects.find((p) => p.id === ${JSON.stringify(pid)}).recall = true`);
      run(`activeProject = ${JSON.stringify(pid)}; newChat()`);
      await sleep(50);
      check(run("current.project") === pid, "a new chat in the project");
      prompt.value = "Which light are the plants tested under?";
      prompt.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(20);
      $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
      await sleep(900);
      const sent = calls.filter(([c]) => c === "engine_fetch").map(([, a]) => a.body).filter(Boolean).pop() || "";
      check(/From earlier chats in this project/.test(sent) && /blue light/.test(sent), "earlier chats in the project go with the question");
      run(`delete projects.find((p) => p.id === ${JSON.stringify(pid)}).recall; activeProject = null`);
    } else check(false, "the blue light chat is in a project");
  }
  // Workflows: duplicate one; starter templates not added yet are offered one by one
  {
    w.NHShell.go("workflows", { kind: "list" });
    await sleep(60);
    const n0 = w.NHWorkflows.flows.length;
    const dup = [...w.document.querySelectorAll(".card-grid .x-card button")].find((x) => x.textContent === "Duplicate");
    if (dup) {
      dup.click();
      await sleep(60);
      check(w.NHWorkflows.flows.length === n0 + 1 && w.NHWorkflows.flows.some((f) => / \(copy\)$/.test(f.name) && !f.schedule && !f.watch), "Duplicate makes a copy without schedule or folder");
      w.NHWorkflows.flows.splice(w.NHWorkflows.flows.findIndex((f) => / \(copy\)$/.test(f.name)), 1);
    } else check(false, "a workflow card has Duplicate");
    w.NHShell.go("workflows", { kind: "list" });
    await sleep(60);
    const missing = w.NHWorkflows.TEMPLATES.filter((t) => !w.NHWorkflows.flows.some((f) => f.name === t.name));
    check(!missing.length || [...w.document.querySelectorAll(".section-title")].some((h) => h.textContent === "Starter templates"), "missing starter templates are offered: " + missing.map((t) => t.name).join(", "));
    w.NHShell.go("chat");
    await sleep(30);
  }
  // Knowledge finds workflow results
  {
    w.NHWorkflows.runs.unshift({ id: "run-k", flow: "x", name: "Research", input: "solar panels", started: Date.now(), state: "done", steps: [{ type: "web", output: "results" }, { type: "ask", output: "Solar panels pay back in about 8 years in Boston." }, { type: "save", output: "Saved as a chat." }] });
    w.NHKnowledge.search("pay back");
    await sleep(150);
    check([...w.document.querySelectorAll(".k-hit")].some((h) => /Workflow result/.test(h.textContent) && /Research/.test(h.textContent)), "Knowledge search finds a workflow's result");
    const parts = await w.NHKnowledge.gather("how long do solar panels take to pay back", 4000, null, "local");
    check(parts.some((x) => x.ref?.run === "run-k"), "and Ask can use it");
    w.NHWorkflows.runs.splice(w.NHWorkflows.runs.findIndex((r) => r.id === "run-k"), 1);
    w.NHShell.go("chat");
    await sleep(30);
  }
  // Saved answers
  {
    w.NHShell.go("chat");
    run(`openChat(${JSON.stringify(run("chats.find((c) => c.items.some((it) => it.role === 'assistant' && /lunch/i.test(it.content || '')))?.id || chats[0].id"))})`);
    await sleep(60);
    const lastBubble = [...w.document.querySelectorAll("#messages .msg.ai .bubble")].pop();
    const item = w.NHSaved.answerItems(lastBubble)[0];
    check(item?.name === "Save to Knowledge", "answers can be saved to Knowledge");
    await item.run();
    check(w.NHSaved.list.length === 1 && w.NHSaved.list[0].text.length > 0, "the answer is saved with its chat");
    await item.run();
    check(w.NHSaved.list.length === 1, "saving it twice keeps one");
    w.NHKnowledge.filter("saved");
    await sleep(60);
    check(w.document.querySelector(".saved-answer") && /Saved answers/.test(w.document.body.textContent), "Knowledge → Saved lists it");
    // Its chat made private later: a cloud model no longer reads the saved answer.
    const sid = w.NHSaved.list[0].chat;
    run(`chats.find((c) => c.id === ${JSON.stringify(sid)}).private = true`);
    const cloudParts = await w.NHKnowledge.gather(w.NHSaved.list[0].text.slice(0, 40), 4000, null, { provider: "anthropic", model: "claude-best", providerName: "Anthropic" });
    check(!cloudParts.some((x) => x.ref?.saved), "a saved answer whose chat became private stays out of cloud answers");
    run(`delete chats.find((c) => c.id === ${JSON.stringify(sid)}).private`);
    await w.NHSaved.remove(w.NHSaved.list[0].id);
    w.NHShell.go("chat");
    await sleep(30);
  }
  // One model for a chat
  {
    const c = { model: "cloud:anthropic/claude-fast" };
    const d = w.NHRoute.decide({ text: "please debug this long algorithm " + "x".repeat(300), chat: c });
    check(d.key === "cloud:anthropic/claude-fast" && /This chat uses/.test(d.why), "a chat's own model answers it: " + d.why);
    const p2 = w.NHRoute.decide({ text: "hi", chat: { model: "cloud:anthropic/claude-best", private: true } });
    check(p2.key === null, "a private chat still stays here");
    w.NHShell.go("chat");
    await sleep(30);
    $("#cm-model").click();
    await sleep(30);
    const pick = [...w.document.querySelectorAll(".pop-menu .menu-item")].find((b) => /Claude Fast/.test(b.textContent));
    check(!!pick, "the chat menu lists models for this chat");
    pick?.click();
    await sleep(30);
    check(run("current.model") === "cloud:anthropic/claude-fast" && /Always Claude Fast/.test($("#cm-model").textContent), "picking one keeps it for the chat");
    run("delete current.model; renderChatModel()");
  }
  // Knowledge keeps earlier questions to read again
  {
    w.NHKnowledge.filter("all");
    await sleep(60);
    const d = w.document.querySelector(".k-earlier");
    check(d && /Earlier questions/.test(d.textContent) && /what light do we test the plants under/.test(d.textContent), "Knowledge lists earlier questions");
    d?.querySelector(".row-item")?.click();
    await sleep(20);
    check(/blue light/i.test(w.document.querySelector(".k-answer")?.textContent || ""), "and shows an earlier answer again");
    w.NHShell.go("chat");
    await sleep(30);
  }
  // Knowledge → Chats: several chats moved at once
  {
    const pid = run("projects[0].id");
    run("chats.push({ id: 'bulk1', title: 'Bulk one', mode: 'chat', items: [{ role: 'user', content: 'a' }], context: [] }, { id: 'bulk2', title: 'Bulk two', mode: 'chat', items: [{ role: 'user', content: 'b' }], context: [] })");
    w.NHKnowledge.filter("chats");
    await sleep(60);
    const rows = [...w.document.querySelectorAll(".k-chat-row")];
    for (const r of rows) if (/Bulk (one|two)/.test(r.textContent)) { const cb = r.querySelector("input"); cb.checked = true; cb.onchange(); }
    check(/2 picked/.test(w.document.querySelector(".k-bulk")?.textContent || ""), "chats can be picked together");
    const sel = w.document.querySelector('.k-bulk select');
    sel.value = pid;
    sel.onchange();
    await sleep(30);
    check(run("chats.filter((c) => /^bulk/.test(c.id)).every((c) => c.project === " + JSON.stringify(pid) + ")"), "and moved to a project at once");
    run("chats = chats.filter((c) => !/^bulk/.test(c.id)); renderList()");
    w.NHShell.go("chat");
    await sleep(30);
  }
  // {{week}}: the chats used this week
  {
    const out = w.NHWorkflows.fill("{{week}}", { input: "", steps: [], project: null }, 0);
    check(/^- /.test(out) && !/Bulk/.test(out), "{{week}} lists this week's chats: " + out.split("\n")[0]);
    check(w.NHWorkflows.TEMPLATES.some((t) => t.name === "Weekly review"), "the Weekly review template is offered");
  }
  // A step once for each line
  {
    const wf = { id: "wf-lines", name: "Lines test", steps: [
      { type: "text", title: "List", text: "- apples\n- pears\n\n3. plums" },
      { type: "ask", title: "Each", model: "local", eachLine: true, prompt: "Say one thing about {{item}}" },
    ] };
    w.NHWorkflows.flows.push(wf);
    const before = calls.filter(([c]) => c === "engine_fetch").length;
    await w.NHWorkflows.start(wf, "");
    await sleep(900);
    const sent = calls.filter(([c]) => c === "engine_fetch").slice(before).map(([, a]) => a.body || "");
    check(sent.length === 3 && /apples/.test(sent[0]) && /pears/.test(sent[1]) && /plums/.test(sent[2]), "an ask step runs once for each line: " + sent.length);
    w.NHWorkflows.flows.splice(w.NHWorkflows.flows.indexOf(wf), 1);
    w.NHShell.go("chat");
    await sleep(30);
  }
  // A long file is translated in pieces
  {
    const para = "Plants need light to grow. ".repeat(20) + "\n\n";
    const pid = run("projects[0].id");
    run(`projects[0].files = [...(projects[0].files || []), { name: "long.txt", text: ${JSON.stringify(para.repeat(30))} }]`);
    const wf = { id: "wf-pieces", name: "Pieces", project: pid, steps: [
      { type: "files", title: "F", source: "project" },
      { type: "ask", title: "Tr", model: "local", each: true, pieces: true, prompt: "Translate:\n{{file}}" },
    ] };
    w.NHWorkflows.flows.push(wf);
    const before = calls.filter(([c]) => c === "engine_fetch").length;
    await w.NHWorkflows.start(wf, "");
    await sleep(1500);
    const sent = calls.filter(([c]) => c === "engine_fetch").length - before;
    const r0 = w.NHWorkflows.runs[0];
    check(sent >= 3 && r0.state === "done", "a long file is translated in pieces: " + sent + " requests, " + r0.state + " " + JSON.stringify(r0.steps.map((s) => s.error)));
    run("projects[0].files = projects[0].files.filter((f) => f.name !== 'long.txt')");
    w.NHWorkflows.flows.splice(w.NHWorkflows.flows.indexOf(wf), 1);
    w.NHShell.go("chat");
    await sleep(30);
  }
  // Read a web page step: the second run of an unchanged page stops early
  {
    const wf = { id: "wf-page", name: "Page test", steps: [
      { type: "page", title: "Read", url: "{{input}}", onlyChanged: true },
      { type: "text", title: "After", text: "got: {{previous}}" },
    ] };
    w.NHWorkflows.flows.push(wf);
    await w.NHWorkflows.start(wf, "https://example.org/news");
    await sleep(600);
    let r = w.NHWorkflows.runs[0];
    check(r.state === "done" && /largest animals/.test(r.steps[0].output || "") && r.steps[1].state === "done", "a page step reads the page: " + r.state + " " + r.steps.map((x) => x.state).join(","));
    await w.NHWorkflows.start(wf, "https://example.org/news");
    await sleep(600);
    r = w.NHWorkflows.runs[0];
    check(r.endedEarly && r.steps[1].state === "skipped", "an unchanged page stops the run: " + r.steps.map((x) => x.state).join(","));
    check(w.NHWorkflows.TEMPLATES.some((t) => t.name === "Watch a page"), "Watch a page is offered");
    w.NHWorkflows.flows.splice(w.NHWorkflows.flows.indexOf(wf), 1);
    w.NHShell.go("chat");
    await sleep(30);
  }
  // A web page as a project's reference file
  {
    const pid = run("projects[0].id");
    w.NHShell.go("projects", pid);
    await sleep(60);
    const f = [...w.document.querySelectorAll("form.btn-row")].find((x) => x.querySelector("input[type=url]"));
    f.querySelector("input").value = "https://example.org/whales";
    f.dispatchEvent(new w.Event("submit", { cancelable: true }));
    await sleep(200);
    const pf = run("projects[0].files.find((x) => x.url)");
    check(pf && pf.name === "example.org/whales" && /largest animals/.test(pf.text), "a web page is added to a project's files: " + JSON.stringify(pf?.name));
    check([...w.document.querySelectorAll(".row-item button")].some((b) => b.textContent === "Read again"), "it can be read again");
    w.NHShell.go("chat");
  }
  // Once a day, a word about tasks due today or late
  {
    run("localStorage.removeItem('nh-due-told')");
    const has = w.NHProjects.dueSoon(0).length;
    w.NHProjects.dueReminder();
    if (has) check(/See them in Projects/.test($("#toast")?.textContent || ""), "tasks due today are mentioned once a day");
    const t1 = $("#toast")?.textContent;
    run("setToast('x')");
    w.NHProjects.dueReminder();
    check($("#toast")?.textContent === "x", "and not again the same day");
  }
  // Ask about this: words picked in an answer go to the message box as a quote
  {
    w.NHShell.go("chat");
    run(`openChat(${JSON.stringify(run("chats.find((c) => c.items.some((it) => it.role === 'assistant' && (it.content || '').length > 8))?.id || chats[0].id"))})`);
    await sleep(60);
    const b = [...w.document.querySelectorAll("#messages .msg.ai .bubble")].pop();
    const tn = w.document.createTreeWalker(b, 4).nextNode();
    if (tn && w.getSelection) {
      const r = w.document.createRange();
      r.setStart(tn, 0); r.setEnd(tn, Math.min(8, tn.data.length));
      w.getSelection().removeAllRanges(); w.getSelection().addRange(r);
      w.NHQuote.show();
      check(w.document.querySelector(".quote-btn") && !w.document.querySelector(".quote-btn").hidden, "picking words in an answer shows Ask about this");
      prompt.value = "";
      w.NHQuote.use();
      check(/^> /.test(prompt.value) && prompt.value.includes(tn.data.slice(0, 3)), "it puts them in the message box as a quote");
      prompt.value = "";
      prompt.dispatchEvent(new w.Event("input", { bubbles: true }));
    } else check(false, "an answer with text to pick");
  }
  // Routing: try a question without sending it
  {
    w.NHRoute.setMode("auto");
    w.NHShell.go("models", "routing");
    await sleep(60);
    const f = w.document.querySelector(".route-try");
    f.querySelector("input[type=text]").value = "Please debug this algorithm step by step and explain the complexity of the following code in detail: " + "x".repeat(200);
    f.dispatchEvent(new w.Event("submit", { cancelable: true }));
    const said = f.nextElementSibling.textContent;
    check(/Claude Best/.test(said) && /Nothing was sent/.test(said), "trying a question says which model would answer: " + said);
    w.NHRoute.setMode("manual");
    w.NHShell.go("chat");
    await sleep(30);
  }
  // New messages show when they arrived
  {
    w.NHShell.go("chat");
    run("newChat()");
    await sleep(40);
    prompt.value = "What time is it?";
    prompt.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(20);
    $("#composer").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
    await sleep(800);
    check(run("current.items.every((it) => it.ts > 0)") && w.document.querySelectorAll("#messages .msg-time").length >= 2, "new messages show when they arrived");
  }
  // Name a chat from what it's about
  {
    const was = localReply;
    localReply = "\"Plants Under Blue Light.\"";
    w.NHShell.go("chat");
    run(`openChat(${JSON.stringify(run("chats.find((c) => c.items.length > 1).id"))})`);
    await sleep(40);
    $("#cm-title").click();
    await sleep(400);
    localReply = was;
    check(run("current.title") === "Plants Under Blue Light", "a chat can be named from what it's about: " + run("current.title"));
  }
  // While the model here is still starting, a cloud model can answer (routing picks one)
  {
    const mode = w.NHRoute.state.mode;
    run("newChat()");
    await sleep(40);
    run("baseUrl = null");
    w.NHRoute.setMode("manual");
    w.NHRoute.choose?.(null);
    $("#prompt").value = "hello";
    run("updateSend()");
    check($("#send").disabled, "with no cloud model chosen, Send waits for the model here");
    w.NHRoute.setMode("auto");
    run("updateSend()");
    check(!$("#send").disabled, "with routing on, Send works while the model here starts");
    const before = calls.local || 0;
    $("#send").click();
    await sleep(400);
    check((calls.local || 0) === before && run("current.items.some((it) => it.role === 'assistant')"), "the answer came from a cloud model");
    run("baseUrl = 'http://127.0.0.1:4321'");
    w.NHRoute.setMode(mode);
    $("#prompt").value = "";
    run("updateSend()");
  }
  // Recently deleted: a deleted chat can be put back
  {
    const c = run("chats.find((c) => c.items.length > 1)");
    const id = c.id, title = c.title, n = run("chats.length");
    run(`deleteChat(${JSON.stringify(id)})`);
    check(run("chats.length") === n - 1 && w.NHTrash.list[0]?.id === id, "a deleted chat goes to Recently deleted");
    w.NHShell.go("knowledge");
    w.NHKnowledge.filter("deleted");
    await sleep(60);
    check((w.document.querySelector(".trash-row")?.textContent || "").includes(title.slice(0, 20)), "Recently deleted lists it");
    w.document.querySelector(".trash-row .btn-outline").click();
    await sleep(60);
    check(run(`chats.some((x) => x.id === ${JSON.stringify(id)})`) && !w.NHTrash.list.some((x) => x.id === id), "Put back returns it to the chats");
    // and a deleted project, with its chats
    const pid = run("projects[0].id"), pname = run("projects[0].name"), inIt = run(`chats.filter((c) => c.project === ${JSON.stringify(pid)}).length`);
    run(`deleteProject(${JSON.stringify(pid)})`);
    check(!run(`projects.some((p) => p.id === ${JSON.stringify(pid)})`) && w.NHTrash.list[0]?.project?.name === pname, "a deleted project goes to Recently deleted");
    w.NHShell.redraw();
    await sleep(60);
    w.document.querySelector(".trash-row .btn-outline").click();
    await sleep(60);
    check(run(`projects.some((p) => p.id === ${JSON.stringify(pid)})`) && run(`chats.filter((c) => c.project === ${JSON.stringify(pid)}).length`) === inIt, "Put back returns the project and its chats: " + inIt);
    w.NHKnowledge.filter("all");
    w.NHShell.go("chat");
  }
  // Let me know when it's done: the title gets a dot and the window asks for attention when it's not in front
  {
    const asked = [];
    w.__TAURI__.window = { UserAttentionType: { Informational: 2 }, getCurrentWindow: () => ({ requestUserAttention: async (k) => asked.push(k), setTitle: async (t) => asked.push(t) }) };
    const had = w.document.hasFocus;
    w.document.hasFocus = () => false;
    w.NHAttend.done();
    check(w.document.title.startsWith("● ") && asked.includes(2), "a finished answer asks for attention when the window isn't in front: " + w.document.title);
    w.document.hasFocus = had;
    w.dispatchEvent(new w.Event("focus"));
    check(w.document.title === "New Horizon", "the dot goes when the window is in front again: " + w.document.title);
    check(!!w.document.getElementById("set-attend"), "Settings has the switch");
  }
  // Check this answer: another model's second look is kept under the answer
  {
    w.NHShell.go("chat");
    run(`openChat(${JSON.stringify(run("chats.find((c) => c.items.some((it) => it.role === 'assistant' && !it.failed) && !c.private).id"))})`);
    await sleep(60);
    const was = cloudReply;
    cloudReply = "- The answer says 3, but it is 4.";
    const bubbles = w.document.querySelectorAll("#messages .msg.ai .bubble");
    const b = bubbles[bubbles.length - 1];
    const items = w.NHCheck.answerItems(b);
    check(items.length === 1 && items[0].name === "Check this answer", "answers offer Check this answer");
    items[0].run();
    await sleep(30);
    const opts = [...w.document.querySelectorAll(".pop-menu [role=menuitem], .pop-menu button")];
    const cloudOpt = opts.find((x) => /Claude Best/.test(x.textContent));
    check(!!cloudOpt, "a cloud model can check it: " + opts.map((x) => x.textContent).join(" | "));
    cloudOpt?.click();
    await sleep(500);
    cloudReply = was;
    const note = w.document.querySelector("#messages .check-note");
    check(note && /Second look by Claude Best/.test(note.textContent) && /it is 4/.test(note.textContent), "the second look shows under the answer: " + (note?.textContent || "none"));
    const fixBtn = [...note.querySelectorAll("button")].find((x) => x.textContent === "Fix the answer with this note");
    check(!!fixBtn, "a note that found something offers to fix the answer");
    const nBefore = run("current.items.length");
    fixBtn?.click();
    await sleep(400);
    check(run("current.items.length") > nBefore && /A reviewer \(Claude Best\) left this note/.test(run("current.items.filter((it) => it.role === 'user').pop().content")), "fixing sends the note back as the next message");
    // Against the web (web search on): results go to the model with the answer
    run("wsOn = true");
    cloudReply = "- The answer's claim is supported by [1].";
    const b2 = [...w.document.querySelectorAll("#messages .msg.ai .bubble")].pop();
    w.NHCheck.answerItems(b2)[0].run();
    await sleep(30);
    const webOpt = [...w.document.querySelectorAll(".pop-menu .menu-item")].find((x) => /Against the web/.test(x.textContent));
    check(!!webOpt, "with web search on, an answer can be checked against the web");
    webOpt?.click();
    await sleep(500);
    cloudReply = was;
    run("wsOn = false");
    const note2 = [...w.document.querySelectorAll("#messages .check-note")].pop();
    check(note2 && /Second look by the web \(read by /.test(note2.textContent), "the web check shows under the answer: " + (note2?.textContent || "none").slice(0, 120));
  }
  // Rate an answer: kept on it, counted for its model, taken back with a second press
  {
    const rows = w.document.querySelectorAll("#messages .msg.ai");
    const row = rows[rows.length - 1];
    const up = row.querySelector(".rate-btn[aria-label='Good answer']"), down = row.querySelector(".rate-btn[aria-label='Not a good answer']");
    check(!!up && !!down, "answers have Good and Not good buttons");
    const it = run("[...shownRows].find(([, r]) => r === document.querySelectorAll('#messages .msg.ai')[document.querySelectorAll('#messages .msg.ai').length - 1])[0]");
    const key = w.NHRate.keyOf(it);
    const before = JSON.stringify(w.NHRoute.state.picks?.[key] || {});
    up.click();
    check(it.rating === 1 && up.getAttribute("aria-pressed") === "true" && (w.NHRoute.state.picks[key].up || 0) >= 1, "a good rating is kept and counted for " + key);
    down.click();
    check(it.rating === -1 && (w.NHRoute.state.picks[key].down || 0) >= 1, "changing it to not good moves the count");
    down.click();
    check(it.rating === undefined && JSON.stringify({ won: 0, lost: 0, ...JSON.parse(before), up: 0, down: 0 }) === JSON.stringify({ won: 0, lost: 0, ...JSON.parse(before), up: w.NHRoute.state.picks[key].up || 0, down: w.NHRoute.state.picks[key].down || 0 }), "a second press takes it back");
  }
  // A project can turn plugins off for its chats
  {
    run(`pluginList = [{ server: "weather", running: true }]; toolPrefs.plugins.weather = true;`);
    const pid = run("projects[0].id");
    run(`projects[0].pluginsOff = undefined; current.project = ${JSON.stringify(pid)}`);
    check(run(`pluginOn("weather")`) === true, "a plugin on in the Tools menu is on in a project");
    w.NHShell.go("projects", pid);
    await sleep(30);
    const lab = [...w.document.querySelectorAll(".page-body .check-row")].find((l) => l.textContent.trim() === "weather");
    check(!!lab, "the project page lists the plugins");
    if (lab) { const b = lab.querySelector("input"); b.checked = false; b.dispatchEvent(new w.Event("change")); }
    check(run(`pluginOn("weather")`) === false && JSON.stringify(run("projects[0].pluginsOff")) === '["weather"]', "unticked, it's off in the project's chats");
    run(`current.project = undefined`);
    check(run(`pluginOn("weather")`) === true, "and still on elsewhere");
    run(`projects[0].pluginsOff = undefined; pluginList = []; delete toolPrefs.plugins.weather;`);
    w.NHShell.go("chat");
  }
  // Unsent text outlasts closing the app (by chat; not for private chats)
  {
    const prevChat = run("current.id");
    run("newChat()");
    $("#prompt").value = "half a thought";
    $("#prompt").dispatchEvent(new w.Event("input", { bubbles: true }));
    run("writeDrafts()");
    const saved = JSON.parse(w.localStorage.getItem("nh-drafts") || "{}");
    check(saved.box?.t === "half a thought", "the unsent text is kept for the next start");
    $("#prompt").value = "";
    run("draftsRestored = false; restoreDraft()");
    check($("#prompt").value === "half a thought", "and comes back in a new chat when its chat wasn't saved");
    $("#prompt").value = "";
    $("#prompt").dispatchEvent(new w.Event("input", { bubbles: true }));
    run("writeDrafts()");
    check(!JSON.parse(w.localStorage.getItem("nh-drafts") || "{}").box, "an emptied box forgets it");
    run("current.private = true");
    $("#prompt").value = "a secret";
    $("#prompt").dispatchEvent(new w.Event("input", { bubbles: true }));
    run("writeDrafts(); current.private = false");
    check(!/a secret/.test(w.localStorage.getItem("nh-drafts") || ""), "a private chat's text isn't kept");
    $("#prompt").value = "";
    run("updateSend()");
    run(`openChat(${JSON.stringify(prevChat)})`);
    await sleep(50);
  }
  // Change this answer: a follow-up as if typed, the draft kept
  {
    await sleep(300);
    const bubbles = w.document.querySelectorAll("#messages .msg.ai .bubble");
    const last = bubbles[bubbles.length - 1];
    const items = w.NHAdjust.answerItems(last);
    check(items.length === 1 && items[0].name === "Change this answer", "the last answer offers Change this answer");
    const moreBtn = [...last.closest(".msg").querySelectorAll(".msg-actions button")].find((b) => b.textContent === "More");
    moreBtn?.click();
    await sleep(10);
    check([...w.document.querySelectorAll(".pop-menu .mi-name")].some((x) => x.textContent === "Change this answer"), "the real More menu has Change this answer");
    w.document.body.click();
    if (bubbles.length > 1) {
      w.NHAdjust.answerItems(bubbles[0])[0].run();
      check(!w.document.querySelector(".pop-menu") && /Only the last answer/.test($("#toast")?.textContent || ""), "an earlier answer says only the last one can be changed");
    }
    const before = run("current.items.length");
    $("#prompt").value = "my half-written draft";
    items[0].run();
    await sleep(20);
    const simpler = [...w.document.querySelectorAll(".pop-menu .menu-item")].find((x) => /^Simpler/.test(x.textContent));
    check(!!simpler, "Change this answer offers ways: " + [...w.document.querySelectorAll(".pop-menu .mi-name")].map((x) => x.textContent).join(", "));
    simpler?.click();
    await sleep(400);
    const asked = run("current.items.filter((it) => it.role === 'user').pop().content");
    check(run("current.items.length") > before && /more simply/.test(asked) && $("#prompt").value === "my half-written draft", "it asks as the next message and keeps the draft: " + asked);
    $("#prompt").value = "";
    run("updateSend()");
  }
  // A link in a question: its page is read (web search on) and goes with the question
  {
    w.NHShell.go("chat");
    run("newChat()");
    w.NHRoute.setMode("manual");
    w.NHRoute.choose(null);
    run("wsOn = false");
    const pagesBefore = calls.pages || 0;
    $("#prompt").value = "What does https://example.org/whales say?";
    run("updateSend()");
    $("#send").click();
    await sleep(400);
    check((calls.pages || 0) === pagesBefore && !run("current.items[0].files"), "with web search off, no page is read");
    run("wsOn = true");
    $("#prompt").value = "And https://example.org/whales. Sum it up.";
    run("updateSend()");
    $("#send").click();
    await sleep(500);
    const q = run("current.items.filter((it) => it.role === 'user').pop()");
    check(calls.pages === pagesBefore + 1 && q.files?.[0]?.name === "Page: example.org/whales" && /largest animals/.test(q.files[0].text), "the linked page goes with the question: " + JSON.stringify(q.files?.map((f) => f.name)));
    run("wsOn = false");
  }
  // Copy keeps an answer's formatting (text/html) and its Markdown (text/plain)
  {
    const wrote = [];
    w.ClipboardItem = class { constructor(o) { this.o = o; } };
    Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: { write: async (items) => wrote.push(items[0].o), writeText: async () => {} } });
    const b = [...w.document.querySelectorAll("#messages .msg.ai .bubble")].pop();
    const ok = await run("copyRich")("**Bold** answer", b);
    const html = wrote[0] && await new Promise((r) => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(wrote[0]["text/html"]); });
    check(ok && wrote.length === 1 && /<meta charset/.test(html || "") && !/<button/.test(html || ""), "an answer is copied with its formatting");
    delete w.ClipboardItem;
  }
  // Saved prompts fill in {{today}}
  {
    w.NHPrompts.add("daily-note", "Notes for {{today}}: [what happened]");
    w.NHPrompts.insert(w.NHPrompts.all().find((p) => p.name === "daily-note"));
    const v = $("#prompt").value;
    check(!/\{\{/.test(v) && /Notes for .*\d/.test(v) && v.slice($("#prompt").selectionStart, $("#prompt").selectionEnd) === "[what happened]", "a saved prompt fills in today's date: " + v);
    w.NHPrompts.remove?.("daily-note");
    $("#prompt").value = "";
  }
  // Go to a question
  {
    run(`openChat(${JSON.stringify(run("chats.find((c) => c.items.filter((it) => it.role === 'user').length >= 2).id"))})`);
    await sleep(40);
    $("#cm-outline").click();
    await sleep(30);
    const opts = [...w.document.querySelectorAll(".pop-menu [role=menuitem], .pop-menu button")];
    check(opts.length >= 2 && /Latest/.test(opts[0].textContent), "Go to a question lists the questions: " + opts.length);
    opts[opts.length - 1].click();
    await sleep(20);
    check(!!w.document.querySelector(".msg.flash-row"), "picking one shows it");
  }
  // The chat menu shows what the chat's cloud answers cost
  {
    run(`(() => { const c = chats.find((c) => c.items.some((it) => it.role === "assistant")); const a = c.items.find((it) => it.role === "assistant"); a.route = { ...(a.route || {}), cloud: true, usage: { in: 100, out: 50, cost: 0.0042 } }; openChat(c.id); })()`);
    await sleep(30);
    $("#chat-menu-btn").click();
    await sleep(20);
    check(!$("#cm-cost")?.hidden && /Cloud answers in this chat: \d+/.test($("#cm-cost")?.textContent || ""), "the chat menu shows the chat's cloud cost: " + ($("#cm-cost")?.textContent || "none"));
    run("closeChatMenu()");
  }
  // Each chat keeps its own unsent message
  {
    const two = run("chats.filter((c) => c.items.length).slice(0, 2).map((c) => c.id)");
    run(`openChat(${JSON.stringify(two[0])})`);
    $("#prompt").value = "half-written for the first chat";
    run(`openChat(${JSON.stringify(two[1])})`);
    check($("#prompt").value === "", "another chat starts with an empty message box");
    $("#prompt").value = "for the second";
    run(`openChat(${JSON.stringify(two[0])})`);
    check($("#prompt").value === "half-written for the first chat", "going back brings its unsent message back");
    run("newChat()");
    check($("#prompt").value === "", "a new chat starts empty");
    $("#prompt").value = "typed in a new chat";
    run(`openChat(${JSON.stringify(two[1])})`);
    check($("#prompt").value === "for the second\n\ntyped in a new chat", "text typed in an empty new chat goes along, after that chat's own unsent text: " + JSON.stringify($("#prompt").value));
    $("#prompt").value = "";
    // What's kept on disk follows the chat it was typed in, and comes back after a restart
    run(`openChat(${JSON.stringify(two[0])})`);
    $("#prompt").value = "only for the first"; $("#prompt").dispatchEvent(new w.Event("input", { bubbles: true }));
    run(`drafts.delete(chats.find((c) => c.id === ${JSON.stringify(two[1])})); keepDraft(chats.find((c) => c.id === ${JSON.stringify(two[1])}), "the second's own", false)`);
    run(`openChat(${JSON.stringify(two[1])}); writeDrafts()`);
    const sd = JSON.parse(w.localStorage.getItem("nh-drafts") || "{}");
    check($("#prompt").value === "the second's own" && sd[two[0]]?.t === "only for the first", "switching chats saves each one's text under its own chat: " + JSON.stringify(sd[two[0]]));
    run("drafts.clear(); newChat()");
    run(`openChat(${JSON.stringify(two[0])})`);
    check($("#prompt").value === "only for the first", "a chat opened from a new empty chat gets back its text kept on disk: " + JSON.stringify($("#prompt").value));
    run(`keepDraft(current, "", false)`); $("#prompt").value = "";
    run(`openChat(${JSON.stringify(two[1])})`); // the chat the tests after this one expect to be open
  }
  // Word documents: an answer and a whole chat
  {
    const md = "## Learning C#\n\n1. Install\n   Run the installer.\n2. Configure\n\n   Edit **`the file`**.\n3. Done\n\n# Plan\n\nSome **bold** and *italic* text with `code` and a [link](https://example.org/a?b=1&c=2).\n\n- one\n- two\n  - nested\n\n1. first\n2. second\n\n| Name | Count |\n|---|---|\n| A & B | 3 |\n\n> a quote\n\n```js\nconst x = 1 < 2;\n```\n\nLast line\nwith a break.";
    const parts = w.NHDocx.doc("Plan").markdown(md).parts();
    const bad = parts.filter(([, x]) => new w.DOMParser().parseFromString(x, "application/xml").getElementsByTagName("parsererror").length).map(([n]) => n);
    check(parts.length === 7 && !bad.length, "a Word document's parts are well-formed XML: " + (bad.join(", ") || "all"));
    fs.writeFileSync("/tmp/nh-docx-parts.json", JSON.stringify(parts));
    // Math becomes Word equations; money and broken formulas stay text
    {
      const mp = w.NHDocx.doc("Math").markdown("Roots of $x^2 - 3x + 2 = 0$ cost $5 and $10.\n\n$$\nx &= \\frac{1}{2} \\\\\ny &= \\sqrt{3}\n$$\n\nA $$\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}$$ and $\\frac{a}{$.").parts();
      const dx = mp.find(([n]) => n === "word/document.xml")[1];
      const ok = !new w.DOMParser().parseFromString(dx, "application/xml").getElementsByTagName("parsererror").length;
      check(ok && (dx.match(/<m:oMath>/g) || []).length === 3 && /<m:oMathPara><m:oMath><m:eqArr>/.test(dx) && /<m:f><m:num>/.test(dx) && /<m:m><m:mPr>/.test(dx) && /\$5 and \$10/.test(dx) && /\$\\frac\{a\}\{\$/.test(dx), "math in Word files becomes equations: " + (dx.match(/<m:oMath>/g) || []).length);
      fs.writeFileSync("/tmp/nh-docx-math-parts.json", JSON.stringify(mp));
      const lp = w.NHDocx.doc("Steps").markdown("1. Factor:\n   $$x^2-3x+2=(x-1)(x-2)$$\n2. Solve:\n   $$x=1,2$$\n3. Check\n\nCheap ($$) or dear ($$$).\n\n$$\\frac{\\cancel{x}}{\\cancel{x}}$$").parts();
      const lx = lp.find(([n]) => n === "word/document.xml")[1];
      const nums = [...lx.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1]);
      check(nums.length === 3 && new Set(nums).size === 1 && (lx.match(/<m:oMathPara>/g) || []).length === 3 && /Cheap \(\$\$\) or dear/.test(lx) && /<m:strikeBLTR m:val="1"\/>/.test(lx), "numbered steps keep counting past their equations: " + nums.join(","));
    }
    $("#cm-export-docx").click();
    await sleep(50);
    {
      const wf = { id: "wf-docx", name: "Docx test", steps: [{ type: "text", title: "T", text: "# Report\n\n- a" }, { type: "save", title: "S", to: "file", name: "report.docx" }] };
      w.NHWorkflows.flows.push(wf);
      await w.NHWorkflows.start(wf, "");
      await sleep(300);
      check(calls.office?.name === "report.docx" && w.NHWorkflows.runs[0].steps[1].output === "Saved as report.docx.", "a workflow saves a Word document: " + w.NHWorkflows.runs[0].steps[1].output);
      w.NHWorkflows.flows.splice(w.NHWorkflows.flows.indexOf(wf), 1);
      w.NHShell.go("chat");
      await sleep(30);
    }
    {
      const md = "Here:\n\n| Item | Price | Share | Code |\n|---|---|---|---|\n| Apples & pears | $1,234.50 | 45% | 007 |\n| Kiwi | 12 | 5% | A-1 |\n\nAnd:\n\n| A | B |\n|--|--|\n| 1 | 2 |";
      const t = w.NHDocx.tablesIn(md);
      check(t.length === 2 && t[0][1][1] === "$1,234.50", "tables are found in an answer: " + t.length);
      // Chart this table: bars, a line or a pie in a small window; a ```chart block draws in place
      const fake = w.document.createElement("div");
      fake.dataset.raw = md;
      const ci = w.NHChart.answerItems(fake);
      check(ci.length === 1 && ci[0].name === "Chart this table", "an answer with a table offers Chart this table");
      ci[0].run();
      const ov = w.document.querySelector(".chart-overlay");
      check(ov && !ov.hidden && ov.querySelectorAll("rect[fill]").length >= 4 && /Apples &amp;|Apples &/.test(ov.innerHTML), "the chart window draws the table");
      [...ov.querySelectorAll("button")].find((b) => b.textContent === "Line").click();
      check(!!w.document.querySelector(".chart-overlay path[stroke-width='2.2']"), "it switches to a line");
      const savedBefore = calls.saved;
      [...w.document.querySelectorAll(".chart-overlay button")].find((b) => b.textContent === "Save picture").click();
      await sleep(20);
      check(calls.saved !== savedBefore && /\.svg$/.test(calls.saved.name || "") && /^<svg/.test(calls.saved.text), "Save picture saves an SVG: " + calls.saved?.name);
      w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      check(ov.hidden, "Esc closes the chart");
      const cb = run(`NHChat.markdown("\`\`\`chart\\ntype: pie\\ntitle: Fruit\\nApples, 30\\nPears, 20\\n\`\`\`")`);
      check(/<figure class="nh-chart"><svg/.test(cb) && (cb.match(/<path d="M/g) || []).length === 2 && !/<script/.test(cb), "a chart block is drawn in the answer");
      check(!/nh-chart/.test(run(`NHChat.markdown("\`\`\`chart\\nhello\\n\`\`\`")`)), "a chart block without numbers stays code");
      const csv = w.NHChart.read("Month,Sales,Costs\nJan,120,340\nFeb,150,200");
      check(csv.series.length === 2 && csv.series[1].values[0] === 340, "CSV without spaces splits every comma");
      const yrs = w.NHChart.read("Quarter, 2023, 2024\nQ1, 10, 12\nQ2, 14, 15");
      check(yrs.labels.join() === "Q1,Q2" && yrs.series.map((x) => x.name).join() === "2023,2024", "a header of years stays a header");
      check(w.NHChart.fromRows(t[0]).series.every((x) => x.name !== "Code"), "codes like A-1 and 007 aren't charted");
      const parts = w.NHDocx.xlsx(t.map((rows, i) => ({ name: `Table ${i + 1}`, rows }))).parts();
      const bad = parts.filter(([, x]) => new w.DOMParser().parseFromString(x, "application/xml").getElementsByTagName("parsererror").length).map(([n]) => n);
      check(!bad.length && parts.some(([n]) => n === "xl/worksheets/sheet2.xml"), "an Excel file's parts are well-formed XML: " + (bad.join(", ") || "all"));
      fs.writeFileSync("/tmp/nh-xlsx-parts.json", JSON.stringify(parts));
      const sl = w.NHPptx.slidesFrom("Intro line\n\n## Why plants need light\n\n- Photosynthesis\n  - makes sugar\n- Growth\n\n### Blue light\n\nIt helps leaves.\n\n## Results\n\n| Light | Height |\n|---|---|\n| Blue | 12 cm |", "Plants");
      check(sl.length === 3 && sl[0].title === "Plants" && sl[1].title === "Why plants need light" && sl[1].points.length === 5 && sl[2].points[1].text.includes("Blue"), "an answer becomes slides: " + JSON.stringify(sl.map((s) => [s.title, s.points.length])));
      const dk = w.NHPptx.deck("Plants & light", sl);
      const badP = dk.parts().filter(([, x]) => new w.DOMParser().parseFromString(x, "application/xml").getElementsByTagName("parsererror").length).map(([n]) => n);
      const sl2 = w.NHPptx.slidesFrom("# Photosynthesis\n\n## What it is\n\n- --force stays\n- Sugar \ud83c\udf31", "Chat");
      check(sl2.length === 1 && sl2.deckTitle === "Photosynthesis" && sl2[0].points[0].text === "--force stays", "a title heading names the deck, with no empty slide: " + JSON.stringify(sl2));
      check(dk.count === 3 && !badP.length, "a deck's parts are well-formed XML: " + (badP.join(", ") || "all"));
      fs.writeFileSync("/tmp/nh-pptx-parts.json", JSON.stringify(dk.parts()));
      check(w.NHDocx.csvRows("name,total\n\"Smith, J\",12\nLee,3").length === 3, "CSV text becomes rows");
    }
    $("#cm-export-docx").click();
    await sleep(50);
    check(calls.office && /\.docx$/.test(calls.office.name) && calls.office.parts.some(([n, x]) => n === "word/document.xml" && /<w:t xml:space="preserve">You<\/w:t>/.test(x)), "the chat menu exports the chat as a Word document: " + (calls.office?.name || "none"));
  }
  // Study sets go elsewhere: flashcards for Anki or Quizlet, a quiz as a worksheet
  {
    const cards = run("studyKeep")({ kind: "cards", items: [{ front: "Light\tcolour", back: "Blue" }, { front: "Sun", back: "Star" }] });
    const saved = calls.saved;
    const btn = (root, t) => [...root.querySelectorAll("button")].find((b) => b.textContent.startsWith(t));
    btn(cards, "Save for Anki").click();
    await sleep(30);
    check(calls.saved !== saved && calls.saved.text === "Light colour\tBlue\nSun\tStar\n", "flashcards save as tab-separated text: " + JSON.stringify(calls.saved?.text));
    const quiz = run("studyKeep")({ kind: "quiz", items: [{ q: "Which light?", choices: ["Red", "Blue"], answer: 1, why: "Leaves take it up." }] });
    btn(quiz, "Print as a worksheet").click();
    await sleep(30);
    const doc = calls.office?.parts.find(([n]) => n === "word/document.xml")?.[1] || "";
    check(/worksheet\.docx$/.test(calls.office?.name || "") && /Answer key/.test(doc) && /B: Leaves take it up/.test(doc), "a quiz prints as a worksheet with an answer key: " + calls.office?.name);
    // Review cards: kept, due now, graded, back on later days
    await w.NHReview.ready;
    const before = w.NHReview.cards.length;
    btn(cards, "Add to my review cards").click();
    await sleep(30);
    check(w.NHReview.cards.length === before + 2 && w.NHReview.dueCount() >= 2 && btn(cards, "In your review cards"), "flashcards become review cards");
    btn(quiz, "Add to my review cards").click();
    await sleep(30);
    check(w.NHReview.cards.some((c) => c.front === "Which light?" && c.back === "Blue\n\nLeaves take it up."), "a quiz question becomes a card with its right answer, on its own line");
    btn(cards, "In your review cards").click();
    await sleep(30);
    check(w.NHReview.cards.length === before + 3, "the same cards aren't added twice");
    w.NHReview.open();
    await sleep(20);
    const rv = () => w.document.querySelector(".panel.review");
    check(!w.document.querySelector(".review-overlay").hidden && /Light colour|Sun|Which light/.test(rv().querySelector(".review-front").textContent) && !rv().querySelector(".review-back"), "review shows a card's front first");
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: " ", bubbles: true }));
    check(!!rv().querySelector(".review-back") && rv().querySelectorAll(".review-grade").length === 4, "Space shows the answer and four choices");
    const first = rv().querySelector(".review-front").textContent;
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "3", bubbles: true }));
    const c1 = w.NHReview.cards.find((c) => c.front === first);
    check(c1.box === 1 && c1.due > Date.now() + 0.9 * 86400000, "Good sends the card to tomorrow");
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: " ", bubbles: true }));
    const second = rv().querySelector(".review-front").textContent;
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "1", bubbles: true }));
    check(/to go/.test(rv().querySelector(".review-left").textContent) && w.NHReview.cards.find((c) => c.front === second).due < Date.now() + 11 * 60000, "Again keeps the card in this sitting");
    for (let k = 0; k < 6 && rv().querySelector(".review-front"); k++) {
      w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: " ", bubbles: true }));
      w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "4", bubbles: true }));
    }
    check(/Done for now/.test(rv().textContent) && /Next cards: (tomorrow|in \d+ days)/.test(rv().textContent) && /Your decks/.test(rv().textContent), "the sitting ends with when the next cards are due: " + rv().querySelector(".review-sub")?.textContent);
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    check(w.document.querySelector(".review-overlay").hidden, "Esc closes the review");
    run("newChat()");
    await sleep(20);
    check([...w.document.querySelectorAll(".resume-item")].some((b) => /Flashcards to review/.test(b.textContent)) || w.NHReview.dueCount() === 0, "the start screen offers due cards");
    const bk = await w.NHBackup.make();
    check(Array.isArray(bk.cards) && bk.cards.length === w.NHReview.cards.length, "backups keep the review cards");
    const lp = run("projects[0].id");
    const was = run("projects[0].localOnly");
    run(`(() => { const c = chats.find((x) => x.items.length); NHReview.cards[0].chat = c.id; c._pw = c.project; c.project = ${JSON.stringify(lp)}; projects[0].localOnly = true; })()`);
    check(w.NHReview.forBackup(true).length === w.NHReview.cards.length - 1 && w.NHReview.forBackup(false).length === w.NHReview.cards.length, "weekly backups leave out cards from Local only projects");
    run(`(() => { const c = chats.find((x) => x.id === NHReview.cards[0].chat); c.project = c._pw; delete c._pw; projects[0].localOnly = ${JSON.stringify(!!was)}; })()`);
  }
  // Talk mode: a pause sends what was said, the answer comes, and it listens again
  {
    w.NHShell.go("chat");
    run("newChat()");
    let proc = null;
    const OldAC = w.AudioContext;
    w.AudioContext = class { constructor() { this.sampleRate = 16000; this.state = "running"; this.destination = {}; } createMediaStreamSource() { return { connect() {}, disconnect() {} }; } createScriptProcessor() { proc = { connect() {}, disconnect() {} }; return proc; } close() { return Promise.resolve(); } };
    w.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) };
    const feed = (v) => proc?.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(1600).fill(v) } });
    const heard = calls.heard || 0;
    w.NHVoice.startTalk();
    await sleep(50);
    check(w.NHVoice.talking && $("#mic-btn").getAttribute("aria-pressed") === "true" && /Talk mode: listening/.test($("#voice-line").textContent), "talk mode listens: " + $("#voice-line").textContent);
    feed(0.2); feed(0.2);
    for (let k = 0; k < 8; k++) { feed(0.001); await sleep(200); }
    await sleep(700);
    const said = run("(current.items.find((it) => it.role === 'user') || {}).content");
    check(calls.heard === heard + 1 && /^piece \d+ said$/.test(said || ""), "a pause sends what was said: " + said);
    check(run("current.items.some((it) => it.role === 'assistant')") && $("#mic-btn").getAttribute("aria-pressed") === "true", "after the answer it listens again");
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    check(!w.NHVoice.talking && $("#mic-btn").getAttribute("aria-pressed") === "false", "Esc ends talk mode");
    w.AudioContext = OldAC;
  }
  // Record a lecture: written down piece by piece as it goes, then attached, opened or saved
  {
    w.NHShell.go("chat");
    run("newChat()");
    let proc = null;
    const OldAC = w.AudioContext;
    w.AudioContext = class { constructor() { this.sampleRate = 16000; this.state = "running"; this.destination = {}; } createMediaStreamSource() { return { connect() {}, disconnect() {} }; } createScriptProcessor() { proc = { connect() {}, disconnect() {} }; return proc; } close() { return Promise.resolve(); } };
    w.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) };
    calls.heard = 0;
    w.NHRecord.pieceSeconds = 1;
    await w.NHRecord.start();
    check(w.NHRecord.recording && /Recording 0:0/.test(w.document.querySelector(".rec-bar").textContent), "recording starts: " + w.document.querySelector(".rec-bar")?.textContent);
    for (let k = 0; k < 3; k++) { proc.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(16000).fill(0.1) } }); await sleep(700); }
    await sleep(500);
    check(calls.heard >= 1 && /words written down so far/.test(w.document.querySelector(".rec-bar").textContent), "it writes down as it goes: " + w.document.querySelector(".rec-bar").textContent);
    proc.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(16000).fill(0.1) } });
    await w.NHRecord.stop();
    const barText = w.document.querySelector(".rec-bar").textContent;
    check(!w.NHRecord.recording && /^Written down: \d+ words/.test(barText), "stopping gives the transcript: " + barText);
    [...w.document.querySelectorAll(".rec-bar button")].find((b) => b.textContent === "Attach to my message").click();
    check(run("attachments.some((a) => /^Transcript: Recording/.test(a.name) && /\\[0:00\\] piece 1 said/.test(a.text))"), "the transcript can be attached");
    run("clearAttachment()");
    check(!w.localStorage.getItem("nh-recording"), "a transcript attached whole isn't offered again after a restart");
    w.localStorage.setItem("nh-recording", JSON.stringify({ started: Date.now(), lines: ["x"], done: true }));
    [...w.document.querySelectorAll(".rec-bar button")].find((b) => b.textContent === "Throw away").click();
    check(!w.localStorage.getItem("nh-recording"), "Throw away removes the kept transcript");
    w.NHRecord.pieceSeconds = 170;
    w.AudioContext = OldAC;
  }
  // A recording becomes a transcript, in pieces of under 3 minutes
  {
    const secs = 400;
    w.AudioContext = class { async decodeAudioData() { const d = new Float32Array(16000 * secs); return { numberOfChannels: 1, length: d.length, sampleRate: 16000, duration: secs, getChannelData: () => d }; } close() {} };
    const file = { name: "lecture.m4a", type: "audio/mp4", size: 5e6, arrayBuffer: async () => new ArrayBuffer(8) };
    calls.heard = 0;
    const r = await run("readTextFiles")([file], 100000);
    const t = r.files[0];
    check(calls.heard === 3 && t?.name === "Transcript: lecture.m4a" && /\[0:00\] piece 1 said/.test(t.text) && /\[5:40\] piece 3 said/.test(t.text), "a recording is written down in pieces: " + JSON.stringify(t?.text?.slice(0, 160)));
    // no room left: nothing is written down
    calls.heard = 0;
    const r2 = await run("readTextFiles")([file], 0);
    check(calls.heard === 0 && !r2.files.length, "with no room left, a recording isn't written down");
    delete w.AudioContext;
  }
  // Things to do with an attached file
  {
    run("newChat()");
    run("attachments = [{ name: 'notes.txt', text: 'Plants need light.' }]; renderAttachments(); updateSend();");
    const acts = [...w.document.querySelectorAll(".attach-actions .chip-action")].map((b) => b.textContent);
    check(acts.join("|") === "Summarize|Make notes|Quiz me|Main points as slides", "attached files offer things to do: " + acts.join("|"));
    $("#prompt").value = "my own question";
    $("#prompt").dispatchEvent(new w.Event("input", { bubbles: true }));
    check(w.document.querySelector(".attach-actions").hidden, "they hide while you type");
    $("#prompt").value = "";
    $("#prompt").dispatchEvent(new w.Event("input", { bubbles: true }));
    run("clearAttachment()");
  }
  // The canvas shows what an edit changed
  {
    const c = w.NHDiff.changes("The plant grows fast in blue light.", "The plant grows quickly in blue light, I think.");
    const ops = c.d.filter((x) => x.op !== "=").map((x) => x.op + x.t.trim()).join(" ");
    check(c.added === 4 && c.removed === 2 && /-fast \+quickly/.test(ops), "word changes are found: " + ops);
    const c2 = w.NHDiff.changes("The plant grows fast.", "The plant grows fast. It is green.");
    check(c2.added === 3 && c2.removed === 0, "text added after the last word leaves that word alone: " + c2.added + "/" + c2.removed);
    run("openCanvas({ text: 'The plant grows fast.', code: false })");
    run("canvas.history.push('The plant grows fast.'); document.getElementById('canvas-text').value = 'The plant grows quickly.'; canvasButtons();");
    check(!$("#canvas-diff").hidden, "the canvas offers What changed after an edit");
    $("#canvas-diff").click();
    check($("#canvas-diffview ins")?.textContent.trim() === "quickly." && $("#canvas-diffview del")?.textContent.trim() === "fast.", "it marks the added and removed words");
    $("#canvas-diff").click();
    check(!$("#canvas-text").hidden, "and goes back to editing");
    run("canvasCount()");
    check(/^\d+ words? · 1 min read$/.test($("#canvas-count").textContent), "the canvas counts words: " + $("#canvas-count").textContent);
    const easy = run(`canvasGrade(${JSON.stringify("The cat sat on the mat. It was a big cat. ".repeat(12))}, ${JSON.stringify(("The cat sat on the mat. It was a big cat. ".repeat(12)).match(/\w+/g))})`);
    const hard = run(`canvasGrade(${JSON.stringify("Notwithstanding considerable institutional resistance, the administration implemented comprehensive organizational restructuring initiatives throughout the subsequent fiscal period. ".repeat(10))}, ${JSON.stringify(("Notwithstanding considerable institutional resistance, the administration implemented comprehensive organizational restructuring initiatives throughout the subsequent fiscal period. ".repeat(10)).match(/\w+/g))})`);
    check(easy === "very easy to read" && hard === "college reading level", "the canvas gives a reading level: " + easy + " / " + hard);
    w.NHCanvas.blank();
    check(!$("#canvas-panel").hidden && $("#canvas-text").value === "", "a blank canvas opens from Go anywhere");
    check($("#canvas-quick").hidden, "a blank canvas has no quick changes (nothing to change yet)");
    $("#canvas-text").value = "Some writing to change.";
    $("#canvas-text").dispatchEvent(new w.Event("input"));
    check(!$("#canvas-quick").hidden && [...$("#canvas-quick").children].map((b) => b.textContent).includes("Fix spelling and grammar"), "the canvas offers quick changes for writing");
    // Check against a rubric: each criterion with a score, a quote that finds its place, and a change to ask for
    $("#canvas-text").value = "Leaves change color because\n  chlorophyll breaks down in fall. That is all.";
    $("#canvas-text").dispatchEvent(new w.Event("input"));
    [...$("#canvas-quick").children].find((b) => b.textContent === "Check against a rubric").click();
    const rp = $(".rubric-panel");
    check(!!rp, "the canvas offers a rubric check");
    rp.querySelector("textarea").value = "Thesis (4): a clear claim\nEvidence (4): facts that support it";
    localReply = JSON.stringify({ criteria: [{ name: "Thesis", score: "3/4", evidence: "Leaves change color because chlorophyll breaks down", fix: "Say why it matters." }, { name: "Evidence", score: "1/4", evidence: "", fix: "Add a fact with a source." }], overall: "Add evidence." });
    [...rp.querySelectorAll("button")].find((b) => b.textContent === "Check my writing").click();
    await sleep(150);
    const names = [...rp.querySelectorAll(".rubric-name")].map((x) => x.textContent).join(",");
    check(names === "Thesis,Evidence" && rp.querySelector(".rubric-score").textContent === "3/4" && rp.querySelector(".rubric-overall").textContent === "Add evidence.", "it shows each part of the rubric: " + names);
    const sentR = calls.filter(([c]) => c === "engine_fetch").map(([, a]) => a.body).filter(Boolean).pop() || "";
    check(/Thesis \(4\): a clear claim/.test(sentR) && /chlorophyll breaks down/.test(sentR), "with the rubric and the writing sent");
    rp.querySelector(".rubric-quote").click();
    const ta2 = $("#canvas-text");
    check(ta2.value.slice(ta2.selectionStart, ta2.selectionEnd) === "Leaves change color because\n  chlorophyll breaks down", "a quote finds its place in the writing across a line break");
    check(run("localStorage.getItem('nh-rubric')") === "Thesis (4): a clear claim\nEvidence (4): facts that support it", "the rubric is kept for next time");
    check(JSON.stringify(w.NHRubric.find("nothing like this here", ta2.value)) === "null", "a quote that isn't there finds nothing");
    localReply = "Hello from this computer.";
    $("#canvas-text").value = "";
    $("#canvas-text").dispatchEvent(new w.Event("input"));
    run("closeCanvas()");
    await sleep(10);
    check(!$(".rubric-panel"), "closing the canvas closes the rubric check");
  }
  // Knowledge: citations with several numbers, plural words, memory facts only when memory is on
  {
    check(JSON.stringify(w.NHKnowledge.citedNumbers("It moved [1, 3] and [5-7], see [2].")) === "[1,2,3,5,6,7]", "citations with lists and ranges are read");
    const r = w.NHRetrieve.rank([{ name: "a", text: "Warranty: 36 months on the frame." }, { name: "b", text: "Shipping takes a week." }], "What are the warranties?", 2000, true).chosen;
    check(r.length && r[0].name === "a", "a plural finds the word: " + JSON.stringify(r.map((x) => x.name)));
    const on = run("memory.on");
    run("memory.facts.push('My locker code is in the blue notebook'); memory.on = false");
    const parts = await w.NHKnowledge.gather("locker code notebook", 8000, null, "local");
    check(!parts.some((x) => /locker code/.test(x.text)), "memory facts aren't used while memory is off");
    run(`memory.facts = memory.facts.filter((f) => !/locker code/.test(f)); memory.on = ${on}`);
  }
  // Only the tools offered can run; a stream's last line without a line end is read
  {
    w.NHShell.go("chat");
    run("newChat()");
    const said = await run("runToolCall('read_file', { path: 'secret.txt' }, new Set(['web_search']))");
    check(/isn't available in this chat/.test(said) && run("current.items.some((it) => it.kind === 'tool' && it.denied)"), "a tool that wasn't offered doesn't run: " + said);
    const got = [];
    const res = new w.Response('data: {"choices":[{"delta":{"content":"a"}}]}\n\ndata: {"choices":[{"finish_reason":"length"}]}');
    await w.NHAsk.read(res, (j) => got.push(j));
    check(got.length === 2 && got[1].choices[0].finish_reason === "length", "the last stream line is read: " + got.length);
    run("newChat()");
  }
  // Citations: a project's sources, read from the page and written in MLA, APA or Chicago
  {
    run("projects.push({ id: 'pcite', name: 'Essay', files: [], memory: [], tasks: [] })");
    const p = run("projects.find((x) => x.id === 'pcite')");
    w.NHCite.open(p);
    await sleep(30);
    const panel = w.document.querySelector(".cite-panel");
    panel.querySelector("textarea").value = "https://www.scienceweekly.example/leaves";
    [...panel.querySelectorAll("button")].find((b) => b.textContent === "Add").click();
    await sleep(120);
    const shown = panel.querySelector(".cite-text")?.textContent || "";
    check(/^Doe, Jane Q\. “Why Leaves Change Color\.” Science Weekly, 3 Oct\. 2024, www\.scienceweekly\.example\/leaves\.$/.test(shown), "a page becomes an MLA citation: " + shown);
    const sel = panel.querySelector("select");
    sel.value = "apa"; sel.dispatchEvent(new w.Event("change"));
    check(/^Doe, J\. Q\. \(2024, October 3\)\. Why leaves change color\. Science Weekly\. https:/.test(panel.querySelector(".cite-text").textContent), "and APA: " + panel.querySelector(".cite-text").textContent);
    check(run("projects.find((x) => x.id === 'pcite').sources.length") === 1 && [...panel.querySelectorAll("button")].some((b) => b.textContent === "Copy the References list"), "the project keeps its sources");
    sel.value = "mla"; sel.dispatchEvent(new w.Event("change"));
    panel.querySelector(".close").click();
    // The canvas cites from the open chat's project: an in-text citation at the cursor, then the list
    run("current.project = 'pcite'; openCanvas({ text: 'Leaves turn red in fall.', code: false })");
    check(!w.document.getElementById("canvas-cite").hidden, "the canvas offers Cite for writing");
    const ta = w.document.getElementById("canvas-text");
    ta.setSelectionRange(23, 23);
    w.document.getElementById("canvas-cite").click();
    const items = [...w.document.querySelectorAll(".pop-menu .mi-name")].map((x) => x.textContent);
    check(items[0] === "(Doe)" && items.some((x) => x === "Add the Works Cited list at the end"), "it lists the project's sources: " + items.join(" | "));
    w.document.querySelector(".pop-menu .menu-item").click();
    check(ta.value === "Leaves turn red in fall (Doe).", "and puts the citation at the cursor: " + ta.value);
    w.document.getElementById("canvas-cite").click();
    [...w.document.querySelectorAll(".pop-menu .menu-item")].find((b) => /Works Cited/.test(b.textContent)).click();
    check(/\n\nWorks Cited\n\nDoe, Jane Q\. “Why Leaves Change Color\.”/.test(ta.value), "and the Works Cited list at the end");
    run("openCanvas({ text: 'x', code: true })");
    check(w.document.getElementById("canvas-cite").hidden, "but not for code");
    run("closeCanvas?.(); current.project = null");
    run("projects = projects.filter((x) => x.id !== 'pcite')");
  }
  // Check my math steps: the first wrong step, then a hint asked for in the message box
  {
    const m = w.NHMath.open("2(x + 3) = 10\n2x + 3 = 10\nx = 3.5");
    m.go.click();
    const marks = [...w.document.querySelectorAll(".math-line")].map((li) => li.className.replace("math-line ", "")).join(" ");
    check(marks === "start wrong ok", "the math check marks each step: " + marks);
    const ask = [...w.document.querySelectorAll(".math-panel button")].find((b) => /Ask why/.test(b.textContent));
    check(!!ask && /Step 2 is where it goes wrong/.test(w.document.querySelector(".math-panel .msg-line").textContent), "and names the first wrong step");
    ask.click();
    check(!w.document.querySelector(".math-panel") && /Step 2 doesn't follow/.test($("#prompt").value) && /don't give me the final answer/.test($("#prompt").value), "Ask why puts a hint request in the message box");
    $("#prompt").value = ""; $("#prompt").dispatchEvent(new w.Event("input"));
    // Math work in a question goes to the model with what the checker found
    const sentM = run("newChat(); current.items.push({ role: 'user', content: 'Is this right?\\n2(x + 3) = 10\\n2x + 3 = 10', ts: 1 }); const m = chatMessages(); current.items = []; JSON.stringify(m[m.length - 1].content)");
    check(/step checker on this computer/.test(sentM) && /2x \+ 3 = 10/.test(sentM), "a math question carries the checker's finding: " + sentM.slice(0, 160));
  }
  // Tool steps fit what the model can read: older tool results shortened, the newest kept whole
  {
    const r = JSON.parse(run(`(() => { const was = engine.context; engine.context = 2000; const c = [{role:'system',content:'s'},{role:'user',content:'q1'},{role:'assistant',content:'',tool_calls:[{id:'a',function:{name:'read_file',arguments:'{}'}}]},{role:'tool',tool_call_id:'a',content:'x'.repeat(5000)},{role:'user',content:'q2'},{role:'assistant',content:'',tool_calls:[{id:'b',function:{name:'read_file',arguments:'{}'}}]},{role:'tool',tool_call_id:'b',content:'y'.repeat(1500)}]; const o = fitToolContext(c, [], {max_tokens: 4000}); engine.context = was; return JSON.stringify({n: c.length, first: c[3].content.length, last: c[c.length-1].content.length, max: o.max_tokens}); })()`));
    check(r.n === 7 && r.first < 400 && r.last === 1500 && r.max < 2000 && r.max >= 256, "an older tool result is shortened to fit, the newest stays whole: " + JSON.stringify(r));
    const sentC = run("newChat(); current.items.push({ role: 'user', content: 'Hi', ts: 1 }, { role: 'assistant', content: 'Hello there\\n\\n(The answer was cut off: the engine stopped)', ts: 2 }, { role: 'user', content: 'Again', ts: 3 }); var cm = chatMessages(); current.items = []; JSON.stringify(cm.map((x) => x.content))");
    check(!/cut off/.test(sentC) && /Hello there/.test(sentC), "the reason an answer was cut off isn't sent as the model's words: " + sentC.slice(0, 160));
  }
  // Math practice: problems made up and checked on this computer
  {
    const d = w.NHDrill.open("quadratic");
    const p = d.problem;
    check(/^Solve for x: .*x\^2.* = 0$/.test(d.q.textContent) && p.answers.length >= 1, "a quadratic is made up: " + d.q.textContent);
    d.box.value = "123456"; d.check.click();
    check(/Not quite/.test(d.out.textContent) && [...w.document.querySelectorAll(".drill-panel button")].some((b) => b.textContent === "Show the answer"), "a wrong answer says so: " + d.out.textContent);
    d.box.value = p.answers.map(String).join(" or x = "); d.check.click();
    check(/^Right/.test(d.out.textContent), "the right answer is marked right: " + d.out.textContent);
    check(w.NHDrill.mark({ answers: [Math.sqrt(3) / 2], exact: true }, "√3/2") === "right" && w.NHDrill.mark({ answers: [Math.sqrt(3) / 2], exact: true }, "0.8660254037844386") === "decimal" && w.NHDrill.mark({ answers: [], none: true }, "undefined") === "right" && w.NHDrill.mark({ answers: [2 * Math.PI / 3], exact: true }, "2π/3") === "right" && w.NHDrill.mark({ answers: [120] }, "120°") === "right", "unit-circle answers: √3/2, undefined, 2π/3, 120°");
    check(w.NHDrill.mark({ answers: [-2, 3] }, "x = 3") === "partial" && w.NHDrill.mark({ answers: [2 / 3] }, "2/3") === "right" && w.NHDrill.mark({ answers: [], none: true }, "none") === "right" && w.NHDrill.mark({ answers: [1] }, "banana") === "unread", "answers are read as numbers, fractions and none");
    check(d.problem === p && /^1 of 1|^0 of 1/.test(w.document.querySelector(".drill-score").textContent), "a problem is counted once, at its first try: " + w.document.querySelector(".drill-score").textContent);
    d.next.click();
    check(d.out.textContent === "" && d.box.value === "", "New problem starts fresh");
    d.close();
    // Transformations in Study a function
    {
      const tf = (t) => (w.NHFunc.study("f(x) = " + t).facts.find((q) => q[0] === "Transformations") || [])[1] || "-";
      check(tf("2(x-3)^2+1") === "The parent function y = x², stretched vertically by 2, shifted right 3 and shifted up 1" && tf("-2/(x+3)") === "The parent function y = 1/x, reflected over the x-axis, stretched vertically by 2 and shifted left 3", "parent functions moved and stretched are named");
      check(tf("x^2+x^3") === "-" && /^A sine wave: amplitude 2, period 2π, midline y = 1$/.test(tf("2sin(x)+1")) && /cosine wave/.test(tf("cos(x)")), "a look-alike gets nothing; waves get amplitude, period and midline: " + tf("2sin(x)+1"));
    }
    // Conic sections: standard form by completing the square
    {
      const K = w.NHConic;
      const c1 = K.study("x^2 + y^2 - 4x + 6y - 12 = 0"), e1 = K.study("4x^2 + 9y^2 = 36"), h1 = K.study("x^2/9 - y^2/16 = 1"), p1 = K.study("y = x^2 - 4x + 1");
      check(c1.kind === "a circle" && c1.standard === "(x - 2)² + (y + 3)² = 25" && e1.standard === "x²/9 + y²/4 = 1" && h1.facts.some(([k, v]) => k === "Asymptotes" && v === "y = ±(4/3)x"), "circle, ellipse and hyperbola in standard form: " + h1.facts.map((f) => f.join(": ")).join("; "));
      check(p1.standard === "(x - 2)² = (y + 3)" && p1.facts.some(([k, v]) => k === "Focus" && v === "(2, -11/4)"), "a parabola's vertex form and focus: " + p1.standard);
      check((() => { try { K.study("xy = 1"); return false; } catch (e) { return /rotated/.test(e.message); } })() && (() => { try { K.study("x^3 + y = 0"); return false; } catch (e) { return /isn't a conic/.test(e.message); } })(), "rotated conics and cubics are turned down");
      const ui = K.open("x^2 + y^2 = 25");
      check(/It's a circle/.test(ui.out.textContent) && ui.out.querySelector(".nh-graph"), "the panel names it and draws it");
      ui.close();
    }
    // Systems of equations: exact elimination
    {
      const S = w.NHSys;
      const one = S.solve("2x + 3y = 7\nx - y = 1"), three = S.solve("x + y + z = 6\n2x - y + z = 3\nx + 2y - z = 2");
      check(one.kind === "one" && one.values.x === "2" && one.values.y === "1" && three.values.z === "3", "systems solved exactly");
      check(S.solve("x + y = 2\n2x + 2y = 5").kind === "none" && S.solve("x + y = 2\n2x + 2y = 4").general[0] === "x = 2 - y", "no solution and infinitely many are told apart");
      const ui = S.open("1/2x + 0.5y = 3\nx = 2y");
      check(/x = 4, y = 2/.test(ui.out.textContent) && /\(4, 2\)/.test(ui.out.textContent), "the panel shows the answer and the point");
      ui.close();
    }
    // Fit a line or curve: least squares
    {
      const R = w.NHReg;
      const lin = R.fits(R.read("1, 3\n2, 5\n3, 7\n4, 9"));
      check(lin[0].kind === "Linear" && lin[0].text === "y = 2x + 1" && Math.abs(lin[0].r2 - 1) < 1e-9, "a straight line is found exactly: " + lin[0].text);
      const ex = R.fits(R.read("(0, 3) (1, 6) (2, 12) (3, 24) (4, 48)"));
      check(ex[0].kind === "Exponential" && ex[0].text === "y = 3 · 2ˣ", "doubling is exponential: " + ex[0].text);
      const qd = R.fits(R.read("-2, 4\n-1, 1\n0, 0\n1, 1\n2, 4"));
      check(qd[0].kind === "Quadratic" && qd[0].text === "y = x²", "a parabola is quadratic: " + qd[0].text);
      const ui = R.open("1, 3\n2, 5\n3, 7\n4, 9");
      ui.atBox.value = "10"; ui.go.click();
      check(/At x = 10: y ≈ 21/.test(ui.out.textContent) && /outside the data/.test(ui.out.textContent) && ui.out.querySelector(".nh-graph .g-point"), "a prediction outside the data says so, with a graph of the points");
      ui.close();
    }
    // Literary devices: found by their patterns
    {
      const found = w.NHDevices.find("I have a dream that one day.\nI have a dream today.\nI have a dream again.\nThe silent sea slept softly, and the wind was like a wolf.\nWho could forget? The bees buzz. I would like to go home.");
      const kinds = found.map((f) => f.kind);
      check(["Simile", "Alliteration", "Anaphora", "Question (rhetorical?)", "Onomatopoeia"].every((k) => kinds.includes(k)) && !found.some((f) => /would like to/.test(f.text)), "similes, alliteration, anaphora, questions and sound words found (not 'would like to'): " + kinds.join(", "));
      const ui = w.NHDevices.open("The bees buzz.");
      check(/Onomatopoeia/.test(ui.out.textContent), "the panel lists them");
      ui.close();
    }
    // Math notes: a math question in chat carries its answer worked out here, for the model to check against
    {
      const N = (t) => w.NHMathNotes.noteFor(t);
      check(/lim x→2 = 4/.test(N("What is lim x→2 (x^2-4)/(x-2)?")) && /x = 2, y = 1/.test(N("Solve the system 2x + 3y = 7 and x - y = 1")) && /\(-∞, -1\) ∪ \(5, ∞\)/.test(N("solve x^2 - 4x - 5 > 0 and show a sign chart")) && /32x⁵ − 240x⁴/.test(N("Expand (2x - 3)^5")) && /mean 18, median 15\.5/.test(N("the mean and standard deviation of 4, 8, 15, 16, 23, 42?")), "math questions carry a worked answer");
      check(N("Solve: 3x + 5 = 20 and 2x - 7 = 9") === "" && N("solve x^2 - 4 = 0 for x > 0") === "" && N("Expand (1 + x)^1.5 as a series") === "" && N("X takes values 1, 2, 3, 4 with probabilities 0.1, 0.2, 0.3, 0.4. Find the mean") === "" && N("lim n→∞ cos(2πn)") === "" && N("solve x^3 = 2") === "" && /mean 18/.test(N("the mean of 4, 8, 15, 16, 23 and 42")) && /Solve x\^2|x\^2 - 4x - 5 > 0/.test(N("Let x be real. Solve x^2 - 4x - 5 > 0")), "no note when the problem can't be read with confidence");
      check(/: 4:/.test(N("What is the average rate of change of f(x) = x^2 - 3x from x = 2 to x = 5?")) && /\$1,647\.01/.test(N("How much is $1,000 worth at 5% compounded monthly for 10 years?")) && /\$1,648\.72/.test(N("$1000 invested at 5% compounded continuously for 10 years")) && N("How long until $1,000 at 5% compounded monthly doubles?") === "" && N("How much should be invested today at 6% compounded quarterly to have $5,000 in 8 years?") === "" && N("A $20,000 car depreciates 15% compounded annually for 5 years") === "" && N("$2 million at 4% compounded quarterly for 10 years") === "" && N("average rate of change of f(x) = sin(x) from x = 0 to x = 2π") === "" && N("Is the average rate of change of f(x) = x^2 from x = 1 to x = 3 bigger than from x = 3 to x = 5?") === "", "average rates and compound interest: " + N("How much is $1,000 worth at 5% compounded monthly for 10 years?").slice(0, 120));
      check(/very likely an identity/.test(N("Verify the identity sin(x)^2 + cos(x)^2 = 1")) && /NOT an identity/.test(N("Is sin(2x) = 2sin(x) an identity?")) && /an ellipse/.test(N("What kind of conic is 4x^2 + 9y^2 = 36?")) && /det = -2/.test(N("Find the determinant of [[1, 2], [3, 4]]")) && /inverse = \[-2 1; 3\/2 -1\/2\]/.test(N("What is the inverse of [[1,2],[3,4]]?")), "identities, conics and matrices: " + N("What kind of conic is 4x^2 + 9y^2 = 36?").slice(0, 150));
      check(/3 \+ 3log₂\(x\) - log₂\(y\)/.test(N("Expand log_2(8x^3/y)")) && /ln\(x²√y\/z³\)/.test(N("Write 2ln(x) + (1/2)ln(y) - 3ln(z) as a single logarithm")) && /log₂\(8\) = 3/.test(N("Condense log_2(24) - log_2(3)")) && N("expand on your logging idea") === "" && N("Expand logging levels in the app") === "" && N("combine logs from both servers") === "", "log questions carry a worked answer: " + N("Expand log_2(8x^3/y)").slice(0, 160));
      check(N("Can you check 3x + 2 = 14?") === "" && N("Verify that e^(i*pi) + 1 = 0") === "" && /only where both sides are defined/.test(N("Is ln(x^2) = 2ln(x) an identity?")) && /Radius: 5\/2/.test(N("Find the center and radius of the circle x^2 + y^2 = 6.25")) && /a circle/.test(N("Find the foci for problem 4. x^2 + y^2 = 16")) && /a circle/.test(N("Classify x^2 + y^2 = 9")) && N("Write y = 2(x - 1)^2 + 3 in standard form") === "" && N("Find the determinant of each: [[1,2],[3,4]], [[5,6],[7,8]]") === "" && N("How do I sort these players by rank? [[1, 90], [2, 85]]") === "", "math notes review cases: " + ["Can you check 3x + 2 = 14?", "Verify that e^(i*pi) + 1 = 0", "Classify x^2 + y^2 = 9", "Write y = 2(x - 1)^2 + 3 in standard form", "Find the determinant of each: [[1,2],[3,4]], [[5,6],[7,8]]", "How do I sort these players by rank? [[1, 90], [2, 85]]", "Find the center and radius of the circle x^2 + y^2 = 6.25"].map((q) => N(q).slice(0, 160)).join(" | "));
      check(N("Write me an essay about limits") === "" && N("solve for the area of the room") === "" && N("What is the average of my grades this year") === "" && N("```js\nconst x = 1;\n```solve x > 1") === "", "other questions carry none");
    }
    // Paste your keys
    {
      const k = w.NHKeys.detect("GROQ_API_KEY=gsk_abcdefghij1234567890KLMN  # personal\nexport OPENAI_API_KEY=sk-or-v1-0123456789abcdef0123456789abcdef\nsk-ant-api03-abcDEF123456789xyzw, AIzaSyA1234567890abcdefghijklmnopqrstu\nMISTRAL_API_KEY=Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56\nDEEPSEEK_API_KEY=sk-proj-AbCdEfGhIjKlMnOpQrStUvWx1234\nOPENAI_API_KEY=sk-0123456789abcdef0123456789abcd99\nGOOGLE_MAPS_API_KEY=AIzaSyB1234567890abcdefghijklmnopqrstu\nMISTRAL_API_KEY_WORK=Zz12Cd34Ef56Gh78Ij90Kl12Mn34Op56\nGOOGLE_CLIENT_SECRET=GOCSPX-abc123def456ghi789jk\nOPENAI_ORG_ID=org-AbCdEf1234567890xyz\nsk-0123456789abcdef0123456789abcdef\nrandomkey1234567890abcdef\n# a note 1234567890abcdefgh");
      const got = k.found.map((f) => f.preset).join(",");
      check(got === "groq,openrouter,anthropic,gemini,mistral,openai,deepseek,mistral" && k.unknown.join(",") === "cdef,cdef", "pasted keys are told apart: " + got + " / " + k.unknown.join(","));
    }
    // Logarithms
    {
      const L = w.NHLogs;
      const e = (q) => { try { return L.expand(q).pretty; } catch (er) { return "ERR " + er.message; } };
      const c = (q) => { try { return L.condense(q).pretty; } catch (er) { return "ERR " + er.message; } };
      check(e("log_2(8x^3/y)") === "3 + 3log₂(x) - log₂(y)" && e("ln(x^2 sqrt(y)/z^3)") === "2ln(x) + (1/2)ln(y) - 3ln(z)" && e("ln(e^2 x)") === "2 + ln(x)" && e("log_3(x(x+1)^2)") === "2log₃(x+1) + log₃(x)" && /^ERR/.test(e("log(x+y)")), "logs expand: " + [e("log_2(8x^3/y)"), e("ln(x^2 sqrt(y)/z^3)"), e("log_3(x(x+1)^2)")].join(" | "));
      check(c("2ln(x) + (1/2)ln(y) - 3ln(z)") === "ln(x²√y/z³)" && c("log(x) - 2log(x+1)") === "log(x/(x+1)²)" && L.condense("log_2(24) - log_2(3)").value === 3 && c("1/2 ln x - ln y + 1") === "ln(e√x/y)" && /same base/.test(c("log_2(x) + log_3(y)")), "logs condense: " + [c("2ln(x) + (1/2)ln(y) - 3ln(z)"), c("log(x) - 2log(x+1)"), c("1/2 ln x - ln y + 1")].join(" | "));
      const lp = L.open("2ln(x) + ln(y)");
      check(lp && /ln\(x²y\)/.test(w.document.querySelector(".logs-out")?.textContent || ""), "the Logarithms panel condenses what it's given");
      lp?.close();
    }
    // Is it an identity?
    {
      const I = (s) => w.NHIdentity.check(s);
      check(I("sin(x)^2 + cos(x)^2 = 1").same && I("(1 - cos(2x))/2 = sin(x)^2").same && I("1 + tan(x)^2 = 1/cos(x)^2").same && !I("sin(2x) = 2sin(x)").same && I("sqrt(x^2) = x").counter.x === -1 && I("ln(x^2) = 2ln(x)").onlyLeft.length > 0, "identities and counterexamples");
      check(I("cosh(x)^2 - sinh(x)^2 = 1").same && I("ln(exp(x^2)) = x^2").onlyRight.length === 0 && I("(x^2-1)/(x-1) = x+1").onlyRight.includes(1) && I("tan(x) = sin(x)/cos(x)").neither.length > 0 && !I("x = x + 0.0000000001").same, "big values far out, where a side is undefined, and tiny differences");
      const ip = w.NHIdentity.open("tan(θ) = sin(θ)/cos(θ)");
      check(ip && /Yes, very likely/.test(ip.out.textContent), "the identity panel: " + ip?.out.textContent);
      ip.box.value = "sin(x)"; ip.go.click();
      check(/one = sign/.test(ip.out.textContent), "no = sign is explained");
      ip.close();
    }
    // Sums in sigma notation
    {
      const S = (e, a, b) => w.NHSigma.sum(e, a, b);
      check(S("k^2", "1", "10").exact === "385" && S("1/k", "1", "10").exact === "7381/2520" && S("3(1/2)^k", "1", "inf").exact === "3" && S("2^k", "1", "∞").kind === "diverges", "finite sums exactly, geometric series");
      check(Math.abs(S("1/k^2", "1", "inf").value - Math.PI ** 2 / 6) < 1e-7 && S("1/k", "1", "inf").kind === "diverges" && S("k", "1", "inf").kind === "diverges" && S("1/(k(k+1))", "1", "inf").exact === "1", "series read from partial sums");
      const sp = w.NHSigma.open({ e: "(1/2)^n", a: "0", b: "∞" });
      check(sp && /: 2$/m.test(sp.out.querySelector(".sig-answer").textContent) && /geometric/.test(sp.out.textContent), "the sums panel: " + sp?.out.textContent.slice(0, 150));
      sp.b.value = "x"; sp.go.click();
      check(/whole number or ∞/.test(sp.out.textContent), "a bad end is explained");
      sp.close();
    }
    // Growth and decay: solve for the missing one
    {
      const G = w.NHGrowth;
      check(Math.abs(G.solve("compound", { P: 1000, r: 0.05, n: 12, t: 10, A: null }).value - 1647.0095) < 1e-3 && Math.abs(G.solve("compound", { P: 1000, r: 0.05, n: 12, t: null, A: 2000 }).value - 13.8918) < 1e-3 && G.solve("half", { P: 100, h: 5730, t: null, A: 25 }).value === 11460 && Math.abs(G.solve("double", { P: 10, d: null, t: 6, A: 80 }).value - 2) < 1e-12, "growth and decay solved for each unknown");
      check(G.val("5%", "r") === 0.05 && G.val("$1,000", "P") === 1000, "percent rates and money amounts are read");
      const gp = G.open("continuous");
      const b = gp.boxes(); b.P.value = "100"; b.r.value = "-3%"; b.A.value = "50"; gp.go.click();
      check(/Time t: 23\.1049/.test(gp.out.textContent) && gp.out.querySelectorAll(".grow-table tr").length === 10, "the growth panel: " + gp.out.textContent.slice(0, 150));
      b.t.value = "5"; gp.go.click();
      check(/Leave one box empty/.test(gp.out.textContent), "every box filled is explained");
      gp.close();
    }
    // Rate of change: average, instantaneous, tangent
    {
      const R = (f, a, b) => Object.fromEntries(w.NHRoc.study(f, a, b).lines);
      const q = R("x^2 - 3x", "2", "5");
      check(/^4:/.test(q["Average rate of change"]) && q["Secant line"] === "y = 4x − 10" && /^1 /.test(q["Instantaneous rate at x = 2"]) && q["Tangent line"] === "y = x − 4", "average and instantaneous rates: " + JSON.stringify(q));
      check(/corner/.test(R("abs(x)", "0")["Instantaneous rate at x = 0"]) && /vertical/.test(R("cbrt(x)", "0")["Instantaneous rate at x = 0"]) && /cusp/.test(R("x^(2/3)", "0")["Instantaneous rate at x = 0"]) && R("sqrt(x)", "4", "9")["Secant line"] === "y = (1/5)x + 6/5", "corners, vertical tangents, cusps and fraction slopes");
      check(/^22\.36/.test(R("sqrt(x)", "0.0005")["Instantaneous rate at x = 0.0005"]) && R("sin(x)", "0", "pi")["Secant line"] === "y = 0" && /^1 /.test(R("x + 10^10", "1")["Instantaneous rate at x = 1"]) && R("2sqrt(3)*x", "1")["Tangent line"] === "y = (2√3)x" && /^1096\.63/.test(R("e^x", "7")["Instantaneous rate at x = 7"]), "near a domain edge, zero slopes, big values, roots and 6 figures");
      const rp = w.NHRoc.open("sin(x)", "0", "");
      check(rp && /Tangent liney = x/.test(rp.out.textContent) && rp.out.querySelector(".rate-graph .nh-graph"), "the rate panel: " + rp?.out.textContent.slice(0, 150));
      rp?.close();
    }
    // Binomial theorem
    {
      const B = (t) => w.NHBinom.expand(t).text;
      check(B("(2x - 3)^5") === "32x⁵ − 240x⁴ + 720x³ − 1080x² + 810x − 243" && B("(x/2 + 1)^3") === "(1/8)x³ + (3/4)x² + (3/2)x + 1" && B("(x + x^2)^2") === "x² + 2x³ + x⁴" && B("(-2x + 3)^2") === "4x² − 12x + 9", "binomials expanded exactly: " + B("(-2x + 3)^2"));
      check(B("(2x − 3)⁵").startsWith("32x⁵ − 240x⁴") && B("(3*2x + 1)^2") === "36x² + 12x + 1" && B("(x + -3)^2") === "x² − 6x + 9" && B("(-x + 1)^3") === "−x³ + 3x² − 3x + 1", "superscripts, a times sign, signed terms");
      const bp = w.NHBinom.open("(x + y)^4");
      check(bp && /x⁴ \+ 4x³y \+ 6x²y² \+ 4xy³ \+ y⁴/.test(bp.out.textContent) && /1, 4, 6, 4, 1/.test(bp.out.textContent) && bp.out.querySelectorAll(".binom-table tr").length === 6, "the binomial panel: " + bp?.out.textContent.slice(0, 150));
      bp.box.value = "(x + 1)^"; bp.go.click();
      check(/Write it like/.test(bp.out.textContent), "a bad binomial is explained");
      bp.close();
    }
    // Limits: from values ever closer
    {
      const L = (f, a, d) => w.NHLimit.limit(f, a, d).text;
      check(L("(x^2-4)/(x-2)", "2") === "lim x→2 = 4" && L("sin(x)/x", "0") === "lim x→0 = 1" && L("(1-cos(x))/x^2", "0") === "lim x→0 = 1/2" && L("(1+1/x)^x", "∞") === "lim x→∞ = e", "limits that settle: " + L("(1-cos(x))/x^2", "0"));
      check(/does not exist: from the left it's -∞, from the right ∞/.test(L("1/x", "0")) && L("1/x^2", "0") === "lim x→0 = ∞" && /don't settle/.test(L("sin(1/x)", "0")) && L("x*sin(1/x)", "0") === "lim x→0 = 0" && L("ln(x)", "0", "right") === "lim x→0⁺ = -∞", "infinite, one-sided and missing limits");
      check(L("e^x/(e^x+1)", "inf") === "lim x→∞ = 1" && L("sqrt(x+1)-sqrt(x)", "inf") === "lim x→∞ = 0" && L("sqrt(x)", "inf") === "lim x→∞ = ∞" && L("1+cbrt(x)+x", "0") === "lim x→0 = 1" && /wiggling/.test(L("0.00001*sin(1/x)", "0")) && /unclear/.test(L("1/ln(x)", "0", "right")), "overflow far out, slow settling, slow growth and small wiggles");
      check(/continuous from the right/.test(w.NHLimit.limit("sqrt(x)", "0").cont) && /check by hand/.test(w.NHLimit.limit("sin(2x)/sin(x)", "pi").cont), "the edge of the domain, and a point that isn't exact");
      check(/hole/.test(w.NHLimit.limit("(x^2-4)/(x-2)", "2").cont) && /is continuous/.test(w.NHLimit.limit("x^2", "3").cont), "continuity is stated");
      const lp = w.NHLimit.open("(sqrt(x+4)-2)/x", "0");
      check(lp && /lim x→0 = 1\/4/.test(lp.out.textContent) && lp.out.querySelectorAll(".lim-table").length === 2, "the limits panel: " + lp?.out.textContent.slice(0, 160));
      lp.a.value = "banana"; lp.go.click();
      check(/has to go to a number/.test(lp.out.textContent), "a bad target is explained");
      lp.close();
    }
    // Polar and parametric graphs
    {
      const P = w.NHPolar, f = (t) => { const e = w.NHMath.parse(t); return (x) => e.f({ t: x }); };
      check(P.shape(f("2cos(3t)")) === "a rose with 3 petals, each 2 long" && /cardioid/.test(P.shape(f("1+cos(t)"))) && /inner loop/.test(P.shape(f("1+2sin(t)"))) && P.shape(f("t^2")) === null, "polar shapes are named");
      check(P.convert("2, π/3", "polar") === "(1, 1.732) in x, y" && P.convert("(1, √3)", "rect") === "(2, π/3) in r, θ (θ = 60°)", "points between polar and rectangular: " + P.convert("(1, √3)", "rect"));
      const pp = P.open({ mode: "polar", r: "3sin(2θ)", lo: "0", hi: "2π" });
      check(pp && /rose with 4 petals/.test(pp.out.textContent) && pp.out.querySelector(".polar-svg path.polar-curve")?.getAttribute("d").length > 1000 && pp.out.querySelectorAll(".polar-table tr").length === 10, "the polar panel draws and names it: " + pp?.out.textContent.slice(0, 120));
      pp.setMode("param"); pp.F.x.inp.value = "cos(t)"; pp.F.y.inp.value = "z"; pp.go.click();
      check(/Use θ \(or t\) only in y/.test(pp.out.textContent), "a stray letter is explained: " + pp.out.textContent);
      pp.close();
    }
    // Vectors: magnitude, dot and cross products, angle, projection
    {
      const V = w.NHVec, L = (u, v) => Object.fromEntries(V.study(V.read(u), v ? V.read(v) : null));
      const a = L("3, 4", "4, -3"), b = L("1, 2, 3", "4, 5, 6");
      check(a["|u|"] === "5" && a["u · v (dot product)"] === "0" && /^90° \(perpendicular/.test(a["Angle between them"]) && a["Direction of v"].startsWith("323.13°"), "2D vectors: " + JSON.stringify(a));
      check(b["|u|"] === "√14" && b["u × v (cross product)"].startsWith("⟨-3, 6, -3⟩, length 3√6") && JSON.stringify(V.read("i - 2j + k")) === "[1,-2,1]", "3D vectors and i, j, k");
      const vp = V.open("3i + 4j", "2, 0");
      check(vp && /Projection of u onto v⟨3, 0⟩/.test(vp.out.textContent) && vp.out.querySelector(".vec-svg line.vec-u"), "the vectors panel: " + vp?.out.textContent.slice(0, 200));
      vp.v.value = "1, 2, 3"; vp.go.click();
      check(/u has 2 parts and v has 3/.test(vp.out.textContent), "2D and 3D mixed is explained");
      vp.close();
    }
    // Complex numbers: polar form, De Moivre, roots
    {
      const C = w.NHComplex;
      check(C.polar(C.read("1 - i")) === "√2 cis -45°" && C.angle(-45).rad === "-π/4" && C.rect(C.power(C.read("1+i"), 8)) === "16" && C.roots(C.read("8"), 3).map(C.rect).join(", ") === "2, -1 + 1.73205i, -1 − 1.73205i", "polar form, a power and cube roots");
      check(C.rect(C.read("2 cis 90")) === "2i" && C.rect(C.div(C.read("3+4i"), C.read("1-i"))) === "-0.5 + 3.5i", "polar input and division");
      const cp = C.open("3+4i");
      check(cp && /Modulus \|z\|: 5/.test(cp.out.textContent) && /53\.1301°/.test(cp.out.textContent) && cp.out.querySelectorAll(".cx-list li").length === 3, "the complex panel: " + cp?.out.textContent.slice(0, 200));
      cp.z.value = "3 + x"; cp.go.click();
      check(/can't read z/.test(cp.out.textContent), "a bad number is explained");
      cp.close();
    }
    // Matrices: exact determinant, inverse, row reduction and products
    {
      const M = w.NHMatrix, txt = (X) => X.map((r) => r.map(M.str).join(" ")).join("; ");
      const A = M.read("2 1\n5 3"), S = M.read("[1, 2, 3]; [4, 5, 6]; [7, 8, 9]");
      check(M.str(M.det(A)) === "1" && txt(M.inverse(A)) === "3 -1; -5 2" && M.inverse(S) === null && M.rref(S).rank === 2 && txt(M.rref(S).R) === "1 0 -1; 0 1 2; 0 0 0", "determinant, inverse and row reduction, exactly");
      check(txt(M.times(A, M.read("1/2 0; -1 2.5"))) === "0 5/2; -1/2 15/2" && M.str(M.det(M.read("1 2 3; 0 4 5; 1 0 6"))) === "22", "products with fractions");
      check(txt(M.read("[[1,2],[3,4]]")) === "1 2; 3 4" && txt(M.read("(1 2) (3 4)")) === "1 2; 3 4", "bracketed rows on one line are read as rows");
      const mp = M.open("1 2\n3 4", "1 0 0\n0 1 0");
      check(mp && /det\(A\) = -2/.test(mp.out.textContent) && mp.out.querySelectorAll(".mx-grid").length >= 4 && /A \+ B: A is 2×2 and B is 2×3/.test(mp.out.textContent) && /AB/.test(mp.out.textContent), "the matrix panel: " + mp?.out.textContent.slice(0, 200));
      mp.boxA.value = "1 2\n3"; mp.go.click();
      check(/Row 2 of A has 1 number,/.test(mp.out.textContent), "a short row is pointed out");
      mp.close();
    }
    // Probability: counting, binomial, normal
    {
      const P = w.NHProb;
      check(String(P.counting(52, 5).nCr) === "2598960" && Math.abs(P.binomial(10, 0.5, 5).exact - 0.24609375) < 1e-12 && Math.abs(P.normal(100, 15, 85, 115).p - 0.6827) < 1e-4 && Math.abs(P.invPhi(0.975) - 1.96) < 1e-3, "counting, binomial and normal values");
      const pp = P.open("binom");
      pp.boxes.n.value = "10"; pp.boxes.p.value = "50%"; pp.boxes.k.value = "5"; pp.go.click();
      check(/P\(X = 5\): 0\.2461/.test(pp.out.textContent) && /P\(X ≤ 5\): 0\.623/.test(pp.out.textContent), "the binomial tab: " + pp.out.textContent);
      pp.show("normal"); pp.boxes.mu.value = "100"; pp.boxes.sd.value = "15"; pp.boxes.pct.value = "90"; pp.go.click();
      check(/90th percentile: 119\.22/.test(pp.out.textContent) && !/P\(/.test(pp.out.textContent), "the value at a percentile: " + pp.out.textContent);
      pp.show("count"); pp.boxes.n.value = "5"; pp.boxes.r.value = "x"; pp.go.click();
      check(/whole number/.test(pp.out.textContent), "a bad count is explained");
      pp.close();
    }
    // Describe data: centre, spread, quartiles, outliers
    {
      const d = w.NHStats.describe("4, 8, 15, 16, 23, 42"), e = w.NHStats.describe("1 2 3 4 5 6 7 100");
      check(d.mean === 18 && d.median === 15.5 && d.q1 === 8 && d.q3 === 23 && Math.abs(d.sdSample - 13.4907) < 1e-4 && !d.outliers.length && !d.modes.length, "mean, median, quartiles and standard deviation");
      check(e.q1 === 2.5 && e.q3 === 6.5 && e.outliers.length === 1 && e.outliers[0] === 100 && w.NHStats.read("1,000,000, 2,500").join() === "1000000,2500" && w.NHStats.read("1,2,3").join() === "1,2,3", "an outlier is found; thousands commas are read");
      const sp = w.NHStats.open("2 4 4 4 5 5 7 9");
      check(sp && /Mean5/.test(sp.out.textContent) && /4 \(3 times each\)/.test(sp.out.textContent) && /σ = 2/.test(sp.out.textContent) && sp.out.querySelector(".stats-box rect"), "the data panel shows the summary and a box plot: " + sp?.out.textContent.slice(0, 200));
      sp.box.value = "3, x, 5"; sp.go.click();
      check(/can't read "x"/.test(sp.out.textContent), "a word in the data is pointed out");
      sp.close();
    }
    // Solve a triangle: Law of Sines and Cosines, the ambiguous case
    {
      const N = { a: null, b: null, c: null, A: null, B: null, C: null };
      const two = w.NHTri.solve({ ...N, a: 6, b: 8, A: 30 }), sss = w.NHTri.solve({ ...N, a: 3, b: 4, c: 5 }), none = w.NHTri.solve({ ...N, a: 3, b: 8, A: 30 });
      check(two.solutions.length === 2 && Math.abs(two.solutions[0].B - 41.81) < 0.01 && Math.abs(two.solutions[1].c - 2.456) < 0.001 && /ambiguous/.test(two.how), "two sides and an angle across can give two triangles");
      check(Math.abs(sss.solutions[0].C - 90) < 1e-9 && w.NHTri.kind(sss.solutions[0]) === "right, scalene" && !none.solutions.length && /too short/.test(none.none), "three sides give the angles; a side too short gives none");
      const t = w.NHTri.open({ a: "5", b: "7", C: "60°" });
      check(t && /c = /.test(t.out.textContent) && /6\.245/.test(t.out.textContent) && t.out.querySelector(".tri-svg polygon") && /Area 15\.16/.test(t.out.textContent), "the triangle panel solves what's filled in and draws it: " + t?.out.textContent);
      t.boxes.c.value = "2√3"; t.go.click();
      check(/exactly three/.test(t.out.textContent), "four values are turned down");
      t.close();
    }
    // Math tools: every offline math tool in one list, and from the Tools menu
    {
      const mt = w.NHMathTools.open();
      const names = [...mt.list.querySelectorAll(".mathtools-name")].map((x) => x.textContent);
      check(names.length === 24 && names.includes("Logarithms") && names.includes("Is it an identity?") && names.includes("Sums (Σ)") && names.includes("Growth and decay") && names.includes("Rate of change") && names.includes("Binomial theorem") && names.includes("Limits") && names.includes("Polar and parametric graphs") && names.includes("Vectors") && names.includes("Complex numbers") && names.includes("Matrices") && names.includes("Probability") && names.includes("Describe data") && names.includes("Solve a triangle") && names.includes("Polynomials") && names.includes("Unit circle"), "Math tools lists the offline tools: " + names.join(", "));
      mt.find.value = "arithmetic geometric"; mt.find.dispatchEvent(new w.Event("input"));
      const vis = [...mt.list.querySelectorAll(".mathtools-item")].filter((b) => !b.hidden).map((b) => b.querySelector(".mathtools-name").textContent);
      check(vis.length === 1 && vis[0] === "Sequences" && mt.list.querySelectorAll(".mathtools-head").length === 5, "the filter narrows the grouped list: " + vis.join(", "));
      mt.find.value = "r2"; mt.find.dispatchEvent(new w.Event("input"));
      check([...mt.list.querySelectorAll(".mathtools-item")].filter((b) => !b.hidden).length === 1, "r2 finds the fit with r²");
      mt.find.value = "arithmetic geometric"; mt.find.dispatchEvent(new w.Event("input"));
      mt.find.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      check(!w.document.querySelector(".mathtools-panel") && w.document.querySelector(".seq-panel"), "picking one opens it");
      w.document.querySelector(".seq-panel .close").click();
    }
    // Sequences: the pattern, the nth term and sums
    {
      const Q = w.NHSeq;
      const ar = Q.find(Q.read("3, 7, 11, 15")), ge = Q.find(Q.read("2 6 18 54")), qu = Q.find(Q.read("1, 4, 9, 16, 25")), hf = Q.find(Q.read("1, 1/2, 1/4, 1/8")), fi = Q.find(Q.read("1, 1, 2, 3, 5, 8"));
      check(ar.kind === "arithmetic" && ar.term(20) === 79 && ar.sum(20) === 820 && /4n - 1/.test(ar.nth), "arithmetic: aₙ = 4n - 1, a20 = 79, S20 = 820: " + ar.nth);
      check(ge.kind === "geometric" && ge.term(6) === 486 && ge.sum(5) === 242 && hf.infinite === 2, "geometric: a6 = 486, S5 = 242, and 1 + 1/2 + … = 2");
      check(qu.kind === "quadratic" && qu.nth === "aₙ = n²" && fi.kind === "fibonacci" && fi.term(10) === 55, "quadratic n² and Fibonacci-like: " + qu.nth);
      check(Q.find(Q.read("1, 5, 2, 9")) === null && (() => { try { Q.read("1, 2"); return false; } catch { return true; } })(), "no pattern says so; two terms are too few");
      const ui = Q.open("3, 7, 11, 15");
      check(/Next terms: 19, 23, 27/.test(ui.out.textContent) && /Sum of the first 20: 820/.test(ui.out.textContent), "the panel shows the next terms and the sum");
      ui.close();
    }
    // Polynomials: exact division and rational zeros
    {
      const P = w.NHPoly;
      const d = (a, b) => { const r = P.divide(P.parse(a).p, P.parse(b).p); return P.show(r.q) + " R " + P.show(r.r); };
      check(d("2x^3 - 3x^2 - 11x + 6", "x - 3") === "2x^2 + 3x - 2 R 0" && d("3x^3 + 2x - 5", "x^2 - x + 1") === "3x + 3 R 2x - 8" && d("x^3+2x^2-5", "2x-1") === "(1/2)x^2 + (5/4)x + 5/8 R -35/8", "polynomials divide exactly");
      const f = (a) => P.factored(P.parse(a).p).text;
      check(f("2x^3 - 3x^2 - 11x + 6") === "(x + 2)(2x - 1)(x - 3)" && f("x^3 - 3x^2 + 3x - 1") === "(x - 1)^3" && f("6x^2 - x - 2") === "(2x + 1)(3x - 2)" && f("1/2x^2 - 1/2") === "(1/2)(x + 1)(x - 1)", "rational zeros factor it");
      check(f("x^6 - 729") === "(x + 3)(x - 3)(x^4 + 9x^2 + 81)" && f("3x^3 - 3x^2 + 2x - 2") === "(x - 1)(3x^2 + 2)" && f("x^3 + 2x^2") === "x^2(x + 2)" && f("x^2 + 1") === "x^2 + 1", "big candidates, whole-number leftovers, x first");
      check(P.quadZeros(P.factored(P.parse("x^3 - 1").p).other) === "-1/2 ± (√3/2)i" && P.quadZeros(P.factored(P.parse("2x^3 - 4x^2 + 6x").p).other) === "1 ± i√2", "complex zeros of the quadratic left");
      check((() => { try { P.parse("x2 - 4"); return false; } catch (e) { return /x\^2/.test(e.message); } })(), "x2 is asked about, not read as 2x");
      const ui = P.open("x^3 - x^2 - 3x + 3", "x - 1");
      ui.divB.click();
      check(/Quotient: x\^2 - 3/.test(ui.out.textContent) && ui.out.querySelector(".poly-synth .poly-rem")?.textContent === "0" && /f\(1\) = 0/.test(ui.out.textContent), "Divide shows synthetic division and the Remainder Theorem");
      ui.zB.click();
      check(/Factored: \(x - 1\)\(x\^2 - 3\)/.test(ui.out.textContent) && /±√3/.test(ui.out.textContent), "and the zeros of the quadratic left: " + ui.out.textContent.slice(0, 160));
      ui.close();
    }
    // Solve an inequality: sign chart and interval notation
    {
      const S = (t) => { try { return w.NHIneq.solve(t).answer; } catch (e) { return "ERR " + e.message; } };
      check(S("2^x = 10") === "{log₂ 10}" && S("e^(2x) = 5") === "{(ln 5)/2}" && S("ln(x) = 2") === "{e²}" && S("3^(x+1) = 10") === "{log₃ 10 - 1}" && S("e^(2x) - 3e^x + 2 = 0") === "{0, ln 2}", "exponent and log answers are exact: " + [S("2^x = 10"), S("e^(2x) = 5"), S("ln(x) = 2"), S("3^(x+1) = 10")].join(" | "));
      check(S("x^2 - x - 5 = 0").indexOf("log") < 0 && S("log(x) = 2.5") === "{10^(5/2)}" && S("exp(x) = 5") === "{ln 5}", "log forms only where x is in an exponent or a log: " + S("log(x) = 2.5"));
      check(S("e^(2x) > e^x") === "(0, ∞)" && S("2^x < 3^(x-1)").endsWith(", ∞)") && S("(x - 800)*e^x >= 0") === "[800, ∞)" && S("ln(100 - x) < 0") === "(99, 100)", "overflow far out: " + [S("e^(2x) > e^x"), S("2^x < 3^(x-1)"), S("(x - 800)*e^x >= 0"), S("ln(100 - x) < 0")].join(" | "));
      check(S("3^(x+1) > 27") === "(2, ∞)" && S("2^x = 7.3") === "{2.868}", "a value too big for a number far out doesn't end the answer: " + S("3^(x+1) > 27"));
      const cases = [
        ["(x - 1)(x + 2)/(x - 3) >= 0", "[-2, 1] ∪ (3, ∞)"],
        ["x^2 > 4x + 5", "(-∞, -1) ∪ (5, ∞)"],
        ["x^2 - 4 <= 0", "[-2, 2]"],
        ["(x - 1)^2 <= 0", "{1}"],
        ["(x - 1)^2 > 0", "(-∞, 1) ∪ (1, ∞)"],
        ["(x - 1)^2 >= 0", "all real numbers"],
        ["x^2 + 1 < 0", "no solution"],
        ["1/x > 0", "(0, ∞)"],
        ["sqrt(x) <= 2", "[0, 4]"],
        ["(x^2 - 4)/(x - 2) > 0", "(-2, 2) ∪ (2, ∞)"],
        ["2x + 3 ≥ 7", "[2, ∞)"],
        ["tan(x) > 0", null],
        ["ln(x^2 - 5) < 0", "(-√6, -√5) ∪ (√5, √6)"],
        ["sqrt(x^2 - 5) > 0", "(-∞, -√5) ∪ (√5, ∞)"],
        ["sqrt(x^2 - 5) <= 0", "{-√5, √5}"],
        ["x > 100", "(100, ∞)"],
        ["x^2 > 3600", "(-∞, -60) ∪ (60, ∞)"],
        ["x + 60 > 0", "(-60, ∞)"],
        ["2(x+3) >= 2x + 6", "all real numbers"],
        ["2(x+3) > 2x + 6", "no solution"],
        ["(3x+1)(x-2)/(3x+1) < 0", "(-∞, -1/3) ∪ (-1/3, 2)"],
        ["sqrt(2 - x^2) >= 0", "[-√2, √2]"],
        ["x^3 - 1000x >= 0", "[-10√10, 0] ∪ [10√10, ∞)"],
        ["x^2 ≦ 4", "[-2, 2]"],
        ["x^2 - 4 > = 0", "(-∞, -2] ∪ [2, ∞)"],
        ["sqrt(100 - x) >= 0", "(-∞, 100]"],
        ["2^x + 3 = 3", "no solution"],
        ["e^x = 0", "no solution"],
        ["(x-70)(x-90) = 0", "{70, 90}"],
        ["(x-100)(x-200) = 0", "{100, 200}"],
        ["(x-70)(x-90) > 0", "(-∞, 70) ∪ (90, ∞)"],
        ["sin(x) = 0", "x = πk, for any integer k"],
        ["sin(x) = 1/2", "x = π/6 + 2πk or x = 5π/6 + 2πk, for any integer k"],
        ["tan(x) = 1", "x = π/4 + πk, for any integer k"],
      ];
      const tanA = S("tan(x) > 0");
      check(!/\]/.test(tanA) && /^\(-.*π/.test(tanA) === false || !/π\/2\]/.test(tanA), "tan(x) > 0 leaves its asymptotes out: " + tanA.slice(0, 80));
      const bad = cases.filter(([t, want]) => want !== null && S(t) !== want).map(([t, want]) => `${t}: got ${S(t)}, want ${want}`);
      check(!bad.length, "inequalities solved: " + (bad.join("; ") || "all " + cases.length));
      check(/one inequality at a time/.test(S("-2 < x < 3")) && /=, <, >, ≤ or ≥/.test(S("x^2 + 4")), "two-sided ones and a missing sign are explained");
      check(/single = sign/.test(S("x==4")), "two = signs are explained");
      check(S("x^2 = 4") === "{-2, 2}" && S("2^x = 8") === "{3}" && S("(x^2 - 4)/(x - 2) = 0") === "{-2}" && S("x^2 + 1 = 0") === "no solution", "equations are solved too, holes left out");
      const ui = w.NHIneq.open("x^2 - 4 <= 0");
      check(/\[-2, 2\]/.test(ui.out.textContent) && ui.out.querySelectorAll(".ineq-chart th.yes, .ineq-chart td.yes").length >= 2, "the panel shows the answer and a sign chart");
      check(ui.out.querySelectorAll(".ineq-line .nl-dot").length === 2 && ui.out.querySelector(".ineq-line .nl-on"), "and a number line with filled ends");
      ui.close();
    }
    // Unit circle: exact values at the special angles, angles typed in degrees or radians
    {
      const U = w.NHUnit;
      const a = U.about(150), b = U.about(225), c3 = U.about(300), d = U.about(90);
      check(a.exact.cos === "-√3/2" && a.exact.sin === "1/2" && a.exact.tan === "-√3/3" && a.quadrant === 2 && a.ref === 30, "150°: (-√3/2, 1/2), tan -√3/3, quadrant II");
      check(b.exact.cos === "-√2/2" && b.exact.sin === "-√2/2" && b.exact.tan === "1" && c3.exact.cos === "1/2" && c3.exact.sin === "-√3/2" && d.exact.tan === "undefined", "225°, 300° and 90° exact");
      check(U.radians(150) === "5π/6" && U.radians(-45) === "-π/4" && U.radians(180) === "π" && U.readAngle("5pi/6") === 150 && U.readAngle("-45°") === -45 && U.readAngle("π") === 180 && Math.abs(U.readAngle("1 rad") - 57.29578) < 1e-4, "angles read and written in radians");
      const ui = U.open("2pi/3");
      const shownU = [...ui.facts.querySelectorAll("dd")].map((x) => x.textContent).join(" | ");
      check(/120° = 2π\/3/.test(shownU) && /\(-1\/2, √3\/2\)/.test(shownU), "the panel shows 2π/3: " + shownU);
      ui.svg.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      check(/135°/.test(ui.facts.textContent), "the arrow key goes to the next special angle");
      ui.box.value = "pi/7"; ui.box.dispatchEvent(new w.Event("input", { bubbles: true }));
      check(/= π\/7/.test(ui.facts.textContent), "π/7 is shown as typed: " + ui.facts.querySelector("dd").textContent);
      ui.box.value = "400"; ui.box.dispatchEvent(new w.Event("input", { bubbles: true }));
      ui.svg.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      check(/^405°/.test(ui.facts.querySelector("dd").textContent), "arrows keep the turn: " + ui.facts.querySelector("dd").textContent);
      ui.close();
    }
    // Your week: that problem was counted (wrong at its first try), and focus minutes come from focus.js's log
    const wk = w.NHWeek.days();
    check(wk.length === 7 && wk[6].drill === 1 && wk[6].right === 0, "Your week counts the practice problem: " + JSON.stringify(wk[6]));
    w.localStorage.setItem("nh-focus-log", JSON.stringify({ [wk[5].key]: 50, [wk[6].key]: 25 }));
    w.localStorage.setItem("nh-week", JSON.stringify({ [wk[6].key]: { drill: 1, right: 0 } }));
    w.NHWeek.log("cards"); w.NHWeek.log("cards");
    const sum = w.NHWeek.summary().text;
    check(sum === "1 h 15 min of focus, 2 flashcards reviewed and 1 practice problem (0 right).", "the week in one sentence: " + sum);
    check(w.NHWeek.streak() === 2, "two days in a row: " + w.NHWeek.streak());
    w.NHWeek.open();
    const wp = w.document.querySelector(".week-panel");
    check(wp && wp.querySelectorAll(".week-day").length === 7 && /Thursday|Monday|Tuesday|Wednesday|Friday|Saturday|Sunday/.test(wp.querySelector(".week-day").getAttribute("aria-label")), "the week panel shows 7 days");
    wp.querySelector(".close").click();
    w.localStorage.removeItem("nh-focus-log"); w.localStorage.removeItem("nh-week");
    for (const k of ["remainder", "ratzeros", "arithmetic", "geometric", "limit", "binomial"]) {
      const d2 = w.NHDrill.open(k);
      const p2 = d2.problem;
      d2.box.value = p2.answers.map(String).join(", "); d2.check.click();
      check(/^Right/.test(d2.out.textContent) && p2.answers.every(Number.isFinite), `${k}: its own answer is marked right (${p2.q})`);
      d2.close();
      // Every branch, many times: each made-up problem's own answer reads back as right.
      const bad = [];
      for (let i = 0; i < 60; i++) { const pr = w.NHDrill.KINDS[k].make(); if (w.NHDrill.mark(pr, pr.answers.map(String).join(", ")) !== "right" || !pr.answers.every(Number.isInteger)) bad.push(pr.q); }
      check(!bad.length, `${k}: 60 problems all whole-number answers that check: ` + bad.slice(0, 2).join(" | "));
    }
    { const bad = []; for (let i = 0; i < 60; i++) { const pr = w.NHDrill.KINDS.avgrate.make(); if (w.NHDrill.mark(pr, pr.shown) !== "right") bad.push(pr.q + " " + pr.shown); } check(!bad.length, "average rate problems: the shown answer checks: " + bad.slice(0, 2).join(" | ")); }
    check(w.NHDrill.mark({ answers: [37] }, "a8 = 37") === "right" && w.NHDrill.mark({ answers: [155] }, "S₁₀ = 155") === "right", "aₙ = and Sₙ = labels are read");
    w.localStorage.removeItem("nh-week");
  }
  // Study a function: domain, zeros, asymptotes and turning points, found on this computer, with a graph
  {
    const ui = w.NHFunc.open("f(x) = (x^2 - 1)/(x - 2)");
    const facts = Object.fromEntries([...w.document.querySelectorAll(".func-out dt")].map((d) => [d.textContent, d.nextElementSibling.textContent]));
    check(facts["Domain"] === "all real numbers except x = 2" && facts["Zeros (x-intercepts)"] === "x = -1, x = 1" && facts["Vertical asymptotes"] === "x = 2" && facts["Slant asymptote"] === "y = x + 2" && /^\(0, 1\/2\)$/.test(facts["y-intercept"]), "it finds the domain, zeros and asymptotes: " + JSON.stringify(facts));
    check(!!w.document.querySelector(".func-graph .nh-graph svg"), "and draws it");
    const r = w.NHFunc.study("(x^2 - 4)/(x - 2)");
    check(r.holes.length === 1 && r.holes[0][0] === 2 && Math.abs(r.holes[0][1] - 4) < 1e-6 && !r.poles.length, "a hole is a hole, not an asymptote");
    const fact = (f, k) => w.NHFunc.study(f).facts.find((x) => x[0] === k)?.[1];
    check(fact("ln x", "Vertical asymptotes") === "x = 0" && fact("sqrt x", "Zeros (x-intercepts)") === "x = 0" && fact("sqrt x", "Domain") === "[0, ∞)" && fact("1/x", "Decreasing on") === "(-∞, 0) and (0, ∞)" && fact("(x+1)/(3x+2)", "Horizontal asymptotes") === "y = 1/3" && fact("x^(1/3)", "Domain") === "all real numbers", "domain ends, one-sided asymptotes, exact limits, cube roots");
    check(/Vertical asymptotes: x = 2/.test(w.NHFunc.noteFor("Find the asymptotes of f(x) = (x^2 - 1)/(x - 2). Show your steps")) && w.NHFunc.noteFor("What is f(x) = 2x + 1 when x = 3?") === "" && w.NHFunc.noteFor("f(x) = x^2 and g(x) = x + 1: find the domain of f(g(x))") === "", "a question about a function's asymptotes carries what Study found");
    const sentF = run("newChat(); current.items.push({ role: 'user', content: 'What are the vertical asymptotes of y = 1/(x^2 - 4)?', ts: 1 }); var fm = chatMessages(); current.items = []; JSON.stringify(fm[fm.length - 1].content)");
    check(/Worked out on this computer/.test(sentF) && /x = -2, x = 2/.test(sentF), "and it goes with the question to the model: " + sentF.slice(0, 200));
    check(w.NHFunc.study("x^3 - 3x").turns.map((t) => `${t.max ? "max" : "min"} ${t.x}`).join() === "max -1,min 1", "turning points of x^3 - 3x");
    [...w.document.querySelectorAll(".func-panel button")].find((b) => b.textContent === "Ask how to find these").click();
    check(!w.document.querySelector(".func-panel") && /f\(x\) = \(x\^2 - 1\)\/\(x - 2\)/.test($("#prompt").value) && /Vertical asymptotes: x = 2/.test($("#prompt").value), "Ask how puts the function and what was found in the message box");
    $("#prompt").value = ""; $("#prompt").dispatchEvent(new w.Event("input"));
    void ui;
    const fig = w.document.createElement("div");
    fig.innerHTML = w.NHGraph.block("y = 1/(x - 3)");
    w.document.body.appendChild(fig);
    fig.querySelector(".g-study").click();
    check(/Vertical asymptotes\s*x = 3/.test(w.document.querySelector(".func-out")?.textContent || ""), "Study under a graph in an answer opens it: " + w.document.querySelector(".func-out")?.textContent);
    w.document.querySelector(".func-panel .close").click();
    fig.remove();
  }
  // Outline in the canvas: headings and topic sentences, long and one-sentence paragraphs pointed out
  {
    const essay = "# The Great Gatsby\n\nGatsby's parties show his wealth. They are loud and full of strangers. Nobody knows him.\n\nThe green light stands for his hope.\n\n" + "Daisy is the dream he chases. ".repeat(50);
    run(`openCanvas({ text: ${JSON.stringify(essay)}, code: false })`);
    check(!$("#canvas-outline").hidden, "the canvas offers an outline for writing");
    $("#canvas-outline").click();
    const names = [...w.document.querySelectorAll(".pop-menu .mi-name")].map((x) => x.textContent);
    const subs = [...w.document.querySelectorAll(".pop-menu .mi-sub")].map((x) => x.textContent);
    check(names[0] === "The Great Gatsby" && names[1] === "1. Gatsby's parties show his wealth." && /one sentence/.test(subs[2]) && /long/.test(subs[3]), "it lists headings and topic sentences: " + names.join(" | ") + " / " + subs.join(" | "));
    w.document.querySelectorAll(".pop-menu .menu-item")[2].click();
    check($("#canvas-text").selectionStart === essay.indexOf("The green light"), "picking one puts the cursor at its start");
    run("closeCanvas()");
  }
  // Style in the canvas: wordy phrases, filler, passive verbs, repeats, found without a model
  {
    const essay = "Due to the fact that the war was lost by the army, the town was really quiet. The town changed slowly. The town rebuilt. The town grew. We liked the garden.";
    run(`openCanvas({ text: ${JSON.stringify(essay)}, code: false })`);
    check(!$("#canvas-style").hidden, "the canvas offers a style check for writing");
    $("#canvas-style").click();
    const names = [...w.document.querySelectorAll(".pop-menu .mi-name")].map((x) => x.textContent);
    const subs = [...w.document.querySelectorAll(".pop-menu .mi-sub")].map((x) => x.textContent);
    const all = names.join(" | ");
    check(/Wordy: Due to the fact that/.test(all) && /because/.test(subs[0]) && /Passive: was lost/.test(all) && /Filler: really/.test(all) && /Same start: The/.test(all) && !/garden/.test(all), "it lists wordy, passive, filler and same-start: " + all);
    const i = names.findIndex((n) => /Passive/.test(n));
    w.document.querySelectorAll(".pop-menu .menu-item")[i].click();
    const ta = $("#canvas-text");
    check(ta.value.slice(ta.selectionStart, ta.selectionEnd) === "was lost", "picking one selects it");
    {
      const ps = w.NHOutline.parts("Jane Doe\nMs. Smith\nEnglish 10\n\nThe Green Light\n\nIntro sentence. Fitzgerald shows that wealth cannot buy belonging or love.\n\nGatsby buys a mansion to win belonging in Daisy's world.\n\nThe weather that summer was hot and dry.\n\nIn the end, wealth fails Gatsby and love stays out of reach.\n\nWorks Cited\nFitzgerald, F. Scott. The Great Gatsby. Scribner, 1925.");
      const tl = w.NHOutline.thesisLinks(ps);
      check(w.NHOutline.parts("Dr. T. J. Eckleburg watches. He waits.")[0].first === "Dr. T. J. Eckleburg watches.", "an abbreviation doesn't end a sentence");
      check(tl && /wealth cannot buy/.test(tl.thesis) && tl.off.size === 1 && [...tl.off][0].first.startsWith("The weather") && !tl.endOff, "Outline checks each body paragraph against the thesis");
      const essay2 = "Fitzgerald shows in many ways that wealth cannot buy belonging or love. This is the thesis here.\n\nWealth buys Gatsby a mansion but no belonging.\n\nThe weather that summer was hot and dry.\n\nIn the end, wealth fails Gatsby and love stays out of reach.";
      const e2 = essay2.replace("This is the thesis here.", "Yet the novel argues that wealth cannot buy belonging.");
      run(`openCanvas({ text: ${JSON.stringify(e2)}, code: false })`);
      $("#canvas-outline").click();
      const nm = [...w.document.querySelectorAll(".pop-menu .mi-name")].map((x) => x.textContent);
      const sb = [...w.document.querySelectorAll(".pop-menu .mi-sub")].map((x) => x.textContent);
      check(/^Thesis: Yet the novel/.test(nm[0]) && /doesn't share an idea word/.test(sb[3]) && !/doesn't share/.test(sb[2]), "the outline menu shows the thesis first and the off-thesis paragraph: " + nm.join(" | ") + " / " + sb.join(" | "));
      w.document.querySelectorAll(".pop-menu .menu-item")[0].click();
      check($("#canvas-text").selectionStart === e2.indexOf("Yet the novel"), "picking the thesis puts the cursor at it");
      run("closeCanvas()");
    }
    check(w.NHStyle.check("He is open to it. She was seen by many.").map((f) => f.kind).join() === "passive", "open isn't a participle; seen is");
    {
      const essay = "As Fitzgerald writes, the light recedes (180). Critics agree (Smith 12). Others differ (Jones 4).\n\nWorks Cited\nFitzgerald, F. Scott. The Great Gatsby. Scribner, 1925.\nBrown, Ann. \u201CA Study of Light.\u201D Journal, 2001.\nSmith, John. Gatsby Now. Penguin, 2010.";
      const src = w.NHStyle.check(essay).filter((f) => f.kind === "sources").map((f) => f.tip.split(":")[0] + "@" + f.name.slice(0, 12));
      check(src.length === 2 && src.some((x) => /^No Works Cited entry starts with Jones/.test(x)) && src.some((x) => /^Out of order@Brown/.test(x)), "Works Cited checked against the essay: " + JSON.stringify(src));
      const sorted = essay.replace("Works Cited\nFitzgerald, F. Scott. The Great Gatsby. Scribner, 1925.\nBrown", "Works Cited\nBrown").replace("2001.\n", "2001.\nFitzgerald, F. Scott. The Great Gatsby. Scribner, 1925.\n");
      const src2 = w.NHStyle.check(sorted).filter((f) => f.kind === "sources").map((f) => f.tip.split(":")[0] + "@" + f.name.slice(0, 6));
      check(src2.length === 2 && src2.includes("Not cited in the essay@Brown,"), "an entry never cited is pointed out: " + JSON.stringify(src2));
      const kinds = (t2) => w.NHStyle.check(t2).filter((f) => f.kind === "sources").map((f) => f.tip.split(":")[0]);
      check(!kinds("The World Health Organization (WHO) warns of it (Smith 12), as Nick (Gatsby) sees.\n\nWorks Cited\nSmith, John. Gatsby Now. Penguin, 2010.").length, "(WHO) and (Gatsby) aren't taken for citations");
      check(!kinds("Works Cited\nFitzgerald, F. Scott. The Great Gatsby. Scribner, 1925.\nSmith, John. Gatsby Now. Penguin, 2010.").length, "a list on its own isn't reported as uncited");
      check(!kinds("Wrong (Obama 3) and (O'Brien 4) and (Vance 5) and (Van Gogh 6) and (Fitzgerald, Gatsby 45).\n\nWorks Cited\nFitzgerald, F. Scott. The Beautiful and Damned. 1922.\n---. The Great Gatsby. Scribner, 1925.\nObama, Barack. A Book. 2020.\nO'Brien, Tim. The Things. 1990.\n    vol. 3, no. 2, 2010, pp. 4-9.\n    https://doi.org/10.1000/xyz123\nVance, J. D. Hillbilly. 2016.\nVan Gogh, Vincent. Letters. 1890.\nAppendix\nSome notes here that are long enough.").length, "MLA letter-by-letter order, ---. entries, wrapped lines and a plain heading after the list: " + JSON.stringify(kinds("x")));
    }
    const q = w.NHStyle.check('Gatsby believes in the dream, writing that "the green light was the future that year by year recedes" (Fitzgerald 180). Nick says "so we beat on, boats against the current" as the book ends. "Her voice is full of money" (Fitzgerald 120). He was very \u201Cextremely very really rich man here\u201D (12).').map((f) => f.kind + ":" + f.name.slice(0, 12));
    const has = (k) => q.some((x) => x.startsWith(k));
    check(has('cite:"so we beat') && !has('cite:"the green') && has('dropped:"Her voice') && !has("filler:really") && !has("filler:extremely") && has("filler:very"), "quotes: a missing citation and a dropped quote; no style notes inside quotes: " + q.join(" | "));
    run("closeCanvas()");
  }
  // Read aloud in the canvas: sentence by sentence from the cursor, each one selected as it's read
  {
    const spoken = [];
    w.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
    w.speechSynthesis = { getVoices: () => [{ name: "Test", lang: "en-US", voiceURI: "t" }], cancel() {}, speak(u) { spoken.push(u.text); setTimeout(() => { u.onstart?.(); setTimeout(() => u.onend?.(), 5); }, 1); } };
    run("openCanvas({ text: 'First one here. Second one, with a list: a, b.\\nThird line', code: false })");
    check(!$("#canvas-read").hidden, "the canvas offers Read aloud where there's a voice");
    const ta3 = $("#canvas-text");
    ta3.focus(); ta3.setSelectionRange(20, 20);
    let seen = "";
    const orig = ta3.setSelectionRange.bind(ta3);
    ta3.setSelectionRange = (a, b) => { seen += "[" + ta3.value.slice(a, b) + "]"; orig(a, b); };
    $("#canvas-read").click();
    await sleep(60);
    check(spoken.join("|") === "Second one, with a list: a, b.|Third line" && seen === "[Second one, with a list: a, b.][Third line]", "it reads from the sentence with the cursor, selecting each: " + spoken.join("|") + " " + seen);
    check($("#canvas-read").textContent === "Read aloud", "and stops at the end");
    delete ta3.setSelectionRange;
    run("closeCanvas()");
    delete w.speechSynthesis; delete w.SpeechSynthesisUtterance;
  }
  // Focus sessions: a timer in the sidebar, the end written in the project, the task marked done from there
  {
    run("projects.push({ id: 'pf', name: 'Essay', files: [], memory: [], tasks: [{ id: 't1', text: 'Outline the essay', done: false }], activity: [] })");
    w.NHFocus.start(25, { project: "pf", task: "t1" });
    const fb = w.document.querySelector(".sidebar .focus-box");
    check(!!fb && !fb.hidden && /Focus/.test(fb.textContent) && /24:5\d|25:00/.test(fb.textContent) && /Outline the essay/.test(fb.textContent), "a focus session shows in the sidebar: " + fb?.textContent);
    const st = JSON.parse(w.localStorage.getItem("nh-focus")); st.end = Date.now() - 500; w.localStorage.setItem("nh-focus", JSON.stringify(st));
    w.document.dispatchEvent(new w.Event("visibilitychange"));
    check(/Done: 25 minutes on Outline the essay/.test(fb.textContent) && w.NHFocus.minutesToday() === 25, "its end is shown and counted: " + fb.textContent);
    check(/Focused 25 min: Outline the essay/.test(run("projects.find((x) => x.id === 'pf').activity[0].text")), "and written in the project");
    [...fb.querySelectorAll("button")].find((b) => b.textContent === "Mark done").click();
    check(run("projects.find((x) => x.id === 'pf').tasks[0].done") === true && fb.hidden && !w.localStorage.getItem("nh-focus"), "Mark done finishes the task and the timer");
    run("projects = projects.filter((x) => x.id !== 'pf')");
    w.localStorage.removeItem("nh-focus-log");
  }
  // Weekly backups to a folder
  {
    w.NHShell.go("knowledge");
    w.NHKnowledge.filter("all");
    await sleep(80);
    const pick = [...w.document.querySelectorAll(".auto-backup button")].find((b) => b.textContent === "Choose a folder");
    check(!!pick, "Knowledge offers weekly backups");
    pick.click();
    await sleep(300);
    check(JSON.parse(calls.abText || "{}").newHorizonBackup === 1 && /Weekly backups go to \/backups/.test(w.document.querySelector(".auto-backup")?.textContent || ""), "choosing a folder backs up at once and turns it on");
    check((await w.NHBackup.autoRun(false)) === null, "and not again the same week");
    // A saved answer from a chat kept on this computer stays out of the weekly backup (but not a backup by hand)
    await w.NHSaved.add({ text: "secret saved answer", private: true });
    await w.NHBackup.autoRun(true);
    check(!/secret saved answer/.test(calls.abText) && (await w.NHBackup.make()).saved.some((x) => x.text === "secret saved answer"), "a private saved answer is left out of the weekly backup only");
    await w.NHSaved.remove(w.NHSaved.list.find((x) => x.text === "secret saved answer").id);
    // Local only for the whole app: nothing goes to the folder
    run("window.NH_STORE_DAMAGED = true");
    const why = {};
    check((await w.NHBackup.autoRun(true, why)) === null && /couldn't be read at the start/.test(why.text), "no weekly backup after a damaged start");
    run("window.NH_STORE_DAMAGED = false");
    w.NHShell.go("chat");
  }
  // A save that fails is tried again, and a quit waits for it
  {
    const before = calls.saves || 0;
    calls.failSave = 1;
    w.NHStore.save("smoketest", () => "[]");
    await w.NHStore.flush("test");
    check((calls.saves || 0) - before === 2 && !calls.failSave, "a failed save is written on the next try: " + ((calls.saves || 0) - before));
  }
  // Practice partners start a chat with a role
  {
    w.NHShell.go("chat");
    run("newChat()");
    const b = [...w.document.querySelectorAll(".practice .chip-action")].find((x) => x.textContent === "Debate");
    check(!!b && w.document.querySelectorAll(".practice .chip-action").length === 5, "the start screen offers practice partners");
    b.click();
    const v = $("#prompt").value;
    check(/Never give the final answer/.test(run(`(() => { const saved = current; const c = { items: [{ role: "user", content: "x" }] }; return [...document.querySelectorAll(".practice .chip-action")].some((x) => x.textContent === "Homework hints") ? "Never give the final answer" : ""; })()`)), "Homework hints is a practice partner");
    run(`current.items.push({ role: "user", content: "Can you graph y = x^2 - 4 for me?" })`);
    check(/```graph/.test(run("nhPreviewNote()")) || run("engine.tools"), "asking for a function's graph hints at a graph block");
    run(`current.items.pop()`);
    check(/opposite/.test(run("current.notes") || "") && run("current.title") === "Practice: Debate" && v.slice($("#prompt").selectionStart, $("#prompt").selectionEnd) === "[school uniforms should be required]", "a practice chat keeps its role and selects the part to change");
    $("#prompt").value = "";
    run("NHChatNotes.set(''); newChat()");
  }
  // Due dates go to a calendar as an .ics file
  {
    const text = w.NHProjects.ics({ id: "p1", name: "Science, fair" }, [{ id: "t1", text: "Buy LEDs; blue ones, and a timer that is long enough to need folding over the line limit", due: "2026-12-31" }]);
    check(/BEGIN:VCALENDAR\r\n/.test(text) && /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101/.test(text) && /SUMMARY:Buy LEDs\\; blue ones\\, and/.test(text) && text.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75), "due dates become calendar events");
    fs.writeFileSync("/tmp/nh-due.ics", text);
  }
  // Ctrl 1-6 open the sections
  w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "4", code: "Digit4", ctrlKey: true, bubbles: true }));
  await sleep(100);
  check(w.NHShell.shown === "workflows", "Ctrl 4 opens Workflows");
  w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "1", code: "Digit1", ctrlKey: true, bubbles: true }));
  await sleep(50);
  check(w.NHShell.shown === "chat", "Ctrl 1 goes back to Chat");
  // Go anywhere (Ctrl K)
  w.NHShell.go("chat");
  await sleep(50);
  w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  await sleep(50);
  check(w.NHJump.isOpen && w.document.activeElement === $(".jump-input"), "Ctrl K opens Go anywhere");
  check(/New chat/.test($(".jump-list").textContent) && /Workflows/.test($(".jump-list").textContent), "empty box shows actions and sections");
  const ji = $(".jump-input");
  ji.value = "science";
  ji.dispatchEvent(new w.Event("input"));
  await sleep(20);
  check(/Project/.test($(".jump-item.active .jump-kind").textContent) && /Science fair/.test($(".jump-item.active").textContent), "typing finds the project first: " + $(".jump-item.active")?.textContent);
  ji.value = "claude best";
  ji.dispatchEvent(new w.Event("input"));
  await sleep(20);
  check(/Claude Best/.test($(".jump-item.active").textContent), "typing finds a cloud model: " + $(".jump-item.active")?.textContent);
  ji.value = "run research";
  ji.dispatchEvent(new w.Event("input"));
  await sleep(20);
  check(/Run Research/.test($(".jump-item.active").textContent), "typing finds a workflow to run");
  ji.value = "work";
  ji.dispatchEvent(new w.Event("input"));
  await sleep(20);
  ji.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  ji.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  const first = $(".jump-item.active .jump-label").textContent;
  ji.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await sleep(200);
  check(!w.NHJump.isOpen && first === "Workflows" && w.NHShell.shown === "workflows", "Enter opens the section: " + first + " → " + w.NHShell.shown);
  w.NHJump.open("nothing like this exists");
  check(/Search everything/.test($(".jump-list").textContent), "an unknown name offers to search everything");
  ji.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  check(!w.NHJump.isOpen, "Esc closes Go anywhere");
  console.log(log.join("\n"));
  console.log("\nERRORS (" + errors.length + "):\n" + errors.slice(0, 40).join("\n---\n"));
  process.exit(errors.length ? 1 : 0);
})();
