"use strict";
// 0.8: Check against a rubric (canvas). Paste the rubric your teacher gave you; New Horizon reads the writing
// in the canvas against each part of it and says, for each one, where it stands, the words in your writing that
// show it, and one change that would raise it. Nothing in the writing changes until you press "Ask for this".
// The rubric is kept with the chat's project (project.rubric), or on this computer when there's no project.
(() => {
  const text = document.getElementById("canvas-text");
  const quick = document.getElementById("canvas-quick");
  if (!text || !quick) return;
  const KEY = "nh-rubric";
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const projectNow = () => current?.project || null;
  let openedFor = null; // the chat's project when the panel opened: its rubric is the one shown and kept
  const project = () => (openedFor ? projects.find((p) => p.id === openedFor) : null) || null;
  const savedRubric = () => { const p = project(); if (p) return p.rubric || ""; try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
  const keepRubric = (r) => {
    const p = project();
    if (p) { if ((p.rubric || "") !== r) { p.rubric = r; saveProjects(); } return; }
    try { localStorage.setItem(KEY, r); } catch { /* full */ }
  };
  const SCHEMA = {
    type: "object",
    properties: {
      criteria: { type: "array", items: { type: "object", properties: { name: { type: "string" }, score: { type: "string" }, evidence: { type: "string" }, fix: { type: "string" } }, required: ["name", "score", "evidence", "fix"] } },
      overall: { type: "string" },
    },
    required: ["criteria", "overall"],
  };

  /** The parts of a model's answer that can be shown, or null. */
  function read(answer) {
    let root = null;
    const whole = String(answer).match(/\{[\s\S]*\}/);
    try { root = whole ? JSON.parse(whole[0]) : null; } catch { /* below: the forgiving reader */ }
    if (!root && typeof studyParseJSON === "function") root = studyParseJSON(answer);
    const list = typeof studyList === "function" ? studyList(root, ["criteria", "rubric", "items", "rows"]) : [];
    const s = (v) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").replace(/\s+/g, " ").trim();
    const rows = list.map((x) => ({ name: s(x?.name || x?.criterion || x?.category), score: s(x?.score ?? x?.level ?? x?.grade), evidence: s(x?.evidence || x?.quote).replace(/^["“”']+|["“”']+$/g, ""), fix: s(x?.fix || x?.suggestion || x?.improve) }))
      .filter((r) => r.name).slice(0, 15);
    if (!rows.length) return null;
    return { rows, overall: s(root && !Array.isArray(root) ? root.overall || root.summary : "") };
  }

  /** Where `quote` is in the writing (spaces and curly quotes don't matter), or null. */
  function find(quote, writing) {
    if (!quote) return null;
    const norm = (t) => t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
    const w = norm(writing).toLowerCase();
    // Each character of the writing, minus runs of spaces, so a quote with other line breaks still matches.
    const map = [];
    let flat = "";
    for (let i = 0; i < w.length; i++) {
      if (/\s/.test(w[i])) { if (flat.endsWith(" ")) continue; flat += " "; } else flat += w[i];
      map.push(i);
    }
    const q = norm(quote).toLowerCase().replace(/\s+/g, " ").replace(/^\.{3}|…|\.{3}$/g, "").trim();
    for (const probe of [q, q.slice(0, 60), q.slice(0, 30)]) {
      if (probe.length < 6) continue;
      const at = flat.indexOf(probe);
      if (at >= 0) return { start: map[at], end: map[Math.min(at + probe.length, map.length) - 1] + 1 };
    }
    return null;
  }

  let panel = null, running = false;
  function close() {
    if (running) abort?.abort(); // closing stops a check that's still reading
    panel?.remove();
    panel = null;
  }
  function open() {
    if (panel) { panel.querySelector("textarea")?.focus(); return; }
    openedFor = projectNow();
    panel = el("section", "rubric-panel");
    panel.setAttribute("aria-label", "Check against a rubric");
    const head = el("div", "rubric-head");
    head.append(el("strong", "", "Check against a rubric"));
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.onclick = close;
    head.append(x);
    const box = el("textarea", "rubric-box");
    box.rows = 5;
    box.placeholder = "Paste the rubric or the assignment's grading criteria here, like:\nThesis (4 points): clear, arguable claim\nEvidence (4 points): quotes support each point\nOrganization (4 points): …";
    box.value = savedRubric();
    box.setAttribute("aria-label", "The rubric");
    const row = el("div", "btn-row");
    const go = el("button", "btn-primary small", "Check my writing"); go.type = "button";
    row.append(go);
    const note = el("p", "rubric-note"); note.setAttribute("role", "status");
    const out = el("div", "rubric-out");
    panel.append(head, box, row, note, out);
    panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); text.focus(); } });
    go.onclick = () => check(box, go, note, out);
    quick.after(panel);
    box.focus();
  }

  async function check(box, go, note, out) {
    // Another chat (another project) is open in the canvas now: show its rubric instead of saving over it.
    if (projectNow() !== openedFor) {
      if (box.value.trim()) keepRubric(box.value.trim());
      openedFor = projectNow();
      box.value = savedRubric();
      out.replaceChildren();
      note.textContent = "This chat belongs to another project, so its rubric is shown now. Press Check again.";
      return;
    }
    const rubric = box.value.trim();
    const writing = text.value;
    if (!rubric) { note.textContent = "Paste the rubric first."; box.focus(); return; }
    if (!writing.trim()) { note.textContent = "Write or paste your work in the canvas first."; return; }
    if (canvas?.busy || busy) { note.textContent = "Wait for New Horizon to finish, then try again."; return; }
    if (!baseUrl && !engine.cloud) { note.textContent = "New Horizon is still starting. Try again in a moment."; return; }
    keepRubric(rubric);
    const parts = Math.min(15, Math.max(3, rubric.split(/\n+/).filter((l) => l.trim()).length));
    const max = Math.min(1600, 140 * parts + 200);
    if (nhTokens(writing) + nhTokens(rubric) + max + 300 > nhContext()) {
      note.textContent = `This is too long for ${modelName()} to read with the rubric in one go. Try one section at a time, or a model that can see more.`;
      return;
    }
    const prompt = `You are a careful teacher grading a student's writing against this rubric:\n\n${rubric}\n\n` +
      `Here is the writing:\n\n${writing}\n\n` +
      "For each criterion in the rubric, in its order, give: name (as the rubric says it), score (in the rubric's own terms, like 3/4 or Proficient), " +
      "evidence (a short exact quote of 5 to 20 words from the writing that shows the score, copied word for word; empty if nothing in the writing addresses it), " +
      "and fix (one specific change that would raise the score, said to the student; empty if it already has the top score). " +
      "Then overall: one or two sentences on the biggest thing to work on. Be honest and fair, not generous. " +
      'Reply with only JSON, like: {"criteria":[{"name":"Thesis","score":"3/4","evidence":"...","fix":"..."}],"overall":"..."}';
    const msgs = engine.tools ? [{ role: "system", content: CHAT_SYSTEM }, { role: "user", content: prompt }] : [{ role: "user", content: prompt }];
    canvas.busy = true;
    busy = true;
    running = true;
    abort = new AbortController();
    updateSend();
    canvasButtons();
    go.disabled = true;
    out.replaceChildren();
    note.textContent = `${modelName()} is reading it against the rubric…`;
    let got = null, msg = "";
    try {
      const { text: answer } = await nhAsk(msgs, { max, temperature: 0.2, json: SCHEMA });
      got = read(answer);
      if (!got) msg = "The check didn't come back in a form New Horizon could show. Try again, or try a bigger model.";
    } catch (err) {
      msg = err.name === "AbortError" ? "Stopped." : await explainFailure(err);
    }
    canvas.busy = false;
    busy = false;
    running = false;
    updateSend();
    canvasButtons();
    go.disabled = false;
    if (panel && out.isConnected) {
      note.textContent = msg || "This is New Horizon's reading of your work, not your teacher's grade.";
      if (got) show(got, out);
    }
    // A chat, model or mode picked while it was reading (whenIdle in main.js stopped it): do that now.
    const next = afterStop;
    afterStop = null;
    next?.();
  }

  function show({ rows, overall }, out) {
    if (overall) out.append(el("p", "rubric-overall", overall));
    const list = el("ul", "rubric-list");
    for (const r of rows) {
      const li = el("li", "rubric-row");
      const top = el("div", "rubric-top");
      top.append(el("span", "rubric-name", r.name));
      if (r.score) top.append(el("span", "rubric-score", r.score));
      li.append(top);
      if (r.evidence) {
        const q = el("button", "rubric-quote linkish", `“${r.evidence}”`);
        q.type = "button";
        q.title = "Show this in the writing";
        q.onclick = () => {
          const at = find(r.evidence, text.value);
          if (!at) { q.title = "This exact wording isn't in the writing now."; q.classList.add("missing"); return; }
          text.focus();
          text.setSelectionRange(at.start, at.end);
          // Scroll the box so the selection shows: about where its line is.
          const line = text.value.slice(0, at.start).split("\n").length;
          const lines = text.value.split("\n").length || 1;
          text.scrollTop = Math.max(0, (text.scrollHeight * (line - 1)) / lines - text.clientHeight / 3);
        };
        li.append(q);
      }
      if (r.fix) {
        const fix = el("p", "rubric-fix", r.fix);
        const ask = el("button", "chip-action", "Ask for this");
        ask.type = "button";
        ask.title = "New Horizon changes the writing in the canvas this way (What changed and Undo show it)";
        ask.onclick = () => { if (!canvas?.busy && !busy) canvasChange(`${r.fix} (For the rubric's "${r.name}".) Change only what this needs.`); };
        li.append(fix, ask);
      }
      list.append(li);
    }
    out.append(list);
  }

  const chip = el("button", "chip-action", "Check against a rubric");
  chip.type = "button";
  chip.onclick = open;
  quick.append(chip);
  // Closing the canvas closes this too (the next canvas may belong to another project with its own rubric).
  const cpanel = document.getElementById("canvas-panel");
  if (cpanel) new MutationObserver(() => { if (cpanel.hidden) close(); }).observe(cpanel, { attributes: true, attributeFilter: ["hidden"] });
  window.NHRubric = { read, find, open, close };
})();
