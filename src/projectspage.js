// New Horizon 0.8: projects as pages, project memory and working memory (roadmap Stage 3).
//
// A project page holds everything about one project: its chats, instructions, reference files, memory,
// tasks, activity and privacy (Local only, and which cloud providers may see its files and memory).
// - Project memory: decisions, bugs, tasks and facts worth keeping. The model proposes them from the
//   project's chats ("Suggest from chats"); nothing is kept until the person approves it. Approved memory
//   goes with every chat in the project (the part that fits, most relevant first: projectMemoryNote).
// - Working memory: when a chat gets longer than the model can read, its earliest part is summarized
//   once (NHWorking.prepare, before an answer) instead of silently dropped; the summary is shown at the
//   top of the chat and goes with every later question.
// Project fields added in 0.8 (all optional): memory [{id, text, kind, status: "proposed"|"approved", ts,
// chat}], tasks [{id, text, done, ts}], activity [{ts, text}], localOnly, cloudOk [provider ids].
// Loaded after main.js and shell.js.
(() => {
  "use strict";
  if (!window.NHShell) return;
  const el = NHShell.el;
  const KINDS = { decision: "Decision", bug: "Bug", task: "Task", fact: "Fact", preference: "Preference" };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const byId = (id) => projects.find((p) => p.id === id);
  const ago = (ts) => {
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 90) return "just now";
    if (s < 5400) return `${Math.round(s / 60)} minutes ago`;
    if (s < 129600) return `${Math.round(s / 3600)} hours ago`;
    return new Date(ts).toLocaleDateString();
  };

  /** Something happened in a project: kept on its page (newest 100). */
  function log(p, text) {
    if (!p) return;
    p.activity = [{ ts: Date.now(), text }, ...(p.activity || [])].slice(0, 100);
  }
  const persist = () => { if (typeof saveProjects === "function") saveProjects(); };

  // ---------------- what goes with each chat ----------------
  const words = (t) => new Set(String(t || "").toLowerCase().match(/[a-z0-9\u00c0-\uffff]{3,}/g) || []);
  /** Approved memory of the chat's project that fits `budget` characters, the most relevant first. */
  function projectMemoryNote(budget = 1400) {
    const p = typeof projectOf === "function" ? projectOf(current) : null;
    const items = (p?.memory || []).filter((m) => m.status === "approved");
    if (!items.length) return "";
    const lastQ = [...(current?.items || [])].reverse().find((it) => it.role === "user")?.content || "";
    const q = words(lastQ);
    const scored = items.map((m, i) => {
      let s = 0;
      for (const w of words(m.text)) if (q.has(w)) s++;
      return { m, s: s * 10 + (m.kind === "decision" ? 3 : m.kind === "preference" ? 2 : 0) + i / 1000 };
    }).sort((a, b) => b.s - a.s);
    const out = [];
    let used = 0;
    for (const { m } of scored) {
      const line = `- ${KINDS[m.kind] || "Note"}: ${m.text}`;
      if (used + line.length > budget) continue;
      out.push(line);
      used += line.length;
    }
    return out.length ? `What I keep in mind for the project "${p.name}":\n${out.join("\n")}` : "";
  }
  window.nhProjectMemoryNote = projectMemoryNote;

  // ---------------- asking the model a small job ----------------
  /** One whole answer from the model that answers now (cloud or this computer). */
  async function askOnce(system, user, maxTokens = 700, purpose = "summary", signal, extra = {}) {
    const body = { messages: [{ role: "system", content: system }, { role: "user", content: user }], max_tokens: maxTokens, temperature: 0.3, stream: false };
    // Made for the model on this computer only when it goes there (a route given wins over the picked model;
    // a request sent here while a cloud model is picked is fitted in ask.js).
    const here = extra.route ? extra.route === "local" && !engine.cloud : !engine.cloud;
    if (here && engine.tools) body.chat_template_kwargs = { enable_thinking: false };
    if (here && nhTraits().stop.length) body.stop = [...nhTraits().stop];
    const res = await NHAsk.post(body, signal, { purpose, quiet: true, ...extra });
    if (!res.ok) throw await engineError(res);
    const j = await res.json();
    let text = j.choices?.[0]?.message?.content || "";
    return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  }

  /** The words of a chat as a plain transcript, up to `max` characters (newest kept). */
  function transcript(c, max, from = 0) {
    const lines = [];
    for (const it of c.items.slice(from)) {
      if (it.kind === "tool" || it.failed) continue;
      if (typeof it.content !== "string" || !it.content.trim()) continue;
      lines.push(`${it.role === "user" ? "Person" : "Assistant"}: ${it.content.trim()}`);
    }
    let t = lines.join("\n\n");
    if (t.length > max) t = "…" + t.slice(t.length - max);
    return t;
  }

  /** The model reads the project's newest chats and proposes memory, kept as "proposed". */
  async function suggestMemory(p, onNote) {
    // Chats kept on this computer are read only by a model here.
    // Read by the model here: Local only projects, projects set to the model on this computer, and when no cloud
    // model answers anyway.
    const here = !engine.cloud || !!p.localOnly || p.model === "local" || !!window.NHRoute?.localOnly?.(p.id, null);
    const room = Math.floor(((here ? (engine.local || engine).context : engine.context) || 4096) * 0.5 * 3.2);
    const cs = chats.filter((c) => c.project === p.id && c.items.length && (here || (!c.private && c.model !== "local"))).slice(0, 4);
    if (!cs.length) throw new Error(here ? "This project has no chats yet." : "This project has no chats a cloud model may read (the others are kept on this computer). Pick a model on this computer to suggest from them.");
    const text = cs.map((c) => `### Chat: ${c.title}\n${transcript(c, Math.floor(room / cs.length))}`).join("\n\n");
    const known = (p.memory || []).map((m) => `- ${m.text}`).join("\n").slice(0, 1200);
    onNote?.(`Reading ${cs.length} chat${cs.length > 1 ? "s" : ""} with ${modelName()}…`);
    const out = await askOnce(
      "You keep the memory of a project. From the chats, list what is worth remembering for later chats: decisions made, bugs found (and fixes), open tasks, important facts and the person's preferences for this project. " +
      "One item per line, as `kind: text`, where kind is decision, bug, task, fact or preference. Each text is one short, self-contained sentence. At most 8 items. Leave out anything already known. If nothing is worth keeping, write NONE.",
      `Project: ${p.name}\n${p.instructions ? `Instructions: ${p.instructions}\n` : ""}${known ? `Already known:\n${known}\n` : ""}\n${text}`,
      600,
      "summary",
      undefined,
      // This project is the one checked (Local only, its yes for the provider), not the open chat's.
      { chat: null, project: p.id, route: here ? "local" : undefined },
    );
    const items = [];
    for (const line of out.split("\n")) {
      const m = line.replace(/^[\s\-*•\d.)]+/, "").match(/^(decision|bug|task|fact|preference)\s*[:\-–]\s*(.{6,300})$/i);
      if (!m) continue;
      const t = m[2].trim();
      if ((p.memory || []).some((x) => x.text.toLowerCase() === t.toLowerCase())) continue;
      items.push({ id: uid(), kind: m[1].toLowerCase(), text: t, status: "proposed", ts: Date.now() });
    }
    p.memory = [...(p.memory || []), ...items];
    if (items.length) log(p, `${items.length} memory item${items.length > 1 ? "s" : ""} proposed from chats`);
    persist();
    return items.length;
  }

  // ---------------- working memory: summarize instead of dropping ----------------
  const tokensOf = (t) => Math.ceil(String(t || "").length / 3.2) + 6;
  /**
   * Before an answer: when the chat no longer fits what the model can read, summarize its earliest part
   * (everything but the last 4 messages that isn't summarized yet), once. The summary replaces those
   * messages in what the model is sent (chatMessages skips them).
   */
  async function prepare(c, signal) {
    if (!c || c.mode === "work") return;
    const ctx = engine.context || (engine.tools ? 8192 : 4096);
    const room = ctx - Math.min(typeof maxTokens === "function" ? maxTokens() : 1500, Math.floor(ctx / 3));
    const from = c.summary?.count || 0;
    const items = c.items;
    let total = tokensOf(c.summary?.text);
    for (let i = from; i < items.length; i++) total += tokensOf(typeof items[i].content === "string" ? items[i].content : "") + (items[i].images?.length || 0) * 1100;
    if (total < room * 0.85 || items.length - from < 8) return;
    // Summarize up to the 4th-last message, in a piece the model can read.
    const upTo = items.length - 4;
    const readable = Math.floor(ctx * 0.55 * 3.2);
    try {
      setToast?.("This chat is longer than the model can read at once, so New Horizon is summarizing its start…", 6000);
      // In order from the oldest message not yet summarized, as many as fit at a time, so nothing in between
      // is skipped (a few rounds for a very long chat).
      let at = c.summary?.count || 0;
      for (let round = 0; at < upTo && round < 6; round++) {
        let k = at, size = 0;
        while (k < upTo) {
          const len = (typeof items[k].content === "string" ? items[k].content.length : 0) + 30;
          if (size + len > readable && k > at) break;
          size += len;
          k++;
        }
        const text = transcript({ items: items.slice(0, k) }, readable, at);
        if (!text) { at = k; continue; }
        const sum = await askOnce(
          "Summarize the earlier part of a conversation so it can continue without it. Keep every fact, decision, number, name, file and open question that may matter later; drop small talk. Write short paragraphs or bullet points, at most 250 words.",
          `${c.summary?.text ? `Summary so far:\n${c.summary.text}\n\nWhat came after:\n` : ""}${text}`,
          500,
          "summary",
          signal,
          // The chat being summarized decides (another may be open by now): kept here when it must be.
          { chat: c, project: c.project || null, ...(window.NHRoute?.localOnly(c.project, c) || projects.find((x) => x.id === c.project)?.model === "local" ? { route: "local" } : {}) },
        );
        if (signal?.aborted || !sum) break;
        c.summary = { count: k, text: sum, ts: Date.now() };
        c.dropped = 0; // the summary takes the place of messages left out (saved with it, round by round)
        c.toldDropped = true;
        if (typeof saveChats === "function") saveChats();
        at = k;
      }
      if (c.summary) afterRender();
    } catch (e) {
      if (signal?.aborted) return;
      console.error("Couldn't summarize the chat:", e); // the old way (leaving out the start) still works
    }
  }
  /**
   * A project's "Bring in earlier chats" (p.recall): before each answer, the passages of the project's other
   * chats that best match the question go with it (chat._recall, never saved), for the model answering now.
   */
  async function recall(c, signal) {
    if (!c) return;
    c._recall = null;
    const p = c.project ? byId(c.project) : null;
    if (!p?.recall || !window.NHKnowledge?.gather) return;
    const q = [...c.items].reverse().find((it) => it.role === "user" && typeof it.content === "string")?.content;
    if (!q) return;
    const loc = engine.local || engine;
    const route = engine.cloud && !window.NHRoute?.localOnly(c.project, c) ? { provider: engine.cloud.provider, model: engine.cloud.model, providerName: engine.cloud.providerName } : "local";
    const ctx = (route === "local" ? loc.context : engine.context) || 4096;
    const room = Math.max(1200, Math.min(8000, Math.floor(ctx * 3.2 * 0.2)));
    let parts = [];
    try { parts = await NHKnowledge.gather(q.slice(0, 2000), room * 1.4, p.id, route, c.id); } catch { return; }
    if (signal?.aborted) return;
    // Only other chats: the project's files and memory already go with every chat.
    const got = parts.filter((x) => x.ref?.chat);
    if (!got.length) return;
    let text = "", n = 0;
    for (const x of got) {
      const piece = `${x.name}:\n${x.text.trim()}\n\n`;
      if (text.length + piece.length > room) break;
      text += piece;
      n++;
    }
    if (n) c._recall = { text: text.trim(), forCount: c.items.length, n };
  }
  window.NHWorking = { prepare, recall };

  /** The summary at the top of a chat that has one. */
  function afterRender() {
    const box = els.messages;
    let note = box.querySelector(":scope > .summary-note");
    if (!current?.summary?.text) { note?.remove(); return; }
    if (!note) {
      note = el("details", "summary-note");
      note.append(el("summary"), el("div", "sn-text"));
      box.insertBefore(note, box.querySelector(":scope > .msg, :scope > .tool"));
    }
    note.querySelector("summary").textContent = `The first ${current.summary.count} messages are summarized for the model (it can't read this whole chat at once)`;
    note.querySelector(".sn-text").textContent = current.summary.text;
    if (!note.querySelector(".btn-row")) {
      const bar = el("div", "btn-row");
      bar.style.marginTop = "8px";
      const ed = el("button", "btn-outline small", "Edit the summary"); ed.type = "button";
      ed.onclick = () => {
        const t = prompt("What the model knows about the start of this chat:", current.summary.text);
        if (t == null) return;
        if (t.trim()) current.summary.text = t.trim(); else delete current.summary;
        saveChats();
        afterRender();
      };
      const fo = el("button", "btn-outline small", "Forget the summary"); fo.type = "button";
      fo.title = "The model then sees as much of the chat as fits, from the newest message back";
      fo.onclick = () => { delete current.summary; saveChats(); afterRender(); };
      bar.append(ed, fo);
      note.appendChild(bar);
    }
  }
  window.nhAfterRender = afterRender;

  // ---------------- the Projects section ----------------
  let shownId = null; // the project whose page is open (files dropped there are added to it)

  /** Tasks with due dates as an iCalendar file: all-day events, each with a reminder at 6 PM the evening before. */
  function ics(p, tasks) {
    // RFC 5545: escape \ ; , and line breaks; fold lines over 75 octets.
    const esc = (t) => String(t).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
    const fold = (line) => {
      const out = [];
      let cur = "", bytes = 0;
      for (const ch of line) {
        const b = new TextEncoder().encode(ch).length;
        if (bytes + b > 74) { out.push(cur); cur = " "; bytes = 1; }
        cur += ch; bytes += b;
      }
      out.push(cur);
      return out.join("\r\n");
    };
    const day = (d) => d.replace(/-/g, "");
    const next = (d) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10).replace(/-/g, ""); };
    const now = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//New Horizon//Project tasks//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${esc(p.name)}`];
    for (const t of tasks) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(t.due)) continue;
      lines.push("BEGIN:VEVENT", `UID:${t.id || Math.random().toString(36).slice(2)}-${p.id}@newhorizon.local`, `DTSTAMP:${now}`,
        `DTSTART;VALUE=DATE:${day(t.due)}`, `DTEND;VALUE=DATE:${next(t.due)}`, `SUMMARY:${esc(t.text)}`, `DESCRIPTION:${esc(`Due: ${p.name} (New Horizon project)`)}`,
        "TRANSP:TRANSPARENT", "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(t.text)}`, "TRIGGER:-PT6H", "END:VALARM", "END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    return lines.map(fold).join("\r\n") + "\r\n";
  }

  /** One public page's text for a project (websearch.rs web_page; web search must be on). */
  async function readPage(url, room) {
    const inv = window.__TAURI__?.core?.invoke;
    const st = await inv("web_search_get").catch(() => null);
    if (!st?.enabled) throw new Error("Turn on web search in Settings first: reading a page goes online.");
    if (room < 300) throw new Error("This project's reference files are full. Remove one first.");
    const t = String(await inv("web_page", { url, chars: Math.min(20000, room) }) || "").trim();
    if (t.length < 40) throw new Error("That page has no text New Horizon can read (it may need a sign-in).");
    return t.slice(0, room);
  }
  /** Files dropped on a project's page become its files (main.js's drop handler asks here first). */
  async function dropFiles(list) {
    const p = shownId && window.NHShell?.shown === "projects" ? byId(shownId) : null;
    if (!p || typeof readTextFiles !== "function") return false;
    const used = (p.files || []).reduce((t, f) => t + (f.text || "").length, 0);
    const { files, note } = await readTextFiles([...list].slice(0, 10), MAX_PROJECT_CHARS - used);
    p.files = [...(p.files || []), ...files];
    for (const f of files) log(p, `File added: ${f.name}`);
    persist();
    if (typeof setToast === "function") setToast(note || (files.length ? `Added ${files.length} file${files.length > 1 ? "s" : ""} to ${p.name}.` : "Those files couldn't be read."), 6000);
    NHShell.redraw();
    return true;
  }

  NHShell.register("projects", {
    title: (id) => (id && byId(id) ? byId(id).name : "Projects"),
    render(body, id) {
      const p = id && byId(id);
      shownId = p ? p.id : null;
      if (p) return projectPage(body, p);
      listPage(body);
    },
  });

  function listPage(body) {
    body.appendChild(el("p", "page-sub", "A project keeps the chats, files, instructions and memory of one piece of work together, so every chat in it starts knowing what matters."));
    const bar = el("div", "btn-row");
    const add = el("button", "btn-primary small", "New project");
    add.type = "button";
    bar.appendChild(add);
    body.appendChild(bar);
    const form = el("form", "x-card");
    form.hidden = true;
    form.style.margin = "14px 0";
    const name = el("input"); name.placeholder = "Name, e.g. Science fair, Novel, Job search"; name.maxLength = 80;
    const ins = el("textarea"); ins.placeholder = "Instructions for every chat in it (optional): who it's for, tone, what to keep in mind";
    const nl = el("label", "field"); nl.append("Name", name);
    const il = el("label", "field"); il.append("Instructions", ins);
    const fb = el("div", "btn-row");
    const ok = el("button", "btn-primary small", "Create"); ok.type = "submit";
    const no = el("button", "btn-outline small", "Cancel"); no.type = "button";
    no.onclick = () => { form.hidden = true; };
    fb.append(ok, no);
    // Starting points: each fills in the instructions (and a name, if none yet), to change as you like.
    const TEMPLATES = [
      ["Study", "A class or exam", "Study notes", "I'm studying this subject. Explain step by step in plain words, check my work and point out mistakes kindly, and quiz me when I ask. Keep answers short unless I ask for more."],
      ["Writing", "An essay, story or post", "Writing", "Help me write and edit. Keep my voice, suggest changes rather than rewriting everything, and say why. Point out unclear sentences, repetition and weak openings."],
      ["Research", "Find out and compare", "Research", "Help me research this topic. Separate facts from opinions, say how sure you are, and when you use the web, name your sources. End with what's still unknown."],
      ["Coding", "A program or app", "Coding", "Help me build and fix this code. Read the files I add before answering, keep changes small and explain them, and say how to test each change."],
    ];
    const tl = el("div", "tpl-row");
    tl.setAttribute("aria-label", "Start from");
    for (const [label, sub, defName, text] of TEMPLATES) {
      const b = el("button", "tpl");
      b.type = "button";
      b.append(el("b", null, label), el("span", null, sub));
      b.onclick = () => {
        // Typed instructions aren't replaced without asking; a name from another starting point is.
        if (ins.value.trim() && !TEMPLATES.some((t) => t[3] === ins.value) && !confirm("Replace the instructions you wrote?")) return;
        ins.value = text;
        if (!name.value.trim() || TEMPLATES.some((t) => t[2] === name.value)) name.value = defName;
        name.focus();
        name.select();
      };
      tl.appendChild(b);
    }
    form.append(el("p", "hint-text", "Start from one of these, or write your own:"), tl, nl, il, fb);
    form.onsubmit = (e) => {
      e.preventDefault();
      const n = name.value.trim();
      if (!n) return;
      const p = { id: "p" + Date.now().toString(36), name: n, instructions: ins.value.trim(), files: [], memory: [], tasks: [], activity: [] };
      log(p, "Project created");
      projects.unshift(p);
      persist();
      if (typeof renderList === "function") renderList();
      NHShell.go("projects", p.id);
    };
    add.onclick = () => { form.hidden = false; name.focus(); };
    // 0.8: Learn something new (learnPlan)
    const learn = el("button", "btn-outline small", "Learn something new"); learn.type = "button";
    const lf = el("form", "x-card learn-form");
    lf.hidden = true;
    lf.style.margin = "14px 0";
    const lt = el("input"); lt.placeholder = "What do you want to learn? e.g. Spanish past tense, logarithms, how to code in Python"; lt.maxLength = 120;
    const ld = el("select"); for (const d of [5, 7, 10, 14]) { const o = el("option", null, `${d} days`); o.value = String(d); if (d === 7) o.selected = true; ld.appendChild(o); }
    const ll = el("select"); for (const v of ["a beginner", "someone who knows the basics", "advanced"]) { const o = el("option", null, v[0].toUpperCase() + v.slice(1)); o.value = v; ll.appendChild(o); }
    const lmsg = el("p", "msg-line");
    const lgo = el("button", "btn-primary small", "Make the lessons"); lgo.type = "submit";
    const lno = el("button", "btn-outline small", "Cancel"); lno.type = "button";
    lno.onclick = () => { lf.hidden = true; };
    const ltl = el("label", "field"); ltl.append("Topic", lt);
    const row2 = el("div", "btn-row"); row2.append(ld, ll);
    const row3 = el("div", "btn-row"); row3.append(lgo, lno);
    lf.append(el("p", "hint-text", "New Horizon plans a lesson a day as a project, with each lesson on its day in the tasks. Start each one with Start lesson."), ltl, row2, row3, lmsg);
    lf.onsubmit = async (e) => {
      e.preventDefault();
      if (!lt.value.trim() || lgo.disabled) return;
      lgo.disabled = true;
      try {
        const p = await learnPlan(lt.value.trim(), ld.value, ll.value, lmsg);
        // Opened only if the person is still on the projects list; elsewhere a note says where it is.
        if (p && lf.isConnected) NHShell.go("projects", p.id);
        else if (p) setToast(`Your course "${p.name}" is ready in Projects.`, 7000);
      } finally { lgo.disabled = false; }
    };
    learn.onclick = () => { lf.hidden = false; form.hidden = true; lt.focus(); };
    bar.appendChild(learn);
    const imp = el("button", "btn-outline small", "Import a project"); imp.type = "button";
    const impMsg = el("p", "msg-line");
    imp.onclick = () => importProject(impMsg);
    bar.appendChild(imp);
    body.append(impMsg, form, lf);

    // 0.8: coming up: open tasks with due dates in the next 7 days (and late ones), across projects, by day.
    const soon = dueSoon(7);
    if (soon.length) {
      const box = el("div", "x-card agenda");
      box.style.margin = "14px 0";
      box.append(el("h2", "section-title", "Coming up"));
      let day = null;
      for (const { project: pr, task: t, words: w } of soon.slice(0, 20)) {
        const label = w.late ? "Late" : w.n === 0 ? "Today" : w.n === 1 ? "Tomorrow" : w.text.replace(/^Due /, "");
        if (label !== day) { day = label; box.append(el("div", "agenda-day" + (w.late ? " late" : ""), label)); }
        const row = el("label", "check-row agenda-row");
        const c = el("input"); c.type = "checkbox";
        c.onchange = () => { t.done = c.checked; log(pr, `${c.checked ? "Done" : "Reopened"}: ${t.text}`); persist(); NHShell.redraw(); };
        const go = el("button", "link-btn", pr.name); go.type = "button";
        go.onclick = (e) => { e.preventDefault(); NHShell.go("projects", pr.id); };
        row.append(c, " ", el("span", w.late ? "agenda-late" : null, w.late ? `${t.text} (${w.text})` : t.text), " · ", go);
        box.append(row);
      }
      if (soon.length > 20) box.append(el("p", "hint-text", `And ${soon.length - 20} more on the projects' pages.`));
      body.append(box);
    }

    const grid = el("div", "card-grid");
    grid.style.marginTop = "14px";
    // Archived projects (a finished class, an old job) wait below, out of the way.
    const archived = projects.filter((p) => p.archived);
    const card = (p) => {
      const c = el("button", "x-card clickable");
      c.type = "button";
      const h = el("h3", null, p.name);
      if (p.localOnly) h.append(" ", el("span", "pill ok", "Local only"));
      const n = chats.filter((x) => x.project === p.id).length;
      const mem = (p.memory || []).filter((m) => m.status === "approved").length;
      const prop = (p.memory || []).filter((m) => m.status === "proposed").length;
      const open = (p.tasks || []).filter((t) => !t.done).length;
      c.append(h, el("p", null, [`${n} chat${n === 1 ? "" : "s"}`, p.files?.length ? `${p.files.length} file${p.files.length > 1 ? "s" : ""}` : "", mem ? `${mem} remembered` : "", open ? `${open} open task${open > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ")));
      if (prop) c.appendChild(el("span", "pill warn", `${prop} to review`));
      const next = (p.tasks || []).filter((t) => !t.done && t.due).sort((a, b) => a.due.localeCompare(b.due))[0];
      if (next) { const w = dueWords(next.due); c.appendChild(el("span", "pill" + (w.late ? " bad" : w.soon ? " warn" : ""), `${w.text}: ${next.text.slice(0, 40)}`)); }
      if (p.instructions) c.appendChild(el("p", null, p.instructions.length > 120 ? p.instructions.slice(0, 120) + "…" : p.instructions));
      c.onclick = () => NHShell.go("projects", p.id);
      return c;
    };
    // With a few projects: sort them, and with many, narrow them by name.
    let sort = "recent";
    try { sort = localStorage.getItem("nh-project-sort") || "recent"; } catch { /* default */ }
    const live = projects.filter((p) => !p.archived);
    const lastUsed = (p) => Math.max(p.activity?.[0]?.ts || 0, ...chats.filter((c) => c.project === p.id).map((c) => (typeof chatTime === "function" ? chatTime(c) : 0)));
    const nextDue = (p) => (p.tasks || []).filter((t) => !t.done && t.due).map((t) => t.due).sort()[0] || "9999";
    const order = {
      recent: (a, b) => lastUsed(b) - lastUsed(a),
      name: (a, b) => a.name.localeCompare(b.name),
      due: (a, b) => nextDue(a).localeCompare(nextDue(b)) || lastUsed(b) - lastUsed(a),
    };
    const drawGrid = (q = "") => {
      grid.textContent = "";
      const shown = live.filter((p) => !q || p.name.toLowerCase().includes(q)).sort(order[sort] || order.recent);
      for (const p of shown) grid.appendChild(card(p));
      if (!projects.length) grid.appendChild(el("p", "empty-note", "No projects yet. Make one for a class, a hobby or anything you come back to."));
      else if (live.length && !shown.length) grid.appendChild(el("p", "empty-note", "No project has that in its name."));
    };
    if (live.length > 3) {
      const tools = el("div", "btn-row");
      tools.style.marginTop = "14px";
      const sel = el("select", "text-in");
      sel.setAttribute("aria-label", "Sort projects");
      for (const [v, t] of [["recent", "Recently used"], ["due", "Next due date"], ["name", "Name"]]) { const o = el("option", null, t); o.value = v; if (v === sort) o.selected = true; sel.appendChild(o); }
      sel.onchange = () => { sort = sel.value; try { localStorage.setItem("nh-project-sort", sort); } catch { /* full */ } drawGrid(find?.value.trim().toLowerCase() || ""); };
      let find = null;
      if (live.length > 6) {
        find = el("input", "text-in");
        find.type = "search";
        find.placeholder = "Find a project";
        find.setAttribute("aria-label", "Find a project");
        find.oninput = () => drawGrid(find.value.trim().toLowerCase());
        tools.appendChild(find);
      }
      tools.appendChild(sel);
      body.appendChild(tools);
    }
    drawGrid();
    body.appendChild(grid);
    if (archived.length) {
      const d = el("details", "archived-projects");
      d.appendChild(el("summary", null, `Archived (${archived.length})`));
      const g2 = el("div", "card-grid");
      for (const p of archived) g2.appendChild(card(p));
      d.appendChild(g2);
      body.appendChild(d);
    }
  }

  function projectPage(body, p) {
    const top = el("div", "btn-row");
    const chat = el("button", "btn-primary small", "New chat in this project"); chat.type = "button";
    chat.onclick = () => { NHShell.go("chat"); enterProject(p.id); };
    const all = el("button", "btn-outline small", "All projects"); all.type = "button";
    all.onclick = () => NHShell.go("projects");
    const del = el("button", "btn-outline small danger", "Delete project"); del.type = "button";
    del.onclick = () => {
      const before = projects.length;
      deleteProject(p.id); // main.js asks first
      if (projects.length < before) NHShell.go("projects");
    };
    const exp = el("button", "btn-outline small", "Export"); exp.type = "button";
    exp.title = "Save the project, its chats, files and memory as one file, to back it up or move it to another computer";
    exp.onclick = () => exportProject(p);
    const arch = el("button", "btn-outline small", p.archived ? "Bring back" : "Archive"); arch.type = "button";
    arch.title = p.archived ? "Show it with your other projects again" : "Move it out of the way: it keeps its chats, files and memory";
    arch.onclick = () => { p.archived = p.archived ? undefined : true; log(p, p.archived ? "Archived" : "Brought back"); persist(); NHShell.redraw(); };
    const rep = el("button", "btn-outline small", "Save a report"); rep.type = "button";
    rep.title = "A readable summary of the project (instructions, tasks, memory, files and chats) as a Markdown file, to share or print";
    rep.onclick = () => saveText(`${p.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "project"} report.md`, report(p)).catch((e) => alert(e));
    // 0.8: the same report as a Word document (docx.js), in the app
    const repW = el("button", "btn-outline small", "Report as Word"); repW.type = "button";
    repW.title = "The project's report as a .docx file for Word, Google Docs or Pages";
    repW.hidden = !window.NHDocx || !window.__TAURI__?.core?.invoke || !!window.NH_WEB;
    repW.onclick = () => NHDocx.save(`${p.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "project"} report.docx`, NHDocx.doc(`${p.name} report`).markdown(report(p)));
    top.append(chat, all, rep, repW, exp, arch, del);
    body.appendChild(top);
    if (p.archived) body.appendChild(el("p", "msg-line", "This project is archived. Its chats, files and memory are kept."));
    // Ask this project (knowledge.js): one answer from its chats, memory and files, with sources.
    if (window.NHKnowledge?.askBox) { const ab = el("div"); ab.style.marginTop = "14px"; NHKnowledge.askBox(ab, p.id); body.appendChild(ab); }

    // Privacy
    body.appendChild(el("h2", "section-title", "Privacy and model"));
    const lo = el("label", "switch-row");
    const cb = el("input"); cb.type = "checkbox"; cb.checked = !!p.localOnly;
    cb.onchange = () => { p.localOnly = cb.checked || undefined; log(p, cb.checked ? "Set to Local only" : "Cloud models allowed"); persist(); window.NHRoute?.refresh(); NHShell.redraw(); };
    const lt = el("div");
    lt.append(el("b", null, "Local only"), el("span", null, "This project's chats use only models on this computer, whatever is picked. The app refuses cloud requests for it."));
    lo.append(cb, lt);
    body.appendChild(lo);
    // Earlier chats: their best-matching parts go with each new question (recall above).
    const rl = el("label", "switch-row");
    const rcb = el("input"); rcb.type = "checkbox"; rcb.checked = !!p.recall;
    rcb.onchange = () => { p.recall = rcb.checked || undefined; log(p, rcb.checked ? "Earlier chats brought into new answers" : "Earlier chats no longer brought in"); persist(); };
    const rt = el("div");
    rt.append(el("b", null, "Bring in earlier chats"), el("span", null, "For each question in this project, the parts of its other chats that match it go along, so answers remember what was said before. Uses more of what the model can read."));
    rl.append(rcb, rt);
    body.appendChild(rl);
    if (!p.localOnly && p.cloudOk?.length) {
      const names = p.cloudOk.map((id) => NHRoute?.overview.providers.find((x) => x.id === id)?.name || id);
      const r = el("div", "row-item");
      const g = el("div", "grow");
      g.append(el("div", "ri-title", "Allowed to read this project's files, folder and memory"), el("div", "ri-sub", names.join(", ")));
      const x = el("button", "btn-outline small", "Take back"); x.type = "button";
      x.onclick = () => { p.cloudOk = []; log(p, "Cloud access to files and memory taken back"); persist(); NHShell.redraw(); };
      r.append(g, x);
      body.appendChild(r);
    }
    // What cloud models cost on this project (Models → Usage has the rest).
    const inv = window.__TAURI__?.core?.invoke;
    if (inv && !p.localOnly) {
      const cost = el("p", "msg-line");
      body.appendChild(cost);
      inv("usage_get", { days: 30 }).then((u) => {
        const r = (u?.by_project || []).find((x) => x.project === p.id);
        if (!r?.requests) return;
        const money = r.cost >= 0.01 ? `$${r.cost.toFixed(2)}` : r.cost > 0 ? "less than a cent" : "nothing (no prices set)";
        cost.textContent = `Cloud models in the last 30 days: ${r.requests} request${r.requests === 1 ? "" : "s"}, ${money}.`;
      }).catch(() => {});
    }

    // The project's own model
    if (window.NHRoute && !p.localOnly) {
      const ml = el("label", "field");
      ml.style.marginTop = "10px";
      const sel = el("select");
      const usable = new Set(NHRoute.cloudModels().map((m) => m.key));
      const opts = [["", "The app's choice (model menu and routing)"], ["local", "The model on this computer"], ...NHRoute.cloudModels(true).map((m) => [m.key, `${m.name} · ${m.providerName}${usable.has(m.key) ? "" : " (at its spending limit)"}`])];
      for (const [v, t] of opts) { const o = el("option", null, t); o.value = v; if ((p.model || "") === v) o.selected = true; sel.appendChild(o); }
      sel.onchange = () => { p.model = sel.value || undefined; log(p, `Model: ${sel.options[sel.selectedIndex].textContent}`); persist(); };
      ml.append("Model for this project", sel, el("span", "hint-text", "Every chat in the project uses it, whatever is picked elsewhere."));
      body.appendChild(ml);
    }

    // 0.8: plugins this project's chats may use (of those on in the Tools menu)
    const servers = typeof pluginServers === "function" ? pluginServers() : [];
    if (servers.length) {
      const pl = el("div", "field");
      pl.style.marginTop = "10px";
      pl.append(el("span", null, "Plugins in this project"));
      for (const sv of servers) {
        const lab = el("label", "check-row");
        const box = el("input"); box.type = "checkbox"; box.checked = !(p.pluginsOff || []).includes(sv);
        box.onchange = () => {
          const off = new Set(p.pluginsOff || []);
          if (box.checked) off.delete(sv); else off.add(sv);
          p.pluginsOff = off.size ? [...off] : undefined;
          log(p, `Plugin ${sv}: ${box.checked ? "allowed" : "off"} in this project`);
          persist();
          if (typeof updateToolsButton === "function") updateToolsButton();
        };
        lab.append(box, " ", sv);
        pl.append(lab);
      }
      pl.append(el("span", "hint-text", "Unticked plugins are off in this project's chats, even when the Tools menu has them on. Ticked ones follow the Tools menu."));
      body.appendChild(pl);
    }

    // Instructions
    body.appendChild(el("h2", "section-title", "Instructions"));
    const ins = el("textarea", "text-in");
    ins.style.width = "100%";
    ins.rows = 4;
    ins.value = p.instructions || "";
    ins.placeholder = "What every chat in this project should know or do";
    const insMsg = el("p", "msg-line");
    let insTimer = 0;
    const keepIns = (logIt) => {
      clearTimeout(insTimer);
      if ((p.instructions || "") === ins.value.trim()) return;
      p.instructions = ins.value.trim();
      if (logIt) log(p, "Instructions changed");
      persist();
      insMsg.textContent = "Saved.";
    };
    // Kept while typing too: the page can be drawn again (suggestions, a folder read) before the box loses focus.
    ins.oninput = () => { clearTimeout(insTimer); insTimer = setTimeout(() => keepIns(false), 600); };
    NHShell.beforeRedraw(() => { if (insTimer) { clearTimeout(insTimer); insTimer = null; keepIns(false); } });
    ins.onchange = () => keepIns(true);
    body.append(ins, insMsg);

    // Memory
    const mem = p.memory || [];
    const h = el("h2", "section-title", "Memory");
    body.appendChild(h);
    body.appendChild(el("p", "page-sub", "What New Horizon keeps in mind in this project's chats. The model proposes items from the chats; only the ones you approve are used."));
    const mbar = el("div", "btn-row");
    const sug = el("button", "btn-outline small", "Suggest from chats"); sug.type = "button";
    const addM = el("button", "btn-outline small", "Add"); addM.type = "button";
    const mmsg = el("p", "msg-line");
    sug.onclick = async () => {
      sug.disabled = true;
      try { const n = await suggestMemory(p, (t) => { mmsg.textContent = t; }); mmsg.textContent = n ? `${n} new item${n > 1 ? "s" : ""} to review.` : "Nothing new worth keeping."; if (n) setTimeout(() => NHShell.redraw(), 600); }
      catch (e) { mmsg.textContent = e.message || String(e); mmsg.className = "msg-line bad"; }
      sug.disabled = false;
    };
    addM.onclick = () => {
      const text = prompt("What should New Horizon remember for this project?");
      if (!text?.trim()) return;
      p.memory = [...(p.memory || []), { id: uid(), kind: "fact", text: text.trim().slice(0, 300), status: "approved", ts: Date.now() }];
      log(p, "Memory added");
      persist();
      NHShell.redraw();
    };
    mbar.append(sug, addM);
    body.append(mbar, mmsg);
    const ml = el("div", "row-list");
    if (!mem.length) ml.appendChild(el("p", "empty-note", "Nothing yet."));
    for (const m of [...mem].sort((a, b) => (a.status === "proposed" ? -1 : 0) - (b.status === "proposed" ? -1 : 0))) ml.appendChild(memoryRow(p, m));
    body.appendChild(ml);

    // Tasks
    body.appendChild(el("h2", "section-title", "Tasks"));
    const tl = el("div", "row-list");
    // Open tasks first, the soonest due on top; done ones last.
    const order = [...(p.tasks || [])].sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || (a.due || "9999") .localeCompare(b.due || "9999"));
    for (const t of order) {
      const r = el("div", "row-item");
      const c = el("input"); c.type = "checkbox"; c.checked = !!t.done;
      c.setAttribute("aria-label", `Done: ${t.text}`);
      c.onchange = () => { t.done = c.checked; log(p, `${c.checked ? "Done" : "Reopened"}: ${t.text}`); persist(); NHShell.redraw(); };
      const g = el("div", "grow ri-title", t.text);
      if (t.done) g.style.textDecoration = "line-through";
      const pill = el("span", "pill");
      const showDue = () => {
        const d = t.due && !t.done ? dueWords(t.due) : null;
        pill.hidden = !d;
        if (d) { pill.className = "pill" + (d.late ? " bad" : d.soon ? " warn" : ""); pill.textContent = d.text; }
      };
      showDue();
      g.append(" ", pill);
      const due = el("input", "text-in due-in"); due.type = "date"; due.value = t.due || ""; due.setAttribute("aria-label", `Due date for ${t.text}`);
      // Saved as it's typed, without drawing the page again (that would take the focus out of the box).
      let moved = false;
      due.onchange = () => { t.due = due.value || undefined; persist(); showDue(); moved = true; };
      // The list's order follows the next time the page is drawn: drawing it now, as the click that moved the
      // focus lands, would lose that click (and the keyboard's place).
      due.onblur = () => { moved = false; };
      const x = el("button", "btn-outline small", "×"); x.type = "button"; x.setAttribute("aria-label", `Remove ${t.text}`);
      x.onclick = (e) => { e.preventDefault(); p.tasks = p.tasks.filter((y) => y !== t); persist(); NHShell.redraw(); };
      // 0.8: start on a task: a new chat in the project with the task in the message box.
      const work = el("button", "btn-outline small", t.lesson ? "Start lesson" : "Work on it"); work.type = "button";
      work.hidden = !!t.done;
      work.onclick = (e) => { e.preventDefault(); workOn(p, t); };
      // 0.8: a timed focus session on this task (focus.js)
      const focus = el("button", "btn-outline small", "Focus"); focus.type = "button";
      focus.hidden = !!t.done || !window.NHFocus;
      focus.title = "Time a focus session on this task";
      focus.onclick = (e) => { e.preventDefault(); NHFocus.menu(focus, { project: p.id, task: t.id }); };
      r.append(c, g, due, work, focus, x);
      tl.appendChild(r);
    }
    const tf = el("form", "btn-row");
    const ti = el("input", "text-in"); ti.placeholder = "Add a task"; ti.style.flex = "1";
    const td = el("input", "text-in due-in"); td.type = "date"; td.setAttribute("aria-label", "Due date (optional)");
    const tb = el("button", "btn-outline small", "Add"); tb.type = "submit";
    tf.append(ti, td, tb);
    tf.onsubmit = (e) => { e.preventDefault(); const t = ti.value.trim(); if (!t) return; p.tasks = [...(p.tasks || []), { id: uid(), text: t.slice(0, 200), done: false, ts: Date.now(), due: td.value || undefined }]; log(p, `Task added: ${t.slice(0, 60)}`); persist(); NHShell.redraw(); };
    tl.appendChild(tf);
    // 0.8: open tasks with due dates into a calendar (one .ics file: Google Calendar, Outlook, Apple Calendar)
    const dated = (p.tasks || []).filter((t) => t.due && !t.done);
    if (dated.length) {
      const cal = el("button", "link-btn", `Add ${dated.length} due date${dated.length === 1 ? "" : "s"} to a calendar`); cal.type = "button";
      cal.title = "Saves an .ics file that Google Calendar, Outlook and Apple Calendar can import";
      cal.onclick = () => saveText(`${p.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "project"} due dates.ics`, ics(p, dated))
        .then((ok) => { if (ok !== false) setToast("Saved. Open it, or import it in your calendar app.", 6000); }).catch((e) => alert(e));
      tl.appendChild(cal);
    }
    body.appendChild(tl);

    // Sources (cite.js): the pages and articles this project cites, as a works-cited list
    if (window.NHCite) {
      body.appendChild(el("h2", "section-title", "Sources"));
      const n = (p.sources || []).length;
      body.appendChild(el("p", "page-sub", n ? `${n} source${n > 1 ? "s" : ""} kept for citing. Open them to copy the list in MLA, APA or Chicago, or save it as Word.` : "Keep the pages and articles you use, and get the works-cited list in MLA, APA or Chicago."));
      const sb = el("button", "btn-outline small", n ? "Open the sources" : "Add sources"); sb.type = "button";
      sb.onclick = () => { NHCite.open(p); const watch = new MutationObserver(() => { if (!document.querySelector(".cite-panel")) { watch.disconnect(); NHShell.redraw(); } }); watch.observe(document.body, { childList: true }); };
      body.appendChild(sb);
    }

    // Files
    body.appendChild(el("h2", "section-title", "Reference files"));
    body.appendChild(el("p", "page-sub", `Text from these goes with every chat in the project (up to ${MAX_PROJECT_CHARS.toLocaleString()} characters in all, so small models can read it).`));
    const fl = el("div", "row-list");
    for (const f of p.files || []) {
      const r = el("div", "row-item");
      const g = el("div", "grow");
      g.append(el("div", "ri-title", f.name), el("div", "ri-sub", `${(f.text || "").length.toLocaleString()} characters${f.url && f.read ? ` · read ${new Date(f.read).toLocaleDateString()}` : ""}`));
      const x = el("button", "btn-outline small", "Remove"); x.type = "button";
      x.onclick = () => { p.files = p.files.filter((y) => y !== f); log(p, `File removed: ${f.name}`); persist(); NHShell.redraw(); };
      if (f.url && window.__TAURI__?.core?.invoke && !window.NH_WEB) { // 0.8: a web page added by its address can be read again
        const again = el("button", "btn-outline small", "Read again"); again.type = "button";
        again.onclick = async () => {
          again.disabled = true;
          try {
            const used = (p.files || []).reduce((t, y) => t + (y === f ? 0 : (y.text || "").length), 0);
            const t = await readPage(f.url, MAX_PROJECT_CHARS - used);
            f.text = t; f.read = Date.now(); persist(); setToast(`Read ${f.name} again.`, 3000);
          } catch (e) { setToast(String(e?.message || e), 6000); }
          NHShell.redraw();
        };
        r.append(g, again, x);
      } else r.append(g, x);
      fl.appendChild(r);
    }
    const fin = el("input"); fin.type = "file"; fin.multiple = true; fin.hidden = true;
    fin.accept = ".txt,.md,.markdown,.csv,.json,.html,.htm,.js,.ts,.py,.java,.c,.cpp,.cs,.go,.rs,.rb,.php,.sql,.yml,.yaml,.xml,.toml,.ini,.log,.tex,.pdf,.docx,.odt,.rtf,.xlsx,.pptx,.mp3,.m4a,.wav,.ogg,.oga,.opus,.webm,.flac,.aac";
    const fb = el("button", "btn-outline small", "Add files"); fb.type = "button";
    const fmsg = el("p", "msg-line");
    fb.onclick = () => fin.click();
    fin.onchange = async () => {
      const used = (p.files || []).reduce((t, f) => t + (f.text || "").length, 0);
      const { files, note } = await readTextFiles([...fin.files].slice(0, 10), MAX_PROJECT_CHARS - used);
      p.files = [...(p.files || []), ...files];
      for (const f of files) log(p, `File added: ${f.name}`);
      persist();
      fmsg.textContent = note || "";
      NHShell.redraw();
    };
    fl.append(fin, fb, fmsg);
    // 0.8: a web page as a reference file (its text, read now; web search must be on)
    if (window.__TAURI__?.core?.invoke && !window.NH_WEB) {
      const wrow = el("form", "btn-row");
      const win = el("input", "text-in"); win.type = "url"; win.placeholder = "https://… a web page to add"; win.setAttribute("aria-label", "Address of a web page to add");
      const wb = el("button", "btn-outline small", "Add a web page"); wb.type = "submit";
      wrow.append(win, wb);
      wrow.onsubmit = async (ev) => {
        ev.preventDefault();
        const url = win.value.trim();
        if (!/^https:\/\//i.test(url)) { fmsg.textContent = "Give the page's address, starting with https://"; return; }
        if ((p.files || []).some((f) => f.url === url)) { fmsg.textContent = "That page is here already. Use Read again to update it."; return; }
        wb.disabled = true; fmsg.textContent = "Reading the page…";
        try {
          const used = (p.files || []).reduce((t, f) => t + (f.text || "").length, 0);
          const text = await readPage(url, MAX_PROJECT_CHARS - used);
          let name = url;
          try { const u = new URL(url); name = (u.host + u.pathname).replace(/\/$/, "").slice(0, 80); } catch { /* the address as it is */ }
          p.files = [...(p.files || []), { name, url, text, read: Date.now() }];
          log(p, `Web page added: ${name}`);
          persist();
          NHShell.redraw();
        } catch (e) { fmsg.textContent = String(e?.message || e); wb.disabled = false; }
      };
      fl.appendChild(wrow);
    }
    body.appendChild(fl);

    // Reference folder (folders.js): every chat in the project can answer from it (Ask a folder)
    if (typeof fdLoad === "function" && window.__TAURI__?.core?.invoke) {
      const inv = window.__TAURI__.core.invoke;
      const cur = fdLoad(FOLDER_PROJECTS_KEY)[p.id] || null;
      const r = el("div", "row-item");
      r.style.marginTop = "10px";
      const g = el("div", "grow");
      g.append(el("div", "ri-title", "Reference folder"), el("div", "ri-sub", cur ? cur + (fd.busy?.[cur] ? ` · ${fd.progress?.[cur] || "reading…"}` : "") : "None. A folder of notes or documents that every chat here can answer from, on this computer."));
      const pick = el("button", "btn-outline small", cur ? "Change" : "Choose folder"); pick.type = "button";
      pick.onclick = async () => {
        let path;
        try { path = await inv("folder_pick"); } catch { return; }
        if (!path) return;
        const map = fdLoad(FOLDER_PROJECTS_KEY);
        map[p.id] = path;
        fdSave(FOLDER_PROJECTS_KEY, map);
        log(p, `Folder linked: ${path}`);
        persist();
        fdIndex(path)?.then?.(() => NHShell.redraw());
        fdRenderChip?.();
        NHShell.redraw();
      };
      r.append(g, pick);
      if (cur) {
        const x = el("button", "btn-outline small", "Remove"); x.type = "button";
        x.onclick = () => { const map = fdLoad(FOLDER_PROJECTS_KEY); delete map[p.id]; fdSave(FOLDER_PROJECTS_KEY, map); log(p, "Folder unlinked"); persist(); fdRenderChip?.(); NHShell.redraw(); };
        r.appendChild(x);
      }
      fl.appendChild(r);
    }

    // Chats
    const cs = chats.filter((c) => c.project === p.id);
    body.appendChild(el("h2", "section-title", `Chats (${cs.length})`));
    const cl = el("div", "row-list");
    if (!cs.length) cl.appendChild(el("p", "empty-note", "No chats yet."));
    for (const c of cs.slice(0, 50)) {
      const r = el("button", "row-item x-card clickable");
      r.type = "button";
      const g = el("div", "grow");
      const last = [...c.items].reverse().find((it) => it.role === "user");
      g.append(el("div", "ri-title", c.title), el("div", "ri-sub", last ? String(last.content).slice(0, 140) : ""));
      r.appendChild(g);
      r.onclick = () => { NHShell.go("chat"); activeProject = p.id; openChat(c.id); renderList(); };
      cl.appendChild(r);
    }
    body.appendChild(cl);

    // Activity
    body.appendChild(el("h2", "section-title", "Activity"));
    const al = el("div", "row-list");
    const acts = p.activity || [];
    if (!acts.length) al.appendChild(el("p", "empty-note", "Nothing yet."));
    for (const a of acts.slice(0, 20)) {
      const r = el("div", "row-item");
      r.append(el("div", "grow ri-title", a.text), el("span", "ri-sub", ago(a.ts)));
      al.appendChild(r);
    }
    body.appendChild(al);
  }

  // ---------------- moving a project between computers ----------------
  /** A project as one readable Markdown page (Save a report): what someone else needs to catch up. */
  function report(p) {
    const out = [`# ${p.name}`, "", `_Report from New Horizon, ${new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}_`, ""];
    if (p.instructions?.trim()) out.push("## About", "", p.instructions.trim(), "");
    const open = (p.tasks || []).filter((t) => !t.done).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
    const done = (p.tasks || []).filter((t) => t.done);
    if (open.length || done.length) {
      out.push("## Tasks", "");
      for (const t of open) out.push(`- [ ] ${t.text}${t.due ? ` (${dueWords(t.due).text.toLowerCase()})` : ""}`);
      for (const t of done) out.push(`- [x] ${t.text}`);
      out.push("");
    }
    const mem = (p.memory || []).filter((m) => m.status !== "proposed");
    if (mem.length) { out.push("## What the project remembers", ""); for (const m of mem) out.push(`- ${m.text}`); out.push(""); }
    if (p.files?.length) { out.push("## Files", ""); for (const f of p.files) out.push(`- ${f.name} (${String(f.text || "").length.toLocaleString()} characters)`); out.push(""); }
    const cs = chats.filter((c) => c.project === p.id && c.items?.length);
    if (cs.length) {
      out.push("## Chats", "");
      for (const c of cs) {
        const firstQ = c.items.find((it) => it.role === "user" && typeof it.content === "string")?.content.replace(/\s+/g, " ").trim().slice(0, 140);
        out.push(`- **${c.title}** (${c.items.length} messages)${firstQ ? `: ${firstQ}` : ""}`);
      }
      out.push("");
    }
    const act = (p.activity || []).slice(0, 15);
    if (act.length) { out.push("## Recent activity", ""); for (const a of act) out.push(`- ${new Date(a.ts).toLocaleDateString()}: ${a.text}`); out.push(""); }
    return out.join("\n");
  }

  function exportProject(p) {
    const { cloudOk, ...rest } = p; // which providers may read it is this computer's choice
    const data = { newHorizonProject: 1, exported: new Date().toISOString(), project: rest, chats: chats.filter((c) => c.project === p.id).map((c) => slimChat(c, false)) };
    saveText(`${p.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "project"}.nhproject.json`, JSON.stringify(data, null, 1)).catch((e) => alert(e));
  }
  function importProject(msg) {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".json,application/json";
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      try {
        const d = JSON.parse(await f.text());
        if (!d?.newHorizonProject || !d.project?.name) throw new Error("That file isn't a New Horizon project.");
        const id = "p" + Date.now().toString(36);
        const pr = { ...d.project, id, name: projects.some((x) => x.name === d.project.name) ? `${d.project.name} (imported)` : d.project.name, cloudOk: undefined };
        pr.files = Array.isArray(pr.files) ? pr.files.filter((x) => x && typeof x.name === "string").map((x) => ({ name: x.name, text: String(x.text || ""), ...(typeof x.url === "string" && /^https?:\/\//i.test(x.url) ? { url: x.url } : {}), ...(x.read ? { read: x.read } : {}) })) : [];
        // Memory from a file someone else made goes with every chat here: it waits for review first.
        pr.memory = Array.isArray(pr.memory) ? pr.memory.filter((m) => m && typeof m.text === "string").map((m) => ({ ...m, status: "proposed" })) : [];
        log(pr, "Imported from a file");
        const got = (Array.isArray(d.chats) ? d.chats : []).filter((c) => c && Array.isArray(c.items)).map((c, n) => ({ ...c, id: `${id}-${n}-${Date.now().toString(36)}`, project: id, context: [] }));
        projects.unshift(pr);
        chats.push(...got);
        persist();
        saveChats();
        renderList();
        msg.textContent = `Imported "${pr.name}" with ${got.length} chat${got.length === 1 ? "" : "s"}.`;
        msg.className = "msg-line ok";
        setTimeout(() => NHShell.go("projects", id), 600);
      } catch (e) { msg.textContent = e.message || String(e); msg.className = "msg-line bad"; }
    };
    inp.click();
  }

  function memoryRow(p, m) {
    const r = el("div", "row-item" + (m.status === "proposed" ? " proposed" : ""));
    r.appendChild(el("span", "pill" + (m.status === "proposed" ? " warn" : ""), m.status === "proposed" ? `Proposed ${KINDS[m.kind] || ""}` : KINDS[m.kind] || "Note"));
    const g = el("div", "grow ri-title", m.text);
    r.appendChild(g);
    const btn = (t, fn, cls = "btn-outline small") => { const b = el("button", cls, t); b.type = "button"; b.onclick = fn; r.appendChild(b); };
    if (m.status === "proposed") {
      if (m.kind === "task") {
        // A task the model found goes on the project's task list, where it can be ticked off and given a date.
        btn("Add to tasks", () => {
          p.memory = p.memory.filter((x) => x !== m);
          if (!(p.tasks || []).some((t) => t.text.toLowerCase() === m.text.toLowerCase())) p.tasks = [...(p.tasks || []), { id: uid(), text: m.text.slice(0, 200), done: false, ts: Date.now() }];
          log(p, `Task added: ${m.text.slice(0, 60)}`);
          persist();
          NHShell.redraw();
        }, "btn-primary small");
      } else btn("Keep", () => { m.status = "approved"; log(p, `Remembered: ${m.text.slice(0, 60)}`); persist(); NHShell.redraw(); }, "btn-primary small");
      btn("Drop", () => { p.memory = p.memory.filter((x) => x !== m); persist(); NHShell.redraw(); });
    } else {
      btn("Edit", () => {
        const t = prompt("Edit this memory item:", m.text);
        if (t == null) return;
        if (!t.trim()) p.memory = p.memory.filter((x) => x !== m); else m.text = t.trim().slice(0, 300);
        persist();
        NHShell.redraw();
      });
      btn("Forget", () => { p.memory = p.memory.filter((x) => x !== m); log(p, `Forgot: ${m.text.slice(0, 60)}`); persist(); NHShell.redraw(); });
    }
    return r;
  }

  // The old Projects link and the project bar's Edit open the project page.
  document.getElementById("open-projects")?.addEventListener("click", (e) => { e.stopImmediatePropagation(); NHShell.go("projects"); }, true);
  document.getElementById("project-edit")?.addEventListener("click", (e) => { e.stopImmediatePropagation(); if (activeProject) NHShell.go("projects", activeProject); }, true);

  /** "Due today", "Due tomorrow", "Due Fri, Dec 26", "2 days late": for a YYYY-MM-DD date on this computer's calendar. */
  function dueWords(day) {
    const [y, m, d] = String(day).split("-").map(Number);
    const due = new Date(y, (m || 1) - 1, d || 1);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const n = Math.round((due - today) / 86400000);
    if (n < 0) return { text: n === -1 ? "1 day late" : `${-n} days late`, late: true, n };
    if (n === 0) return { text: "Due today", soon: true, n };
    if (n === 1) return { text: "Due tomorrow", soon: true, n };
    return { text: `Due ${due.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}`, soon: n <= 3, n };
  }
  /** A new chat in the project, with the task (or the lesson) ready to send in the message box. */
  function workOn(p, t) {
    NHShell.go("chat");
    enterProject(p.id);
    if (els.prompt.value.trim()) newChat(); // a draft in the box stays with its chat
    const text = t.lesson
      ? `Teach me today's lesson: ${t.text.replace(/^Lesson \d+:\s*/, "")}.${t.lesson.goal ? ` By the end I should ${t.lesson.goal.replace(/^[A-Z]/, (c) => c.toLowerCase()).replace(/\.$/, "")}.` : ""} Explain it in short steps with an example, check that I understand with one question at a time, and end with a 3-question quiz.`
      : `Help me get this done: ${t.text}`;
    els.prompt.value = text;
    els.prompt.dispatchEvent(new Event("input"));
    els.prompt.focus();
  }

  /** 0.8: Learn something new: a project with a lesson a day (each a task with its date), made by a model. */
  async function learnPlan(topic, days, level, msg) {
    const n = Math.max(3, Math.min(14, Number(days) || 7));
    const sys = "You plan short self-study courses. Reply with only JSON: {\"lessons\": [{\"title\": \"…\", \"goal\": \"…\"}]} with one lesson per day, in order, each title under 8 words, each goal one short sentence starting with a verb (what the learner can do after it). The last lesson is a review and practice test.";
    msg.textContent = "Planning the lessons…"; msg.className = "msg-line";
    let text = "";
    try { text = await askOnce(sys, `Topic: ${topic}\nLevel: ${level}\nDays: ${n}\nMake exactly ${n} lessons.`, 300 + n * 90, "plan", undefined, { chat: null, project: null }); }
    catch (e) { msg.textContent = String(e?.message || e); msg.className = "msg-line bad"; return null; }
    let lessons = [];
    try {
      const j = JSON.parse((text.match(/\{[\s\S]*\}/) || [text])[0]);
      lessons = (Array.isArray(j) ? j : j.lessons || []).filter((x) => x && typeof x.title === "string" && x.title.trim()).slice(0, n);
    } catch { /* below: lines */ }
    // JSON that was cut off: take the titles it has.
    if (!lessons.length && /"title"\s*:/.test(text)) lessons = [...text.matchAll(/"title"\s*:\s*"((?:[^"\\]|\\.)+)"(?:\s*,\s*"goal"\s*:\s*"((?:[^"\\]|\\.)*)")?/g)].slice(0, n).map((m) => ({ title: m[1].replace(/\\"/g, '"'), goal: (m[2] || "").replace(/\\"/g, '"') }));
    else if (!lessons.length && !/^\s*[[{]/.test(text)) lessons = text.split("\n").map((l) => l.replace(/^\s*(\d+[.)]|[-*])\s*/, "").trim()).filter((l) => l && l.length < 120).slice(0, n).map((title) => ({ title }));
    if (lessons.length < 2) { msg.textContent = "The model didn't give a lesson plan. Try again, or try another model."; msg.className = "msg-line bad"; return null; }
    const iso = (k) => { const d = new Date(); d.setDate(d.getDate() + k); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const p = {
      id: "p" + Date.now().toString(36), name: `Learn: ${topic}`.slice(0, 80),
      instructions: `I'm learning ${topic} (${level}), one lesson a day. Teach in short steps with examples, ask me one question at a time to check I understand, correct my mistakes kindly, and keep each lesson to about 20 minutes.`,
      files: [], memory: [], activity: [],
      tasks: lessons.map((l, k) => ({ id: uid(), text: `Lesson ${k + 1}: ${String(l.title).trim().slice(0, 100)}`, done: false, ts: Date.now(), due: iso(k), lesson: { goal: typeof l.goal === "string" ? l.goal.slice(0, 200) : "" } })),
    };
    log(p, `Made a ${lessons.length}-day course`);
    projects.unshift(p);
    persist();
    if (typeof renderList === "function") renderList();
    return p;
  }

  /** Open tasks due within `days` (or late), soonest first, across projects: [{project, task, words}]. */
  function dueSoon(days = 3) {
    const out = [];
    for (const p of projects) for (const t of p.tasks || []) {
      if (t.done || !t.due || p.archived) continue;
      const w = dueWords(t.due);
      if (w.n <= days) out.push({ project: p, task: t, words: w });
    }
    return out.sort((a, b) => a.words.n - b.words.n);
  }

  // 0.8: once a day, a word when tasks are due today or late (the start screen shows them too).
  function dueReminder() {
    const day = new Date().toDateString();
    let told = null;
    try { told = localStorage.getItem("nh-due-told"); } catch { /* none */ }
    if (told === day) return;
    const due = dueSoon(0);
    if (!due.length) return;
    try { localStorage.setItem("nh-due-told", day); } catch { /* full */ }
    const late = due.filter((x) => x.words.late).length;
    const first = due[0];
    const more = due.length > 1 ? ` and ${due.length - 1} more` : "";
    if (typeof setToast === "function") setToast(`${late ? `${late} late, ` : ""}${first.words.text.toLowerCase()}: ${first.task.text} (${first.project.name})${more}. See them in Projects.`, 10000);
  }
  setTimeout(dueReminder, 12000); // after the start (projects are read by then)
  setInterval(dueReminder, 30 * 60000); // and on the next day, for an app left open

  /** For an answer's More menu in a project's chat: keep a line of it in the project's memory (edited first). */
  function answerItems(bubble) {
    const c = typeof current === "object" ? current : null;
    const p = c?.project ? byId(c.project) : null;
    if (!p) return [];
    const run = () => {
      if (bubble.closest(".msg")?.classList.contains("live") || bubble.classList.contains("error")) { if (typeof setToast === "function") setToast("Remember a finished answer: this one is still being written, or it failed.", 5000); return; }
      const text = (bubble.dataset.raw || bubble.textContent || "").replace(/[#*_`>]/g, "").replace(/\s+/g, " ").trim();
      if (!text) return;
      const first = (text.match(/^.{20,300}?[.!?](\s|$)/) || [text.slice(0, 300)])[0].trim();
      const v = prompt(`What should ${p.name} remember? (Change it as you like.)`, first);
      if (v == null || !v.trim()) return;
      p.memory = [...(p.memory || []), { id: uid(), kind: "fact", text: v.trim().slice(0, 300), status: "approved", ts: Date.now() }];
      log(p, `Remembered: ${v.trim().slice(0, 60)}`);
      persist();
      if (typeof setToast === "function") setToast(`${p.name} will remember that. See it on the project's page.`, 5000);
    };
    return [{ name: "Remember in project", sub: `Keep a line of it in ${p.name}'s memory`, run }];
  }

  window.NHProjects = { ics, dueReminder, suggestMemory, log, projectMemoryNote, transcript, askOnce, exportProject, report, dropFiles, get shownId() { return shownId; }, dueWords, dueSoon, answerItems, workOn, learnPlan };
})();
