// Functions that run inside web pages (chrome.scripting.executeScript), shared by the side panel
// (sidepanel.js) and the background script (background.js, for Workspace and Coder in the app).
// Each page function must stand alone: it is copied into the page, without anything around it.
const RESTRICTED = /^(chrome|edge|brave|opera|vivaldi|about|chrome-extension|devtools|view-source):|^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com|microsoftedge\.microsoft\.com\/addons)/;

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
