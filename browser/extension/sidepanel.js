// The extension's side panel: the shared chat (chat.js) plus reading the page you're on.

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function readPage() {
  const tab = await activeTab();
  if (!tab) throw new Error("There's no page open in this window.");
  if (tab.url && RESTRICTED.test(tab.url)) throw new Error("The browser doesn't let extensions read this kind of page. Open a normal web page and try again.");
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabPage });
    return res.result;
  } catch (err) {
    throw accessError(tab);
  }
}

// While "Do something on this page" works, every step goes to the tab it started in (or the one it moved to
// itself), never to whatever tab is in front: switching tabs while an Allow card waits can't redirect a click.
let pinned = null;
async function workTab() {
  if (pinned == null) return activeTab();
  try { return await chrome.tabs.get(pinned); } catch { throw new Error("The tab New Horizon was working in was closed."); }
}

/** Runs a function in the current page, with the same "Allow reading this site" help as readPage. */
async function inPage(func, args = []) {
  const tab = await workTab();
  if (!tab) throw new Error("There's no page open in this window.");
  if (tab.url && RESTRICTED.test(tab.url)) throw new Error("The browser doesn't let extensions use this kind of page. Open a normal web page and try again.");
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args });
    return { tab, result: res?.result };
  } catch (err) {
    throw accessError(tab);
  }
}

function accessError(tab) {
  // Files opened in the browser need a switch on the extensions page; asking for websites can't help.
  if (/^file:/i.test(tab.url || "")) {
    return new Error("To read files opened in the browser, open your browser's extensions page (chrome://extensions), press Details on New Horizon and turn on \"Allow access to file URLs\". Then try again.");
  }
  let origins = ["https://*/*", "http://*/*"];
  let where = "websites";
  try {
    if (tab.url) { const u = new URL(tab.url); if (/^https?:$/.test(u.protocol)) { origins = [`${u.origin}/*`]; where = u.hostname; } }
  } catch { /* keep all sites */ }
  const e = new Error(`New Horizon needs your OK to use ${where === "websites" ? "web pages" : where}. Press "Allow reading this site", then New Horizon will try again. The page's text only goes to the New Horizon app on this computer.`);
  e.allow = () => chrome.permissions.request({ origins }).catch(() => false);
  return e;
}

const pageTools = {
  async snapshot(maxItems) { return (await inPage(nhSnapshot, [maxItems])).result || { title: "", url: "", text: "", items: [] }; },
  async inspect(n) { return (await inPage(nhInspect, [n])).result; },
  async click(n) {
    const { tab, result } = await inPage(nhClick, [n]);
    if (result === "missing") throw new Error(`There is no item ${n} on the page now.`);
    await settle(tab.id);
  },
  async type(n, text, submit) {
    const { tab, result } = await inPage(nhType, [n, text, !!submit]);
    if (result === "missing") throw new Error(`There is no item ${n} on the page now.`);
    if (submit) await settle(tab.id); else await sleep(300);
    return result;
  },
  async scroll(direction) { await inPage(nhScroll, [direction]); await sleep(400); },
  async open(url) {
    if (!/^https?:\/\//i.test(url)) throw new Error("Only http and https addresses can be opened.");
    const tab = await workTab();
    if (!tab) throw new Error("There's no page open in this window.");
    await chrome.tabs.update(tab.id, { url });
    await settle(tab.id);
  },
  /** From now until unpin(), steps go to the tab in front now. */
  async pin() { pinned = (await activeTab())?.id ?? null; },
  unpin() { pinned = null; },
  /** Asks the browser for access to a site New Horizon is about to open (straight from the Allow click). */
  allowSite(url) {
    const origin = new URL(url).origin;
    return chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
  },
};

// ---------- tabs (0.6) ----------
function tabHost(url) { try { return new URL(url).hostname; } catch { return ""; } }
function readable(url) { return /^https?:/i.test(url || "") && !RESTRICTED.test(url); }
async function windowTabs() { return (await chrome.tabs.query({ currentWindow: true })).filter((t) => t.id != null); }

const tabs = {
  async list() {
    return (await windowTabs()).map((t) => ({ id: t.id, title: t.title || "", url: t.url || "", host: tabHost(t.url), readable: readable(t.url) }));
  },
  /** Asks the browser for access to these tabs' sites (call it straight from a click). */
  async allow(list) {
    const origins = [...new Set(list.filter((t) => readable(t.url)).map((t) => `${new URL(t.url).origin}/*`))];
    if (!origins.length) return true;
    if (await chrome.permissions.contains({ origins }).catch(() => false)) return true;
    return chrome.permissions.request({ origins }).catch(() => false);
  },
  async read(ids) {
    const out = [];
    const page = (u) => String(u || "").replace(/#.*$/, "");
    for (const pick of ids.slice(0, 8)) {
      // {id, url} since 0.8: a tab that shows another page now than when it was picked isn't read.
      const id = typeof pick === "object" ? pick.id : pick;
      let t;
      try { t = await chrome.tabs.get(id); } catch { out.push({ error: "A tab you picked was closed." }); continue; }
      if (typeof pick === "object" && pick.url && page(t.url) !== page(pick.url)) { out.push({ title: t.title, url: t.url, error: "A tab you picked shows another page now. Pick the tabs again." }); continue; }
      if (!readable(t.url)) { out.push({ title: t.title, url: t.url, error: "This kind of page can't be read." }); continue; }
      try {
        const [res] = await chrome.scripting.executeScript({ target: { tabId: id }, func: grabPage });
        const page = res?.result || {};
        // Keep each tab short enough that several fit together.
        out.push({ title: page.title || t.title, url: page.url || t.url, text: String(page.text || "").slice(0, Math.floor(24000 / Math.min(ids.length, 8))) });
      } catch {
        out.push({ title: t.title, url: t.url, error: `New Horizon needs your OK to read ${tabHost(t.url) || "this tab"}. Pick the tabs again and allow it.` });
      }
    }
    return out;
  },
};

// The page tools number tabs the way list_tabs shows them.
let tabOrder = [];
pageTools.tabs = {
  async list() {
    const all = await windowTabs();
    tabOrder = all.map((t) => t.id);
    if (!all.length) return "No tabs are open.";
    return "Open tabs:\n" + all.map((t, i) => `${i + 1}. ${t.active ? "(current) " : ""}${(t.title || "").slice(0, 80)} — ${tabHost(t.url) || t.url}`).join("\n");
  },
  async find(n) {
    if (!tabOrder.length) await this.list();
    const id = tabOrder[n - 1];
    if (id == null) return null;
    try { return await chrome.tabs.get(id); } catch { return null; }
  },
  async switchTo(id) { await chrome.tabs.update(id, { active: true }); if (pinned != null) pinned = id; },
  async open(url) {
    if (!/^https?:\/\//i.test(url)) throw new Error("Only http and https addresses can be opened.");
    const tab = await chrome.tabs.create({ url, active: true });
    if (pinned != null) pinned = tab.id; // the work goes on in the tab it opened
    await settle(tab.id);
  },
  async close(id) { await chrome.tabs.remove(id); tabOrder = tabOrder.filter((x) => x !== id); if (pinned === id) pinned = (await activeTab())?.id ?? null; },
  async group(ids, name) {
    const groupId = await chrome.tabs.group({ tabIds: ids });
    if (chrome.tabGroups?.update) await chrome.tabGroups.update(groupId, { title: name });
  },
};

let chatApi = null, outdatedShown = false;
const manifestVersion = (() => { try { return chrome.runtime?.getManifest?.().version || ""; } catch { return ""; } })();

const env = {
  surface: "extension",
  defaultBase: "http://127.0.0.1:8788/v1",
  greeting: "Ask about anything, or this page",
  subtitle: "New Horizon runs on your own computer. Pages you share with it stay on this computer.",
  connectHelp: "In the New Horizon app, open Use in browser and press Set up. The page it opens connects this extension by itself. Or paste the key from the app's API keys.",
  offlineHelp: "New Horizon has to be open for the extension to work.",
  settingsHelp: "The address and key are in the New Horizon app under API keys. The easiest way: in the app open Use in browser and press Set up (or Open the connect page again).",
  starters: [
    { label: "Summarize this page", sub: "The main points in a few lines", prompt: "Summarize this page in a few short bullet points.", usePage: true },
    { label: "Explain this page simply", sub: "As if I'm new to the topic", prompt: "Explain what this page is about in simple words.", usePage: true },
    { label: "What should I know?", sub: "Key facts, dates and numbers on this page", prompt: "List the most important facts, dates and numbers on this page.", usePage: true },
    { label: "Do something on this page", sub: "It clicks and types for you, after you say yes", fill: "On this page, ", act: true },
    { label: "Compare my open tabs", sub: "Pick a few tabs to compare or sum up", fill: "Compare these tabs and tell me the main differences.", tabs: true },
    { label: "Help me write something", sub: "An email, a message, a reply", fill: "Help me write " },
  ],
  readPage,
  pageTools,
  tabs,
  clientVersion: manifestVersion || "dev",
  // The app carries a newer extension: the background script reloads it once to pick up the new files.
  onInfo: async (info) => {
    if (!info?.extension || !chrome.runtime?.sendMessage) return;
    const show = () => chatApi?.showBanner("Update the extension", "Your New Horizon app is newer than this extension. In the app, open Use in browser and press Set up again, then press the reload button on New Horizon in chrome://extensions.");
    if (outdatedShown) return show();
    try {
      const r = await chrome.runtime.sendMessage({ type: "nh-app-info", extension: info.extension });
      if (r?.state === "outdated") { outdatedShown = true; show(); }
    } catch { /* not important */ }
  },
  load: async (k) => (await chrome.storage.local.get(k))[k],
  save: (k, v) => chrome.storage.local.set({ [k]: v }),
  getConnection: async () => (await chrome.storage.local.get("nh-connection"))["nh-connection"] || null,
  // The secret for browser steps stays when the same key is saved again (only pairing hands it over).
  saveConnection: async (c) => {
    const was = (await chrome.storage.local.get("nh-connection"))["nh-connection"];
    // The tabs secret stays only for the same key at the same address (a new address: connect again for tabs).
    return chrome.storage.local.set({ "nh-connection": { ...c, tabs: c?.tabs || (was?.key === c?.key && was?.base === c?.base ? was?.tabs : "") || "" } });
  },
};

(async () => {
  const chat = await NHChat.start(document.getElementById("app"), env);
  chatApi = chat;

  // Right-click actions wait in session storage until the panel picks them up.
  const mine = (await chrome.windows.getCurrent().catch(() => null))?.id;
  const me = Math.random().toString(36).slice(2);
  async function takeJob() {
    const job = (await chrome.storage.session.get("nh-job"))["nh-job"];
    if (!job || Date.now() - job.at > 60000 || job.taken) return;
    if (job.windowId != null && mine != null && job.windowId !== mine) return; // another window's
    // Claimed once: written, then read back (another panel may be reading it this moment).
    await chrome.storage.session.set({ "nh-job": { ...job, taken: me } });
    if ((await chrome.storage.session.get("nh-job"))["nh-job"]?.taken !== me) return;
    await chrome.storage.session.remove("nh-job");
    if (job.kind === "selection" && job.text) chat.addSelection(job);
    if (job.kind === "summarize") {
      chat.newChat();
      // A running answer stops with the new chat: the summary goes out once it has.
      for (let i = 0; chat.busy && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
      // The page right-clicked, still in front in this window.
      const front = (await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []))[0];
      if (job.tabId != null && front?.id !== job.tabId) { chat.showBanner?.("Open the page again to summarize it", "The page you right-clicked isn't the one in front now.", null); return; }
      chat.send("Summarize this page in a few short bullet points.", { usePage: true });
    }
  }
  chrome.storage.session.onChanged.addListener((c) => { if (c["nh-job"]?.newValue) takeJob(); });
  chrome.storage.local.onChanged.addListener((c) => { if (c["nh-connection"]) chat.checkConnection(); });
  takeJob();
})();
