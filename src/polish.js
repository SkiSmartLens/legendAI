// New Horizon: a tidy window. Loaded last. It adds no features; it only arranges what the other
// scripts made, so the main screen stays uncluttered:
// - the sidebar shows Projects, Models and Settings, with the rarer pages under "More"
//   (Plugins, Use in browser, Share online, API keys); the theme is the small button next to the name;
// - Settings come in groups (General, Models, Speed and memory, Voice, Tools and plugins, Updates, About).
//   Sections other scripts add to the Settings panel are moved into their group, now or later.
//   A new section can name its group with data-group="general|models|speed|voice|tools|updates|about".
(() => {
  "use strict";
  const byId = (id) => document.getElementById(id);
  const inApp = !!window.__TAURI__?.core?.invoke;
  const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* full or blocked */ } };
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

  // ---------------- sidebar: "More" ----------------
  const moreBtn = byId("side-more-btn"), more = byId("side-more"), moreDot = byId("more-dot");
  const MORE_KEY = "nh-side-more";
  function setMore(open) {
    if (!moreBtn || !more) return;
    more.hidden = !open;
    moreBtn.setAttribute("aria-expanded", String(open));
    store(MORE_KEY, open ? "1" : "0");
  }
  /** Hide "More" when everything in it is hidden (the browser version), and show a dot when something in it is on. */
  function syncMore() {
    if (!moreBtn || !more) return;
    // Only change what differs: setting the same value again would wake the observer below forever.
    const set = (el, hide) => { if (el.hidden !== hide) el.hidden = hide; };
    const items = [...more.querySelectorAll(".side-link")];
    set(moreBtn, !items.some((b) => !b.hidden));
    if (moreBtn.hidden) set(more, true);
    set(moreDot, !items.some((b) => !b.hidden && b.querySelector(".share-dot:not([hidden])")));
  }
  if (moreBtn && more) {
    moreBtn.addEventListener("click", () => setMore(more.hidden));
    setMore(read(MORE_KEY) === "1");
    new MutationObserver(syncMore).observe(more, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
    syncMore();
  }

  // ---------------- the theme button: its tooltip and the Settings choice follow the theme ----------------
  const themeBtn = byId("theme-btn"), themeLabel = byId("theme-label"), themePick = byId("set-theme");
  function syncTheme() {
    const t = document.documentElement.dataset.theme || "dark";
    if (themeBtn && themeLabel) themeBtn.title = themeLabel.textContent + " (press to change)";
    if (themePick && themePick.value !== t) themePick.value = t;
  }
  if (themeLabel) new MutationObserver(syncTheme).observe(themeLabel, { childList: true, characterData: true, subtree: true });
  themePick?.addEventListener("change", () => {
    const want = themePick.value;
    if (typeof applyTheme === "function") applyTheme(want); // main.js: sets the theme, saves it and updates the label
    else document.documentElement.dataset.theme = want;
    syncTheme();
  });
  syncTheme();

  // ---------------- Settings: groups ----------------
  const panel = document.querySelector("#settings-panel .panel");
  const GROUPS = ["general", "models", "speed", "voice", "tools", "updates", "more", "about"];
  const group = (g) => byId("set-" + g);
  /** Which group a section belongs in: its data-group, a known id or class, or words in its heading. */
  function groupOf(el) {
    if (el.dataset.group && group(el.dataset.group)) return el.dataset.group;
    if (el.matches(".voice-settings")) return "voice";
    if (el.matches("#coder-box, .pv-settings, #websearch-box")) return "tools";
    if (el.matches("#updates-box")) return "updates";
    if (el.matches("#licence-line")) return "about";
    if (el.matches("#memory-box")) return "speed";
    const head = (el.querySelector("h3, h4, strong")?.textContent || "").toLowerCase();
    if (/voice|speech|read aloud|microphone/.test(head)) return "voice";
    if (/speed|faster|memory|performance|thread/.test(head)) return "speed";
    if (/update/.test(head)) return "updates";
    if (/licen|about|notice|version/.test(head)) return "about";
    if (/model/.test(head)) return "models";
    if (/plugin|tool|search|preview|code|coder|terminal|chrome|browser|folder|picture|image/.test(head)) return "tools";
    if (/preference|theme|shortcut|language|text size/.test(head)) return "general";
    return "more";
  }
  /** A section's own title that only repeats its group's title ("Voice" in Voice) is hidden. */
  function tidySection(el, g) {
    el.classList.add("in-group");
    const title = group(g)?.querySelector(".set-group-title")?.textContent.trim().toLowerCase();
    const own = el.querySelector(":scope > h3, :scope > h4");
    if (own) own.classList.toggle("same-as-group", own.textContent.trim().toLowerCase() === title);
  }
  let sorting = false;
  function sortSettings() {
    if (!panel || sorting) return;
    sorting = true;
    for (const el of [...panel.children]) {
      if (el.matches(".panel-head, .set-group") || el.tagName === "SCRIPT") continue;
      const g = groupOf(el);
      // The licence line sits under the version, above the notices.
      if (g === "about") group(g).insertBefore(el, byId("set-notices"));
      else group(g).appendChild(el);
    }
    for (const g of GROUPS) {
      const box = group(g);
      if (!box) continue;
      for (const el of box.children) if (!el.matches(".set-group-title")) tidySection(el, g);
    }
    syncGroups();
    sorting = false;
  }
  /** A group with nothing to show is hidden, so the browser version has no empty headings. */
  function syncGroups() {
    for (const g of GROUPS) {
      const box = group(g);
      if (!box) continue;
      const shown = [...box.children].some((el) => !el.matches(".set-group-title") && !el.hidden);
      if (box.hidden === shown) box.hidden = !shown;
    }
  }
  if (panel) {
    // App-only rows.
    for (const id of ["set-models-row", "set-faster-row", "set-memuse-row", "set-unload-row", "set-plugins-row"]) { const el = byId(id); if (el) el.hidden = !inApp; }
    byId("set-open-models")?.addEventListener("click", () => {
      byId("settings-panel").hidden = true;
      byId("open-models")?.click();
    });
    byId("set-open-plugins")?.addEventListener("click", () => {
      byId("settings-panel").hidden = true;
      byId("open-plugins")?.click();
    });
    sortSettings();
    new MutationObserver(sortSettings).observe(panel, { childList: true });
    // Sections show and hide themselves (web search in the app only, the licence line, voice parts).
    new MutationObserver(syncGroups).observe(panel, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
    // The version under About, from the sidebar line ("New Horizon 0.5.5").
    const ver = byId("app-version"), about = byId("set-about-version");
    // In the app the Updates group already says which version this is, so About only says it in the browser version.
    const syncVersion = () => {
      if (!about || !ver) return;
      about.textContent = ver.textContent ? "Version " + ver.textContent.replace(/^New Horizon\s*/, "") : "";
      const hide = !!byId("updates-box") || !about.textContent;
      if (about.hidden !== hide) about.hidden = hide;
      syncGroups();
    };
    if (ver) new MutationObserver(syncVersion).observe(ver, { childList: true, characterData: true, subtree: true });
    syncVersion();
    byId("open-settings")?.addEventListener("click", () => { sortSettings(); syncTheme(); });
  }

  // ---------------- small fixes that keep long text inside its box ----------------
  // The model button says which model is running; a long name is cut with "…", so show it whole on hover.
  const modelName = byId("model-name"), modelBtn = byId("model-button");
  if (modelName && modelBtn) {
    const syncName = () => { modelBtn.title = "Model: " + modelName.textContent + ". Choose the model and how hard it tries"; };
    new MutationObserver(syncName).observe(modelName, { childList: true, characterData: true, subtree: true });
    syncName();
  }
  window.NHPolish = { sortSettings, syncGroups, syncMore, setMore };
})();
