// Tools ready out of the box, and plugins in one click.
// - The built-in tools (terminal, Chrome, files in a folder) start switched on for models with tools,
//   once, so nothing needs setting up; the risky steps (commands, writing files, clicking and typing
//   in Chrome) still ask first, every time.
// - "Files": the file tools of Workspace mode in normal chats too, for the folder chosen there.
// - The Plugins page (0.7.0): search, Your plugins, and Browse with categories (catalog.rs). One
//   click adds a plugin and gets it ready: built-in ones work at once; downloaded ones run on the
//   app's own Node.js or uv, fetched the first time (runtimes.rs); sign-in ones open the service's
//   sign-in page. "Search online" finds more in the official MCP Registry. The settings file stays
//   under "Advanced".
// - Plugins the person adds are switched on in chats too (they ask before each use).
// - Plugins start only when needed (mcp.rs): switched on here or in the Tools menu, or first used by a
//   message (main.js ensurePlugins). Leaving Workspace mode stops the ones not switched on for chats.
// Loaded after search.js, coder.js and folders.js.

const PLUGIN_DEFAULTS_KEY = "legend-ai-tools-defaults"; // set once the defaults below were applied
const FILES_TOOL_KEY = "legend-ai-tools-files";
const PLUGINS_SEEN_KEY = "legend-ai-plugins-seen";
let filesTool = (() => { try { return localStorage.getItem(FILES_TOOL_KEY) !== "off"; } catch { return true; } })();

// Once: terminal, Chrome and files on (they only take effect with a model that has tools).
(() => {
  try {
    if (localStorage.getItem(PLUGIN_DEFAULTS_KEY)) return;
    toolPrefs.terminal = true;
    toolPrefs.chrome = true;
    saveToolPrefs();
    localStorage.setItem(PLUGIN_DEFAULTS_KEY, "1");
  } catch { /* storage off */ }
})();
// Which browser there is decides whether the Chrome tool is offered at all.
if (invoke) invoke("chrome_available").then((n) => { chromeName = n || null; updateToolsButton(); }).catch(() => {});

// ---------------- Files in normal chats ----------------
const FILE_TOOL_NAMES = ["list_folder", "read_file", "search_files", "write_file"];
const plPrevTools = window.nhExtraTools;
window.nhExtraTools = () => {
  const list = plPrevTools?.() || [];
  if (invoke && engine.tools && filesTool && folder && mode !== "work") {
    for (const t of BUILTIN_TOOLS) if (FILE_TOOL_NAMES.includes(t.name)) list.push(t);
  }
  return list;
};
async function plChooseFolder() {
  try { await els.chooseFolder.onclick(); } catch { /* cancelled */ }
  if (!$("tools-menu").hidden) renderToolsMenu();
  updateToolsButton();
}
const plPrevMenu = window.nhToolsMenu;
window.nhToolsMenu = (row, can) => {
  plPrevMenu?.(row, can);
  if (!invoke || mode === "work") return;
  row("Files", folder ? `Reads files in ${folder}, and writes there after asking you.` : "Reads and writes files in a folder you choose. Asks before writing.",
    filesTool && !!folder, (v) => {
      filesTool = v;
      try { localStorage.setItem(FILES_TOOL_KEY, v ? "on" : "off"); } catch { /* full */ }
      if (v && !folder) plChooseFolder();
    }, !can);
  if (folder && can) {
    const last = $("tools-items").lastElementChild;
    const change = document.createElement("button");
    change.type = "button";
    change.className = "link-btn";
    change.textContent = "Change folder";
    change.onclick = (e) => { e.preventDefault(); e.stopPropagation(); plChooseFolder(); };
    last?.querySelector("small")?.after(change);
  }
};

// Plugins the person adds are on in chats too, the first time they show up.
const plPrevAfterMode = window.nhAfterMode;
let plLastMode = mode;
window.nhAfterMode = () => {
  plPrevAfterMode?.();
  // Workspace mode started every plugin; back in chats, stop the ones switched off in the Tools menu.
  if (plLastMode === "work" && mode !== "work" && invoke) {
    const off = pluginList.filter((p) => p.running && !toolPrefs.plugins[p.server]).map((p) => p.server);
    if (off.length) invoke("mcp_stop", { servers: off }).then(renderPluginReport).catch(() => {});
  }
  plLastMode = mode;
  const servers = pluginServers();
  if (!servers.length) return;
  let seen;
  try { seen = JSON.parse(localStorage.getItem(PLUGINS_SEEN_KEY)) || []; } catch { seen = []; }
  const fresh = servers.filter((s) => !seen.includes(s));
  if (!fresh.length) return;
  for (const s of fresh) if (toolPrefs.plugins[s] === undefined) toolPrefs.plugins[s] = true;
  saveToolPrefs();
  try { localStorage.setItem(PLUGINS_SEEN_KEY, JSON.stringify([...seen, ...fresh].slice(-100))); } catch { /* full */ }
  updateToolsButton();
};

// ---------------- the Plugins page ----------------
const pl = { data: null, tab: "browse", cat: "All", query: "", found: null, searching: false, busy: {}, keyFor: null, note: {} };
window.nhPluginNames = {}; // server -> the name people see ("Weather" for the server "weather")

function plEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function plSetup() {
  const panel = els.pluginsPanel.querySelector(".panel");
  if ($("pl-page")) return;
  panel.classList.add("pl-panel");
  const sub = panel.querySelector(".panel-sub");
  sub.textContent = "Give the AI new skills. Click Add and it's ready: nothing to install or set up. Anything that changes something asks you first.";
  const page = plEl("div", "pl-page");
  page.id = "pl-page";
  page.innerHTML = `
    <div class="pl-search"><input id="pl-q" type="search" class="text-input" placeholder="Search plugins, like weather, Excel or Notion" aria-label="Search plugins" autocomplete="off"></div>
    <div class="pl-tabs" role="tablist">
      <button type="button" role="tab" id="pl-tab-yours" class="pl-tab"></button>
      <button type="button" role="tab" id="pl-tab-browse" class="pl-tab">Browse</button>
    </div>
    <div id="pl-chips" class="pl-chips"></div>
    <div id="pl-body" class="pl-body" aria-live="polite"></div>`;
  const ready = plEl("details", "pl-advanced");
  ready.id = "pl-ready";
  const adv = plEl("details", "pl-advanced");
  adv.innerHTML = "<summary>Advanced: edit the plugin settings file</summary>";
  const label = panel.querySelector('label[for="mcp-text"]');
  const row = els.mcpSave.closest(".row");
  sub.after(page, ready, adv);
  adv.append(label, els.mcpText, row);
  const q = $("pl-q");
  q.oninput = () => { pl.query = q.value; pl.found = null; plRender(); };
  q.onkeydown = (e) => { if (e.key === "Enter" && q.value.trim()) { pl.tab = "browse"; plSearchOnline(); } };
  $("pl-tab-yours").onclick = () => { pl.tab = "yours"; plRender(); };
  $("pl-tab-browse").onclick = () => { pl.tab = "browse"; plRender(); };
}

async function plLoad() {
  try { pl.data = await invoke("plugin_catalog"); } catch (e) { els.mcpMsg.textContent = String(e); return; }
  for (const y of pl.data.yours) window.nhPluginNames[y.server] = y.name;
  plRender();
}

const plMatch = (x) => {
  const q = pl.query.trim().toLowerCase();
  return !q || `${x.name} ${x.about} ${x.category || ""}`.toLowerCase().includes(q);
};

function plRender() {
  if (!pl.data || !$("pl-page")) return;
  const yours = pl.data.yours;
  $("pl-tab-yours").textContent = `Your plugins (${yours.length})`;
  for (const [id, t] of [["pl-tab-yours", "yours"], ["pl-tab-browse", "browse"]]) {
    $(id).setAttribute("aria-selected", String(pl.tab === t));
    $(id).classList.toggle("on", pl.tab === t);
  }
  const chips = $("pl-chips");
  chips.innerHTML = "";
  chips.hidden = pl.tab !== "browse";
  const cats = ["All", ...new Set(pl.data.catalog.map((c) => c.category))];
  for (const c of cats) {
    const b = plEl("button", "pl-chip" + (pl.cat === c ? " on" : ""), c);
    b.type = "button";
    b.onclick = () => { pl.cat = c; plRender(); };
    chips.appendChild(b);
  }
  const body = $("pl-body");
  body.innerHTML = "";
  if (pl.tab === "yours") {
    const list = yours.filter(plMatch);
    if (!yours.length) {
      const empty = plEl("div", "pl-empty");
      empty.append(plEl("p", "", "No plugins yet."));
      const go = plEl("button", "btn-primary small", "Browse plugins");
      go.type = "button";
      go.onclick = () => { pl.tab = "browse"; plRender(); };
      empty.appendChild(go);
      body.appendChild(empty);
    } else if (!list.length) {
      body.appendChild(plEl("p", "pl-none", `None of your plugins match "${pl.query.trim()}".`));
    }
    for (const y of list) body.appendChild(plYourRow(y));
    return;
  }
  const list = pl.data.catalog.filter((c) => (pl.cat === "All" || c.category === pl.cat) && plMatch(c));
  const grid = plEl("div", "pl-grid");
  for (const c of list) grid.appendChild(plCard(c));
  if (list.length) body.appendChild(grid);
  // More from the official MCP Registry.
  const more = plEl("div", "pl-more");
  if (pl.query.trim()) {
    if (!list.length && !pl.found) more.appendChild(plEl("p", "pl-none", `No plugin here matches "${pl.query.trim()}".`));
    if (pl.found) {
      more.appendChild(plEl("p", "menu-label pl-label", `Found online for "${pl.found.q}"`));
      more.appendChild(plEl("p", "pl-warn", "These are made by other people and listed in the official MCP Registry. New Horizon hasn't checked them, so add only ones you trust."));
      if (pl.found.error) more.appendChild(plEl("p", "pl-none", pl.found.error));
      else if (!pl.found.items.length) more.appendChild(plEl("p", "pl-none", "Nothing found that can be added with one click."));
      const g2 = plEl("div", "pl-grid");
      for (const f of pl.found.items) g2.appendChild(plFoundCard(f));
      more.appendChild(g2);
    } else {
      const b = plEl("button", "btn-outline small", pl.searching ? "Searching…" : `Search online for "${pl.query.trim()}"`);
      b.type = "button";
      b.disabled = pl.searching;
      b.onclick = plSearchOnline;
      more.appendChild(b);
    }
  } else {
    more.appendChild(plEl("p", "pl-hint", "Looking for something else? Type it in the search box and press Enter to search thousands more plugins online, or add Plugin Maker and ask the AI to make one."));
  }
  body.appendChild(more);
}

function plBadges(c) {
  const b = [];
  if (c.source === "builtin") b.push(["Built in", "good"]);
  else if (c.added) b.push(["Ready", "good"]);
  else if (c.download_mb) b.push([`One-time download, about ${c.download_mb} MB`, ""]);
  if (c.sign_in) b.push(["Sign in once", ""]);
  if (c.keys?.some((k) => !k.optional)) b.push(["Needs a free key", ""]);
  if (c.internet) b.push(["Uses the internet", ""]);
  if (c.needs_folder) b.push(["Pick a folder", ""]);
  return b;
}

function plCardBase(icon, name, about, badges) {
  const card = plEl("div", "pl-card");
  const top = plEl("div", "pl-card-top");
  top.append(plEl("span", "pl-icon", icon || "🧩"));
  const t = plEl("div", "pl-card-text");
  t.append(plEl("strong", "", name), plEl("small", "", about));
  top.appendChild(t);
  card.appendChild(top);
  if (badges.length) {
    const row = plEl("div", "pl-badges");
    for (const [txt, cls] of badges) row.appendChild(plEl("span", "pl-badge " + cls, txt));
    card.appendChild(row);
  }
  return card;
}

function plCard(c) {
  const card = plCardBase(c.icon, c.name, c.about, plBadges(c));
  const foot = plEl("div", "pl-card-foot");
  const note = plEl("span", "pl-note", pl.note[c.id] || "");
  foot.appendChild(note);
  if (c.added) {
    const b = plEl("button", "btn-outline small", "Added ✓");
    b.type = "button";
    b.onclick = () => { pl.tab = "yours"; plRender(); };
    foot.appendChild(b);
  } else {
    const b = plEl("button", "btn-primary small", pl.busy[c.id] ? "Adding…" : "Add");
    b.type = "button";
    b.disabled = !!pl.busy[c.id];
    b.onclick = () => (c.keys?.length ? plAskKeys(card, c) : plAdd(c));
    foot.appendChild(b);
  }
  card.appendChild(foot);
  if (pl.keyFor === c.id) plAskKeys(card, c);
  return card;
}

function plFoundCard(f) {
  const badges = [["Made by others", "warn"]];
  badges.push([f.kind === "online" ? "Online" : "One-time download", ""]);
  if (f.keys.some((k) => !k.optional)) badges.push(["Needs a key", ""]);
  const card = plCardBase("🧩", f.name, f.about || f.registry, badges);
  const foot = plEl("div", "pl-card-foot");
  foot.appendChild(plEl("span", "pl-note", pl.note[f.registry] || ""));
  const b = plEl("button", "btn-outline small", pl.busy[f.registry] ? "Adding…" : "Add");
  b.type = "button";
  b.disabled = !!pl.busy[f.registry];
  b.onclick = () => (f.keys.length ? plAskKeys(card, f, true) : plAddFound(f, {}));
  foot.appendChild(b);
  card.appendChild(foot);
  return card;
}

/** A plugin that needs a key: fields for it right on the card, with a link to get one. */
function plAskKeys(card, c, found) {
  pl.keyFor = found ? null : c.id;
  card.querySelector(".pl-keys")?.remove();
  const box = plEl("form", "pl-keys");
  const inputs = {};
  for (const k of c.keys) {
    const lab = plEl("label", "field-label", k.label + (k.optional ? " (optional)" : ""));
    const inp = plEl("input", "text-input");
    inp.type = k.secret === false ? "text" : "password";
    inp.autocomplete = "off";
    inp.spellcheck = false;
    inputs[k.env] = inp;
    box.append(lab, inp);
    if (k.url) {
      const a = plEl("a", "md-link pl-get", "Get a key");
      a.href = k.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      box.appendChild(a);
    }
  }
  // 0.7.1: keys go to the computer's password store, not into the plugin settings file (secrets.rs).
  const where = plEl("p", "pl-key-note", "Your key is kept in your computer's password store.");
  box.appendChild(where);
  invoke?.("plugin_keys_where").then((w) => {
    if (w === "file") where.textContent = "This computer has no password store, so your key is kept in a private file only you can read.";
  }).catch(() => {});
  const row = plEl("div", "row");
  const ok = plEl("button", "btn-primary small", "Add");
  ok.type = "submit";
  const cancel = plEl("button", "btn-outline small", "Cancel");
  cancel.type = "button";
  cancel.onclick = () => { pl.keyFor = null; box.remove(); };
  row.append(ok, cancel);
  box.appendChild(row);
  box.onsubmit = (e) => {
    e.preventDefault();
    const keys = {};
    for (const [env, inp] of Object.entries(inputs)) if (inp.value.trim()) keys[env] = inp.value.trim();
    pl.keyFor = null;
    if (found) plAddFound(c, keys); else plAdd(c, keys);
  };
  card.appendChild(box);
  Object.values(inputs)[0]?.focus();
}

function plFmtMb(n) { return `${Math.max(1, Math.round(n / 1048576))} MB`; }

/** Starts a plugin just added (downloading what it needs the first time) and shows how it goes. */
async function plGetReady(server, label, key) {
  delete pluginFailed[server];
  pl.note[key] = "Getting it ready…";
  plRender();
  const tick = setInterval(async () => {
    try {
      const p = await invoke("plugin_progress");
      pl.note[key] = p ? `Getting ${p.what} ready (one time): ${plFmtMb(p.done)}${p.total ? ` of ${plFmtMb(p.total)}` : ""}…` : "Downloading the plugin (one time)…";
    } catch { /* ignore */ }
    plRender();
  }, 700);
  try { await startPlugins([server]); } finally { clearInterval(tick); }
  if (pluginFailed[server]) {
    pl.note[key] = `${label} was added but couldn't start: ${pluginFailed[server]}`;
  } else {
    const n = pluginTools.filter((t) => t.server === server).length;
    const signIn = pl.data?.catalog.find((c) => c.id === key)?.sign_in;
    pl.note[key] = `${label} is ready${n ? ` with ${n} tool${n === 1 ? "" : "s"}` : ""}.${signIn ? " If a sign-in page opened in your browser, finish signing in there." : ""}${engine.tools ? "" : " Pick a model with tools (Pro, Ultra, Coder, Qwen 4 or a model you added) to use it."}`;
  }
  await plLoad();
}

async function plAdd(c, keys) {
  let dir = null;
  if (c.needs_folder) {
    try { dir = await invoke("folder_pick"); } catch { dir = null; }
    if (!dir) return;
  }
  pl.busy[c.id] = true;
  plRender();
  let server;
  try { server = await invoke("plugin_add", { id: c.id, folder: dir, keys: keys || null }); } catch (e) { pl.note[c.id] = String(e); delete pl.busy[c.id]; plRender(); return; }
  toolPrefs.plugins[server] = true;
  saveToolPrefs();
  updateToolsButton();
  window.nhPluginNames[server] = c.name;
  await plSyncText();
  await plGetReady(server, c.name, c.id);
  delete pl.busy[c.id];
  plRender();
}

async function plAddFound(f, keys) {
  pl.busy[f.registry] = true;
  plRender();
  let server;
  try { server = await invoke("plugin_add_found", { card: f, keys }); } catch (e) { pl.note[f.registry] = String(e); delete pl.busy[f.registry]; plRender(); return; }
  forgetAllowed(server); // a new program under this name asks again
  toolPrefs.plugins[server] = true;
  saveToolPrefs();
  updateToolsButton();
  window.nhPluginNames[server] = f.name;
  await plSyncText();
  await plGetReady(server, f.name, f.registry);
  delete pl.busy[f.registry];
  plRender();
}

async function plSearchOnline() {
  const q = pl.query.trim();
  if (!q || pl.searching) return;
  pl.searching = true;
  plRender();
  try { pl.found = { q, items: await invoke("plugin_search", { query: q }) }; } catch (e) { pl.found = { q, items: [], error: String(e) }; }
  pl.searching = false;
  plRender();
}

function plYourRow(y) {
  const row = plEl("div", "pl-row");
  row.append(plEl("span", "pl-icon", y.icon));
  const t = plEl("div", "pl-card-text");
  t.append(plEl("strong", "", y.name));
  const running = pluginList.find((p) => p.server === y.server)?.running;
  const tools = pluginTools.filter((p) => p.server === y.server);
  let status = y.about;
  if (!y.on) status = "Off.";
  else if (pluginFailed[y.server]) status = `Couldn't start: ${pluginFailed[y.server]}`;
  else if (running) status = `Ready, ${tools.length} tool${tools.length === 1 ? "" : "s"}: ${tools.map((x) => x.tool).join(", ")}`;
  const s = plEl("small", pluginFailed[y.server] && y.on ? "pl-err" : "", status);
  t.appendChild(s);
  if (y.source === "registry") t.appendChild(plEl("small", "pl-src", "Made by others (MCP Registry)"));
  else if (y.source === "made") t.appendChild(plEl("small", "pl-src", "Made with Plugin Maker"));
  else if (y.source === "settings") t.appendChild(plEl("small", "pl-src", "Added in the settings file"));
  row.appendChild(t);
  const side = plEl("div", "pl-side");
  const sw = plEl("label", "pl-switch");
  const box = plEl("input");
  box.type = "checkbox";
  box.checked = y.on;
  box.setAttribute("aria-label", `${y.name} on`);
  box.onchange = () => plSwitch(y.server, box.checked);
  sw.append(box, y.on ? " On" : " Off");
  const rm = plEl("button", "btn-outline small", "Remove");
  rm.type = "button";
  rm.onclick = () => plRemove(y);
  side.append(sw, rm);
  row.appendChild(side);
  return row;
}

async function plSyncText() {
  try { const cfg = await invoke("mcp_get_config"); els.mcpText.value = cfg.text; } catch { /* ignore */ }
}

/** "Always allow this session" for a plugin ends when it is switched off, removed or changed (the app forgets
 *  its grants then too), so a plugin added later under the same name asks again. */
function forgetAllowed(server) {
  // Tool names are made from the server's name with odd characters as _ and cut to 64 (main.js): match that.
  const prefix = `${server}__`.replace(/[^a-zA-Z0-9_-]/g, "_");
  const mine = new Set((typeof pluginTools !== "undefined" ? pluginTools : []).filter((t) => t.server === server).map((t) => t.def.name));
  for (const n of [...alwaysAllow]) if (mine.has(n) || n.startsWith(prefix.slice(0, 64))) alwaysAllow.delete(n);
}

async function plSwitch(server, on) {
  try { await invoke("mcp_set_enabled", { server, enabled: on }); } catch (e) { els.mcpMsg.textContent = String(e); return; }
  if (!on) forgetAllowed(server);
  if (on) { toolPrefs.plugins[server] = true; saveToolPrefs(); delete pluginFailed[server]; }
  await plSyncText();
  await startPlugins(on ? [server] : undefined);
  await plLoad();
}

async function plRemove(y) {
  if (!confirm(`Remove ${y.name}?`)) return;
  try { await invoke("plugin_remove", { server: y.server }); } catch (e) { els.mcpMsg.textContent = String(e); return; }
  forgetAllowed(y.server);
  delete toolPrefs.plugins[y.server];
  saveToolPrefs();
  delete pluginFailed[y.server];
  await plSyncText();
  await startPlugins();
  await plLoad();
}

function plRenderReady() {
  const box = $("pl-ready");
  box.innerHTML = "<summary>Also built into New Horizon</summary>";
  const list = plEl("div", "mcp-list");
  const on = (v) => (v ? "On" : "Off");
  const item = (name, about) => {
    const i = plEl("div", "mcp-item pl-item");
    const t = plEl("span", "fd-text");
    t.append(plEl("strong", "", name), plEl("small", "", about));
    i.appendChild(t);
    return i;
  };
  list.append(
    item("Terminal", `Runs commands and shows them in a terminal you can watch. Asks first. ${on(toolPrefs.terminal)}.`),
    item("Chrome", chromeName === null ? "Install Google Chrome or Microsoft Edge to use this." : `${chromeToolText()} ${on(toolPrefs.chrome)}.`),
    item("Files", `Reads and writes files in a folder you choose. Asks before writing. ${on(filesTool)}.`),
    item("Ask a folder", "Answers from your notes, PDFs, Word files and code. In the Tools menu."),
  );
  if (typeof wsOn !== "undefined") list.appendChild(item("Web search", wsOn ? "Searches DuckDuckGo when a question needs it." : "Off. Turn it on in Settings first."));
  if (window.nhToolHandlers?.run_code) list.appendChild(item("Run code", "Runs Python or JavaScript in a locked box for exact math and data."));
  box.appendChild(list);
}

// Built-in plugins whose tools only look things up or work something out: no "Allow?" each time.
// Keep in step with permissions.rs SAFE: the app refuses any other plugin tool without an Allow.
const PL_SAFE = {
  calculator: ["calculate"], units: ["convert_units"], clock: ["current_time", "convert_time"], weather: ["weather"],
  wikipedia: ["search_wikipedia", "read_wikipedia"], dictionary: ["define_word"], currency: ["convert_currency"],
  notes: ["list_notes", "read_note"], maker: ["list_made_plugins"],
};
window.nhPluginSafe = (server, tool) => {
  const y = pl.data?.yours.find((x) => x.server === server);
  return !!(y && y.source === "builtin" && y.catalog === server && PL_SAFE[server]?.includes(tool));
};

/** For the AI: which plugins it has right now, and what to say when the person wants one it lacks. */
window.nhPluginNote = () => {
  if (!invoke || !engine.tools) return "";
  const on = pluginList.filter((p) => mode === "work" || (typeof pluginOn === "function" ? pluginOn(p.server) : toolPrefs.plugins[p.server])).map((p) => window.nhPluginNames[p.server] || p.server);
  const maker = on.includes("Plugin Maker");
  let t = on.length ? `Plugins switched on (their tools are yours to use): ${on.join(", ")}. If asked which plugins you have, list these.` : "No plugins are switched on right now.";
  t += " If the person wants something no plugin of yours does, tell them they can add more in one click on the Plugins page (Plugins in the sidebar), where they can also search thousands more online";
  t += maker ? ", or offer to make a new plugin with Plugin Maker's create_plugin tool." : ", including Plugin Maker, which lets you write new plugins for them.";
  return t;
};

function plOpen() {
  plSetup();
  plRenderReady();
  pl.tab = pluginList.length ? pl.tab : "browse";
  plLoad();
  setTimeout(() => $("pl-q")?.focus(), 50);
}
window.nhOpenPlugins = plOpen;

if (invoke) {
  $("open-plugins").addEventListener("click", plOpen);
  $("tools-plugins").addEventListener("click", plOpen);
  plLoad(); // names for the Tools menu and approval cards
}
