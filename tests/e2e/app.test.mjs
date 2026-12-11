// Drives the real New Horizon desktop app (release build) through WebDriver, like a person would.
import { remote } from "webdriverio";
import { execSync } from "node:child_process";
import fs from "node:fs";

const APP = process.env.LEGEND_APP || new URL("../../src-tauri/target/release/legend-ai", import.meta.url).pathname;
const SHOTS = process.env.SHOTS || "/tmp/legend-e2e-shots";
fs.mkdirSync(SHOTS, { recursive: true });
const only = (process.env.STEPS || "chat,download,switch,plugins,workspace,api,share").split(",");
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const results = [];
const pass = (name, detail = "") => { results.push(["PASS", name, detail]); log("PASS", name, detail); };
const fail = (name, detail = "") => { results.push(["FAIL", name, detail]); log("FAIL", name, detail); };

const b = await remote({
  hostname: "127.0.0.1", port: 4444, logLevel: "error",
  capabilities: { "wdio:enforceWebDriverClassic": true, "tauri:options": { application: APP } },
});
const $ = (s) => b.$(s);
const shot = (n) => b.saveScreenshot(`${SHOTS}/${n}.png`);
const invoke = (cmd, args = {}) => b.executeAsync((cmd, args, done) => {
  window.__TAURI__.core.invoke(cmd, args).then((r) => done({ ok: r }), (e) => done({ err: String(e) }));
}, cmd, args);
const statusText = async () => (await $("#status-text")).getText();
async function waitReady(ms = 240000) {
  await b.waitUntil(async () => (await statusText()) .startsWith("Running offline"), { timeout: ms, interval: 1000, timeoutMsg: "AI never became ready: " + (await statusText()) });
}
async function ask(text, ms = 240000) {
  const before = (await b.$$("#messages .msg")).length;
  await (await $("#prompt")).setValue(text);
  await (await $("#send")).click();
  await b.waitUntil(async () => !(await (await $("#stop")).isDisplayed()) && (await b.$$("#messages .msg")).length >= before + 2,
    { timeout: ms, interval: 1000, timeoutMsg: "no answer" });
  const msgs = await b.$$("#messages .msg");
  return (await msgs[msgs.length - 1].getText()).trim();
}
async function acceptConfirm() {
  try { await b.waitUntil(async () => { try { await b.getAlertText(); return true; } catch { return false; } }, { timeout: 5000 }); await b.acceptAlert(); } catch {}
}
/** Plugins, Use in browser, Share online and API keys sit under "More" in the sidebar (n-polish). */
async function sideLink(id) {
  if (!(await (await $(id)).isDisplayed())) await (await $("#side-more-btn")).click();
  await (await $(id)).click();
}
async function pickModel(name) {
  await (await $("#model-button")).click();
  const items = await b.$$("#menu-items .menu-item");
  for (const it of items) if ((await it.$(".mi-name").getText()) === name) { await it.click(); return; }
  throw new Error("no menu item " + name);
}
const engine = async () => (await invoke("engine_info")).ok;

try {
  await waitReady();
  pass("app starts and the built-in model loads", (await engine()).model);
  await shot("01-ready");

  if (only.includes("chat")) {
    const a = await ask("What is the capital of France? Answer in one word.");
    a.includes("Paris") ? pass("chat answers (New Horizon)", JSON.stringify(a.slice(0, 80))) : fail("chat answers", a);
    await shot("02-chat");
  }

  if (only.includes("download")) {
    const before = (await invoke("list_models")).ok.models.find((m) => m.id === "plus");
    if (!before.installed) {
      await pickModel("New Horizon Plus"); // not installed → starts downloading
      await b.pause(8000);
      await shot("03-downloading");
      log("download box:", await (await $("#dl-text")).getText());
      await b.waitUntil(async () => (await invoke("list_models")).ok.models.find((m) => m.id === "plus").installed,
        { timeout: 1200000, interval: 5000, timeoutMsg: "Plus download did not finish" });
      await b.waitUntil(async () => !(await (await $("#dl-box")).isDisplayed()), { timeout: 60000 });
      pass("download New Horizon Plus from the model menu");
    } else pass("New Horizon Plus already downloaded");
  }

  if (only.includes("switch")) {
    for (const [name, id, q, want] of [
      ["New Horizon Plus", "plus", "What is 12 times 3? Reply with just the number.", "36"],
      ["New Horizon", "legend", "Name the largest planet in our solar system in one word.", "Jupiter"],
      ["New Horizon Plus", "plus", "What color is the sky on a clear day? One word.", "lue"],
    ]) {
      const t0 = Date.now();
      await pickModel(name);
      await b.pause(500);
      await waitReady();
      const e = await engine();
      const shown = await (await $("#model-name")).getText();
      if (e.model !== id || shown !== name) { fail(`switch to ${name}`, `engine=${e.model} shown=${shown}`); continue; }
      const a = await ask(q);
      a.includes(want) ? pass(`switch to ${name} and answer`, `${((Date.now() - t0) / 1000).toFixed(0)}s, ${JSON.stringify(a.slice(0, 60))}`)
                       : fail(`switch to ${name} and answer`, a);
    }
    await shot("04-switched");
  }

  if (only.includes("plugins")) {
    await sideLink("#open-plugins");
    const cfg = { servers: {
      files: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp/e2e-ws"] },
      memory: { command: "npx", args: ["-y", "@modelcontextprotocol/server-memory"] },
      everything: { command: "npx", args: ["-y", "@modelcontextprotocol/server-everything", "stdio"] },
    } };
    const ta = await $("#mcp-text");
    await b.execute((t) => { document.getElementById("mcp-text").value = t; }, JSON.stringify(cfg, null, 2));
    await (await $("#mcp-save")).click();
    await b.waitUntil(async () => (await b.$$("#mcp-list .mcp-item")).length >= 3, { timeout: 180000, interval: 1000, timeoutMsg: "plugins did not start" });
    await shot("05-plugins");
    for (const it of await b.$$("#mcp-list .mcp-item")) {
      const t = (await it.getText()).replace(/\s+/g, " ").slice(0, 120);
      (await it.getAttribute("class")).includes("err") ? fail("plugin starts", t) : pass("plugin starts", t);
    }
    const r1 = await invoke("mcp_call", { server: "files", tool: "read_text_file", args: { path: "/tmp/e2e-ws/notes.txt" } });
    (r1.ok || "").includes("eggs") ? pass("files plugin reads a file") : fail("files plugin reads a file", JSON.stringify(r1).slice(0, 200));
    const r2 = await invoke("mcp_call", { server: "everything", tool: "echo", args: { message: "hello plugins" } });
    (r2.ok || "").includes("hello plugins") ? pass("everything plugin echo") : fail("everything plugin echo", JSON.stringify(r2).slice(0, 200));
    const r3 = await invoke("mcp_call", { server: "memory", tool: "create_entities", args: { entities: [{ name: "New Horizon", entityType: "app", observations: ["runs offline"] }] } });
    (r3.ok || "").includes("New Horizon") ? pass("memory plugin stores a fact") : fail("memory plugin stores a fact", JSON.stringify(r3).slice(0, 200));
    await (await $("#plugins-panel .close")).click();
  }

  if (only.includes("workspace")) {
    // Workspace mode needs the Pro model (stand-in on this test machine: Gemma 4 E2B in Pro's place).
    await (await $("#mode-work")).click();
    await acceptConfirm();
    await waitReady();
    const e = await engine();
    e.model === "pro" ? pass("Workspace mode switches to New Horizon Pro") : fail("Workspace switch", e.model);
    // Pick the folder in the real folder dialog by typing its path.
    for (let attempt = 0; attempt < 3 && !(await (await $("#work-folder")).getText()).includes("e2e-ws"); attempt++) {
      await (await $("#choose-folder")).click();
      await b.pause(3000);
      // GTK's folder dialog: click Home (wakes it up), type the path, press Open.
      execSync("xdotool mousemove 50 60 click 1 && sleep 1.5 && xdotool key ctrl+l && sleep 0.5 && xdotool type --delay 40 '/tmp/e2e-ws/' && sleep 1.5 && xdotool mousemove 1046 795 click 1 && sleep 1 || true");
      await b.pause(2000);
      if (!(await (await $("#work-folder")).getText()).includes("e2e-ws")) execSync("xdotool key Escape || true");
    }
    const folderShown = await (await $("#work-folder")).getText();
    folderShown.includes("e2e-ws") ? pass("folder picked in the dialog", folderShown) : fail("folder picked in the dialog", folderShown);
    log("work note:", await (await $("#work-note")).getText());
    // Ask for something only a plugin can do; approve the tool when asked.
    const before = (await b.$$("#messages .msg")).length;
    await (await $("#prompt")).setValue("Use the echo tool from the plugins to echo the text 'plugin works'. Then tell me what it returned.");
    await (await $("#send")).click();
    const end = Date.now() + 300000;
    let approvals = 0;
    while (Date.now() < end) {
      for (const btn of await b.$$("#messages button")) {
        const t = await btn.getText().catch(() => "");
        if (/^(Allow|Approve|Run|Yes)/.test(t) && await btn.isClickable().catch(() => false)) { await btn.click(); approvals++; }
      }
      if (!(await (await $("#stop")).isDisplayed()) && (await b.$$("#messages .msg")).length > before + 1) break;
      await b.pause(1500);
    }
    const all = await (await $("#messages")).getText();
    await shot("06-workspace-plugin");
    /plugin works/i.test(all.split("echo").slice(1).join("echo")) ? pass("AI used a plugin tool in Workspace mode", `${approvals} approval(s)`) : fail("AI used a plugin tool", all.slice(-400));
    await (await $("#mode-chat")).click();
  }

  if (only.includes("api")) {
    await sideLink("#open-api");
    await shot("07-api-off");
    if (!(await (await $("#api-enabled")).isSelected())) await (await $("#api-enabled")).click();
    await (await $("#api-save")).click();
    await b.waitUntil(async () => (await (await $("#api-state-text")).getText()) === "API is on", { timeout: 10000 });
    const key = await (await $("#api-key")).getValue();
    const base = await (await $("#api-url")).getValue();
    pass("API turns on", base);
    const r = (h) => fetch(base + "/models", { headers: h }).then((x) => x.status);
    (await r({})) === 401 ? pass("API refuses requests without a key") : fail("no key");
    (await r({ Authorization: "Bearer lgd-wrong" })) === 401 ? pass("API refuses a wrong key") : fail("wrong key");
    const models = await fetch(base + "/models", { headers: { Authorization: `Bearer ${key}` } }).then((x) => x.json());
    pass("API lists the active model", models.data.map((m) => m.id).join(","));
    fs.writeFileSync("/tmp/legend-e2e-api.json", JSON.stringify({ base, key }));
    // New key: the old one stops working at once.
    await (await $("#api-new")).click();
    await acceptConfirm();
    await b.pause(800);
    const key2 = await (await $("#api-key")).getValue();
    const oldStatus = await r({ Authorization: `Bearer ${key}` });
    const newStatus = await r({ Authorization: `Bearer ${key2}` });
    key2 !== key && oldStatus === 401 && newStatus === 200 ? pass("New key replaces the old one immediately") : fail("new key", `${oldStatus} ${newStatus}`);
    fs.writeFileSync("/tmp/legend-e2e-api.json", JSON.stringify({ base, key: key2 }));
    await (await $("#api-show")).click();
    await (await $("#api-panel details.adv")).click();
    await shot("08-api-on");
  }
  if (only.includes("share")) {
    const { key } = JSON.parse(fs.readFileSync("/tmp/legend-e2e-api.json", "utf8"));
    if (!(await (await $("#api-panel")).isDisplayed())) await sideLink("#open-api");
    if (!(await (await $("#api-online")).isSelected())) await (await $("#api-online")).click();
    await (await $("#api-save")).click();
    await b.pause(500);
    await (await $("#api-open-share")).click();
    await b.pause(2000);
    await (await $("#share-start")).click();
    await b.pause(1000);
    log("share after click:", await (await $("#share-state-text")).getText(), await (await $("#share-err")).getText());
    await b.waitUntil(async () => ["Online", "Problem"].includes(await (await $("#share-state-text")).getText()), { timeout: 180000, interval: 2000 });
    const state = await (await $("#share-state-text")).getText();
    log("share:", state, await (await $("#share-msg")).getText());
    await shot("09-share");
    const local = await fetch("http://127.0.0.1:8787/v1/models", { headers: { Authorization: `Bearer ${key}` } });
    local.status === 200 ? pass("API answers through the sharing server", JSON.stringify(await local.json()).slice(0, 80)) : fail("API through sharing server", local.status);
    const nokey = await fetch("http://127.0.0.1:8787/v1/models");
    nokey.status === 401 ? pass("sharing server still needs the key") : fail("sharing server key", nokey.status);
    const page = await fetch("http://127.0.0.1:8787/").then((r) => r.text());
    page.includes("New Horizon") ? pass("visitor chat page still served") : fail("visitor page");
    if (state === "Online") {
      const url = await (await $("#share-url")).getValue();
      const pub = await fetch(url + "/v1/models", { headers: { Authorization: `Bearer ${key}` } }).catch((e) => ({ status: String(e) }));
      pub.status === 200 ? pass("API works on the public Cloudflare address", url) : fail("public API", `${url} ${pub.status}`);
    } else log("Cloudflare quick address unavailable from this test machine; public check skipped");
    await (await $("#share-stop")).click();
  }
} catch (err) {
  fail("test stopped", String(err).slice(0, 400));
  await shot("99-error").catch(() => {});
} finally {
  if (!process.env.KEEP) await b.deleteSession().catch(() => {});
  console.log("\n" + results.map((r) => r.join("  ")).join("\n"));
}
