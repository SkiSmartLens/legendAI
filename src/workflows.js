// New Horizon 0.8: workflows (roadmap Stage 4).
// A workflow is a saved list of steps that run one after another, each one visible (an ask step can also run
// once for each line of the step before, with {{item}}):
//   ask      ask a model (this computer, a cloud model, or let New Horizon pick), with a prompt that can
//            use {{input}} (what you typed when starting it), {{previous}} and {{step N}} (earlier results);
//            "once for each file" asks about each file of the last files step on its own ({{file}}, {{name}}),
//            so small models that can't read every document at once still can do the job
//   text     put text together without a model (a header row, a note, earlier results joined)
//   web      search the web (when web search is on) and keep the results as text
//   files    read files you pick when it runs, or the project's reference files
//   tool     call a plugin's tool with arguments (the plugin asks for your Allow, checked by the app)
//   approve  stop and show the result so far: you can change it, then Continue or Stop
//   coder    hand a task to New Horizon Coder (Workspace mode) in a folder you choose
//   save     put the result in a new chat, a file, the project's memory (proposed) or the clipboard
// Fixed steps rather than an open-ended agent, so the small models on this computer can do the steps
// that suit them. Every run is kept (history), a failed step can be retried, and workflows can be
// exported as a file to share and imported again. Workflows and runs are rows in the app's database
// (db.rs lists "workflows" and "runs"). Plugin calls go through the app's permission check
// (permissions.rs) like a chat's. Loaded after main.js, shell.js and projectspage.js.
(() => {
  "use strict";
  if (!window.NHShell) return;
  const el = NHShell.el;
  const T = window.__TAURI__?.core;
  const WF_KEY = "nh-workflows", RUN_KEY = "nh-runs";
  const MAX_RUNS = 60;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const TYPES = {
    ask: "Ask a model",
    text: "Write text",
    web: "Search the web",
    page: "Read a web page",
    knowledge: "Ask my knowledge",
    files: "Read files",
    tool: "Use a plugin",
    approve: "Wait for my OK",
    check: "Go on only if…",
    coder: "Hand to Coder",
    save: "Save the result",
  };

  let flows = [];
  let runs = [];
  let loading = null; // the first read of the saved lists, shared by everyone who waits for it
  let readFailed = false; // the saved workflows couldn't be read: don't write an empty list over them
  let runsReadFailed = false; // the same for the run history
  let view = { kind: "list" }; // {kind: "list"} | {kind: "edit", id} | {kind: "run", id}
  let running = null; // {run, abort, wait: resolve fn for approve}

  // ---------------- saving ----------------
  function load() {
    if (!loading) loading = readSaved();
    return loading;
  }
  async function readSaved() {
    if (window.NHStore?.file) {
      const [a, b] = await Promise.all([NHStore.load("workflows", WF_KEY).catch(() => null), NHStore.load("runs", RUN_KEY).catch(() => null)]);
      if (a) flows = a.list.filter((x) => x && x.id && Array.isArray(x.steps));
      else readFailed = true;
      if (b) runs = b.list.filter((x) => x && x.id);
      else runsReadFailed = true;
    } else {
      try { flows = JSON.parse(localStorage.getItem(WF_KEY)) || []; } catch { flows = []; }
      try { runs = JSON.parse(localStorage.getItem(RUN_KEY)) || []; } catch { runs = []; }
    }
    // A run that was going when the app closed can't go on: show it as stopped.
    let stale = false;
    for (const r of runs) {
      if (r.state !== "running") continue;
      stale = true;
      r.state = "stopped";
      r.ended = r.ended || Date.now();
      for (const st of r.steps || []) if (st.state === "running" || st.state === "waiting") st.state = "stopped";
    }
    if (stale) saveRuns();
    if (!flows.length && !readFailed && !localStorage.getItem("nh-workflows-seeded")) {
      flows = TEMPLATES.map((t) => ({ ...clone(t), id: uid(), created: Date.now() }));
      try { localStorage.setItem("nh-workflows-seeded", "1"); } catch { /* */ }
      saveFlows();
    }
  }
  const clone = (x) => JSON.parse(JSON.stringify(x));
  function saveFlows() {
    if (readFailed) {
      // Writing now would put this (empty or partial) list over the saved one.
      setToast("Your saved workflows couldn't be read, so changes to them aren't saved. Restart New Horizon to try again.", 9000);
      return;
    }
    if (window.NHStore?.file) NHStore.save("workflows", () => JSON.stringify(flows));
    else try { localStorage.setItem(WF_KEY, JSON.stringify(flows)); } catch { /* full */ }
  }
  function saveRuns() {
    runs = runs.slice(0, MAX_RUNS);
    if (runsReadFailed) return; // the saved history couldn't be read: a short list would replace it
    if (window.NHStore?.file) NHStore.save("runs", () => JSON.stringify(runs));
    else try { localStorage.setItem(RUN_KEY, JSON.stringify(runs)); } catch { /* full */ }
  }

  // ---------------- the three starter templates ----------------
  const TEMPLATES = [
    {
      name: "Research", description: "Searches the web, then writes a short answer with its sources.", inputLabel: "What do you want to find out?",
      steps: [
        { type: "web", title: "Search the web", query: "{{input}}" },
        { type: "ask", title: "Write the answer", model: "auto", prompt: "Using only the search results below, answer the question in a few short paragraphs. Say where each fact comes from (the site's name). If the results don't answer it, say so.\n\nQuestion: {{input}}\n\nSearch results:\n{{previous}}" },
        { type: "approve", title: "Check it" },
        { type: "save", title: "Save as a chat", to: "chat" },
      ],
    },
    {
      name: "Documents to spreadsheet", description: "Reads the documents you pick and puts what you ask for into a table you can open in Excel.", inputLabel: "Which columns do you want? (e.g. date, company, total)",
      steps: [
        { type: "files", title: "Pick the documents", source: "pick" },
        { type: "ask", title: "Read each document", model: "auto", each: true, prompt: "From the document below, take these values: {{input}}.\nAnswer with one CSV line only (no header, no other words), the values in that order. Put quotes around a value that contains a comma. Leave a value empty when the document doesn't say.\n\nDocument \"{{name}}\":\n{{file}}" },
        { type: "text", title: "Add the header row", text: "{{input}}\n{{previous}}" },
        { type: "approve", title: "Check the table" },
        { type: "save", title: "Save as a spreadsheet", to: "file", name: "table.xlsx" },
      ],
    },
    {
      name: "Plan my day", description: "Reads your projects' open tasks and due dates and writes a short plan for today. Set it to run every weekday morning in Edit.", inputLabel: "",
      steps: [
        { type: "text", title: "Open tasks", text: "{{tasks}}" },
        { type: "ask", title: "Write the plan", model: "auto", prompt: "Here are my open tasks:\n\n{{previous}}\n\nWrite a short, realistic plan for today: what to do first (anything late or due today or tomorrow), what can wait, and one tip to get started. Use a short list." },
        { type: "save", title: "Save as a chat", to: "chat" },
      ],
    },
    {
      name: "Summarize new files", description: "Watches a folder (choose it in Edit) and writes a short summary of every document that lands in it, as a chat you can read later.", inputLabel: "",
      steps: [
        { type: "files", title: "The new files", source: "new" },
        { type: "ask", title: "Summarize each file", model: "auto", each: true, prompt: "Summarize the document below in 3 to 5 bullet points: what it is, who it's from or about, any dates, amounts or things to do.\n\nDocument \"{{name}}\":\n{{file}}" },
        { type: "text", title: "Put them together", text: "New files:\n{{input}}\n\n{{previous}}" },
        { type: "save", title: "Save as a chat", to: "chat" },
      ],
    },
    {
      name: "Study guide", description: "Reads your class notes or readings and makes a study guide: the main ideas, key terms and practice questions with answers.", inputLabel: "What is the test on? (optional)",
      steps: [
        { type: "files", title: "Pick your notes", source: "pick" },
        { type: "ask", title: "Read each one", model: "auto", each: true, prompt: "From the notes below, list the main ideas, the key terms with one-line meanings, and anything likely to be tested. Be brief.\n\nNotes \"{{name}}\":\n{{file}}" },
        { type: "ask", title: "Write the study guide", model: "auto", prompt: "Make one study guide from these notes (the test topic, if given: {{input}}). Start with a short summary, then the key terms, then 8 practice questions of mixed kinds. Put the answers at the very end, under \"Answers\".\n\n{{previous}}" },
        { type: "save", title: "Save as a chat", to: "chat" },
      ],
    },
    {
      name: "Translate a document", description: "Translates the documents you pick, keeping their headings and lists (long ones in pieces), and saves them together in one Word document.", inputLabel: "Into which language?",
      steps: [
        { type: "files", title: "Pick the documents", source: "pick" },
        { type: "ask", title: "Translate each", model: "auto", each: true, pieces: true, prompt: "Translate the document below into {{input}}. Keep its headings, lists and tables as Markdown, translate everything (titles too), and add nothing of your own.\n\nDocument \"{{name}}\":\n{{file}}" },
        { type: "approve", title: "Check the translation" },
        { type: "save", title: "Save as Word", to: "file", name: "translation.docx" },
      ],
    },
    {
      name: "Essay feedback", description: "Reads an essay and gives feedback like a teacher would: what works, what to fix first, and line-level notes. It doesn't rewrite it for you.", inputLabel: "What is the assignment? (optional)",
      steps: [
        { type: "files", title: "Pick the essay", source: "pick" },
        { type: "ask", title: "Give feedback", model: "auto", prompt: "You are a helpful, honest writing teacher. The assignment: {{input}}\n\nGive feedback on the essay below, without rewriting it:\n\n## What works\n2 or 3 points.\n\n## Fix these first\nThe 3 most important problems (argument, structure, evidence), each with a concrete suggestion.\n\n## Line by line\nUp to 8 specific sentences quoted, with what to change and why.\n\n## Score\nA fair score out of 10 with one sentence on why.\n\nEssay:\n{{previous}}" },
        { type: "save", title: "Save as a chat", to: "chat" },
      ],
    },
    {
      name: "Lecture notes", description: "Writes down a recording (a lecture, a meeting) on this computer, then makes clear notes, the key terms and a few questions to check yourself.", inputLabel: "",
      steps: [
        { type: "files", title: "Pick the recording", source: "pick" },
        { type: "ask", title: "Make the notes", model: "auto", prompt: "Below is a transcript of a recording (it can have mistakes). Write clear study notes from it:\n\n## Summary\n3 to 5 sentences.\n\n## Notes\nThe main points as a list, in order, with the time they came up like [12:30].\n\n## Key terms\nEach term with a one-line meaning.\n\n## Check yourself\n5 short questions, then their answers.\n\n{{previous}}" },
        { type: "save", title: "Save as a chat", to: "chat" },
      ],
    },
    {
      name: "Watch a page", description: "Reads a web page and, when it changed since the last run, sums up what it says now. Give it a schedule in Edit to check it every day.", inputLabel: "The page's address (https://…)",
      steps: [
        { type: "page", title: "Read the page", url: "{{input}}", onlyChanged: true },
        { type: "ask", title: "Sum it up", model: "auto", prompt: "Here is the text of a web page as it is now. Sum up what it says in a few short lines, starting with anything that looks new or time-sensitive (dates, prices, announcements).\n\n{{previous}}" },
        { type: "save", title: "Save as a chat", to: "chat" },
      ],
    },
    {
      name: "Weekly review", description: "Looks at what you worked on this week (your chats) and your open tasks, then writes a short review and what to do next week.", inputLabel: "",
      steps: [
        { type: "text", title: "This week", text: "Chats this week:\n{{week}}\n\nOpen tasks:\n{{tasks}}" },
        { type: "ask", title: "Write the review", model: "auto", prompt: "Here is what I worked on this week and my open tasks:\n\n{{previous}}\n\nWrite a short weekly review: what I got done or worked on (grouped by project), anything that looks stuck or late, and the 3 most important things for next week. Be encouraging and brief." },
        { type: "save", title: "Save as a chat", to: "chat" },
      ],
    },
    {
      name: "Notes to tasks", description: "Turns meeting or class notes into tasks with due dates, added to a project after you check them. Pick the project in Edit.", inputLabel: "Paste your notes",
      steps: [
        { type: "ask", title: "Find the tasks", model: "auto", prompt: "Today is {{today}}. List every task, to-do or deadline in the notes below, one per line, starting with \"- \". Write each as a short action. When a date is given or clear, end the line with (due YYYY-MM-DD). Write nothing else.\n\nNotes:\n{{input}}" },
        { type: "approve", title: "Check the tasks" },
        { type: "save", title: "Add to the project's tasks", to: "tasks" },
      ],
    },
    {
      name: "Study plan", description: "Makes a day-by-day plan up to a test or deadline and adds each session to a project's tasks with its date, after you check it. Pick the project in Edit.", inputLabel: "What's the test, when is it, and what's on it?",
      steps: [
        { type: "ask", title: "Plan the sessions", model: "auto", prompt: "Today is {{today}}. Make a study plan from today up to this test or deadline: {{input}}\n\nSpread the topics over the days left, with short sessions (30 to 60 minutes), review sessions for earlier topics, and a practice test two days before. Write one session per line, starting with \"- \", as a short action (like \"Practice factoring problems, 45 min\"), and end each line with (due YYYY-MM-DD). Write nothing else." },
        { type: "approve", title: "Check the plan" },
        { type: "save", title: "Add to the project's tasks", to: "tasks" },
      ],
    },
    {
      name: "Coding", description: "Plans a change with you, then hands it to New Horizon Coder, which edits the files and runs the tests.", inputLabel: "What should be built or fixed?",
      steps: [
        { type: "ask", title: "Plan it", model: "auto", prompt: "Make a short, numbered plan for this coding task: what to look at, what to change and how to check it works. No code yet.\n\nTask: {{input}}" },
        { type: "approve", title: "Agree the plan" },
        { type: "coder", title: "Hand to Coder", task: "{{input}}\n\nFollow this plan:\n{{previous}}" },
      ],
    },
  ];

  // ---------------- running ----------------
  /** The chats used in the last 7 days ({{week}}): title, project and first question, newest first. Private chats
   *  and other projects that keep to this computer aren't listed (the steps may go to a cloud model). */
  function weekText(run) {
    const since = Date.now() - 7 * 864e5;
    const when = (c) => (typeof chatTime === "function" ? chatTime(c) : 0);
    const lines = [];
    for (const c of [...chats].sort((a, b) => when(b) - when(a))) {
      if (when(c) < since) break;
      if (!c.items?.length || c.private) continue;
      const p = c.project ? projects.find((x) => x.id === c.project) : null;
      if (p?.localOnly && p.id !== run.project) continue;
      // Another project that asks before its files go to a cloud model isn't listed (the steps may use one).
      if (p && p.id !== run.project && ((p.files || []).length || (p.memory || []).some((m) => m.status !== "proposed") || (typeof fdLoad === "function" && typeof FOLDER_PROJECTS_KEY !== "undefined" && fdLoad(FOLDER_PROJECTS_KEY)[p.id]))) continue;
      if (run.project && c.project !== run.project) continue;
      const q = c.items.find((it) => it.role === "user" && typeof it.content === "string")?.content.replace(/\s+/g, " ").trim().slice(0, 160) || "";
      lines.push(`- ${c.title}${p ? ` (${p.name})` : ""}, ${new Date(when(c)).toLocaleDateString(undefined, { weekday: "short" })}: ${q}`);
      if (lines.length >= 40) break;
    }
    return lines.length ? lines.join("\n") : "No chats in the last 7 days.";
  }

  /** Open project tasks as lines, soonest due first ({{tasks}}): the workflow's project only, if it has one. */
  function tasksText(run) {
    const list = [];
    for (const p of projects) {
      if (run.project && p.id !== run.project) continue;
      // Another project that keeps to this computer isn't listed (the steps may go to a cloud model).
      if (!run.project && p.localOnly) continue;
      if (p.archived && p.id !== run.project) continue; // a finished project's leftovers aren't today's plan
      for (const t of p.tasks || []) if (!t.done) list.push({ p, t });
    }
    if (!list.length) return "No open tasks.";
    list.sort((a, b) => (a.t.due || "9999").localeCompare(b.t.due || "9999"));
    const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    return `Today is ${today}.\n` + list.map(({ p, t }) => `- ${t.text} (${p.name}${t.due ? `, ${window.NHProjects?.dueWords(t.due).text.toLowerCase() || `due ${t.due}`}` : ", no date"})`).join("\n");
  }

  /** {{input}}, {{previous}} and {{step N}} in `text`. */
  function fill(text, run, i) {
    return String(text || "").replace(/\{\{\s*(input|previous|tasks|today|week|step\s*(\d+))\s*\}\}/gi, (_, what, n) => {
      if (/^input$/i.test(what)) return run.input || "";
      if (/^week$/i.test(what)) return weekText(run);
      if (/^today$/i.test(what)) { const d = new Date(); return `${d.toLocaleDateString(undefined, { weekday: "long" })}, ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
      if (/^tasks$/i.test(what)) return tasksText(run);
      if (/^previous$/i.test(what)) {
        // A check's verdict isn't a result to work on: {{previous}} after it is the step before it.
        for (let k = i - 1; k >= 0; k--) if (run.steps[k].output != null && run.def?.[k]?.type !== "check") return run.steps[k].output;
        return "";
      }
      const s = run.steps[Number(n) - 1];
      return s?.output ?? "";
    });
  }

  /** The route a step asks for: "local", a cloud key, "auto" (routing decides) or "current". */
  function routeFor(step, prompt, run) {
    const m = step.model || "current";
    if (m === "local") return { route: "local", name: (engine.local || engine).name || "this computer" };
    if (m.startsWith("cloud:")) {
      const c = window.NHRoute?.byKey(m);
      if (!c) throw new Error("That cloud model isn't set up any more. Pick another model for this step.");
      return { route: { provider: c.provider, model: c.model, providerName: c.providerName }, name: c.name };
    }
    if (m === "auto" && window.NHRoute) {
      const d = NHRoute.decide({ text: prompt, history: 0, project: run.project });
      if (!d.key) return { route: "local", name: "this computer", why: d.why };
      const c = NHRoute.byKey(d.key);
      return { route: { provider: c.provider, model: c.model, providerName: c.providerName }, name: c.name, why: d.why };
    }
    if (engine.cloud) return { route: { provider: engine.cloud.provider, model: engine.cloud.model, providerName: engine.cloud.providerName }, name: engine.name };
    return { route: "local", name: modelName() };
  }

  /** How many characters of a file fit one answer of the model this step uses (its reply is about as long). */
  function pieceSize(step, prompt, run) {
    const { route } = routeFor(step, prompt, run);
    const loc = engine.local || engine;
    const ctx = route !== "local" ? (NHRoute.byKey(`cloud:${route.provider}/${route.model}`)?.context || 128000) : (loc.context || 4096);
    const out = Math.min(4000, Math.floor(ctx / 3)) * 3.2 * 0.7; // the answer's room, with some to spare
    const inn = ctx * 0.6 * 3.2 - prompt.length; // what the question may hold besides the prompt
    return Math.max(800, Math.floor(Math.min(out, inn)));
  }
  /** Text in pieces of at most `size` characters, split between paragraphs (or lines, or words) where it can. */
  function piecesOf(text, size) {
    const t = String(text || "");
    if (t.length <= size) return [t];
    const out = [];
    let rest = t;
    while (rest.length > size) {
      let at = rest.lastIndexOf("\n\n", size);
      if (at < size * 0.5) at = rest.lastIndexOf("\n", size);
      if (at < size * 0.5) at = rest.lastIndexOf(" ", size);
      if (at < size * 0.5) at = size;
      out.push(rest.slice(0, at).trim());
      rest = rest.slice(at);
    }
    if (rest.trim()) out.push(rest.trim());
    return out;
  }

  async function askStep(step, run, i, signal) {
    // 0.8: once for each line of the step before (a list of topics, names, questions): {{item}} is the line.
    if (step.eachLine) {
      let prev = "";
      for (let k = i - 1; k >= 0; k--) if (run.steps[k].output != null && run.def?.[k]?.type !== "check") { prev = String(run.steps[k].output); break; }
      // A list's lines when it has some (an intro line or a heading isn't an item); else every line with words.
      const lines = prev.split("\n");
      const listed = lines.filter((l) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(l));
      const items = (listed.length ? listed : lines.filter((l) => l.trim() && !/^\s*#/.test(l) && !/:\s*$/.test(l)))
        .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean).slice(0, 30);
      if (!items.length) throw new Error("\"Once for each line\" needs a list in the step before it, one item per line.");
      const outs = [];
      for (const [n, item] of items.entries()) {
        if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
        run.steps[i].note = `Line ${n + 1} of ${items.length}: ${item.slice(0, 60)}`;
        redrawRun();
        const one = { ...step, eachLine: false, each: false, filled: true, prompt: fill(step.prompt, run, i).replace(/\{\{\s*item\s*\}\}/gi, () => item) };
        outs.push(await askStep(one, run, i, signal));
      }
      run.steps[i].note = `${items.length} line${items.length > 1 ? "s" : ""}`;
      if (!outs.some((o) => o.includes("\n"))) return outs.join("\n");
      return outs.map((o, n) => `### ${items[n]}\n${o}`).join("\n\n");
    }
    if (step.each) {
      let files = null;
      for (let k = i - 1; k >= 0 && !files; k--) if (run.steps[k].files) files = run.steps[k].files;
      if (!files) throw new Error("\"Once for each file\" needs a Read files step before it.");
      const outs = [];
      for (const [n, f] of files.entries()) {
        if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
        run.steps[i].note = `File ${n + 1} of ${files.length}: ${f.name}`;
        redrawRun();
        // Fill {{input}} and the rest first, so text inside a file is never read as a placeholder.
        const base = fill(step.prompt, run, i).replace(/\{\{\s*name\s*\}\}/gi, () => f.name);
        // 0.8 `pieces` (a translation: the answer is as long as the file): a file longer than the model can
        // answer in one go is sent in pieces, split between paragraphs, and the answers are joined.
        const parts = step.pieces ? piecesOf(f.text, pieceSize(step, base, run)) : [f.text];
        const got = [];
        for (const [m, part] of parts.entries()) {
          if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
          if (parts.length > 1) { run.steps[i].note = `File ${n + 1} of ${files.length}: ${f.name}, part ${m + 1} of ${parts.length}`; redrawRun(); }
          got.push(await askStep({ ...step, each: false, eachLine: false, pieces: false, filled: true, prompt: base.replace(/\{\{\s*file\s*\}\}/gi, () => part) }, run, i, signal));
        }
        outs.push(got.join("\n\n"));
      }
      run.steps[i].note = `${files.length} file${files.length > 1 ? "s" : ""}`;
      // One line each (a table's rows) are joined as lines; longer answers get the file's name over them.
      if (!outs.some((o) => o.includes("\n"))) return outs.join("\n");
      return outs.map((o, n) => `### ${files[n].name}\n${o}`).join("\n\n");
    }
    const prompt = step.filled ? String(step.prompt || "") : fill(step.prompt, run, i);
    const { route, name, why } = routeFor(step, prompt, run);
    const loc = engine.local || engine;
    const cloud = route !== "local";
    const ctx = cloud ? (NHRoute.byKey(`cloud:${route.provider}/${route.model}`)?.context || 128000) : (loc.context || 4096);
    const room = Math.floor(ctx * 0.6 * 3.2);
    const text = prompt.length > room ? prompt.slice(0, room) + "\n\n[cut: too long for this model]" : prompt;
    const body = { messages: [{ role: "user", content: text }], max_tokens: Math.min(4000, Math.floor(ctx / 3)), temperature: 0.4, stream: false };
    if (!cloud) {
      if (loc.tools) body.chat_template_kwargs = { enable_thinking: false };
      const tr = window.NHAsk?.traits(loc.model);
      if (tr?.stop?.length) body.stop = [...tr.stop];
      if (!baseUrl) throw new Error("The model on this computer isn't ready yet.");
    }
    run.steps[i].note = `${name}${why ? ` · ${why}` : ""}`;
    const res = await NHAsk.post(body, signal, { route: cloud ? route : "local", purpose: "workflow", project: run.project || null, quiet: true });
    if (!res.ok) throw await engineError(res);
    const j = await res.json();
    return String(j.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  }

  /**
   * Whether the run goes on: {pass, why}. "contains" looks for words in the text (any of them, one per line);
   * "empty" goes on when there is any text; "ask" has a model answer a yes-or-no question about the text.
   */
  async function checkStep(step, run, i, signal) {
    const textOf = fill(step.of || "{{previous}}", run, i);
    const how = step.how || "contains";
    if (how === "empty") return textOf.trim() ? { pass: true, why: "There is something to work on." } : { pass: false, why: "Nothing to work on, so the run ends here." };
    if (how === "contains") {
      const words = String(step.words || "").split(/\n|,/).map((w) => w.trim().toLowerCase()).filter(Boolean);
      if (!words.length) throw new Error("Add the words to look for in this step.");
      const hit = words.find((w) => textOf.toLowerCase().includes(w));
      const pass = step.not ? !hit : !!hit;
      return { pass, why: hit ? `Found "${hit}"${pass ? ", so it goes on." : ", so the run ends here."}` : `None of the words were found${pass ? ", so it goes on." : ", so the run ends here."}` };
    }
    const question = fill(step.question || "", run, i).trim();
    if (!question) throw new Error("Write the yes-or-no question for this step.");
    const ans = await askStep({ model: step.model || "auto", prompt: `${question}\n\nAnswer with one word, yes or no, then one short sentence saying why.\n\nThe text:\n${textOf}`, filled: true }, run, i, signal);
    const yes = /^\W*(yes|ja|oui|sí|si)(?![\wà-ÿ])/i.test(ans);
    const no = /^\W*(no|nein|non)(?![\wà-ÿ])/i.test(ans);
    if (!yes && !no) throw new Error(`The model didn't answer yes or no: ${ans.slice(0, 200)}`);
    return { pass: step.not ? no : yes, why: ans.slice(0, 400) + ((step.not ? no : yes) ? "" : "\n\nSo the run ends here.") };
  }

  async function webStep(step, run, i) {
    if (!T?.invoke) throw new Error("Web search works in the New Horizon app.");
    const st = await T.invoke("web_search_get").catch(() => null);
    if (!st?.enabled) throw new Error("Web search is off. Turn it on in Settings (Tools and plugins), then retry this step.");
    const q = fill(step.query || "{{input}}", run, i).slice(0, 300);
    const d = await T.invoke("web_search", { query: q, pages: 3, pageChars: 1500 });
    const list = d?.results || [];
    if (!list.length) return "No results.";
    return list.map((r, k) => `[${k + 1}] ${r.title || ""} (${r.url || ""})\n${(r.text || r.snippet || "").trim()}`).join("\n\n");
  }

  /** A short fingerprint of a page's text, to see whether it changed since the last run. */
  function stamp(t) {
    let h = 2166136261;
    const s = String(t).replace(/\s+/g, " ").trim();
    for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36) + ":" + s.length;
  }
  /** 0.8: one public https page's text (websearch.rs web_page). With `changed`, it also says whether the
   *  page changed since this workflow last read it ({text, same}). */
  async function pageStep(step, run, i) {
    if (!T?.invoke) throw new Error("Reading web pages works in the New Horizon app.");
    const st = await T.invoke("web_search_get").catch(() => null);
    if (!st?.enabled) throw new Error("Web search is off. Turn it on in Settings (Tools and plugins), then retry this step.");
    const url = fill(step.url || "{{input}}", run, i).trim().split(/\s+/)[0] || "";
    if (!/^https:\/\//i.test(url)) throw new Error("Give the page's address, starting with https://");
    const text = String(await T.invoke("web_page", { url, chars: 12000 }) || "").trim();
    if (text.length < 40) throw new Error("That page has no text New Horizon can read (it may need a sign-in or run in a browser only).");
    const wf = flows.find((f) => f.id === run.flow);
    const key = `${i}|${url}`;
    const now = stamp(text);
    const before = wf?.pageSeen?.[key];
    // Kept as seen only once the run ends as done (a failed summary is tried again at the next run).
    run.pageSeen = { ...(run.pageSeen || {}), [key]: now };
    return { text: `${url}\n\n${text}`, same: before === now, first: !before };
  }

  function pickFiles() {
    return new Promise((resolve) => {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.multiple = true;
      inp.accept = ".txt,.md,.csv,.json,.html,.htm,.xml,.pdf,.docx,.odt,.rtf,.xlsx,.pptx,.mp3,.m4a,.wav,.ogg,.oga,.opus,.webm,.flac,.aac,.log,.yml,.yaml";
      inp.onchange = () => resolve([...inp.files]);
      inp.addEventListener("cancel", () => resolve([])); // the chooser was closed with nothing picked
      window.addEventListener("focus", () => setTimeout(() => { if (!inp.files?.length) resolve([]); }, 800), { once: true });
      inp.click();
    });
  }
  async function filesStep(step, run, i, signal) {
    // The files whose arrival started the run (a workflow that watches a folder); picked when run by hand.
    if (step.source === "new" && run.newFiles?.length) {
      run.steps[i].files = run.newFiles.map((f) => ({ name: f.name, text: f.text }));
      run.steps[i].note = `${run.newFiles.length} new file${run.newFiles.length > 1 ? "s" : ""}`;
      return run.newFiles.map((f) => `=== ${f.name} ===\n${f.text}`).join("\n\n");
    }
    if (step.source === "folder") {
      if (!T?.invoke) throw new Error("Folders work in the New Horizon app.");
      if (!step.folder) throw new Error("Choose the folder for this step (read it once with Ask a folder).");
      const q = fill(step.query || "{{input}}", run, i).slice(0, 400);
      const hits = await T.invoke("folder_search", { path: step.folder, query: q, maxChars: 14000, k: 14 });
      if (!hits.length) return "Nothing in the folder matched.";
      run.steps[i].files = hits.map((h) => ({ name: `${h.rel}${h.line ? `:${h.line}` : ""}`, text: h.text }));
      return hits.map((h, n) => `[${n + 1}] ${h.rel}${h.line ? `, line ${h.line}` : ""}\n${h.text}`).join("\n\n");
    }
    if (run.auto && (step.source || "pick") !== "folder") {
      // Nobody is there to pick files for a run that started by itself.
      if (step.source === "new") throw new Error("This step reads the new files that started the run, and this run wasn't started by new files in its folder.");
      if (step.source !== "project") throw new Error("This step asks you to pick files, so it can't run by itself. Run the workflow from Workflows instead.");
    }
    if (step.source === "project") {
      const p = projects.find((x) => x.id === run.project);
      if (!p?.files?.length) throw new Error("Pick a project with reference files for this workflow (its settings), or let it ask for files.");
      run.steps[i].files = p.files.map((f) => ({ name: f.name, text: f.text }));
      return p.files.map((f) => `=== ${f.name} ===\n${f.text}`).join("\n\n");
    }
    const list = await pickFiles();
    if (!list.length) throw new Error("No files were picked.");
    const { files, note } = await readTextFiles(list.slice(0, 20), 400000, signal);
    if (!files.length) throw new Error(note || "Those files couldn't be read.");
    run.steps[i].files = files.map((f) => ({ name: f.name, text: f.text }));
    return files.map((f) => `=== ${f.name} ===\n${f.text}`).join("\n\n");
  }

  async function toolStep(step, run, i, signal, card) {
    if (!T?.invoke) throw new Error("Plugins work in the New Horizon app.");
    const server = step.server, tool = step.tool;
    if (!server || !tool) throw new Error("Choose the plugin and tool for this step.");
    // A plugin turned off for the run's project (its page) doesn't run in its workflows either.
    const proj = run.project ? projects.find((p) => p.id === run.project) : null;
    if ((proj?.pluginsOff || []).includes(server)) throw new Error(`${window.nhPluginNames?.[server] || server} is turned off for the project ${proj.name}. Turn it on on the project's page, or pick another project for this workflow.`);
    let args;
    try { args = JSON.parse(fill(step.args || "{}", run, i)); } catch { throw new Error("The tool's arguments aren't valid JSON after filling in the results. Check the step."); }
    if (!pluginTools.some((x) => x.server === server && x.tool === tool) && typeof startPlugins === "function") await startPlugins([server]);
    const safe = window.nhPluginSafe?.(server, tool);
    if (!safe) {
      const ok = await approval(card, `Allow ${window.nhPluginNames?.[server] || server} to run ${tool}?`, JSON.stringify(args, null, 2), signal, null, i);
      if (!ok) { window.NHActivity?.log({ server, tool, outcome: "denied" }); throw new Error("You didn't allow the plugin."); }
    }
    const grant = safe ? null : await T.invoke("mcp_grant", { server, tool, args, always: false });
    // Logged for Extensions (activity.js): which plugin ran and how it ended, not what it was sent.
    try {
      const out = String(await T.invoke("mcp_call", { server, tool, args, grant }));
      window.NHActivity?.log({ server, tool, outcome: safe ? "lookup" : "allowed" });
      return out;
    } catch (e) {
      window.NHActivity?.log({ server, tool, outcome: "failed" });
      throw e;
    }
  }

  /**
   * A yes or no in the run view (drawn by runPage, so it survives leaving the page and coming back):
   * resolves true for Allow, {text} for Continue (with the text as changed), false for Deny or Stop.
   */
  function approval(_card, question, detail, signal, editable, i) {
    return new Promise((resolve) => {
      const done = (v) => {
        signal?.removeEventListener("abort", stop);
        if (running) { running.wait = null; running.ask = null; }
        resolve(v);
      };
      const stop = () => done(false);
      signal?.addEventListener("abort", stop, { once: true });
      if (running) { running.wait = done; running.ask = { i, question, detail, editable }; }
      redrawRun();
    });
  }
  /** The open question of a running workflow, under its step. */
  function askBox(ask) {
    const box = el("div", "x-card");
    box.style.margin = "0 14px 12px";
    box.appendChild(el("h3", null, ask.question));
    let area = null;
    if (ask.editable != null) {
      area = el("textarea", "text-in");
      area.rows = 12;
      area.style.width = "100%";
      area.value = ask.editable;
      area.oninput = () => { ask.editable = area.value; }; // kept when the page is left and drawn again
      box.appendChild(area);
    } else if (ask.detail) {
      const pre = el("pre", null, ask.detail.slice(0, 20000));
      pre.style.whiteSpace = "pre-wrap";
      box.appendChild(pre);
    }
    const bar = el("div", "btn-row");
    const yes = el("button", "btn-primary small", ask.editable != null ? "Continue" : "Allow"); yes.type = "button";
    const no = el("button", "btn-outline small", ask.editable != null ? "Stop here" : "Deny"); no.type = "button";
    yes.onclick = () => running?.wait?.(area ? { text: area.value } : true);
    no.onclick = () => running?.wait?.(false);
    bar.append(yes, no);
    box.appendChild(bar);
    return box;
  }

  /** The tasks in a model's list: lines starting with -, * or a number; "(due 2027-01-15)" sets the date. */
  function tasksFrom(text) {
    const out = [];
    for (const raw of String(text || "").split("\n")) {
      const m = raw.match(/^\s*(?:[-*•]|\d+[.)])\s+(?:\[[ xX]?\]\s*)?(.+?)\s*$/);
      if (!m) continue;
      let t = m[1].replace(/\*\*/g, "").trim();
      let due;
      const d = t.match(/\(?\s*(?:due|by)?:?\s*(\d{4}-\d{2}-\d{2})\s*\)?\s*$/i);
      if (d) { due = d[1]; t = t.slice(0, d.index).replace(/[\s,;:-]+$/, ""); }
      if (t.length >= 2) out.push({ text: t.slice(0, 200), due });
      if (out.length >= 50) break;
    }
    return out;
  }

  async function saveStep(step, run, i) {
    const text = fill("{{previous}}", run, i);
    const wf = flows.find((f) => f.id === run.flow);
    switch (step.to) {
      case "file": {
        let name = fill(step.name || `${wf?.name || "result"}.txt`, run, i).replace(/[\\/:*?"<>|]+/g, " ").trim() || "result.txt";
        if (!T?.invoke || window.NH_WEB) name = name.replace(/\.xlsx$/i, ".csv").replace(/\.docx$/i, ".md"); // the browser version: CSV and Markdown
        if (/\.xlsx$/i.test(name)) { // 0.8: an Excel file from the result's tables, or its CSV (docx.js)
          if (!window.NHDocx) throw new Error("Excel files can be saved in the New Horizon app.");
          const tables = NHDocx.tablesIn(text);
          const csv = tables.length ? null : NHDocx.csvRows(text);
          if (!tables.length && !csv) throw new Error("The step before gave no table to save. Ask it for a Markdown table or CSV.");
          const ok = await NHDocx.save(name, NHDocx.xlsx(tables.length ? tables.map((rows, k) => ({ name: `Table ${k + 1}`, rows })) : [{ name: "Sheet1", rows: csv }]));
          return ok === false ? "Not saved." : `Saved as ${name}.`;
        }
        if (/\.docx$/i.test(name)) { // 0.8: a Word document (docx.js)
          if (!window.NHDocx) throw new Error("Word files can be saved in the New Horizon app.");
          const ok = await NHDocx.save(name, NHDocx.doc(name.replace(/\.docx$/i, "")).markdown(text));
          return ok === false ? "Not saved." : `Saved as ${name}.`;
        }
        const body = /\.csv$/i.test(name) ? text.replace(/^```[a-z]*\n?|\n?```$/gim, "").trim() + "\n" : text;
        const ok = await saveText(name, body);
        return ok === false ? "Not saved." : `Saved as ${name}.`;
      }
      case "memory": {
        const p = projects.find((x) => x.id === run.project);
        if (!p) throw new Error("This workflow isn't tied to a project, so there is no project memory to add to.");
        p.memory = [...(p.memory || []), { id: uid(), kind: "fact", text: text.slice(0, 300), status: "proposed", ts: Date.now() }];
        window.NHProjects?.log(p, `Workflow "${run.name}" proposed a memory item`);
        saveProjects();
        return `Added to ${p.name}'s memory, waiting for your OK on the project page.`;
      }
      case "tasks": {
        // One task for each list line ("- Do this (due 2027-01-15)"), added to the workflow's project.
        const p = projects.find((x) => x.id === run.project);
        if (!p) throw new Error("This workflow isn't tied to a project, so there is no task list to add to. Pick its project in Edit.");
        const got = tasksFrom(text);
        if (!got.length) return "No tasks found in the result.";
        const have = new Set((p.tasks || []).map((t) => t.text.toLowerCase()));
        const fresh = got.filter((t) => { const k = t.text.toLowerCase(); if (have.has(k)) return false; have.add(k); return true; });
        p.tasks = [...(p.tasks || []), ...fresh.map((t) => ({ id: uid(), text: t.text, done: false, ts: Date.now(), due: t.due }))];
        if (fresh.length) window.NHProjects?.log(p, `Workflow "${run.name}" added ${fresh.length} task${fresh.length > 1 ? "s" : ""}`);
        saveProjects();
        return fresh.length ? `Added ${fresh.length} task${fresh.length > 1 ? "s" : ""} to ${p.name}${got.length > fresh.length ? ` (${got.length - fresh.length} were there already)` : ""}.` : `All ${got.length} tasks were in ${p.name} already.`;
      }
      case "clipboard":
        return (await copyText(text)) ? "Copied." : "Couldn't copy.";
      default: {
        const c = { id: Date.now().toString(36), title: `${run.name}: ${(run.input || "").slice(0, 36)}`.trim(), mode: "chat", items: [], context: [], project: run.project || undefined };
        if (run.input) c.items.push({ ts: Date.now(), role: "user", content: run.input });
        c.items.push({ ts: Date.now(), role: "assistant", content: text, model: `Workflow: ${run.name}` });
        c.ts = Date.now(); // the chat list's Today
        chats.unshift(c);
        saveChats();
        renderList();
        run.chat = c.id;
        return "Saved as a chat.";
      }
    }
  }

  async function coderStep(step, run, i, signal) {
    const task = fill(step.task || "{{previous}}", run, i);
    // A run that started by itself doesn't take over the chat while the person may be busy: it waits.
    if (run.auto) {
      run.steps[i].state = "waiting";
      redrawRun();
      setToast(`The workflow "${run.name}" is waiting for your OK to hand a task to Coder. Open it under Workflows → History.`, 12000);
      const ok = await approval(null, "Hand this to Coder now? It opens Workspace mode in the chat.", task, signal, null, i);
      run.steps[i].state = "running";
      if (!ok) throw new Error("Not handed to Coder.");
    }
    if (els.prompt.value.trim() && els.prompt.value.trim() !== task.trim() && !confirm("Your message box has text in it. Replace it with the Coder task?")) throw new Error("Not handed to Coder: the message box had your text in it.");
    NHShell.go("chat");
    if (mode !== "work" && typeof setMode === "function") await setMode("work");
    if (mode !== "work") throw new Error("Coder needs Workspace mode (New Horizon Pro or a bigger model, or a cloud model with tools).");
    els.prompt.value = task;
    els.prompt.dispatchEvent(new Event("input", { bubbles: true }));
    if (!folder) {
      setToast("Choose the folder to work in, then press Send.", 8000);
      return "Handed to Coder: choose the folder, then press Send.";
    }
    setToast("The task is in the message box: check it, then press Send.", 8000);
    return "Handed to Coder.";
  }

  /** Runs `run` from step `from` (0 to start; a retry starts at the failed step). */
  async function execute(run, from = 0) {
    if (running) { setToast("Another workflow is running. Stop it first.", 5000); return; }
    const abort = new AbortController();
    running = { run, abort, wait: null };
    // Stop ends the step being waited for, even one that never answers (a file picker that didn't open, a
    // plugin or web call that hangs): without it the run stayed "running" and every other run was refused.
    const stopped = new Promise((_, no) => abort.signal.addEventListener("abort", () => no(new DOMException("Stopped", "AbortError")), { once: true }));
    stopped.catch(() => {});
    const until = (p) => Promise.race([p, stopped]);
    run.state = "running";
    run.ended = null;
    saveRuns();
    redrawRun();
    try {
      for (let i = from; i < run.steps.length; i++) {
        const s = run.steps[i];
        const def = run.def[i];
        s.state = "running";
        s.error = null;
        s.started = Date.now();
        redrawRun();
        const card = document.querySelector(`.run-step[data-i="${i}"]`) || document.body;
        try {
          if (def.type === "ask") s.output = await until(askStep(def, run, i, abort.signal));
          else if (def.type === "web") s.output = await until(webStep(def, run, i));
          else if (def.type === "page") {
            const r = await until(pageStep(def, run, i, abort.signal));
            s.output = r.text;
            if (def.onlyChanged && r.same) {
              // Unchanged since the last run: the run ends here as done, like a check that didn't pass.
              s.output = "The page hasn't changed since the last run, so the workflow stopped here.";
              s.state = "done";
              for (let k = i + 1; k < run.steps.length; k++) run.steps[k].state = "skipped";
              run.endedEarly = true;
              break;
            }
          }
          else if (def.type === "knowledge") {
            // Your chats, memory, project files and folders (knowledge.js), answered with sources.
            if (!window.NHKnowledge?.answerText) throw new Error("Knowledge isn't available here.");
            const q = fill(def.question || "{{input}}", run, i).trim();
            if (!q) throw new Error("Write the question for this step.");
            s.output = await until(NHKnowledge.answerText(q, abort.signal, run.project || null));
          }
          else if (def.type === "files") s.output = await until(filesStep(def, run, i, abort.signal));
          else if (def.type === "text") s.output = fill(def.text || "", run, i);
          else if (def.type === "tool") s.output = await until(toolStep(def, run, i, abort.signal, card));
          else if (def.type === "approve") {
            s.state = "waiting";
            if (run.auto) setToast(`The workflow "${run.name}" is waiting for your OK. Open it under Workflows → History.`, 12000);
            const prev = fill("{{previous}}", run, i);
            const r = await approval(card, def.message || "Look it over. Change anything you like, then continue.", null, abort.signal, prev, i);
            if (!r) { s.state = "stopped"; run.state = "stopped"; break; }
            s.output = r.text;
          } else if (def.type === "check") {
            const r = await until(checkStep(def, run, i, abort.signal));
            s.output = r.why;
            if (!r.pass) {
              // Not a failure: the run ends here, as the workflow says, and the steps after it are skipped.
              s.state = "done";
              for (let k = i + 1; k < run.steps.length; k++) run.steps[k].state = "skipped";
              run.endedEarly = true;
              break;
            }
          } else if (def.type === "coder") s.output = await until(coderStep(def, run, i, abort.signal));
          else if (def.type === "save") s.output = await until(saveStep(def, run, i));
          if (abort.signal.aborted) throw new DOMException("Stopped", "AbortError");
          s.state = "done";
        } catch (e) {
          if (e?.name === "AbortError" || abort.signal.aborted) { s.state = "stopped"; run.state = "stopped"; break; }
          s.state = "failed";
          s.error = e?.message || String(e);
          run.state = "failed";
          break;
        } finally {
          s.ended = Date.now();
          saveRuns();
          redrawRun();
        }
      }
      if (run.state === "running") run.state = "done";
      if (run.state === "done" && run.pageSeen) {
        const wf = flows.find((f) => f.id === run.flow);
        if (wf) { wf.pageSeen = { ...(wf.pageSeen || {}), ...run.pageSeen }; saveFlows(); }
      }
      if (run.state === "done") {
        // Kept until then: Retry after a failure needs the new files, and marks the pages seen once it ends.
        delete run.pageSeen;
        delete run.newFiles; // the files step keeps what it read; no second copy in the history
      }
      // A finished run keeps the names of the files it read, not their text again (its outputs have it).
      if (run.state === "done") for (const st of run.steps) if (st.files) st.files = st.files.map((f) => ({ name: f.name }));
    } finally {
      run.ended = Date.now();
      running = null;
      saveRuns();
      const p = projects.find((x) => x.id === run.project);
      if (p) { window.NHProjects?.log(p, `Workflow "${run.name}" ${run.state === "done" ? "finished" : run.state}`); saveProjects(); }
      redrawRun();
      if ((run.state === "done" && !run.endedEarly) || run.state === "failed") window.NHAttend?.done();
    }
  }

  /** Run a workflow, asking first for what it should work on when its steps use {{input}}. */
  function ask(wf) {
    const needs = wf.steps.some((s) => /\{\{\s*input\s*\}\}/i.test(JSON.stringify(s)));
    const input = needs ? prompt(wf.inputLabel || "What should it work on?") : "";
    if (needs && input == null) return null;
    return start(wf, input);
  }

  /** What an imported workflow sends out of the app, in words, or "" when it sends nothing. */
  function outgoing(wf) {
    const out = [];
    for (const s of wf.steps || []) {
      if (s.type === "page") out.push(`reads the page ${String(s.url || "{{input}}").slice(0, 200)}`);
      else if (s.type === "web") out.push(`searches the web for ${String(s.query || "{{input}}").slice(0, 120)}`);
      else if (s.type === "tool" || s.type === "plugin") out.push(`uses the plugin tool ${String(s.tool || s.server || "").slice(0, 80)}${s.server && s.tool ? ` (${String(s.server).slice(0, 40)})` : ""}`);
      else if (s.type === "coder") out.push("hands a task to Coder, which can change files in a folder");
    }
    return [...new Set(out)].join("\n- ");
  }
  /** An imported workflow was written by someone else: before its first run, show what it sends where. */
  function okToRun(wf) {
    if (!wf.imported) return true;
    const out = outgoing(wf);
    if (out && !confirm(`"${wf.name}" came from a file. Before it runs the first time, check what it does:\n- ${out}\n\nText from earlier steps (your files, answers or input) can go into these addresses and searches. Run it?`)) return false;
    delete wf.imported;
    saveFlows();
    return true;
  }

  function start(wf, input) {
    if (!okToRun(wf)) return null;
    if (running) {
      setToast("Another workflow is running. Stop it first, or wait for it to finish.", 6000);
      view = { kind: "run", id: running.run.id };
      NHShell.go("workflows", view);
      return null;
    }
    const run = {
      id: uid(), flow: wf.id, name: wf.name, input: input || "", project: wf.project || null, started: Date.now(), state: "running",
      def: clone(wf.steps), steps: wf.steps.map((s) => ({ title: s.title || TYPES[s.type], type: s.type, state: "waiting-to-run", output: null })),
    };
    runs.unshift(run);
    view = { kind: "run", id: run.id };
    NHShell.go("workflows", view);
    execute(run, 0);
    return run;
  }

  // ---------------- pages ----------------
  NHShell.register("workflows", {
    title: (v) => {
      const x = v || view;
      if (x.kind === "edit") return x.id ? `Edit: ${flows.find((f) => f.id === x.id)?.name || "workflow"}` : "New workflow";
      if (x.kind === "run") return runs.find((r) => r.id === x.id)?.name || "Run";
      return "Workflows";
    },
    async render(body, v) {
      if (v && typeof v === "object") view = v;
      await load();
      if (view.kind === "edit") editPage(body);
      else if (view.kind === "run") runPage(body);
      else listPage(body);
    },
  });
  const goView = (v) => { view = v; NHShell.go("workflows", v); };
  function redrawRun() { if (NHShell.shown === "workflows" && view.kind === "run") NHShell.redraw(); }

  function listPage(body) {
    body.appendChild(el("p", "page-sub", "A workflow is a list of steps you can run again any time: ask a model, search the web, read files, use a plugin, wait for your OK, save the result. Each step shows what it did, and every run is kept below."));
    const bar = el("div", "btn-row");
    const add = el("button", "btn-primary small", "New workflow"); add.type = "button";
    add.onclick = () => goView({ kind: "edit", id: null });
    const imp = el("button", "btn-outline small", "Import"); imp.type = "button";
    imp.onclick = async () => {
      const list = await pickFiles();
      if (!list[0]) return;
      try {
        const w = JSON.parse(await list[0].text());
        const one = (x) => {
          if (!x || typeof x.name !== "string" || !Array.isArray(x.steps)) throw new Error("That file isn't a New Horizon workflow.");
          const steps = x.steps.filter((s) => TYPES[s?.type]).map((s) => ({ ...s }));
          return { name: x.name.slice(0, 80), description: String(x.description || "").slice(0, 300), inputLabel: String(x.inputLabel || "").slice(0, 120), steps, id: uid(), created: Date.now(), imported: true };
        };
        const got = (Array.isArray(w.workflows) ? w.workflows : [w]).map(one);
        flows.unshift(...got);
        saveFlows();
        setToast(`Imported ${got.map((g) => g.name).join(", ")}. Plugin steps ask before they run.`, 6000);
        NHShell.redraw();
      } catch (e) { alert(e.message || e); }
    };
    bar.append(add, imp);
    body.appendChild(bar);
    const grid = el("div", "card-grid");
    grid.style.marginTop = "14px";
    if (!flows.length) grid.appendChild(el("p", "empty-note", "No workflows yet."));
    for (const wf of flows) {
      const c = el("div", "x-card");
      const h = el("h3", null, wf.name);
      const p = projects.find((x) => x.id === wf.project);
      if (p) h.append(" ", el("span", "pill", p.name));
      c.append(h, el("p", null, wf.description || wf.steps.map((s) => s.title || TYPES[s.type]).join(" → ")));
      let when = wf.schedule?.every ? ` · runs ${wf.schedule.every === "hour" ? "every hour" : `${wf.schedule.every === "day" ? "every day" : "weekdays"} at ${wf.schedule.at}`}, next ${new Date(nextDue(wf.schedule)).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}` : "";
      if (wf.watch?.folder) when += ` · starts when files arrive in ${wf.watch.folder.split(/[\\/]/).filter(Boolean).pop() || wf.watch.folder}`;
      c.appendChild(el("p", null, `${wf.steps.length} step${wf.steps.length === 1 ? "" : "s"}${when}`));
      const b = el("div", "btn-row");
      const run = el("button", "btn-primary small", "Run"); run.type = "button";
      run.onclick = () => ask(wf);
      const edit = el("button", "btn-outline small", "Edit"); edit.type = "button";
      edit.onclick = () => goView({ kind: "edit", id: wf.id });
      const exp = el("button", "btn-outline small", "Export"); exp.type = "button";
      exp.onclick = () => {
        const { id, created, project, ...rest } = wf;
        saveText(`${wf.name.replace(/[\\/:*?"<>|]+/g, " ")}.nhworkflow.json`, JSON.stringify({ newHorizonWorkflow: 1, ...rest }, null, 2)).catch((e) => alert(e));
      };
      const dup = el("button", "btn-outline small", "Duplicate"); dup.type = "button";
      dup.title = "A copy to change, without its schedule or watched folder";
      dup.onclick = () => {
        const { id, created, schedule, watch, updated, pageSeen, ...rest } = clone(wf); // eslint-disable-line no-unused-vars
        const copy = { ...rest, name: `${wf.name} (copy)`.slice(0, 80), id: uid(), created: Date.now() };
        flows.splice(flows.indexOf(wf) + 1, 0, copy);
        saveFlows();
        goView({ kind: "edit", id: copy.id });
      };
      b.append(run, edit, dup, exp);
      c.appendChild(b);
      grid.appendChild(c);
    }
    body.appendChild(grid);
    // Starter templates not added yet, one by one (new ones show up after an update too).
    const missing = TEMPLATES.filter((t) => !flows.some((f) => f.name === t.name));
    if (missing.length) {
      body.appendChild(el("h2", "section-title", "Starter templates"));
      const tg = el("div", "card-grid");
      for (const t of missing) {
        const c = el("div", "x-card");
        c.append(el("h3", null, t.name), el("p", null, t.description));
        const b = el("button", "btn-outline small", "Add"); b.type = "button";
        b.onclick = () => { flows.push({ ...clone(t), id: uid(), created: Date.now() }); saveFlows(); NHShell.redraw(); };
        c.appendChild(b);
        tg.appendChild(c);
      }
      body.appendChild(tg);
      if (missing.length > 1) {
        const all = el("button", "btn-outline small", "Add them all"); all.type = "button"; all.style.marginTop = "8px";
        all.onclick = () => { flows.push(...missing.map((x) => ({ ...clone(x), id: uid(), created: Date.now() }))); saveFlows(); NHShell.redraw(); };
        body.appendChild(all);
      }
    }

    body.appendChild(el("h2", "section-title", "History"));
    const list = el("div", "row-list");
    if (!runs.length) list.appendChild(el("p", "empty-note", "No runs yet."));
    for (const r of runs.slice(0, 30)) {
      const row = el("button", "row-item x-card clickable");
      row.type = "button";
      const g = el("div", "grow");
      g.append(el("div", "ri-title", `${r.name}${r.input ? `: ${r.input.slice(0, 60)}` : ""}`), el("div", "ri-sub", new Date(r.started).toLocaleString()));
      row.append(g, stateTag(r.state));
      row.onclick = () => goView({ kind: "run", id: r.id });
      list.appendChild(row);
    }
    if (runs.length) {
      const clear = el("button", "btn-outline small", "Clear history"); clear.type = "button";
      clear.onclick = () => { if (!confirm("Delete the history of finished runs?")) return; runs = runs.filter((r) => r.state === "running"); saveRuns(); NHShell.redraw(); };
      list.appendChild(clear);
    }
    body.appendChild(list);
  }

  function stateTag(s) {
    const map = { done: ["Done", "ok"], failed: ["Failed", "bad"], stopped: ["Stopped", "warn"], running: ["Running", ""] };
    const [t, c] = map[s] || [s, ""];
    return el("span", "pill " + c, t);
  }

  function modelOptions(sel, value) {
    const opts = [["auto", "Let New Horizon pick"], ["current", "The model in use"], ["local", "This computer"]];
    for (const m of window.NHRoute?.cloudModels() || []) opts.push([m.key, `${m.name} · ${m.providerName}`]);
    for (const [v, t] of opts) { const o = el("option", null, t); o.value = v; if (v === (value || "auto")) o.selected = true; sel.appendChild(o); }
  }

  function editPage(body) {
    const orig = view.id ? flows.find((f) => f.id === view.id) : null;
    const wf = orig ? clone(orig) : view.draft ? clone(view.draft) : { name: "", description: "", inputLabel: "", steps: [{ type: "ask", title: "Ask a model", model: "auto", prompt: "{{input}}" }] };
    if (view.draft && !orig) body.appendChild(el("p", "msg-line ok", "Made from your chat: each question is a step. The first question is what you type when it starts ({{input}}). Change anything, then Save."));
    const grid = el("div", "form-grid");
    const field = (label, input, full, hint) => { const l = el("label", "field" + (full ? " full" : "")); l.append(label, input); if (hint) l.appendChild(el("span", "hint-text", hint)); grid.appendChild(l); return input; };
    const name = field("Name", el("input")); name.value = wf.name; name.maxLength = 80;
    const proj = field("Project (optional)", el("select"), false, "Its privacy settings apply, its files can be read, and results can go to its memory.");
    for (const [v, t] of [["", "None"], ...projects.map((p) => [p.id, p.name])]) { const o = el("option", null, t); o.value = v; if ((wf.project || "") === v) o.selected = true; proj.appendChild(o); }
    const desc = field("What it does", el("input"), true); desc.value = wf.description || "";
    const inl = field("Question asked when it starts", el("input"), true, "Its answer is {{input}} in the steps. Leave it out of the steps if none is needed."); inl.value = wf.inputLabel || ""; inl.placeholder = "What should it work on?";
    const sched = wf.schedule || {};
    const every = field("Run by itself", el("select"), false, "Only while New Horizon is open. A run missed while it was closed runs once when it opens.");
    for (const [v, t] of [["", "No, only when I press Run"], ["day", "Every day"], ["weekday", "Every weekday"], ["hour", "Every hour"]]) { const o = el("option", null, t); o.value = v; if ((sched.every || "") === v) o.selected = true; every.appendChild(o); }
    const at = field("At", el("input"), false, "For daily runs."); at.type = "time"; at.value = sched.at || "08:00";
    const sinp = field("What it works on when it runs by itself ({{input}})", el("input"), true, "Steps that wait for your OK wait until you come back."); sinp.value = sched.input || "";
    const watch = field("Start when new files appear in", el("select"), true, "A folder you added under Ask a folder. New and changed files start one run (up to 10 at a time); a Read files step set to \"The new files that started it\" reads them, and {{input}} lists their names. Checked every minute while New Horizon is open.");
    { const o = el("option", null, "No folder"); o.value = ""; watch.appendChild(o); }
    if (wf.watch?.folder) { const o = el("option", null, wf.watch.folder); o.value = wf.watch.folder; o.selected = true; watch.appendChild(o); }
    T?.invoke("folder_list").then((list) => {
      for (const f of list || []) { if (f.path === wf.watch?.folder) continue; const o = el("option", null, f.name ? `${f.name} (${f.path})` : f.path); o.value = f.path; watch.appendChild(o); }
      if ((list || []).length === 0 && !wf.watch?.folder) watch.firstChild.textContent = "No folder (add one under Ask a folder first)";
    }).catch(() => {});
    body.appendChild(grid);
    body.appendChild(el("h2", "section-title", "Steps"));
    body.appendChild(el("p", "page-sub", "Steps run from top to bottom. In any text, {{input}} is what you typed when starting, {{previous}} the last step's result, {{step 2}} the result of step 2 {{tasks}} your projects' open tasks with their due dates, {{week}} the chats you used this week and {{today}} today's date."));
    const list = el("div", "step-list");
    const drawSteps = () => {
      list.innerHTML = "";
      wf.steps.forEach((s, i) => list.appendChild(stepCard(wf, s, i, drawSteps)));
    };
    drawSteps();
    body.appendChild(list);
    const addBar = el("div", "btn-row");
    addBar.style.margin = "12px 0";
    const addSel = el("select", "text-in");
    for (const [k, t] of Object.entries(TYPES)) { const o = el("option", null, t); o.value = k; addSel.appendChild(o); }
    const addBtn = el("button", "btn-outline small", "Add step"); addBtn.type = "button";
    addBtn.onclick = () => { const type = addSel.value; wf.steps.push({ type, title: TYPES[type], ...(type === "ask" ? { model: "auto", prompt: "{{previous}}" } : type === "save" ? { to: "chat" } : type === "files" ? { source: "pick" } : type === "web" ? { query: "{{input}}" } : type === "page" ? { url: "{{input}}" } : type === "knowledge" ? { question: "{{input}}" } : type === "text" ? { text: "{{previous}}" } : {}) }); drawSteps(); };
    addBar.append(addSel, addBtn);
    body.appendChild(addBar);
    const msg = el("p", "msg-line");
    const bar = el("div", "btn-row");
    const save = el("button", "btn-primary small", "Save"); save.type = "button";
    save.onclick = () => {
      wf.name = name.value.trim();
      if (!wf.name) { msg.textContent = "Give it a name."; msg.className = "msg-line bad"; return; }
      if (!wf.steps.length) { msg.textContent = "Add at least one step."; msg.className = "msg-line bad"; return; }
      wf.description = desc.value.trim();
      wf.inputLabel = inl.value.trim();
      wf.project = proj.value || undefined;
      // The newest last-run time (a run may have happened while this page was open), unless the time changed.
      const same = orig?.schedule && orig.schedule.every === every.value && orig.schedule.at === (at.value || "08:00");
      const last = same ? orig.schedule.last : wf.schedule?.last;
      wf.schedule = every.value ? { every: every.value, at: at.value || "08:00", input: sinp.value.trim(), last: last || Date.now() } : undefined;
      // Files already in the folder don't start it: only those added or changed from now on.
      // The newest cursor (a run may have moved it while this page was open).
      const live = orig?.watch?.folder === watch.value ? orig.watch : null;
      wf.watch = watch.value ? (live ? { ...live } : { folder: watch.value, seen: Date.now(), done: [] }) : undefined;
      wf.updated = Date.now();
      if (orig) wf.pageSeen = orig.pageSeen;
      delete wf.imported; // read through and saved here: the person's own now
      if (orig) { Object.assign(orig, wf); if (!wf.pageSeen) delete orig.pageSeen; delete orig.imported; }
      else flows.unshift({ ...wf, id: uid(), created: Date.now() });
      saveFlows();
      goView({ kind: "list" });
    };
    const cancel = el("button", "btn-outline small", "Cancel"); cancel.type = "button";
    cancel.onclick = () => goView({ kind: "list" });
    bar.append(save, cancel);
    if (orig) {
      const del = el("button", "btn-outline small danger", "Delete workflow"); del.type = "button";
      del.onclick = () => { if (!confirm(`Delete "${orig.name}"? Its run history stays.`)) return; flows = flows.filter((f) => f !== orig); saveFlows(); goView({ kind: "list" }); };
      bar.appendChild(del);
    }
    body.append(bar, msg);
  }

  function stepCard(wf, s, i, redraw) {
    const c = el("div", "step-card");
    const head = el("div", "sc-head");
    const title = el("input", "text-in grow"); title.value = s.title || TYPES[s.type]; title.oninput = () => { s.title = title.value; };
    title.setAttribute("aria-label", `Step ${i + 1} name`);
    head.append(el("span", "pill", TYPES[s.type]), title);
    const mv = (d) => { const j = i + d; if (j < 0 || j >= wf.steps.length) return; [wf.steps[i], wf.steps[j]] = [wf.steps[j], wf.steps[i]]; redraw(); };
    for (const [t, fn, lab] of [["↑", () => mv(-1), "Move up"], ["↓", () => mv(1), "Move down"], ["×", () => { wf.steps.splice(i, 1); redraw(); }, "Remove"]]) {
      const b = el("button", "btn-outline small", t); b.type = "button"; b.title = lab; b.setAttribute("aria-label", `${lab}: step ${i + 1}`); b.onclick = fn; head.appendChild(b);
    }
    c.appendChild(head);
    const text = (key, ph, rows) => { const a = el(rows ? "textarea" : "input"); if (!rows) a.type = "text"; a.value = s[key] || ""; a.placeholder = ph; a.oninput = () => { s[key] = a.value; }; c.appendChild(a); return a; };
    if (s.type === "ask") {
      const sel = el("select", "text-in");
      modelOptions(sel, s.model);
      sel.onchange = () => { s.model = sel.value; };
      c.appendChild(sel);
      text("prompt", "What to ask, e.g. Summarize this in 5 bullet points:\n\n{{previous}}", true);
      const l = el("label", "switch-row");
      const cb = el("input"); cb.type = "checkbox"; cb.checked = !!s.each;
      cb.onchange = () => { s.each = cb.checked || undefined; };
      const t = el("div"); t.append(el("b", null, "Once for each file"), el("span", null, "Asks about each file of the Read files step on its own: {{file}} is the file's text, {{name}} its name. Results are joined, one per line."));
      l.append(cb, t);
      c.appendChild(l);
      const l2 = el("label", "switch-row");
      const cb2 = el("input"); cb2.type = "checkbox"; cb2.checked = !!s.eachLine;
      cb2.onchange = () => { s.eachLine = cb2.checked || undefined; if (cb2.checked) { s.each = undefined; cb.checked = false; } };
      cb.addEventListener("change", () => { if (cb.checked) { s.eachLine = undefined; cb2.checked = false; } });
      const t2 = el("div"); t2.append(el("b", null, "Once for each line"), el("span", null, "Asks once for each line of the step before (a list of topics, names or questions, up to 30): {{item}} is the line. Results are joined."));
      l2.append(cb2, t2);
      c.appendChild(l2);
    } else if (s.type === "text") {
      text("text", "Text, e.g. {{input}}\n{{previous}}", true);
    } else if (s.type === "web") {
      text("query", "What to search for, e.g. {{input}}");
    } else if (s.type === "page") {
      text("url", "The page's address, e.g. https://example.com/news or {{input}}");
      const l3 = el("label", "switch-row");
      const cb3 = el("input"); cb3.type = "checkbox"; cb3.checked = !!s.onlyChanged;
      cb3.onchange = () => { s.onlyChanged = cb3.checked || undefined; };
      const t3 = el("div"); t3.append(el("b", null, "Go on only when it changed"), el("span", null, "On a schedule, the steps after this run only when the page is different from the last run. Public https pages only; web search must be on."));
      l3.append(cb3, t3);
      c.appendChild(l3);
    } else if (s.type === "knowledge") {
      text("question", "The question, e.g. {{input}} or What did we decide about {{input}}?");
      c.appendChild(el("p", "hint-text", "Answered from your chats, memory, project files and folders, with the sources it used. The model that answers is the one picked in the chat."));
    } else if (s.type === "files") {
      const sel = el("select", "text-in");
      for (const [v, t] of [["pick", "Ask me to pick files when it runs"], ["new", "The new files that started it (watched folder; asks when run by hand)"], ["project", "The project's reference files"], ["folder", "Search a folder (read with Ask a folder)"]]) { const o = el("option", null, t); o.value = v; if ((s.source || "pick") === v) o.selected = true; sel.appendChild(o); }
      sel.onchange = () => { s.source = sel.value; redraw(); };
      c.appendChild(sel);
      if (s.source === "folder") {
        const fsel = el("select", "text-in");
        const o0 = el("option", null, s.folder || "Choose a folder…"); o0.value = s.folder || ""; fsel.appendChild(o0);
        T?.invoke("folder_list").then((list) => {
          for (const f of list || []) { if (f.path === s.folder) continue; const o = el("option", null, f.name ? `${f.name} (${f.path})` : f.path); o.value = f.path; fsel.appendChild(o); }
        }).catch(() => {});
        fsel.onchange = () => { s.folder = fsel.value || undefined; };
        c.appendChild(fsel);
        text("query", "What to look for, e.g. {{input}}");
      }
    } else if (s.type === "tool") {
      const sel = el("select", "text-in");
      const o0 = el("option", null, "Choose a plugin tool…"); o0.value = ""; sel.appendChild(o0);
      const have = (typeof pluginTools !== "undefined" ? pluginTools : []);
      for (const t of have) { const o = el("option", null, `${window.nhPluginNames?.[t.server] || t.server}: ${t.tool}`); o.value = `${t.server}\u0000${t.tool}`; if (t.server === s.server && t.tool === s.tool) o.selected = true; sel.appendChild(o); }
      if (s.server && !have.some((t) => t.server === s.server && t.tool === s.tool)) { const o = el("option", null, `${s.server}: ${s.tool} (starts when it runs)`); o.value = `${s.server}\u0000${s.tool}`; o.selected = true; sel.appendChild(o); }
      sel.onchange = () => { const [a, b] = sel.value.split("\u0000"); s.server = a || undefined; s.tool = b || undefined; const d = have.find((t) => t.server === a && t.tool === b); if (d && !s.args) { const props = Object.keys(d.def?.parameters?.properties || {}); s.args = JSON.stringify(Object.fromEntries(props.map((p) => [p, ""])), null, 2); redraw(); } };
      c.appendChild(sel);
      if (!have.length) c.appendChild(el("p", "msg-line", "Plugins that are switched on appear here once they have started (switch them on in Extensions, then open this again)."));
      text("args", '{"query": "{{input}}"}', true);
    } else if (s.type === "approve") {
      text("message", "What to check (optional)");
    } else if (s.type === "check") {
      const how = el("select", "text-in");
      for (const [v, t] of [["contains", "The text has one of these words"], ["ask", "A model answers yes to a question"], ["empty", "There is any text at all"]]) { const o = el("option", null, t); o.value = v; if ((s.how || "contains") === v) o.selected = true; how.appendChild(o); }
      how.onchange = () => { s.how = how.value; redraw(); };
      c.appendChild(how);
      text("of", "Which text, e.g. {{previous}} (the default) or {{step 2}}");
      if ((s.how || "contains") === "contains") text("words", "Words to look for, one per line or with commas, e.g. invoice, overdue", true);
      if (s.how === "ask") {
        const sel = el("select", "text-in");
        modelOptions(sel, s.model || "auto");
        sel.onchange = () => { s.model = sel.value; };
        c.appendChild(sel);
        text("question", "The question, e.g. Does this email ask me to do something?");
      }
      if (s.how !== "empty") {
        const l = el("label", "check-row");
        const cb = el("input"); cb.type = "checkbox"; cb.checked = !!s.not;
        cb.onchange = () => { s.not = cb.checked; };
        l.append(cb, el("span", null, s.how === "ask" ? "Go on when the answer is no instead" : "Go on when none of the words are there instead"));
        c.appendChild(l);
      }
      c.appendChild(el("p", "hint-text", "When the check doesn't pass, the run ends there as done, and the steps after it are skipped."));
    } else if (s.type === "coder") {
      text("task", "The task for Coder, e.g. {{input}}\n\nPlan:\n{{previous}}", true);
    } else if (s.type === "save") {
      const sel = el("select", "text-in");
      for (const [v, t] of [["chat", "A new chat"], ["file", "A file"], ["tasks", "The project's tasks (one per list line)"], ["memory", "The project's memory (proposed)"], ["clipboard", "The clipboard"]]) { const o = el("option", null, t); o.value = v; if ((s.to || "chat") === v) o.selected = true; sel.appendChild(o); }
      sel.onchange = () => { s.to = sel.value; redraw(); };
      c.appendChild(sel);
      if (s.to === "file") text("name", "File name, e.g. summary.md, table.csv, table.xlsx (Excel) or report.docx (Word)");
    }
    return c;
  }

  function runPage(body) {
    const run = runs.find((r) => r.id === view.id);
    if (!run) { body.appendChild(el("p", "empty-note", "That run isn't kept any more.")); return; }
    const top = el("div", "btn-row");
    top.appendChild(stateTag(run.state));
    if (run.input) top.appendChild(el("span", "msg-line", `“${run.input.slice(0, 140)}”`));
    body.appendChild(top);
    const bar = el("div", "btn-row");
    bar.style.margin = "12px 0";
    const back = el("button", "btn-outline small", "All workflows"); back.type = "button";
    back.onclick = () => goView({ kind: "list" });
    bar.appendChild(back);
    if (running?.run === run) {
      const stop = el("button", "btn-outline small danger", "Stop"); stop.type = "button";
      stop.onclick = () => { running?.abort.abort(); running?.wait?.(false); };
      bar.appendChild(stop);
    } else {
      const failed = run.steps.findIndex((s) => s.state === "failed" || s.state === "stopped");
      if (failed >= 0) {
        const retry = el("button", "btn-primary small", `Retry from step ${failed + 1}`); retry.type = "button";
        retry.onclick = () => {
          if (running) { setToast("Another workflow is running. Stop it first, or wait for it to finish.", 5000); return; }
          for (let k = failed; k < run.steps.length; k++) { run.steps[k].state = "waiting-to-run"; run.steps[k].output = null; run.steps[k].error = null; } execute(run, failed); };
        bar.appendChild(retry);
      }
      const wf = flows.find((f) => f.id === run.flow);
      if (wf) { const again = el("button", "btn-outline small", "Run again"); again.type = "button"; again.onclick = () => start(wf, run.input); bar.appendChild(again); }
      if (run.chat && chats.some((c) => c.id === run.chat)) { const open = el("button", "btn-outline small", "Open the chat"); open.type = "button"; open.onclick = () => { NHShell.go("chat"); openChat(run.chat); }; bar.appendChild(open); }
    }
    body.appendChild(bar);
    const list = el("div", "run-steps");
    run.steps.forEach((s, i) => {
      const d = el("details", "run-step");
      d.dataset.i = i;
      d.dataset.state = s.state;
      d.open = s.state === "running" || s.state === "failed" || s.state === "waiting" || (i === run.steps.length - 1 && s.state === "done") || (s.state === "done" && run.def[i].type === "ask" && i === lastAsk(run));
      const sum = el("summary");
      const mark = { done: "✓", failed: "!", running: "…", waiting: "?", stopped: "–", skipped: "·" }[s.state] || String(i + 1);
      sum.append(el("span", "rs-state", mark), el("span", "grow ri-title", s.title));
      if (s.started && s.ended) sum.appendChild(el("span", "ri-sub", `${Math.max(1, Math.round((s.ended - s.started) / 1000))} s`));
      d.appendChild(sum);
      if (s.note) d.appendChild(el("div", "rs-out ri-sub", s.note));
      if (running?.run === run && running.ask?.i === i) { d.open = true; d.appendChild(askBox(running.ask)); }
      if (s.error) d.appendChild(el("div", "rs-out msg-line bad", s.error));
      if (s.output) {
        const out = el("div", "rs-out" + (run.def[i].type === "ask" ? " md" : ""));
        if (run.def[i].type === "ask" && typeof setAnswer === "function") setAnswer(out, s.output);
        else out.textContent = s.output.length > 20000 ? s.output.slice(0, 20000) + "…" : s.output;
        d.appendChild(out);
        const cp = el("button", "btn-outline small", "Copy"); cp.type = "button"; cp.style.margin = "0 14px 12px";
        cp.onclick = async () => flash(cp, await copyText(s.output));
        d.appendChild(cp);
      }
      list.appendChild(d);
    });
    body.appendChild(list);
  }
  const lastAsk = (run) => { for (let i = run.def.length - 1; i >= 0; i--) if (run.def[i].type === "ask") return i; return -1; };

  /**
   * Workflows from a backup (backup.js): the ones not here yet (after this computer's own are read, so they
   * are never written over), without folders to watch (another computer's), and with any schedule counting
   * from now, so nothing runs by itself just because it was restored.
   */
  async function adopt(list) {
    await load();
    let n = 0;
    for (const x of list || []) {
      if (!x || typeof x.id !== "string" || typeof x.name !== "string" || !Array.isArray(x.steps)) continue;
      if (flows.some((f) => f.id === x.id)) continue;
      const { watch, pageSeen, ...rest } = x; // eslint-disable-line no-unused-vars
      const wf = { ...rest, steps: x.steps.filter((st) => TYPES[st?.type]) };
      if (wf.schedule) wf.schedule = { ...wf.schedule, last: Date.now() };
      flows.push(wf);
      n++;
    }
    if (n) saveFlows();
    return n;
  }

  /** For an answer's More menu: run one of your workflows on it (its words are {{input}}). */
  function answerItems(bubble) {
    // Not for a chat that stays on this computer: a workflow's steps may use cloud models.
    if (typeof current === "object" && window.NHRoute?.localOnly(current?.project, current)) return [];
    return [{
      name: "Use in a workflow…",
      sub: "Run one of your workflows on this answer",
      run: async () => {
        if (bubble.closest(".msg")?.classList.contains("live") || bubble.classList.contains("error")) { setToast("Use a finished answer: this one is still being written, or it failed.", 5000); return; }
        // The chat may have been kept on this computer since the menu was made.
        if (typeof current === "object" && window.NHRoute?.localOnly(current?.project, current)) { setToast("This chat stays on this computer, so its answers aren't sent to a workflow.", 6000); return; }
        await load();
        const text = (bubble.dataset.raw || bubble.textContent || "").trim();
        if (!text) return;
        const usable = flows.filter((wf) => wf.steps.some((s) => /\{\{\s*input\s*\}\}/i.test(JSON.stringify(s))));
        if (!usable.length) { setToast("None of your workflows takes a starting text ({{input}}) yet. Make one under Workflows.", 6000); return; }
        const anchor = bubble.closest(".msg")?.querySelector(".msg-actions button:last-child") || bubble;
        NHShell.popMenu(anchor, usable.slice(0, 12).map((wf) => ({ name: wf.name, sub: wf.description || wf.steps.map((s) => s.title || TYPES[s.type]).join(" → "), run: () => start(wf, text) })), "Use in a workflow");
      },
    }];
  }

  // ---------------- a workflow from a chat ----------------
  /**
   * The chat's questions as steps: the first one is {{input}} (what you type when it starts), and each later
   * one is asked with the answer before it. Each step keeps the model that answered it, when it can.
   */
  function draftFromChat(c) {
    const asks = (c?.items || []).filter((it) => it.role === "user" && typeof it.content === "string" && it.content.trim());
    if (!asks.length) return null;
    const short = (t) => t.replace(/\s+/g, " ").trim().slice(0, 50) + (t.length > 50 ? "…" : "");
    const modelFor = (idx) => {
      const ans = c.items.slice(c.items.indexOf(asks[idx]) + 1).find((it) => it.role === "assistant");
      if (!ans?.route?.cloud || ans.route.fellBack) return "auto";
      const m = window.NHRoute?.cloudModels(true).find((x) => x.name === ans.model);
      return m ? m.key : "auto";
    };
    // A chat kept on this computer makes a workflow that stays here too.
    const steps = asks.slice(0, 12).map((it, i) => ({
      type: "ask",
      title: short(it.content),
      model: c.private ? "local" : modelFor(i),
      prompt: i === 0 ? "{{input}}" : `Earlier result:\n{{previous}}\n\n${it.content.trim()}`,
    }));
    steps.push({ type: "save", title: "Save as a chat", to: "chat" });
    return {
      name: (c.title || "From a chat").slice(0, 80), description: `Made from the chat "${c.title || "untitled"}".${c.private ? " Its steps use the model on this computer, as the chat did." : ""}`,
      inputLabel: short(asks[0].content).replace(/…$/, "") ? "What should it work on this time?" : "",
      project: c.project || undefined, steps, example: asks[0].content,
    };
  }
  function fromChat(c) {
    const d = draftFromChat(c);
    if (!d) { setToast("This chat has no questions to make steps from yet.", 5000); return; }
    goView({ kind: "edit", id: null, draft: d });
  }

  // ---------------- running by itself ----------------
  /** When `wf` should last have run by itself, by its schedule (ms), or 0. */
  function lastDue(sch, now = new Date()) {
    if (!sch?.every) return 0;
    if (sch.every === "hour") { const d = new Date(now); d.setMinutes(0, 0, 0); return d.getTime(); }
    const [h, m] = String(sch.at || "08:00").split(":").map(Number);
    const d = new Date(now);
    d.setHours(h || 0, m || 0, 0, 0);
    if (d > now) d.setDate(d.getDate() - 1);
    if (sch.every === "weekday") while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
    return d.getTime();
  }
  /** A run that starts by itself (a schedule or new files): shown, then run to its end or its first wait. */
  async function autoRun(wf, input, why, extra = {}) {
    if (running) return null; // another run started meanwhile: this one waits for the next minute
    if (wf.imported && outgoing(wf)) return null; // runs by itself only once it ran by hand (okToRun) or was edited
    const run = {
      id: uid(), flow: wf.id, name: wf.name, input, project: wf.project || null, started: Date.now(), state: "running", auto: true, ...extra,
      def: clone(wf.steps), steps: wf.steps.map((st) => ({ title: st.title || TYPES[st.type], type: st.type, state: "waiting-to-run", output: null })),
    };
    runs.unshift(run);
    setToast(`Running the workflow "${wf.name}" (${why})…`, 5000);
    await execute(run, 0);
    if (run.state !== "running") setToast(`"${wf.name}" ${run.state === "done" ? "finished" : run.state === "stopped" ? "is waiting for you or was stopped" : "failed"}. See it under Workflows → History.`, 9000);
    return run;
  }

  /** New files in a watched folder: one run for up to 10 of them. True when a run started. */
  async function watchTick() {
    for (const wf of flows) {
      if (!wf.watch?.folder) continue;
      const w = wf.watch;
      let list;
      try {
        // The names already there: a file moved in keeps its old times on Windows, so it is new by name.
        // null when the folder has too many files to list (then only times count).
        if (w.names === undefined) { w.names = await T.invoke("folder_names", { path: w.folder, max: NAMES_MAX }); saveFlows(); }
        list = await T.invoke("folder_new_files", { path: w.folder, since: w.seen || 0, done: w.done || [], read: true, known: w.names || null });
      } catch (e) { w.error = String(e?.message || e); continue; }
      w.error = undefined;
      if (!list?.length) continue;
      // Pressed Run, or the workflow was changed or deleted, while the files were read: try again next minute.
      if (running || wf.watch !== w || !flows.includes(wf)) return false;
      // The cursor: the newest time handled, and which files had exactly that time (a cut batch goes on there).
      // A file found only by its name may be older than the cursor: the cursor never goes back.
      const top = Math.max(...list.map((f) => f.mtime));
      const atTop = list.filter((f) => f.mtime === top).map((f) => f.rel);
      if (top > (w.seen || 0)) { w.done = atTop; w.seen = top; }
      else if (top === w.seen) w.done = [...new Set([...(w.done || []), ...atTop])];
      if (Array.isArray(w.names)) {
        const all = [...new Set([...w.names, ...list.map((f) => f.rel)])];
        // Too many to keep (deleted files stay listed): read the folder's names again next time.
        w.names = all.length > NAMES_MAX ? undefined : all;
      }
      saveFlows();
      const files = list.filter((f) => !f.unreadable && f.text != null).map((f) => ({ name: f.rel, text: f.text }));
      if (!files.length) continue;
      const names = files.map((f) => f.name).join("\n");
      await autoRun(wf, names, `${files.length} new file${files.length > 1 ? "s" : ""} in its folder`, { newFiles: files });
      return true;
    }
    return false;
  }

  /** When `sch` runs next (ms), counting from `now`; the app has to be open then. */
  function nextDue(sch, now = new Date()) {
    if (!sch?.every) return 0;
    const d = new Date(now);
    if (sch.every === "hour") { d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); return d.getTime(); }
    const [h, m] = String(sch.at || "08:00").split(":").map(Number);
    d.setHours(h || 0, m || 0, 0, 0);
    if (d <= now) d.setDate(d.getDate() + 1);
    if (sch.every === "weekday") while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
    return d.getTime();
  }

  const NAMES_MAX = 5000;
  let ticking = false;
  async function tick() {
    if (running || ticking || !T?.invoke) return;
    ticking = true; // a slow folder read must not let the next minute start a second run on the same files
    try { await tickOnce(); } finally { ticking = false; }
  }
  async function tickOnce() {
    await load();
    if (await watchTick()) return; // one at a time
    if (running) return; // Run was pressed while the folders were read
    for (const wf of flows) {
      const due = lastDue(wf.schedule);
      if (!due || (wf.schedule.last || 0) >= due) continue;
      if (running) return;
      wf.schedule.last = Date.now();
      saveFlows();
      await autoRun(wf, wf.schedule.input || "", "it runs by itself on a schedule");
      return; // one at a time
    }
  }
  setTimeout(() => { tick(); setInterval(tick, 60000); }, 20000);
  setTimeout(() => { load().catch(() => {}); }, 800); // the / list, a slash run and Knowledge read them early

  window.NHWorkflows = { start, ask, fill, lastDue, nextDue, tick, fromChat, draftFromChat, adopt, ready: load, answerItems, TEMPLATES, get flows() { return flows; }, get runs() { return runs; } };
})();
