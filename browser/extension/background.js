// New Horizon extension: opens the side panel, adds right-click items, and keeps the connection
// to the New Horizon app (address + API key) that the app's own page hands over. Since 0.6 it also
// does the app's Workspace and Coder browser steps in a tab of this browser (see workLoop below).
importScripts("pagefns.js");
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}\/v1$/;
const DEFAULT_BASE = "http://127.0.0.1:8788/v1";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "nh-ask", title: "Ask New Horizon about “%s”", contexts: ["selection"] });
    chrome.contextMenus.create({ id: "nh-summarize", title: "Summarize this page with New Horizon", contexts: ["page"] });
  });
  // New Horizon's connect page may already be open (the app opened it during setup): give it the
  // connect script now, so it can connect without a reload.
  chrome.tabs.query({ url: ["http://127.0.0.1/*", "http://localhost/*"] }).then((tabs) => {
    for (const t of tabs) chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["connect.js"] }).catch(() => {});
  }).catch(() => {});
  checkIn();
});
chrome.runtime.onStartup.addListener(() => checkIn());
// Wakes the background now and then, so it picks up work from the app after the browser let it sleep.
chrome.alarms?.create("nh-work", { periodInMinutes: 1 });
chrome.alarms?.onAlarm.addListener((a) => { if (a.name === "nh-work") workLoop(); });

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Some of the browser's own pages (like its PDF viewer) give no tab: then open the panel in the window.
  const where = tab?.id >= 0 ? { tabId: tab.id } : tab?.windowId >= 0 ? { windowId: tab.windowId } : null;
  if (!where) return;
  // Open the panel first, while the click still counts as the user's own action.
  chrome.sidePanel.open(where).catch(() => {});
  const job = info.menuItemId === "nh-ask"
    ? { kind: "selection", text: info.selectionText || "", title: tab?.title || "", url: tab?.url || info.pageUrl || "", at: Date.now() }
    : { kind: "summarize", tabId: tab?.id, at: Date.now() };
  job.windowId = tab?.windowId; // the side panel of that window takes it, not another window's
  chrome.storage.session.set({ "nh-job": job });
});

/** This extension's own build (written by the app as build.json; missing when loaded from the source folder). */
async function ownBuild() {
  try { return await (await fetch(chrome.runtime.getURL("build.json"))).json(); } catch { return null; }
}

function newer(a, b) {
  const pa = String(a || "").split(".").map(Number), pb = String(b || "").split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

/** The app rewrites the extension's folder when it is newer; reload once to pick up those files. */
async function maybeReload(ext) {
  if (!ext?.build) return "ok";
  const mine = await ownBuild();
  const outdated = mine ? mine.build !== ext.build : newer(ext.version, chrome.runtime.getManifest().version);
  if (!outdated) return "ok";
  const tried = (await chrome.storage.local.get("nh-reloaded-for"))["nh-reloaded-for"];
  if (tried === ext.build) return "outdated"; // reloading didn't help: the side panel says what to do
  await chrome.storage.local.set({ "nh-reloaded-for": ext.build });
  chrome.runtime.reload();
  return "reloading";
}

/** Tells the app the extension is here (so its Use in browser panel says Connected), and finds it
 *  again on the default port if its saved address stopped answering. */
async function checkIn() {
  const c = (await chrome.storage.local.get("nh-connection"))["nh-connection"];
  if (!c?.key) return;
  for (const base of [...new Set([c.base, DEFAULT_BASE])]) {
    try {
      // The tabs secret only to the address the connect page gave: a program on the default port that
      // isn't the app must not get what lets it drive the browser.
      const headers = { Authorization: `Bearer ${c.key}`, "X-NH-Extension": chrome.runtime.getManifest().version };
      if (base === c.base && c.tabs) headers["X-NH-Tabs"] = c.tabs;
      const r = await fetch(base.replace(/\/v1$/, "/nh/info"), { headers });
      if (!r.ok) continue;
      const info = await r.json();
      if (base !== c.base) await chrome.storage.local.set({ "nh-connection": { ...c, base, tabs: "" } }); // tabs: connect again
      await maybeReload(info.extension);
      return;
    } catch { /* the app isn't running; the side panel keeps trying while it's open */ }
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // The side panel passes on what the app said about its extension build.
  if (msg?.type === "nh-app-info") {
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) return;
    maybeReload(msg.extension).then((state) => reply({ state }), () => reply({ state: "ok" }));
    return true;
  }
  // Only New Horizon's own page (on this computer) may hand over the connection, and only
  // after the user pressed "Connect the extension" there (or the app's setup opened it).
  if (msg?.type !== "nh-connect") return;
  const from = sender.url ? new URL(sender.url) : null;
  const okSender = sender.id === chrome.runtime.id && from && from.protocol === "http:" && ["127.0.0.1", "localhost"].includes(from.hostname);
  // The address handed over must be the page's own server (the app's), not another program on this
  // computer that put up a look-alike page to receive what the side panel reads (n-security).
  const sameServer = okSender && LOOPBACK.test(msg.base || "") && new URL(msg.base).origin === from.origin;
  if (!sameServer || typeof msg.key !== "string" || msg.key.length < 20) {
    reply({ ok: false });
    return;
  }
  chrome.storage.local.set({ "nh-connection": { base: msg.base, key: msg.key, tabs: typeof msg.tabs === "string" ? msg.tabs : "" } }, () => { reply({ ok: true }); checkIn(); });
  return true;
});

// ---------------- the app's browser steps (0.6, src-tauri/src/tabsbridge.rs) ----------------
// Workspace and Coder in the app open, read, click and type in one tab of this browser, called the
// New Horizon tab. The app asks you before each open, click and typing; this only does the step.
// The app never gets your other tabs from here, and password and card fields are never typed into.

const WORK_TAB = "nh-work-tab";
let working = false;

async function workTab(create) {
  const id = (await chrome.storage.session.get(WORK_TAB))[WORK_TAB];
  if (id != null) { try { const t = await chrome.tabs.get(id); if (t) return t; } catch { /* closed */ } }
  if (!create) throw new Error("No page is open yet. Open an address first.");
  const t = await chrome.tabs.create({ url: "about:blank", active: true });
  await chrome.storage.session.set({ [WORK_TAB]: t.id });
  return t;
}

async function inTab(tab, func, args = []) {
  if (tab.url && RESTRICTED.test(tab.url)) throw new Error("The browser doesn't let extensions use this kind of page.");
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args });
    return res?.result;
  } catch (e) {
    const why = String(e?.message || e || "");
    if (/permission|cannot access|host/i.test(why)) throw new Error("New Horizon can't use this page. Check that New Horizon may read sites (Details on the extension's card, Site access).");
    throw new Error(/frame|removed|no tab|closed/i.test(why) ? "The page changed or closed while New Horizon was using it. Try that step again." : `New Horizon couldn't use this page: ${why}`);
  }
}

async function snapshotOf(tabId) {
  const tab = await chrome.tabs.get(tabId);
  return JSON.stringify(await inTab(tab, nhSnapshot, [60]) || { title: tab.title || "", url: tab.url || "", text: "", items: [] });
}

/** One step from the app. Returns the page as JSON text (the app formats it for the model). */
async function doStep(step) {
  switch (step?.tool) {
    case "open": {
      if (!/^https?:\/\//i.test(step.url || "")) throw new Error("Only http and https addresses can be opened.");
      const tab = await workTab(true);
      await chrome.tabs.update(tab.id, { url: step.url });
      await settle(tab.id);
      return snapshotOf(tab.id);
    }
    case "snapshot": return snapshotOf((await workTab(false)).id);
    case "click": {
      const tab = await workTab(false);
      const r = await inTab(tab, nhClick, [step.number]);
      if (r === "missing") throw new Error(`There is no item ${step.number} on the page now. Read the page again to get new numbers.`);
      await settle(tab.id);
      return snapshotOf(tab.id);
    }
    case "type": {
      const tab = await workTab(false);
      const check = await inTab(tab, nhInspect, [step.number]);
      if (!check?.found) throw new Error(`There is no item ${step.number} on the page now. Read the page again to get new numbers.`);
      if (check.sensitive) throw new Error("New Horizon never types into password or card fields. The person can type it themselves.");
      if (!check.typeable) throw new Error(`Item ${step.number} isn't a text box.`);
      const r = await inTab(tab, nhType, [step.number, String(step.text || ""), !!step.submit]);
      if (r === "refused") throw new Error("New Horizon never types into password or card fields. The person can type it themselves.");
      if (step.submit) await settle(tab.id); else await sleep(300);
      return snapshotOf(tab.id);
    }
    case "back": {
      const tab = await workTab(false);
      await chrome.tabs.goBack(tab.id).catch(() => {});
      await settle(tab.id);
      return snapshotOf(tab.id);
    }
    default: throw new Error("New Horizon's extension doesn't know that step. Update the extension: in the app, open Use in browser and press Set up again.");
  }
}

/** Asks the app for steps while it's reachable (each ask waits up to 20 seconds for work). */
async function workLoop() {
  if (working) return;
  working = true;
  try {
    for (let quiet = 0; quiet < 3;) {
      const c = (await chrome.storage.local.get("nh-connection"))["nh-connection"];
      if (!c?.key) return;
      const root = c.base.replace(/\/v1$/, "");
      const headers = { Authorization: `Bearer ${c.key}`, "X-NH-Extension": chrome.runtime.getManifest().version, "X-NH-Tabs": c.tabs || "" };
      let job;
      try {
        const r = await fetch(`${root}/nh/tabs/next`, { headers });
        if (!r.ok) { quiet++; await sleep(5000); continue; }
        job = await r.json();
        quiet = 0;
      } catch { quiet++; await sleep(5000); continue; } // the app is closed: the alarm tries again later
      if (job?.id == null) continue;
      let answer;
      try { answer = { id: job.id, ok: true, text: await doStep(job.step) }; }
      catch (e) { answer = { id: job.id, ok: false, text: String(e?.message || e) }; }
      try {
        await fetch(`${root}/nh/tabs/result`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(answer) });
      } catch { /* the app timed the step out */ }
    }
  } finally { working = false; }
}
workLoop();
chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c["nh-connection"]) workLoop(); });
