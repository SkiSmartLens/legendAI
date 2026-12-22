// New Horizon 0.8: saved prompts. Type / at the start of the message box to pick one (↑ ↓, Enter or Tab),
// and its words go in the box, ready to finish and send. A few come built in; your own are made, changed and
// deleted under Knowledge → Prompts, or with "Save as a prompt" in that list. Kept on this computer.
(() => {
  const KEY = "nh-prompts";
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const BUILT_IN = [
    { name: "summarize", text: "Summarize this in a few bullet points, keeping every number, date and name:\n\n" },
    { name: "explain", text: "Explain this simply, as if to a smart 12-year-old, with one everyday example:\n\n" },
    { name: "email", text: "Write a short, friendly email that says: " },
    { name: "reply", text: "Write a reply to this message. Keep it short and polite, and answer every question in it:\n\n" },
    { name: "fix", text: "Fix the spelling and grammar in this, and change nothing else:\n\n" },
    { name: "translate", text: "Translate this into English, keeping the tone:\n\n" },
    { name: "plan", text: "Make a step-by-step plan for this, with what to do first and what could go wrong: " },
    { name: "pros-cons", text: "List the pros and cons of this, then say which way you'd lean and why: " },
    { name: "slides", text: "Make a slide deck about this. Start each slide with a ## title, then 3 to 5 short bullet points (no full paragraphs): ", tip: "When the answer is ready, pick More under it, then Save as slides." },
    { name: "graph", text: "Graph this and explain its key features (domain and range, intercepts, vertex or turning points, asymptotes). Put the equations in a ```graph block, one per line: " },
    { name: "chart", text: "Make a chart of this. Answer with a ```chart block: first a line `type: bar` (or line, or pie) and a line `title: …`, then a header line like `Month, Sales`, then one line per item like `Jan, 120`: " },
    { name: "outline", text: "Make an outline for an essay about this: a thesis in one sentence, then the sections with 2 or 3 points each and the evidence each needs: " },
    { name: "cite", text: "Write citations for these sources in APA and MLA style. Use only the details given, and mark anything missing as [missing]:\n\n" },
    { name: "feedback", text: "Give me honest feedback on this, like a teacher: what works, the 3 most important things to fix, and why. Don't rewrite it:\n\n" },
    { name: "study", text: "Quiz me on this topic with 5 questions, one at a time, and tell me after each answer what I got right or wrong: " },
  ];
  let mine = (() => { try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v.filter((p) => p && p.name && typeof p.text === "string") : []; } catch { return []; } })();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(mine)); } catch { /* full */ } };
  const clean = (n) => String(n || "").trim().toLowerCase().replace(/^\/+/, "").replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 40);

  /** Yours first, then the built-in ones you haven't replaced with your own of the same name. */
  function all() {
    const names = new Set(mine.map((p) => p.name));
    return [...mine.map((p) => ({ ...p, own: true })), ...BUILT_IN.filter((p) => !names.has(p.name))];
  }
  function add(name, text) {
    const n = clean(name);
    if (!n || !String(text || "").trim()) return false;
    mine = mine.filter((p) => p.name !== n);
    mine.unshift({ name: n, text: String(text), created: Date.now() });
    save();
    return true;
  }
  function remove(name) { mine = mine.filter((p) => p.name !== name); save(); }

  // ---------------- the list under the message box ----------------
  const promptBox = document.getElementById("prompt");
  const composer = document.getElementById("composer");
  let pop = null, shown = [], active = 0;
  let picked = null; // the workflow picked from the list, by its slash name

  /** 0.8: your workflows are in the list too ("/plan-my-day", then what it starts with, then Enter runs it). */
  function workflowItems() {
    if (typeof WEB !== "undefined" && WEB) return [];
    const seen = new Set();
    const out = [];
    for (const wf of window.NHWorkflows?.flows || []) {
      const n = clean(wf.name);
      if (!n || seen.has(n)) continue;
      seen.add(n);
      out.push({ name: n, text: wf.description || "Runs this workflow", workflow: wf });
    }
    return out;
  }
  function matches() {
    const m = promptBox?.value.match(/^\/([\p{L}\p{N}_-]*)$/u);
    if (!m) return null;
    const q = m[1].toLowerCase();
    const fit = (p) => p.name.startsWith(q) || (q.length > 1 && p.name.includes(q));
    return [...all().filter(fit).slice(0, 8), ...workflowItems().filter(fit).slice(0, 4)];
  }
  function close() { if (pop) pop.hidden = true; shown = []; promptBox?.removeAttribute("aria-activedescendant"); promptBox?.setAttribute("aria-expanded", "false"); }
  function draw() {
    const list = matches();
    if (!list) return close();
    if (!pop) {
      pop = el("ul", "prompt-pop");
      pop.id = "prompt-pop";
      pop.setAttribute("role", "listbox");
      pop.setAttribute("aria-label", "Saved prompts");
      composer.appendChild(pop);
      promptBox.setAttribute("aria-controls", "prompt-pop");
    }
    shown = list;
    active = Math.min(active, Math.max(0, list.length - 1));
    pop.textContent = "";
    if (!list.length) {
      pop.appendChild(el("li", "pp-empty", "No saved prompt by that name. Add your own under Knowledge → Prompts."));
    }
    list.forEach((p, i) => {
      const li = el("li", "pp-item" + (i === active ? " active" : ""));
      li.id = `pp-${i}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(i === active));
      li.append(el("b", null, `/${p.name}`), el("span", null, (p.workflow ? "Workflow: " : "") + p.text.replace(/\s+/g, " ").trim().slice(0, 90)));
      li.onmousedown = (e) => { e.preventDefault(); use(i); };
      pop.appendChild(li);
    });
    pop.hidden = false;
    promptBox.setAttribute("aria-expanded", "true");
    if (list.length) promptBox.setAttribute("aria-activedescendant", `pp-${active}`);
  }
  function use(i) {
    const p = shown[i];
    if (!p) return;
    close();
    if (p.workflow) {
      picked = p.name; // this name means the workflow now, even if a prompt has it too
      // The box keeps "/name ", then what the workflow starts with; Enter runs it (the submit below).
      promptBox.value = `/${p.name} `;
      promptBox.dispatchEvent(new Event("input", { bubbles: true }));
      promptBox.focus();
      promptBox.setSelectionRange(promptBox.value.length, promptBox.value.length);
      if (typeof setToast === "function") setToast(p.workflow.inputLabel ? `${p.workflow.inputLabel} Then press Enter to run "${p.workflow.name}".` : `Press Enter to run "${p.workflow.name}".`, 6000);
      return;
    }
    // 0.8: {{today}} and {{time}} are filled in when the prompt is used.
    const now = new Date();
    const words = p.text.replace(/\{\{\s*today\s*\}\}/gi, now.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" }))
      .replace(/\{\{\s*time\s*\}\}/gi, now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
    promptBox.value = words;
    if (p.tip && typeof setToast === "function") setToast(p.tip, 8000);
    promptBox.dispatchEvent(new Event("input", { bubbles: true }));
    promptBox.focus();
    // A [part in brackets] is selected, so typing replaces it; otherwise the cursor goes to the end.
    const b = words.search(/\[[^\]\n]{1,60}\]/);
    if (b >= 0) promptBox.setSelectionRange(b, b + words.slice(b).indexOf("]") + 1);
    else promptBox.setSelectionRange(words.length, words.length);
  }
  if (promptBox && composer) {
    promptBox.setAttribute("aria-expanded", "false");
    promptBox.addEventListener("input", () => { active = 0; draw(); });
    promptBox.addEventListener("blur", () => setTimeout(close, 120));
    // Capture on the form: these keys belong to the list while it's open (before Enter sends).
    composer.addEventListener("keydown", (e) => {
      if (e.target !== promptBox || !pop || pop.hidden || !shown.length) {
        if (e.key === "Escape" && pop && !pop.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); e.stopPropagation();
        active = (active + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
        draw();
      } else if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
        e.preventDefault(); e.stopPropagation();
        use(active);
      } else if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation(); close();
      }
    }, true);
  }

  // "/workflow-name what it starts with" sent from the message box runs that workflow instead of asking.
  if (composer && promptBox) {
    composer.addEventListener("submit", (e) => {
      const m = promptBox.value.match(/^\/([\p{L}\p{N}_-]+)(?:\s+([\s\S]*))?$/u);
      const name = m?.[1].toLowerCase();
      const chosen = picked === name;
      picked = null;
      if (!m || (!chosen && all().some((p) => p.name === name))) return;
      const wf = workflowItems().find((x) => x.name === name)?.workflow;
      if (!wf) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // The box is emptied first: a step (Coder) may put its own text there.
      const typed = promptBox.value;
      promptBox.value = "";
      promptBox.dispatchEvent(new Event("input", { bubbles: true }));
      const run = window.NHWorkflows.start(wf, (m[2] || "").trim());
      if (!run) { promptBox.value = typed; promptBox.dispatchEvent(new Event("input", { bubbles: true })); }
    }, true);
  }

  // ---------------- Knowledge → Prompts ----------------
  function manage(out) {
    out.appendChild(el("h2", "section-title", "Prompts"));
    out.appendChild(el("p", "page-sub", "Type / at the start of the message box to use one. Words in [square brackets] are selected, so you can type over them, and {{today}} and {{time}} become the date and time. Your workflows are in that list too: pick one, type what it starts with, and press Enter to run it."));
    const form = el("form", "x-card prompt-form");
    const name = el("input", "text-in"); name.placeholder = "Name, e.g. weekly-report"; name.maxLength = 40;
    const text = el("textarea", "text-in"); text.placeholder = "The words that go in the message box, e.g. Write my weekly report for {{today}} from these notes: [notes]"; text.rows = 3;
    const b = el("button", "btn-primary small", "Save prompt"); b.type = "submit";
    const msg = el("p", "msg-line");
    form.append(name, text, b, msg);
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!add(name.value, text.value)) { msg.textContent = "Give it a name and some words."; msg.className = "msg-line bad"; return; }
      if (typeof setToast === "function") setToast(`Saved. Type /${clean(name.value)} in the message box to use it.`, 5000);
      window.NHShell?.redraw();
    };
    out.appendChild(form);
    const list = el("div", "row-list");
    for (const p of all()) {
      const r = el("div", "row-item");
      const t = el("div", "grow");
      t.append(el("div", "ri-title", `/${p.name}${p.own ? "" : " (built in)"}`), el("div", "ri-sub", p.text.replace(/\s+/g, " ").trim().slice(0, 140)));
      r.appendChild(t);
      const e = el("button", "btn-outline small", "Edit"); e.type = "button";
      e.onclick = () => { name.value = p.name; text.value = p.text; name.focus(); form.scrollIntoView?.({ block: "center" }); };
      r.appendChild(e);
      if (p.own) {
        const d = el("button", "btn-outline small", "Delete"); d.type = "button";
        d.onclick = () => { remove(p.name); window.NHShell?.redraw(); };
        r.appendChild(d);
      }
      list.appendChild(r);
    }
    out.appendChild(list);
  }

  /** Put a prompt's words in the message box (Go anywhere). */
  function insert(p) {
    window.NHShell?.go("chat");
    if (!promptBox) return;
    shown = [p];
    use(0);
  }

  window.NHPrompts = { all, add, remove, manage, insert, clean };
})();
