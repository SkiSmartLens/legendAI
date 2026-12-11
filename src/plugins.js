// Tools ready out of the box, and plugins in one click.
// - The built-in tools (terminal, Chrome, files in a folder) start switched on for models with tools,
//   once, so nothing needs setting up; the risky steps (commands, writing files, clicking and typing
//   in Chrome) still ask first, every time.
// - "Files": the file tools of Workspace mode in normal chats too, for the folder chosen there.
// - The plugins panel lists what is built in, offers common MCP plugins with one click (mcp.rs
//   PRESETS: no account or key needed) and keeps the settings file under "Advanced".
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

// ---------------- the plugins panel ----------------
function plSetup() {
  const panel = els.pluginsPanel.querySelector(".panel");
  if ($("pl-ready")) return;
  const sub = panel.querySelector(".panel-sub");
  sub.textContent = "Plugins give New Horizon Pro and the bigger models more tools to work with. The ones below are ready to use: switch them on or off in the Tools menu under the message box. Anything that changes something asks you first. Only add plugins you trust.";
  const ready = document.createElement("div");
  ready.id = "pl-ready";
  const quick = document.createElement("div");
  quick.id = "pl-quick";
  // The settings file moves under "Advanced".
  const adv = document.createElement("details");
  adv.className = "pl-advanced";
  adv.innerHTML = "<summary>Advanced: add any MCP plugin by editing the settings file</summary>";
  const label = panel.querySelector('label[for="mcp-text"]');
  const row = els.mcpSave.closest(".row");
  sub.after(ready, quick, adv);
  adv.append(label, els.mcpText, row);
}

function plHead(text, extra) {
  const p = document.createElement("p");
  p.className = "menu-label pl-label";
  p.textContent = text;
  if (extra) {
    const s = document.createElement("span");
    s.textContent = extra;
    p.appendChild(s);
  }
  return p;
}
function plItem(name, about, side) {
  const item = document.createElement("div");
  item.className = "mcp-item pl-item";
  const t = document.createElement("span");
  t.className = "fd-text";
  const b = document.createElement("strong");
  b.textContent = name;
  const s = document.createElement("small");
  s.textContent = about;
  t.append(b, s);
  item.appendChild(t);
  if (side) item.appendChild(side);
  return item;
}

function plRenderReady() {
  const box = $("pl-ready");
  box.innerHTML = "";
  box.appendChild(plHead("Built in", "nothing to set up"));
  const list = document.createElement("div");
  list.className = "mcp-list";
  const on = (v) => (v ? "On" : "Off");
  list.append(
    plItem("Terminal", `Runs commands and shows them in a terminal you can watch. Asks first. ${on(toolPrefs.terminal)}.`),
    plItem("Chrome", chromeName === null ? "Install Google Chrome or Microsoft Edge to use this."
      : `Opens and reads web pages in a separate Chrome window, without your logins. Asks before opening, clicking or typing. ${on(toolPrefs.chrome)}.`),
    plItem("Files", `Reads and writes files in a folder you choose. Asks before writing. ${on(filesTool)}.`),
    plItem("Ask a folder", "Answers from your notes, PDFs, Word files and code. In the Tools menu."),
  );
  if (typeof wsOn !== "undefined") list.appendChild(plItem("Web search", wsOn ? "Searches DuckDuckGo when a question needs it." : "Off. Turn it on in Settings first."));
  if (window.nhToolHandlers?.run_code) list.appendChild(plItem("Run code", "Runs Python or JavaScript in a locked box for exact math and data."));
  box.appendChild(list);
}

async function plRenderQuick() {
  const box = $("pl-quick");
  box.innerHTML = "";
  let data;
  try { data = await invoke("mcp_presets"); } catch (e) { box.textContent = String(e); return; }
  box.appendChild(plHead("Add with one click", "free, no account or key"));
  const list = document.createElement("div");
  list.className = "mcp-list";
  for (const p of data.presets) {
    const side = document.createElement("span");
    side.className = "fd-btns";
    let note = p.about;
    if (p.internet) note += " Uses the internet.";
    if (!p.available) {
      note += p.runner === "npx" ? " Needs Node.js (nodejs.org) on this computer." : " Needs uv (docs.astral.sh/uv) on this computer.";
    } else if (!p.added) {
      note += " Downloads itself the first time it starts.";
    }
    if (p.added) {
      const label = document.createElement("label");
      label.className = "pl-switch";
      const box2 = document.createElement("input");
      box2.type = "checkbox";
      box2.checked = p.on;
      box2.onchange = () => plSwitch(p.id, box2.checked);
      label.append(box2, p.on ? " On" : " Off");
      side.appendChild(label);
    } else {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "btn-outline small";
      add.textContent = "Add";
      add.disabled = !p.available;
      add.onclick = () => plAdd(p, add);
      side.appendChild(add);
    }
    list.appendChild(plItem(p.name, note, side));
  }
  // Plugins added by hand: switch each on or off without editing the file.
  const others = data.servers.filter((s) => !data.presets.some((p) => p.id === s.name));
  if (others.length) {
    list.appendChild(plHead("Your other plugins"));
    for (const s of others) {
      const label = document.createElement("label");
      label.className = "pl-switch";
      const box2 = document.createElement("input");
      box2.type = "checkbox";
      box2.checked = s.on;
      box2.onchange = () => plSwitch(s.name, box2.checked);
      label.append(box2, s.on ? " On" : " Off");
      list.appendChild(plItem(s.name, "Added in the settings file.", label));
    }
  }
  box.appendChild(list);
}

/** After a change in the settings: list the plugins again (stopping ones switched off) and start
 *  `start`, the one just added or switched on, so a problem shows right away. */
async function plRestart(msg, start) {
  els.mcpMsg.textContent = start ? "Starting the plugin…" : "Saving…";
  try {
    const cfg = await invoke("mcp_get_config");
    els.mcpText.value = cfg.text;
    if (start) delete pluginFailed[start];
    await startPlugins(start ? [start] : undefined);
    if (start && pluginFailed[start]) msg = `${start} couldn't start: ${pluginFailed[start]}`;
    els.mcpMsg.textContent = msg;
  } catch (e) {
    els.mcpMsg.textContent = String(e);
  }
  plRenderQuick();
}
async function plAdd(p, btn) {
  let dir = null;
  if (p.needs_folder) {
    try { dir = await invoke("folder_pick"); } catch { dir = null; }
    if (!dir) return;
  }
  btn.disabled = true;
  btn.textContent = "Adding…";
  try { await invoke("mcp_add_preset", { id: p.id, folder: dir }); } catch (e) { els.mcpMsg.textContent = String(e); btn.disabled = false; btn.textContent = "Add"; return; }
  toolPrefs.plugins[p.id] = true;
  saveToolPrefs();
  await plRestart(`Added ${p.name}. It works in Workspace mode and in chats with New Horizon Mini, Lite, Pro, Ultra or Coder, and asks before each use.`, p.id);
}
async function plSwitch(name, on) {
  try { await invoke("mcp_set_enabled", { server: name, enabled: on }); } catch (e) { els.mcpMsg.textContent = String(e); return; }
  if (on) { toolPrefs.plugins[name] = true; saveToolPrefs(); }
  await plRestart(on ? `${name} is on.` : `${name} is off.`, on ? name : undefined);
}

if (invoke) {
  $("open-plugins").addEventListener("click", () => { plSetup(); plRenderReady(); plRenderQuick(); });
  $("tools-plugins").addEventListener("click", () => { plSetup(); plRenderReady(); plRenderQuick(); });
}
