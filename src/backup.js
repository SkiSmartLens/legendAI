// New Horizon 0.8: one file with everything you made in New Horizon, to keep safe or move to another computer.
// It holds your chats, projects (with their files and memory), what New Horizon remembers about you, your
// workflows, saved prompts and saved answers. It never holds keys or passwords (those stay in this computer's password
// store), so cloud providers are added again on the new computer. Restoring adds what isn't here yet and
// changes nothing that is. Knowledge → "Back up everything" and "Restore from a backup".
(() => {
  const VERSION = 1;

  async function make() {
    await window.NHWorkflows?.ready?.(); // this computer's workflows are read when first needed
    const list = (typeof chats !== "undefined" ? chats : []).map((c) => slimChat(c, false));
    const projs = (typeof projects !== "undefined" ? projects : []).map(({ cloudOk, ...rest }) => rest); // which providers may read a project is this computer's choice
    return {
      newHorizonBackup: VERSION,
      made: new Date().toISOString(),
      chats: list,
      projects: projs,
      memory: typeof memory === "object" ? { on: memory.on, facts: memory.facts.slice() } : null,
      workflows: (window.NHWorkflows?.flows || []).map((w) => JSON.parse(JSON.stringify(w))),
      prompts: (window.NHPrompts?.all() || []).filter((p) => p.own).map(({ name, text }) => ({ name, text })),
      saved: (window.NHSaved?.list || []).map((x) => ({ ...x })), // saved answers (saved.js)
    };
  }

  /** Adds what the backup has and this computer hasn't. Returns what was added, for the message. */
  async function restore(d) {
    if (!d || d.newHorizonBackup !== VERSION) throw new Error("That file isn't a New Horizon backup.");
    const got = { chats: 0, projects: 0, facts: 0, workflows: 0, prompts: 0, saved: 0, skipped: 0 };
    if (Array.isArray(d.projects) && typeof projects !== "undefined") {
      for (const p of d.projects) {
        if (!p || typeof p.id !== "string" || typeof p.name !== "string") continue;
        if (projects.some((x) => x.id === p.id)) { got.skipped++; continue; }
        projects.push({ ...p, cloudOk: undefined, files: Array.isArray(p.files) ? p.files.filter((f) => f && typeof f.name === "string").map((f) => ({ name: f.name, text: String(f.text || "") })) : [], memory: Array.isArray(p.memory) ? p.memory.filter((m) => m && typeof m.text === "string") : [] });
        got.projects++;
      }
      if (got.projects && typeof saveProjects === "function") saveProjects();
    }
    if (Array.isArray(d.chats) && typeof chats !== "undefined") {
      const fresh = cleanChats(d.chats).filter((c) => {
        if (chats.some((x) => x.id === c.id)) { got.skipped++; return false; }
        return true;
      });
      for (const c of fresh) { c.context = []; if (c.project && !projects.some((p) => p.id === c.project)) delete c.project; }
      chats.push(...fresh);
      got.chats = fresh.length;
      if (fresh.length) { saveChats(); renderList(); }
    }
    if (d.memory && Array.isArray(d.memory.facts) && typeof memory === "object") {
      // Through memoryAdd (memory.js): the same cleaning, duplicate check and limit as facts added by hand.
      for (const f of d.memory.facts) {
        if (typeof f !== "string" || !f.trim()) continue;
        const before = memory.facts.length;
        if (memoryAdd(f) && memory.facts.length > before) got.facts++;
      }
    }
    if (Array.isArray(d.workflows) && window.NHWorkflows) got.workflows = await NHWorkflows.adopt(d.workflows);
    if (Array.isArray(d.prompts) && window.NHPrompts) {
      const have = new Set(NHPrompts.all().filter((p) => p.own).map((p) => p.name));
      for (const p of d.prompts) if (p && typeof p.name === "string" && typeof p.text === "string" && !have.has(NHPrompts.clean(p.name)) && NHPrompts.add(p.name, p.text)) got.prompts++;
    }
    if (Array.isArray(d.saved) && window.NHSaved) {
      // Oldest first, so the newest stays on top; add() leaves out what's saved already.
      for (const x of d.saved) {
        if (!x || typeof x.text !== "string") continue;
        const r = await NHSaved.add(x, true); // its own date kept
        if (r === "saved") got.saved++; else if (r === "already") got.skipped++;
      }
    }
    return got;
  }

  function say(got) {
    const bits = [];
    const n = (k, one, many) => { if (got[k]) bits.push(`${got[k]} ${got[k] === 1 ? one : many}`); };
    n("chats", "chat", "chats"); n("projects", "project", "projects"); n("facts", "memory item", "memory items"); n("workflows", "workflow", "workflows"); n("prompts", "prompt", "prompts"); n("saved", "saved answer", "saved answers");
    const added = bits.length ? `Added ${bits.join(", ")}.` : "Nothing new to add: it's all here already.";
    if (!got.skipped) return added;
    return got.skipped === 1 ? `${added} 1 thing already here was left as it is.` : `${added} ${got.skipped} things already here were left as they are.`;
  }

  /** The backup, or null when the save was cancelled. */
  async function save() {
    const d = await make();
    const day = new Date().toISOString().slice(0, 10);
    const ok = await saveText(`New Horizon backup ${day}.nhbackup.json`, JSON.stringify(d));
    return ok === false ? null : d;
  }

  function pickAndRestore(msg) {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".json,application/json";
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      try {
        const got = await restore(JSON.parse(await f.text()));
        msg.textContent = say(got);
        msg.className = "msg-line ok";
      } catch (e) { msg.textContent = e.message || String(e); msg.className = "msg-line bad"; }
    };
    inp.click();
  }

  window.NHBackup = { make, restore, say, save, pickAndRestore, VERSION };
})();
