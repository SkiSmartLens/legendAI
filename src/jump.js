// New Horizon 0.8: Go anywhere (Ctrl/⌘ K). One box that finds chats, projects, workflows, models,
// sections and actions by a few letters of their name, and opens or runs the one picked.
// Enter opens the highlighted line; ↑ ↓ move; Esc closes. With nothing typed it shows the sections,
// the common actions and the latest chats. Loaded after the section scripts (shell, projects, workflows).
(() => {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let box = null, input = null, list = null, items = [], active = 0, back = null;

  const SECTIONS = [["chat", "Chat"], ["projects", "Projects"], ["knowledge", "Knowledge"], ["workflows", "Workflows"], ["models", "Models"], ["extensions", "Extensions"]];

  /** Every place and action the box can find right now. */
  function everything(q) {
    const out = [];
    const add = (kind, label, run, detail = "", rank = 0) => out.push({ kind, label, run, detail, rank });
    for (const [id, name] of SECTIONS) add("Section", name, () => NHShell.go(id), "", 3);
    add("Action", "New chat", () => { NHShell.go("chat"); if (typeof newChat === "function") newChat(); document.getElementById("prompt")?.focus(); }, "Ctrl K, then Enter", 4);
    add("Action", "New project", () => { NHShell.go("projects"); setTimeout(() => [...document.querySelectorAll(".page-body button")].find((b) => b.textContent === "New project")?.click(), 0); }, "", 2);
    add("Action", "Learn something new", () => { NHShell.go("projects"); setTimeout(() => [...document.querySelectorAll(".page-body button")].find((b) => b.textContent === "Learn something new")?.click(), 0); }, "A lesson a day, planned as a project", 2);
    if (window.NHCite) add("Action", "Cite a web page", () => NHCite.open(), "MLA, APA or Chicago, from the page's own details", 2);
    if (window.NHFocus) add("Action", "Start a focus session", () => NHFocus.start(25), "25 minutes, then a 5-minute break", 2);
    if (window.NHMath) add("Action", "Check my math steps", () => NHMath.open(), "Finds the first step that changes the answer, on this computer", 2);
    if (window.NHDrill) add("Action", "Math practice", () => NHDrill.open(), "Precalculus problems made up and checked on this computer", 2);
    if (window.NHDevices) add("Action", "Find literary devices", () => NHDevices.open(), "Similes, alliteration, anaphora and more in a poem or passage", 2);
    if (window.NHMathTools) add("Action", "Math tools", () => NHMathTools.open(), "Every math tool that works without a model", 2);
    if (window.NHConic) add("Action", "Conic sections", () => NHConic.open(), "Standard form, centre, foci, vertices, asymptotes", 2);
    if (window.NHSys) add("Action", "Solve a system of equations", () => NHSys.open(), "2x + 3y = 7 and x - y = 1, exactly", 2);
    if (window.NHReg) add("Action", "Fit a line or curve to data", () => NHReg.open(), "Linear, quadratic or exponential, with r²", 2);
    if (window.NHSeq) add("Action", "Sequences: find the pattern", () => NHSeq.open(), "Arithmetic, geometric or quadratic, with the nth term and sums", 2);
    if (window.NHPoly) add("Action", "Polynomials: divide, zeros, factor", () => NHPoly.open(), "Long and synthetic division, rational zeros, exact on this computer", 2);
    if (window.NHIneq) add("Action", "Solve an equation or inequality", () => NHIneq.open(), "Inequalities with a sign chart and interval notation, on this computer", 2);
    if (window.NHBinom) add("Action", "Binomial theorem", () => NHBinom.open(), "Expand (a + b)ⁿ exactly, with Pascal's triangle", 2);
    if (window.NHSigma) add("Action", "Sums in sigma notation", () => NHSigma.open(), "Σ from k = 1 to n, or an infinite series", 2);
    if (window.NHGrowth) add("Action", "Growth and decay", () => NHGrowth.open(), "Compound interest, continuous growth, half-life, doubling time", 2);
    if (window.NHRoc) add("Action", "Rate of change", () => NHRoc.open(), "Average and instantaneous rate, tangent and secant lines", 2);
    if (window.NHLimit) add("Action", "Limits", () => NHLimit.open(), "lim x→a from either side or at ∞, with a table of values", 2);
    if (window.NHPolar) add("Action", "Polar and parametric graphs", () => NHPolar.open(), "r = 2cos(3θ), x(t) and y(t), polar ↔ rectangular points", 2);
    if (window.NHVec) add("Action", "Vectors", () => NHVec.open(), "Magnitude, direction, dot and cross products, projection", 2);
    if (window.NHComplex) add("Action", "Complex numbers", () => NHComplex.open(), "Polar form, powers by De Moivre and nth roots", 2);
    if (window.NHMatrix) add("Action", "Matrices", () => NHMatrix.open(), "Determinant, inverse, RREF and products, exactly", 2);
    if (window.NHProb) add("Action", "Probability", () => NHProb.open(), "n choose r, binomial and normal distributions, z-scores", 2);
    if (window.NHStats) add("Action", "Describe data", () => NHStats.open(), "Mean, median, quartiles, standard deviation and a box plot", 2);
    if (window.NHLogs) add("Action", "Logarithms", () => NHLogs.open(), "Expand or condense logs with the product, quotient and power rules", 2);
    if (window.NHIdentity) add("Action", "Is it an identity?", () => NHIdentity.open(), "Check two sides at hundreds of values, with a counterexample", 2);
    if (window.NHTri) add("Action", "Solve a triangle", () => NHTri.open(), "Law of Sines and Cosines, the ambiguous case, area", 2);
    if (window.NHUnit) add("Action", "Unit circle", () => NHUnit.open(), "Angles in degrees and radians with exact sin, cos and tan", 2);
    if (window.NHWeek) add("Action", "Your week", () => NHWeek.open(), "Focus time, flashcards and practice in the last 7 days", 2);
    if (window.NHFunc) add("Action", "Study a function", () => NHFunc.open(), "Domain, zeros, asymptotes, turning points and a graph, on this computer", 2);
    add("Action", "New workflow", () => { NHShell.go("workflows", { kind: "edit", id: null }); }, "", 2);
    if (window.NHCompare) add("Action", "Compare two models", () => NHCompare.open(), "Same question, two answers side by side", 2);
    if (window.NHVoice?.startTalk && document.getElementById("mic-btn") && !document.getElementById("mic-btn").hidden) add("Action", "Talk mode (hands-free)", () => { NHShell.go("chat"); NHVoice.startTalk(); }, "Speak, pause, hear the answer, and keep talking", 2);
    if (window.NHRecord) add("Action", NHRecord.recording ? "Stop recording" : "Record a lecture or meeting", () => { NHShell.go("chat"); NHRecord.recording ? NHRecord.stop() : NHRecord.start(); }, "Written down on this computer as it goes, up to 3 hours", 2);
    if (window.NHReview) { const due = NHReview.dueCount(); add("Action", "Review flashcards", () => NHReview.open(), due ? `${due} card${due === 1 ? "" : "s"} to review now` : "Cards come back over the days", due ? 3 : 1); }
    if (typeof openSettings === "function") add("Action", "Settings", () => openSettings(), "", 2);
    if (typeof openShortcuts === "function") add("Action", "Keyboard shortcuts", () => openShortcuts(), "", 1);
    add("Action", "Add a cloud provider", () => NHShell.go("models", "providers"), "OpenAI, Anthropic, Gemini, OpenRouter and more", 1);
    add("Action", "Usage and cost", () => NHShell.go("models", "usage"), "", 1);
    if (window.NHBackup) add("Action", "Back up everything", () => NHBackup.save().then((d) => typeof setToast === "function" && setToast(d ? "Backup saved. Keys and passwords aren't in it." : "Not saved.", 5000)).catch((e) => typeof setToast === "function" && setToast(String(e?.message || e), 6000)), "Chats, projects, memory, workflows and prompts in one file", 1);
    if (window.NHCanvas) {
      add("Action", "Write in the canvas", () => NHCanvas.blank(), "A blank page beside the chat, with quick changes", 1);
      add("Action", "Open a document to edit", () => NHCanvas.openFile(), "A Word, text or Markdown file in the canvas", 1);
    }
    add("Action", "Saved prompts", () => { window.NHKnowledge?.filter("prompts"); }, "Type / in the message box to use one", 1);
    if (window.NHKChat) add("Action", "Ask my knowledge", () => { NHShell.go("chat"); NHKChat.arm(); }, "Your next question is answered from your chats, files and memory", 2);
    if (window.NHSaved) add("Action", "Saved answers", () => window.NHKnowledge?.filter("saved"), "Answers you saved to Knowledge", 1);
    add("Action", "Manage chats", () => window.NHKnowledge?.filter("chats"), "Move, keep on this computer or delete several chats", 1);
    if (window.NHChatNotes && typeof current === "object" && current?.items?.length) {
      add("Action", "Notes for this chat", () => NHChatNotes.edit(), "Facts and rules for this chat only", 1);
      add("Action", "Continue in a new chat", () => { NHShell.go("chat"); NHChatNotes.continueFresh(); }, "A summary of this chat goes with it", 1);
    }
    if (typeof exportChatHtml === "function" && typeof current === "object" && current?.items?.length) add("Action", "Export this chat as a web page", () => exportChatHtml(), "", 1);
    if (q) add("Search", `Search everything for "${q}"`, () => window.NHKnowledge?.search(q), "Chats, memory, project files and folders", -1);
    if (q && q.split(/\s+/).length >= 3) add("Search", `Ask your knowledge: "${q}"`, () => window.NHKnowledge?.ask(q), "An answer from your chats, memory and files, with sources", -1);

    // Chats, newest first (the list is kept newest first).
    if (typeof chats !== "undefined") {
      for (const c of chats) {
        if (!c?.id) continue;
        const p = c.project && typeof projects !== "undefined" ? projects.find((x) => x.id === c.project) : null;
        add("Chat", c.title || "New chat", () => openChat(c.id), p ? p.name : "", 0);
      }
    }
    if (typeof projects !== "undefined") for (const p of projects) add("Project", p.name, () => NHShell.go("projects", p.id), (p.archived ? "Archived · " : "") + (p.instructions ? p.instructions.slice(0, 80) : ""), p.archived ? 0 : 1);
    for (const wf of window.NHWorkflows?.flows || []) {
      add("Workflow", wf.name, () => NHShell.go("workflows", { kind: "edit", id: wf.id }), "Open", 1);
      add("Run", `Run ${wf.name}`, () => NHWorkflows.ask(wf), wf.steps.map((s) => s.title || s.type).join(" → ").slice(0, 90), 1);
    }
    for (const p of window.NHPrompts?.all() || []) add("Prompt", `/${p.name}`, () => NHPrompts.insert(p), p.text.replace(/\s+/g, " ").trim().slice(0, 90), 0);
    // Models: this computer's installed ones, then the cloud ones that are set up.
    if (typeof models !== "undefined" && typeof useModel === "function") {
      for (const m of models) {
        if (!m.installed) continue;
        add("Model", m.name, () => {
          NHShell.go("chat");
          const e = typeof engine === "object" ? engine : {};
          // Already loaded: going back to it needs no reload (as in the model menu, main.js renderMenu).
          if (e.cloud && e.local?.model === m.id) { window.NHRoute?.localPicked(); return; }
          if (!e.cloud && e.model === m.id) return;
          window.NHRoute?.localPicked(true);
          useModel(m.id);
        }, "On this computer", 0);
      }
    }
    for (const m of window.NHRoute?.cloudModels(true) || []) {
      add("Model", m.name, () => { NHShell.go("chat"); NHRoute.choose(m.key); }, `${m.providerName}${m.local ? " · on this computer" : " · cloud"}`, 0);
    }
    if (window.NHRoute) {
      for (const [id, m] of Object.entries(NHRoute.MODES)) {
        if (id === "manual") continue;
        add("Routing", m.label, () => NHRoute.setMode(id), "How New Horizon picks a model for each question", 0);
      }
    }
    return out;
  }

  /** Every word typed must be in the name (or its detail); names that start with it come first. */
  function score(it, words, q) {
    const name = it.label.toLowerCase();
    const hay = `${name} ${it.detail.toLowerCase()} ${it.kind.toLowerCase()}`;
    if (!words.every((w) => hay.includes(w))) return -Infinity;
    let s = it.rank;
    if (name === q) s += 40;
    else if (name.startsWith(q)) s += 25;
    else if (name.split(/\s+/).some((w) => w.startsWith(words[0]))) s += 12;
    if (words.every((w) => name.includes(w))) s += 8;
    return s - name.length / 100;
  }

  function results(raw) {
    const q = raw.trim().toLowerCase();
    const all = everything(raw.trim());
    if (!q) {
      const recent = all.filter((x) => x.kind === "Chat").slice(0, 6);
      return [...all.filter((x) => x.kind === "Action" && x.rank >= 2), ...all.filter((x) => x.kind === "Section"), ...recent];
    }
    const words = q.split(/\s+/).filter(Boolean);
    const scored = all.map((it) => [it, it.kind === "Search" ? 0 : score(it, words, q)]).filter(([, s]) => s > -Infinity);
    scored.sort((a, b) => b[1] - a[1]);
    return scored.slice(0, 40).map(([it]) => it);
  }

  function draw() {
    items = results(input.value);
    active = Math.min(active, Math.max(0, items.length - 1));
    list.textContent = "";
    if (!items.length) {
      list.appendChild(el("li", "jump-empty", "Nothing by that name."));
      input.removeAttribute("aria-activedescendant");
      return;
    }
    items.forEach((it, i) => {
      const li = el("li", "jump-item" + (i === active ? " active" : ""));
      li.id = `jump-${i}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(i === active));
      li.append(el("span", "jump-kind", it.kind), el("span", "jump-label", it.label));
      if (it.detail) li.appendChild(el("span", "jump-detail", it.detail));
      li.onmousemove = () => { if (active !== i) { active = i; mark(); } };
      li.onclick = () => pick(i);
      list.appendChild(li);
    });
    input.setAttribute("aria-activedescendant", `jump-${active}`);
  }
  function mark() {
    [...list.children].forEach((li, i) => { li.classList.toggle("active", i === active); li.setAttribute("aria-selected", String(i === active)); });
    input.setAttribute("aria-activedescendant", `jump-${active}`);
    list.children[active]?.scrollIntoView?.({ block: "nearest" });
  }
  function pick(i) {
    const it = items[i];
    if (!it) return;
    close(false);
    try { it.run(); } catch (e) { console.error(e); if (typeof setToast === "function") setToast(String(e?.message || e), 5000); }
  }

  function build() {
    box = el("div", "overlay jump-overlay");
    box.hidden = true;
    const panel = el("div", "panel jump");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", "Go anywhere");
    input = el("input", "jump-input");
    input.type = "text";
    input.placeholder = "Go to a chat, project, workflow or model, or type what to do";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-controls", "jump-list");
    input.setAttribute("aria-autocomplete", "list");
    input.autocomplete = "off";
    input.spellcheck = false;
    list = el("ul", "jump-list");
    list.id = "jump-list";
    list.setAttribute("role", "listbox");
    const foot = el("p", "jump-foot", "↑ ↓ to move · Enter to open · Esc to close");
    panel.append(input, list, foot);
    box.appendChild(panel);
    box.addEventListener("mousedown", (e) => { if (e.target === box) close(true); });
    input.addEventListener("input", () => { active = 0; draw(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); if (items.length) { active = (active + 1) % items.length; mark(); } }
      else if (e.key === "ArrowUp") { e.preventDefault(); if (items.length) { active = (active - 1 + items.length) % items.length; mark(); } }
      else if (e.key === "Enter") { e.preventDefault(); pick(active); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === "Tab") e.preventDefault(); // the box is the whole dialog
    });
    document.body.appendChild(box);
  }

  function open(text = "") {
    if (!box) build();
    back = document.activeElement;
    box.hidden = false;
    input.value = text;
    active = 0;
    draw();
    input.focus();
    input.select();
  }
  function close(restore) {
    if (!box || box.hidden) return;
    box.hidden = true;
    if (restore && back?.focus && document.contains(back)) back.focus();
    back = null;
  }

  window.NHJump = { open, close, results, get isOpen() { return !!box && !box.hidden; } };
})();
