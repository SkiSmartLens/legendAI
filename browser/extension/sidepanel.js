// The extension's side panel: the shared chat (chat.js) plus reading the page you're on.
const RESTRICTED = /^(chrome|edge|brave|opera|vivaldi|about|chrome-extension|devtools|view-source):|^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com|microsoftedge\.microsoft\.com\/addons)/;

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/** Runs inside the web page: its title, address and readable text. */
function grabPage() {
  const pick = () => {
    for (const sel of ["article", "main", "[role=main]"]) {
      const el = document.querySelector(sel);
      if (el && el.innerText.trim().length > 400) return el.innerText;
    }
    return document.body ? document.body.innerText : "";
  };
  const text = pick().replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { title: document.title, url: location.href, text: text.slice(0, 30000) };
}

async function readPage() {
  const tab = await activeTab();
  if (!tab) throw new Error("There's no page open in this window.");
  if (tab.url && RESTRICTED.test(tab.url)) throw new Error("The browser doesn't let extensions read this kind of page. Open a normal web page and try again.");
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabPage });
    return res.result;
  } catch (err) {
    let origins = ["https://*/*", "http://*/*"];
    let where = "websites";
    try {
      if (tab.url) { const u = new URL(tab.url); if (/^https?:$/.test(u.protocol)) { origins = [`${u.origin}/*`]; where = u.hostname; } }
    } catch { /* keep all sites */ }
    const e = new Error(`New Horizon needs your OK to read ${where === "websites" ? "web pages" : where}. Press "Allow reading this site", then New Horizon will try again. The page's text only goes to the New Horizon app on this computer.`);
    e.allow = () => chrome.permissions.request({ origins }).catch(() => false);
    throw e;
  }
}

const env = {
  surface: "extension",
  defaultBase: "http://127.0.0.1:8788/v1",
  greeting: "Ask about anything, or this page",
  subtitle: "New Horizon runs on your own computer. Pages you share with it stay on this computer.",
  connectHelp: "In the New Horizon app, open Use in browser and press Open in my browser, then press Connect the extension on that page. Or paste the key from the app's API keys.",
  offlineHelp: "New Horizon has to be open for the extension to work.",
  settingsHelp: "The address and key are in the New Horizon app under API keys. The easiest way: in the app open Use in browser, press Open in my browser, then press Connect the extension on that page.",
  starters: [
    { label: "Summarize this page", sub: "The main points in a few lines", prompt: "Summarize this page in a few short bullet points.", usePage: true },
    { label: "Explain this page simply", sub: "As if I'm new to the topic", prompt: "Explain what this page is about in simple words.", usePage: true },
    { label: "What should I know?", sub: "Key facts, dates and numbers on this page", prompt: "List the most important facts, dates and numbers on this page.", usePage: true },
    { label: "Help me write something", sub: "An email, a message, a reply", fill: "Help me write " },
  ],
  readPage,
  load: async (k) => (await chrome.storage.local.get(k))[k],
  save: (k, v) => chrome.storage.local.set({ [k]: v }),
  getConnection: async () => (await chrome.storage.local.get("nh-connection"))["nh-connection"] || null,
  saveConnection: (c) => chrome.storage.local.set({ "nh-connection": c }),
};

(async () => {
  const chat = await NHChat.start(document.getElementById("app"), env);

  // Right-click actions wait in session storage until the panel picks them up.
  async function takeJob() {
    const job = (await chrome.storage.session.get("nh-job"))["nh-job"];
    if (!job || Date.now() - job.at > 60000) return;
    await chrome.storage.session.remove("nh-job");
    if (job.kind === "selection" && job.text) chat.addSelection(job);
    if (job.kind === "summarize") { chat.newChat(); chat.send("Summarize this page in a few short bullet points.", { usePage: true }); }
  }
  chrome.storage.session.onChanged.addListener((c) => { if (c["nh-job"]?.newValue) takeJob(); });
  chrome.storage.local.onChanged.addListener((c) => { if (c["nh-connection"]) chat.checkConnection(); });
  takeJob();
})();
