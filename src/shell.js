// New Horizon 0.8: the workspace layout (roadmap Stage 1 onwards, after the design willy sent).
// The sidebar gets the sections Chat, Projects, Knowledge, Workflows, Models and Extensions. Chat is the
// chat screen as before; every other section is a full page in the main area (not a pop-up), drawn by
// the script that owns it through NHShell.register(id, { title, render(host, arg) }).
// Also here: the badge at the top right that says where answers run (this computer, a cloud model, or a
// routing mode), the greeting by time of day, and the "Your AI tools" row on the start screen.
// Loaded after main.js (it uses its globals: els, $, mode, setMode, newChat, engine, modelName).
(() => {
  "use strict";
  const app = document.querySelector(".app");
  const main = document.querySelector(".main");
  const sidebar = document.querySelector(".sidebar");
  const pages = {};
  let shown = "chat";
  let shownArg = null;

  const ICONS = {
    chat: '<path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
    projects: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="2"/>',
    knowledge: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
    workflows: '<circle cx="6" cy="6" r="2.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="18" cy="12" r="2.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="6" cy="18" r="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.5 6h3a3 3 0 0 1 3 3v.5M8.5 18h3a3 3 0 0 0 3-3v-.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    models: '<rect x="4" y="4" width="16" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 9h6v6H9z" fill="none" stroke="currentColor" stroke-width="2"/>',
    extensions: '<path d="M9 3v4M15 3v4M7 7h10v5a5 5 0 0 1-10 0zM12 17v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  };
  const SECTIONS = [["chat", "Chat"], ["projects", "Projects"], ["knowledge", "Knowledge"], ["workflows", "Workflows"], ["models", "Models"], ["extensions", "Extensions"]];
  const svg = (id) => `<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">${ICONS[id]}</svg>`;

  // ---------------- the sections in the sidebar ----------------
  const nav = document.createElement("nav");
  nav.className = "sections";
  nav.setAttribute("aria-label", "Sections");
  const label = document.createElement("p");
  label.className = "sections-label";
  label.textContent = "Workspace";
  nav.appendChild(label);
  for (const [id, name] of SECTIONS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "section-btn";
    b.dataset.sec = id;
    b.innerHTML = `${svg(id)}<span>${name}</span>`;
    b.onclick = () => go(id);
    nav.appendChild(b);
  }
  sidebar.querySelector(".brand")?.after(nav);
  const recent = document.createElement("p");
  recent.className = "sections-label recent-label";
  recent.textContent = "Recent chats";
  document.getElementById("history")?.before(recent);
  // Projects and Models are sections now; the old pop-up links stay for scripts that click them.
  for (const id of ["open-projects", "open-models"]) document.getElementById(id)?.classList.add("moved-to-section");

  // ---------------- the page area ----------------
  const host = document.createElement("section");
  host.id = "page-host";
  host.className = "page-host";
  host.hidden = true;
  host.setAttribute("aria-live", "polite");
  main.prepend(host);

  function mark() {
    for (const b of nav.querySelectorAll(".section-btn")) {
      const on = b.dataset.sec === shown;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    }
  }

  /** Show a section. `arg`: what to open inside it (a project id, a tab). */
  function go(id, arg) {
    if (id !== "chat" && !pages[id]) return;
    shown = id;
    shownArg = arg ?? null;
    app.classList.toggle("page-open", id !== "chat");
    host.hidden = id === "chat";
    mark();
    if (typeof closeDrawer === "function") closeDrawer();
    focusNext = id !== "chat";
    if (id === "chat") {
      const fns = before; before = [];
      for (const fn of fns) { try { fn(); } catch { /* a page's own save */ } }
      host.innerHTML = "";
      setTimeout(() => els?.prompt?.focus(), 0);
      return;
    }
    redraw();
  }
  let before = [];
  /** Run once before the page is drawn again (a text box's unsaved words). */
  const beforeRedraw = (fn) => { before.push(fn); };
  /** A way to find the same control after a redraw: its label, or its text, with its tag. */
  const keyOf = (n) => n && host.contains(n) && n !== host ? `${n.tagName}|${n.getAttribute("aria-label") || n.getAttribute("placeholder") || (n.tagName === "BUTTON" ? n.textContent.trim() : "")}` : null;
  function redraw() {
    if (shown === "chat") return;
    const p = pages[shown];
    const runs = before;
    before = [];
    for (const fn of runs) { try { fn(); } catch (e) { console.error(e); } }
    const had = keyOf(document.activeElement);
    host.innerHTML = "";
    const head = document.createElement("header");
    head.className = "page-head";
    const menuBtn = document.getElementById("menu-btn")?.cloneNode(true);
    if (menuBtn) { menuBtn.id = ""; menuBtn.onclick = () => app.classList.add("drawer"); head.appendChild(menuBtn); }
    const h = document.createElement("h1");
    h.textContent = typeof p.title === "function" ? p.title(shownArg) : p.title;
    head.appendChild(h);
    const back = document.createElement("button");
    back.type = "button";
    back.className = "btn-outline small page-back";
    back.textContent = "Back to chat";
    back.onclick = () => go("chat");
    head.appendChild(back);
    host.appendChild(head);
    const body = document.createElement("div");
    body.className = "page-body";
    host.appendChild(body);
    try { p.render(body, shownArg); } catch (e) { console.error(e); body.textContent = "This page couldn't be shown: " + (e.message || e); }
    // Keyboard and screen reader users land on the page's title (not when a page redraws itself).
    h.tabIndex = -1;
    if (focusNext) { focusNext = false; h.focus({ preventScroll: true }); }
    else if (had && !had.endsWith("|")) {
      // The page drew itself again under the keyboard (a box ticked, a fact kept): back to the same control.
      const same = [...host.querySelectorAll("button, input, select, textarea")].find((n) => keyOf(n) === had);
      same?.focus({ preventScroll: true });
    }
  }
  let focusNext = false;

  function register(id, page) {
    pages[id] = page;
    if (shown === id) redraw();
  }

  // Opening a chat (or a new one) from anywhere goes back to the Chat section.
  const goChat = () => { if (shown !== "chat") go("chat"); };
  document.getElementById("new-chat")?.addEventListener("click", goChat);
  // Only a click that opens a chat: a row's own menu, rename or delete stays on the page.
  document.getElementById("history")?.addEventListener("click", (e) => {
    if (e.target.closest(".chat-item .open")) goChat();
  });
  // Escape leaves a page only when nothing else was open (a dialog, the drawer, a menu). Seen before
  // main.js's own Escape closes them (capture), so closing one doesn't also leave the page.
  let escCloses = false;
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const open = (sel) => [...document.querySelectorAll(sel)].some((n) => n.getClientRects().length > 0); // shown, not just not hidden
    escCloses = !!document.querySelector(".overlay:not([hidden])") || open('[role="menu"]:not([hidden]), [role="dialog"]:not([hidden])') ||
      !!els?.app?.classList.contains("drawer");
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && shown !== "chat" && !escCloses && !e.defaultPrevented && !e.target?.closest?.("input, textarea, select, [contenteditable]")) go("chat");
  });

  // ---------------- the badge: where answers run ----------------
  const right = document.querySelector(".topbar .top-right");
  const badge = document.createElement("button");
  badge.type = "button";
  badge.className = "where-badge";
  badge.title = "Where answers run. Click to choose the model.";
  badge.innerHTML = '<span class="dot"></span><span class="where-text"></span>';
  badge.onclick = (e) => { e.stopPropagation(); document.getElementById("model-button")?.click(); };
  right?.prepend(badge);
  const gear = document.createElement("button");
  gear.type = "button";
  gear.className = "icon-btn gear-btn";
  gear.title = "Settings";
  gear.setAttribute("aria-label", "Settings");
  gear.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  gear.onclick = () => document.getElementById("open-settings")?.click();
  right?.appendChild(gear);

  function updateBadge() {
    const e = typeof engine === "object" && engine ? engine : {};
    const R = window.NHRoute;
    const text = badge.querySelector(".where-text");
    let kind = "local", words;
    if (R && R.state.mode !== "manual" && R.cloudModels().length) {
      kind = "auto";
      words = `${R.MODES[R.state.mode].label}`;
    } else if (e.cloud) {
      kind = e.cloud.local ? "local" : "cloud";
      words = e.cloud.local ? `${e.name} · ${e.cloud.providerName}` : `Cloud · ${e.name}`;
    } else {
      const st = document.getElementById("status");
      const ready = st?.classList.contains("ready");
      kind = ready ? "local" : st?.classList.contains("error") ? "error" : "starting";
      words = ready ? "Local AI ready" : st?.classList.contains("error") ? "Local AI stopped" : "Local AI starting";
    }
    if (R?.overview?.local_only) words += " · Local only";
    else if (typeof current === "object" && shown === "chat" && (current?.private || R?.localOnly?.(current?.project, current))) { kind = "local"; words = `${typeof modelName === "function" ? modelName(e.local || e) : (e.local || e).name || "This computer"} · this chat stays here`; }
    badge.dataset.kind = kind;
    if (text.textContent !== words) text.textContent = words;
  }
  const st = document.getElementById("status");
  if (st) new MutationObserver(updateBadge).observe(st, { attributes: true, attributeFilter: ["class"] });
  window.NHRoute?.onChange(updateBadge);
  setInterval(updateBadge, 3000);
  updateBadge();

  // ---------------- what the next question may cost (a priced cloud model) ----------------
  // Beside the model's name under the message box: the chat so far and the words typed, sent again with the
  // question, plus a typical answer. A guess to plan by, not a bill.
  const mb = document.getElementById("model-button");
  const hint = document.createElement("span");
  hint.className = "price-hint";
  hint.hidden = true;
  mb?.querySelector("#model-name")?.after(hint);
  function updatePrice() {
    const e = typeof engine === "object" && engine ? engine : {};
    const cur = typeof current === "object" ? current : null;
    // A chat that keeps its own model (its menu) is priced with that one.
    const own = cur?.model && cur.model !== "local" ? window.NHRoute?.byKey(cur.model) : null;
    const c = own || e.cloud;
    const proj = cur?.project && typeof projects !== "undefined" ? projects.find((x) => x.id === cur.project) : null;
    // Not for a question that will run here anyway: a private chat, a Local only project, a chat or project that uses the model here.
    if (!c || c.price_in == null || c.price_out == null || window.NHRoute?.localOnly(cur?.project, cur) || cur?.model === "local" || (!own && proj?.model === "local")) { hint.hidden = true; return; }
    const chat = (typeof current === "object" && current?.items) || [];
    const chars = 2500 + chat.reduce((t, it) => t + (typeof it.content === "string" ? it.content.length : 0), 0) + (document.getElementById("prompt")?.value.length || 0);
    const dollars = ((chars / 3.5) * c.price_in + 800 * c.price_out) / 1e6;
    hint.textContent = dollars < 0.001 ? "· under $0.001" : `· about $${dollars < 0.1 ? dollars.toFixed(3) : dollars.toFixed(2)}`;
    hint.title = "About what the next question costs with this model: the chat so far is sent again with it, plus a typical answer.";
    hint.hidden = false;
  }
  let priceT = null;
  document.getElementById("prompt")?.addEventListener("input", () => { clearTimeout(priceT); priceT = setTimeout(updatePrice, 400); });
  document.addEventListener("nh:rendered", updatePrice);
  window.NHRoute?.onChange(() => setTimeout(updatePrice, 0));

  // ---------------- the start screen: greeting and "Your AI tools" ----------------
  function greeting() {
    const h = new Date().getHours();
    const part = h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    return `${part}. What would you like to work on?`;
  }
  const title = document.getElementById("empty-title");
  if (title) {
    // updateMode (main.js) writes its own words; for chats the greeting replaces them.
    new MutationObserver(() => {
      if (typeof mode !== "undefined" && mode !== "work" && title.textContent === "What are you working on?") title.textContent = greeting();
    }).observe(title, { childList: true, characterData: true, subtree: true });
    if (title.textContent === "What are you working on?") title.textContent = greeting();
  }
  const ideas = document.getElementById("ideas");
  if (ideas) {
    const row = document.createElement("div");
    row.className = "ai-tools";
    row.setAttribute("aria-label", "Your AI tools");
    const tools = [
      ["Research", "Search the web and get a sourced answer", "knowledge", () => { if (typeof nhArm === "function") nhArm({ id: "web", label: "Search the web", placeholder: "Ask a question to search the web for…" }); }],
      ["Coding", "Read, change and test code in a folder", "models", () => { if (typeof setMode === "function") setMode("work"); }],
      ["Workflows", "Run saved steps: research, documents, code", "workflows", () => go("workflows")],
      ["Ask my knowledge", "Answers from your chats, files and memory, with sources", "knowledge", () => { if (window.NHKChat) NHKChat.arm(); else go("knowledge"); }],
    ];
    // 0.8: studying. Math tools work without a model; Quiz me makes questions from what you give it.
    if (window.NHMathTools) tools.push(["Math tools", "Graphs, equations, polynomials, worked out offline", "chat", () => window.NHMathTools.open()]);
    if (typeof studyArm === "function") tools.push(["Quiz me", "Questions from your notes, a file or a topic", "chat", () => studyArm("quiz")]);
    const lab = document.createElement("p");
    lab.className = "ai-tools-label";
    lab.textContent = "Your AI tools";
    for (const [name, sub, icon, run] of tools) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ai-tool";
      b.innerHTML = `${svg(icon === "models" ? "chat" : icon)}<b></b><span></span>`;
      if (name === "Coding") b.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><b></b><span></span>`;
      if (name === "Math tools") b.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16M4 20V4M7 16c2-6 4-9 6-9s3 3 4 3 2-1 3-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><b></b><span></span>`;
      if (name === "Quiz me") b.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.6M12 17h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><b></b><span></span>`;
      if (name === "Research") b.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><b></b><span></span>`;
      b.querySelector("b").textContent = name;
      b.querySelector("span").textContent = sub;
      b.onclick = run;
      row.appendChild(b);
    }
    ideas.before(lab, row);
    // "Pick up where you left off": a workflow waiting for your OK, the project you worked on last, your
    // last chat. Only on the empty start screen, and only what there is.
    const resume = document.createElement("div");
    resume.className = "resume";
    resume.setAttribute("aria-label", "Pick up where you left off");
    lab.before(resume);
    const drawResume = () => {
      const empty = document.getElementById("empty");
      if (!empty || empty.hidden) return;
      const items = [];
      const waiting = (window.NHWorkflows?.runs || []).find((r) => r.state === "running" && r.steps.some((x) => x.state === "waiting"));
      if (waiting) items.push(["Waiting for your OK", waiting.name, () => go("workflows", { kind: "run", id: waiting.id })]);
      const due = window.NHProjects?.dueSoon?.(2)?.[0];
      if (due) items.push([`${due.words.text} · ${due.project.name}`, due.task.text, () => go("projects", due.project.id)]);
      const cards = window.NHReview?.dueCount?.() || 0; // 0.8 (review.js)
      if (cards) items.push(["Flashcards to review", `${cards} card${cards === 1 ? "" : "s"} due`, () => window.NHReview.open()]);
      const proj = (typeof projects !== "undefined" ? projects : []).filter((p) => p.activity?.length && !p.archived).sort((a, b) => b.activity[0].ts - a.activity[0].ts)[0];
      if (proj) items.push(["Your project", proj.name, () => go("projects", proj.id)]);
      const used = (typeof chats !== "undefined" ? chats : []).filter((c) => c !== (typeof current !== "undefined" ? current : null) && c.items?.length && c.mode !== "work");
      const when = (c) => (typeof chatTime === "function" ? chatTime(c) : 0);
      const last = used.reduce((a, c) => (!a || when(c) > when(a) ? c : a), null); // the chat used most recently
      if (last && typeof openChat === "function") items.push(["Your last chat", last.title || "Chat", () => openChat(last.id)]);
      resume.textContent = "";
      if (!items.length) { resume.hidden = true; return; }
      resume.hidden = false;
      const l = document.createElement("p");
      l.className = "ai-tools-label";
      l.textContent = "Pick up where you left off";
      resume.appendChild(l);
      const r = document.createElement("div");
      r.className = "resume-row";
      for (const [kind, name, open] of items.slice(0, 3)) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "resume-item";
        b.innerHTML = "<span></span><b></b>";
        b.querySelector("span").textContent = kind;
        b.querySelector("b").textContent = name;
        b.onclick = open;
        r.appendChild(b);
      }
      resume.appendChild(r);
    };
    document.addEventListener("nh:rendered", drawResume);
    setTimeout(drawResume, 0);
  }

  // ---------------- Extensions: plugins and the ways to use New Horizon elsewhere ----------------
  register("extensions", {
    title: "Extensions",
    render(body) {
      const intro = document.createElement("p");
      intro.className = "page-sub";
      intro.textContent = "Plugins give the models tools, and these switches let you use New Horizon outside this window. Everything here runs on this computer.";
      body.appendChild(intro);
      const grid = document.createElement("div");
      grid.className = "card-grid";
      const cards = [
        ["Plugins", "Weather, calculator, files, GitHub, databases and hundreds more from the plugin registry. Pro and bigger models, and cloud models, use them.", "open-plugins", "Open plugins"],
        ["Use in browser", "Chat with New Horizon in your web browser on this computer, and the Chrome side panel.", "open-browser", "Open"],
        ["Share online", "Let anyone on the internet chat with the model on this computer. Cloud models are never shared.", "open-share", "Open"],
        ["API keys", "Let other programs on this computer use the model here, with an OpenAI-style API. Cloud models are never served.", "open-api", "Open"],
      ];
      for (const [name, sub, id, btn] of cards) {
        const src = document.getElementById(id);
        if (src && src.hidden && id !== "open-plugins") continue; // not offered here (the browser version)
        const c = document.createElement("div");
        c.className = "x-card";
        c.innerHTML = "<h3></h3><p></p>";
        c.querySelector("h3").textContent = name;
        c.querySelector("p").textContent = sub;
        const dot = src?.querySelector(".share-dot");
        if (dot && !dot.hidden) { const on = document.createElement("span"); on.className = "on-tag"; on.textContent = "On"; c.querySelector("h3").append(" ", on); }
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn-primary small";
        b.textContent = btn;
        b.onclick = () => { if (id === "open-plugins" && window.nhOpenPlugins) window.nhOpenPlugins(); else src?.click(); };
        c.appendChild(b);
        grid.appendChild(c);
      }
      body.appendChild(grid);
      window.NHActivity?.render(body); // 0.8: the plugins running now and what they did lately (activity.js)
    },
  });

  /** A small menu under `anchor`: [{name, sub, run}]. ↑ ↓ move, Esc closes, a click outside closes it. */
  function popMenu(anchor, items, label) {
    const old = document.querySelector(".pop-menu");
    if (old) (old._nhClose || (() => old.remove()))();
    const m = document.createElement("div");
    m.className = "menu pop-menu";
    m.setAttribute("role", "menu");
    if (label) m.setAttribute("aria-label", label);
    for (const it of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "menu-item";
      b.setAttribute("role", "menuitem");
      b.innerHTML = '<span class="mi-text"><p class="mi-name"></p><p class="mi-sub"></p></span>';
      b.querySelector(".mi-name").textContent = it.name;
      b.querySelector(".mi-sub").textContent = it.sub || "";
      b.onclick = (ev) => { ev.stopPropagation(); close(); it.run(); };
      m.appendChild(b);
    }
    // One way to close it, whatever closes it (a pick, Esc, a click outside, another menu).
    const away = (ev) => { if (!m.contains(ev.target)) close(); };
    function close() { m.remove(); document.removeEventListener("click", away, true); }
    m._nhClose = close;
    anchor.after(m);
    m.querySelector("button")?.focus();
    setTimeout(() => { if (m.isConnected) document.addEventListener("click", away, true); }, 0);
    m.addEventListener("keydown", (ev) => {
      const bs = [...m.querySelectorAll("button")];
      const i = bs.indexOf(document.activeElement);
      // Handled here alone (a11y.js moves focus in every menu too, which would move it twice).
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); anchor.focus(); }
      else if (ev.key === "ArrowDown") { ev.preventDefault(); ev.stopPropagation(); bs[(i + 1) % bs.length]?.focus(); }
      else if (ev.key === "ArrowUp") { ev.preventDefault(); ev.stopPropagation(); bs[(i - 1 + bs.length) % bs.length]?.focus(); }
    });
    return m;
  }

  window.NHShell = { go, register, redraw, popMenu, beforeRedraw, get shown() { return shown; }, el: (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; } };
  mark();
})();
