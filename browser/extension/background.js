// New Horizon extension: opens the side panel, adds right-click items, and keeps the connection
// to the New Horizon app (address + API key) that the app's own page hands over.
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

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Some of the browser's own pages (like its PDF viewer) give no tab: then open the panel in the window.
  const where = tab?.id >= 0 ? { tabId: tab.id } : tab?.windowId >= 0 ? { windowId: tab.windowId } : null;
  if (!where) return;
  // Open the panel first, while the click still counts as the user's own action.
  chrome.sidePanel.open(where).catch(() => {});
  const job = info.menuItemId === "nh-ask"
    ? { kind: "selection", text: info.selectionText || "", title: tab?.title || "", url: tab?.url || info.pageUrl || "", at: Date.now() }
    : { kind: "summarize", tabId: tab?.id, at: Date.now() };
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
      const r = await fetch(base.replace(/\/v1$/, "/nh/info"), {
        headers: { Authorization: `Bearer ${c.key}`, "X-NH-Extension": chrome.runtime.getManifest().version },
      });
      if (!r.ok) continue;
      const info = await r.json();
      if (base !== c.base) await chrome.storage.local.set({ "nh-connection": { base, key: c.key } });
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
  chrome.storage.local.set({ "nh-connection": { base: msg.base, key: msg.key } }, () => { reply({ ok: true }); checkIn(); });
  return true;
});
