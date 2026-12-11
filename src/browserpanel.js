// "Use in your browser" panel (opened from the sidebar or Tools menu → Use in browser).
// One-step setup for the side panel extension (extension.rs), with the private-link chat
// (browser.rs) tucked under "More". Loaded after main.js; uses only its own names.
(() => {
  "use strict";
  const byId = (id) => document.getElementById(id);
  const call = window.__TAURI__?.core?.invoke;
  const panel = byId("browser-panel");
  if (!panel) return;

  const copy = typeof copyText === "function" ? copyText : async (t) => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };
  const flashBtn = typeof flash === "function" ? flash : (btn, ok, label) => { btn.textContent = ok ? "Copied" : "Couldn't copy"; setTimeout(() => (btn.textContent = label), 1500); };

  // In a web browser (the private-link page) this panel isn't offered.
  if (!call) {
    for (const id of ["open-browser", "tools-browser"]) { const el = byId(id); if (el) el.hidden = true; }
    return;
  }

  // ---------------- the side panel extension ----------------
  const ext = {
    state: byId("ext-state"), text: byId("ext-state-text"), msg: byId("ext-state-msg"), err: byId("ext-err"),
    setup: byId("ext-setup"), folder: byId("ext-folder"), connect: byId("ext-connect"), connectMsg: byId("ext-connect-msg"),
  };
  let extData = null;
  let extFolder = "";
  let poll = null;

  /** "just now", "5 minutes ago", "2 hours ago": when the extension last checked in (seconds ago). */
  function seenAgo(secs) {
    const s = Math.max(0, Math.round(Number(secs) || 0));
    const n = (v, one, many) => (v === 1 ? one : `${v} ${many}`);
    if (s < 10) return "just now";
    if (s < 60) return `${s} seconds ago`;
    if (s < 3600) return n(Math.floor(s / 60), "a minute ago", "minutes ago");
    if (s < 86400) return n(Math.floor(s / 3600), "an hour ago", "hours ago");
    return n(Math.floor(s / 86400), "a day ago", "days ago");
  }
  /** One clear status line: connected, or what to do next. */
  function extLine(d) {
    if (!d) return { cls: "off", text: "Not set up yet", msg: "Press Set up to start. It takes about a minute." };
    if (d.api?.error) return { cls: "error", text: "Problem", msg: d.api.error };
    if (d.connected_now) return { cls: "online", text: "Connected", msg: `Checked in ${seenAgo(d.seen_secs_ago)}. Open the side panel with the New Horizon icon in your browser's toolbar, or press Ctrl+Shift+Y (Cmd+Shift+Y on a Mac).` };
    if (d.connected_once && d.folder_exists) {
      const seen = typeof d.seen_secs_ago === "number" ? `Last seen ${seenAgo(d.seen_secs_ago)}.` : "Not seen since New Horizon started.";
      return { cls: "online", text: "Set up", msg: `${seen} Open the side panel in your browser. It reconnects to the app by itself.` };
    }
    if (d.folder_exists) return { cls: "preparing", text: "Next: add it to your browser", msg: "Follow steps 2 to 4 below. When the extension is loaded, the connect page connects it by itself." };
    return { cls: "off", text: "Not set up yet", msg: "Press Set up to start. It takes about a minute." };
  }
  function renderExt() {
    const l = extLine(extData);
    ext.state.className = "share-state " + l.cls;
    ext.text.textContent = l.text;
    ext.msg.textContent = l.msg;
    const done = !!(extData?.folder_exists || extData?.connected_once);
    ext.setup.textContent = done ? "Set up again" : "Set up";
    ext.setup.className = done ? "btn-outline" : "btn-primary";
  }
  async function refreshExt() {
    try { extData = await call("extension_status"); } catch (e) { ext.err.textContent = String(e); }
    renderExt();
  }
  ext.setup.onclick = async () => {
    ext.err.textContent = "";
    ext.setup.disabled = true;
    ext.msg.textContent = "Setting up…";
    try {
      const r = await call("extension_setup");
      extFolder = r.folder;
      const copied = await copy(r.folder);
      ext.connectMsg.textContent = r.opened
        ? `${r.browser} opened its extensions page${copied ? ", and the folder location is copied" : ""}. Follow steps 2 and 3.`
        : `Saved to ${r.folder}${copied ? " (location copied)" : ""}. Open chrome://extensions (Edge: edge://extensions) in your browser, then follow steps 2 and 3.`;
      const dot = byId("api-dot");
      if (dot) dot.hidden = false;
    } catch (e) { ext.err.textContent = String(e); }
    ext.setup.disabled = false;
    await refreshExt();
  };
  const copyPath = byId("ext-copy-path");
  if (copyPath) copyPath.onclick = async (e) => {
    const path = extFolder || extData?.folder || "";
    if (!path) { ext.err.textContent = "Press Set up first."; return; }
    flashBtn(e.currentTarget, await copy(path), "Copy location again");
  };
  ext.folder.onclick = async () => {
    ext.err.textContent = "";
    try { await call("extension_show"); } catch (e) { ext.err.textContent = String(e); }
    refreshExt();
  };
  ext.connect.onclick = async () => {
    ext.connectMsg.textContent = "Opening…";
    try {
      const url = await call("extension_page_open");
      ext.connectMsg.textContent = `Opened ${url}. It connects the extension by itself once the extension is loaded.`;
    } catch (e) { ext.connectMsg.textContent = String(e); }
    refreshExt();
  };

  // ---------------- More: the private link (browser.rs) ----------------
  const bp = {
    state: byId("browser-state"), stateText: byId("browser-state-text"), msg: byId("browser-msg"),
    linkRow: byId("browser-link-row"), link: byId("browser-link"), enabled: byId("browser-enabled"), port: byId("browser-port"),
    err: byId("browser-err"), stop: byId("browser-stop"), open: byId("browser-open"), dot: byId("browser-dot"),
  };
  let browserData = null;
  function renderBrowser() {
    const st = browserData?.status || {};
    const s = browserData?.settings || {};
    if (bp.dot) bp.dot.hidden = !st.running;
    bp.state.className = "share-state " + (st.running ? "online" : st.error ? "error" : "off");
    bp.stateText.textContent = st.running ? "On" : st.error ? "Problem" : "Off";
    bp.msg.textContent = st.running
      ? `Open the link in any browser on this computer. ${st.requests ? `${st.requests} answer${st.requests === 1 ? "" : "s"} so far.` : ""}`
      : st.error || "Turn it on to open New Horizon in your browser.";
    bp.linkRow.hidden = !st.running || !st.link;
    bp.link.value = st.link || "";
    bp.enabled.checked = !!s.enabled;
    if (document.activeElement !== bp.port) bp.port.value = s.port || 8789;
    bp.stop.hidden = !st.running;
    bp.open.textContent = st.running ? "Open in browser" : "Turn on and open";
  }
  async function saveBrowser(running) {
    bp.err.textContent = "";
    const port = Math.round(Number(bp.port.value)) || 8789;
    if (port < 1024 || port > 65535) { bp.err.textContent = "Choose a port from 1024 to 65535."; return; }
    try {
      const status = await call("browser_save", { enabled: bp.enabled.checked, port, running });
      browserData = { settings: { enabled: bp.enabled.checked, port }, status };
    } catch (e) { bp.err.textContent = String(e); }
    renderBrowser();
  }
  bp.open.onclick = async () => {
    bp.err.textContent = "";
    try { browserData = { ...(browserData || {}), status: await call("browser_open") }; } catch (e) { bp.err.textContent = String(e); }
    renderBrowser();
  };
  bp.stop.onclick = () => saveBrowser(false);
  bp.enabled.onchange = () => saveBrowser(!!browserData?.status?.running || bp.enabled.checked);
  bp.port.onchange = () => saveBrowser(!!browserData?.status?.running);
  byId("browser-copy").onclick = async (e) => flashBtn(e.currentTarget, await copy(bp.link.value), "Copy link");
  byId("browser-new").onclick = async () => {
    if (!confirm("Make a new private link? The old link stops working, and browsers using it will need the new one.")) return;
    try { browserData = { ...(browserData || {}), status: await call("browser_new_key") }; } catch (e) { bp.err.textContent = String(e); }
    renderBrowser();
  };

  // ---------------- opening and closing ----------------
  async function openPanel() {
    ext.err.textContent = "";
    bp.err.textContent = "";
    panel.hidden = false;
    try { browserData = await call("browser_get"); } catch (e) { bp.err.textContent = String(e); }
    renderBrowser();
    // The private link is the older way: show it open only when it's already on.
    byId("browser-more").open = !!browserData?.status?.running;
    await refreshExt();
    clearInterval(poll);
    // Watch for the extension connecting while the panel is open.
    poll = setInterval(() => { if (panel.hidden) { clearInterval(poll); poll = null; } else refreshExt(); }, 3000);
  }
  byId("open-browser")?.addEventListener("click", openPanel);
  byId("tools-browser")?.addEventListener("click", () => {
    byId("tools-menu").hidden = true;
    byId("tools-button")?.setAttribute("aria-expanded", "false");
    openPanel();
  });
  call("browser_get").then((d) => { browserData = d; if (bp.dot) bp.dot.hidden = !d.status.running; }).catch(() => {});

  window.NHBrowserPanel = { open: openPanel, line: extLine, seenAgo };
})();
