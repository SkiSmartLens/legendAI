// 0.8: what plugins did, for Extensions. Every plugin tool call in a chat or workspace (main.js runToolCall)
// is logged here: when, which plugin and tool, in which chat, and how it ended (allowed, denied, failed, or
// not asked because the tool only looks things up). What was sent or returned is never kept, only that.
// Kept in localStorage ("nh-plugin-activity", newest first, up to 200).
(() => {
  "use strict";
  const KEY = "nh-plugin-activity";
  const MAX = 200;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  let list = [];
  try { list = JSON.parse(localStorage.getItem(KEY) || "[]"); if (!Array.isArray(list)) list = []; } catch { list = []; }
  const store = () => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* full: kept for this session */ } };

  /** One call: {server, tool, outcome: "allowed"|"session"|"denied"|"failed"|"lookup", chat}. */
  function log(e) {
    if (!e?.server || !e.tool) return;
    list.unshift({ server: String(e.server), tool: String(e.tool), outcome: e.outcome || "allowed", chat: e.chat || undefined, ts: Date.now() });
    if (list.length > MAX) list.length = MAX;
    store();
  }
  function clear() { list = []; store(); }

  const WORDS = { allowed: "Allowed by you", session: "Allowed for this session", denied: "Denied by you", failed: "Didn't work", lookup: "Looks things up only, so not asked" };
  const name = (server) => window.nhPluginNames?.[server] || server;

  function when(ts) {
    const d = new Date(ts);
    const today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ", " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  /** The Extensions page's own part: the plugins running now, then what they did lately. */
  function render(body) {
    const tools = typeof pluginTools !== "undefined" && Array.isArray(pluginTools) ? pluginTools : [];
    const byServer = new Map();
    for (const t of tools) { if (!byServer.has(t.server)) byServer.set(t.server, []); byServer.get(t.server).push(t.tool); }
    body.appendChild(el("h2", "section-title", "Plugins running now"));
    const run = el("div", "row-list");
    if (!byServer.size) run.appendChild(el("p", "empty-note", "No plugin is running. Plugins start when a model that uses tools is picked, or from Open plugins."));
    for (const [server, ts] of byServer) {
      const r = el("div", "row-item x-card");
      const g = el("div", "grow");
      const safe = ts.every((t) => window.nhPluginSafe?.(server, t));
      const used = typeof toolPrefs === "object" ? !!toolPrefs?.plugins?.[server] : true; // main.js toolDefs(): only switched-on plugins go to chats
      const calls = list.filter((x) => x.server === server && ["allowed", "session", "lookup"].includes(x.outcome)).length;
      g.append(el("div", "ri-title", name(server)), el("div", "ri-sub", `${ts.length} tool${ts.length === 1 ? "" : "s"} · ${safe ? "looks things up only" : "asks you before each use"}${used ? "" : " · off in chats"}${calls ? ` · used ${calls} time${calls === 1 ? "" : "s"} lately` : ""}`));
      g.title = ts.map((t) => t.replace(/_/g, " ")).join(", ");
      r.appendChild(g);
      run.appendChild(r);
    }
    body.appendChild(run);

    const head = el("div", "btn-row");
    head.style.justifyContent = "space-between";
    head.appendChild(el("h2", "section-title", "What plugins did lately"));
    if (list.length) {
      const c = el("button", "btn-outline small", "Clear"); c.type = "button";
      c.onclick = () => { if (confirm("Clear the list of what plugins did? Your chats keep their own record.")) { clear(); window.NHShell?.redraw(); } };
      head.appendChild(c);
    }
    body.appendChild(head);
    body.appendChild(el("p", "page-sub", "Only which plugin ran and how it ended is kept here, never what it was sent or what it found."));
    const recent = el("div", "row-list");
    if (!list.length) recent.appendChild(el("p", "empty-note", "No plugin has been used yet."));
    for (const x of list.slice(0, 25)) {
      const c = typeof chats === "object" && x.chat ? chats.find((y) => y.id === x.chat) : null;
      const r = el(c ? "button" : "div", "row-item x-card" + (c ? " clickable" : ""));
      if (c) { r.type = "button"; r.onclick = () => { NHShell.go("chat"); openChat(c.id); }; }
      const g = el("div", "grow");
      g.append(el("div", "ri-title", `${name(x.server)}: ${x.tool.replace(/_/g, " ")}`), el("div", "ri-sub", `${when(x.ts)}${c ? ` · ${c.title}` : ""}`));
      const pill = el("span", "pill" + (x.outcome === "denied" || x.outcome === "failed" ? " warn" : ""), WORDS[x.outcome] || x.outcome);
      r.append(g, pill);
      recent.appendChild(r);
    }
    body.appendChild(recent);
  }

  window.NHActivity = { log, clear, render, get list() { return list; } };
})();
