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
    throw accessError(tab);
  }
}

// ---------------- acting on the page ----------------
// These functions run inside the web page (chrome.scripting.executeScript), so each one must
// stand alone. The numbering follows the app's own Chrome tools (src-tauri/src/chrome.rs PAGE_JS).

/** Numbers the things a person could click or type in, and gathers the text. */
function nhSnapshot(maxItems) {
  const seen = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  };
  const clean = (t) => (t || "").replace(/\s+/g, " ").trim();
  document.querySelectorAll("[data-nh-id]").forEach((e) => e.removeAttribute("data-nh-id"));
  const sel = 'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=option], [contenteditable=""], [contenteditable=true]';
  const items = [];
  let total = 0;
  for (const el of document.querySelectorAll(sel)) {
    if (el.disabled || !seen(el)) continue;
    total++;
    if (items.length >= maxItems) continue;
    const n = items.length + 1;
    el.setAttribute("data-nh-id", String(n));
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    const role = el.getAttribute("role");
    let kind = "button";
    if (tag === "a" || role === "link") kind = "link";
    else if (tag === "select") kind = "list";
    else if (tag === "textarea" || el.isContentEditable) kind = "text box";
    else if (tag === "input") kind = ["checkbox", "radio"].includes(type) ? type : ["submit", "button", "reset", "image"].includes(type) ? "button" : "text box";
    let label;
    if (kind === "text box") {
      label = clean(el.getAttribute("aria-label") || el.getAttribute("placeholder") || (el.labels && el.labels[0] && el.labels[0].innerText) || el.name || el.id);
      const val = clean(el.value || (el.isContentEditable ? el.innerText : ""));
      if (type === "password") label += " (password)";
      else if (val) label += ' = "' + val.slice(0, 40) + '"';
    } else if (kind === "checkbox" || kind === "radio") {
      label = clean((el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute("aria-label") || el.name) + (el.checked ? " (ticked)" : "");
    } else if (kind === "list") {
      label = clean(el.getAttribute("aria-label") || el.name) + ' = "' + clean(el.selectedOptions[0] && el.selectedOptions[0].text) + '"';
    } else {
      label = clean(el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("title") || (el.querySelector("img") && el.querySelector("img").alt));
    }
    items.push("[" + n + "] " + kind + ' "' + label.slice(0, 80) + '"');
  }
  const text = ((document.body && document.body.innerText) || "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { title: document.title, url: location.href, text: text.slice(0, 60000), items, total };
}

/** Is item n a text box, and is it one New Horizon must never type into (passwords, card details)? */
function nhInspect(n) {
  const el = document.querySelector('[data-nh-id="' + n + '"]');
  if (!el) return { found: false };
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") || "text").toLowerCase();
  const auto = (el.getAttribute("autocomplete") || "").toLowerCase();
  const words = [type, el.name, el.id, auto, el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.labels && el.labels[0] && el.labels[0].innerText]
    .filter(Boolean).join(" ").toLowerCase();
  const sensitive = type === "password" || /(^|\s)cc-|current-password|new-password|one-time-code/.test(auto) ||
    /card.?number|cardnumber|credit.?card|debit.?card|\bcvc\b|\bcvv\b|\bcsc\b|security.?code|expir|cc-?exp|\bexp[-_ ]?(date|month|year)|\bpin\b|password|passcode|\biban\b|routing|account.?number/.test(words);
  const typeable = tag === "textarea" || el.isContentEditable ||
    (tag === "input" && !["checkbox", "radio", "submit", "button", "reset", "image", "file", "range", "color"].includes(type));
  const label = (el.getAttribute("aria-label") || el.getAttribute("placeholder") || (el.labels && el.labels[0] && el.labels[0].innerText) || el.name || tag).replace(/\s+/g, " ").trim().slice(0, 80);
  return { found: true, sensitive, typeable, label };
}

function nhClick(n) {
  const el = document.querySelector('[data-nh-id="' + n + '"]');
  if (!el) return "missing";
  el.scrollIntoView({ block: "center" });
  const a = el.closest("a");
  if (a) a.removeAttribute("target"); // open here, so New Horizon keeps seeing the page
  el.click();
  return "ok";
}

function nhType(n, text, submit) {
  const el = document.querySelector('[data-nh-id="' + n + '"]');
  if (!el) return "missing";
  // Checked again here, the same way as nhInspect: never type into password or card fields, whatever was asked.
  const type = (el.getAttribute("type") || "text").toLowerCase();
  const auto = (el.getAttribute("autocomplete") || "").toLowerCase();
  const words = [type, el.name, el.id, auto, el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.labels && el.labels[0] && el.labels[0].innerText]
    .filter(Boolean).join(" ").toLowerCase();
  if (type === "password" || /(^|\s)cc-|current-password|new-password|one-time-code/.test(auto) ||
    /card.?number|cardnumber|credit.?card|debit.?card|\bcvc\b|\bcvv\b|\bcsc\b|security.?code|expir|cc-?exp|\bexp[-_ ]?(date|month|year)|\bpin\b|password|passcode|\biban\b|routing|account.?number/.test(words)) return "refused";
  el.scrollIntoView({ block: "center" });
  el.focus();
  if (el.isContentEditable) {
    document.execCommand("selectAll", false);
    document.execCommand("insertText", false, text);
  } else {
    // The native setter, so pages built with React and the like notice the new value.
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, text); else el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (submit) {
    for (const t of ["keydown", "keypress", "keyup"]) el.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    if (el.form) { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); }
  }
  return "ok";
}

function nhScroll(direction) {
  window.scrollBy({ top: (direction === "up" ? -1 : 1) * Math.round(window.innerHeight * 0.8), behavior: "instant" });
  return "ok";
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** After a click, typing with Enter or a new address: wait until the tab has loaded. */
async function settle(tabId) {
  await sleep(500);
  for (let i = 0; i < 60; i++) {
    let t = null;
    try { t = await chrome.tabs.get(tabId); } catch { return; }
    if (!t || t.status === "complete") break;
    await sleep(250);
  }
  await sleep(300); // let the page's scripts draw it
}

/** Runs a function in the current page, with the same "Allow reading this site" help as readPage. */
async function inPage(func, args = []) {
  const tab = await activeTab();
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
    const tab = await activeTab();
    if (!tab) throw new Error("There's no page open in this window.");
    await chrome.tabs.update(tab.id, { url });
    await settle(tab.id);
  },
  /** Asks the browser for access to a site New Horizon is about to open (straight from the Allow click). */
  allowSite(url) {
    const origin = new URL(url).origin;
    return chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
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
    { label: "Help me write something", sub: "An email, a message, a reply", fill: "Help me write " },
  ],
  readPage,
  pageTools,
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
  saveConnection: (c) => chrome.storage.local.set({ "nh-connection": c }),
};

(async () => {
  const chat = await NHChat.start(document.getElementById("app"), env);
  chatApi = chat;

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
