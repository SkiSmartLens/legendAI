// New Horizon 0.8: one file with everything you made in New Horizon, to keep safe or move to another computer.
// It holds your chats, projects (with their files and memory), what New Horizon remembers about you, your
// workflows, saved prompts and saved answers. It never holds keys or passwords (those stay in this computer's password
// store), so cloud providers are added again on the new computer. Restoring adds what isn't here yet and
// changes nothing that is. Knowledge → "Back up everything" and "Restore from a backup".
(() => {
  const VERSION = 1;

  /** `opts.auto`: the weekly backup, which may go to a synced folder: chats kept on this computer and Local only
   *  projects (with their chats) stay out of it. */
  async function make(opts = {}) {
    await window.NHWorkflows?.ready?.(); // this computer's workflows are read when first needed
    await window.NHSaved?.ready; // and saved answers
    const localProj = new Set((typeof projects !== "undefined" ? projects : []).filter((p) => opts.auto && p.localOnly).map((p) => p.id));
    const allChats = typeof chats !== "undefined" ? chats : [];
    const list = allChats.filter((c) => !opts.auto || (!c.private && !localProj.has(c.project))).map((c) => slimChat(c, false));
    /** A saved answer that may go into the weekly backup: not from a chat kept on this computer (then or now),
     *  nor from a Local only project (as NHReview.forBackup does for cards). */
    const savedOk = (x) => {
      if (!opts.auto) return true;
      if (x.private) return false;
      const chat = x.chat ? allChats.find((c) => c.id === x.chat) : null;
      return !chat?.private && !localProj.has(x.project) && !localProj.has(chat?.project);
    };
    const projs = (typeof projects !== "undefined" ? projects : []).filter((p) => !localProj.has(p.id)).map(({ cloudOk, ...rest }) => rest); // which providers may read a project is this computer's choice
    return {
      newHorizonBackup: VERSION,
      made: new Date().toISOString(),
      chats: list,
      projects: projs,
      memory: typeof memory === "object" ? { on: memory.on, facts: memory.facts.slice() } : null,
      workflows: (window.NHWorkflows?.flows || []).map((w) => JSON.parse(JSON.stringify(w))),
      prompts: (window.NHPrompts?.all() || []).filter((p) => p.own).map(({ name, text }) => ({ name, text })),
      saved: (window.NHSaved?.list || []).filter(savedOk).map((x) => ({ ...x })), // saved answers (saved.js)
      cards: window.NHReview ? (await NHReview.ready, NHReview.forBackup(!!opts.auto)) : [], // review cards (review.js)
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
    if (Array.isArray(d.cards) && window.NHReview) got.cards = await NHReview.restore(d.cards);
    return got;
  }

  function say(got) {
    const bits = [];
    const n = (k, one, many) => { if (got[k]) bits.push(`${got[k]} ${got[k] === 1 ? one : many}`); };
    n("chats", "chat", "chats"); n("projects", "project", "projects"); n("facts", "memory item", "memory items"); n("workflows", "workflow", "workflows"); n("prompts", "prompt", "prompts"); n("saved", "saved answer", "saved answers"); n("cards", "review card", "review cards");
    const added = bits.length ? `Added ${bits.join(", ")}.` : "Nothing new to add: it's all here already.";
    if (!got.skipped) return added;
    return got.skipped === 1 ? `${added} 1 thing already here was left as it is.` : `${added} ${got.skipped} things already here were left as they are.`;
  }

  /** Why a backup made now would be missing things, or "" when it's complete. */
  function notReady() {
    if (typeof chatStore !== "undefined" && (chatStore === "loading" || projectStore === "loading")) return "Your chats are still loading. Try again in a moment.";
    if (window.NHSaved && !NHSaved.readOk && window.NHStore?.kv) return "Your saved answers couldn't be read, so a backup now would leave them out. Restart New Horizon and try again.";
    return "";
  }
  /** The backup, or null when the save was cancelled. */
  async function save() {
    await window.NHSaved?.ready;
    const why = notReady();
    if (why) throw new Error(why);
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

  // ---------------- automatic backups (autobackup.rs) ----------------
  // Once a week, the same file as "Back up everything" goes into a folder chosen once; the newest five are kept.
  const call = window.__TAURI__?.core?.invoke;
  const WEEK = 7 * 86_400_000;
  const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  let autoBusy = false;
  /** Makes a backup now if one is due (or `force`). Returns the new state, or null when nothing was done
   *  (with `why` set to the reason when it was asked for by hand). */
  async function autoRun(force, why) {
    if (!call || window.NH_WEB) return null;
    if (autoBusy) { if (why) why.text = "A backup is being written already."; return null; }
    // Never from a partly read or damaged start: the new file would replace the good ones in the rotation.
    await window.NHSaved?.ready;
    const notYet = notReady()
      || (typeof chatStore !== "undefined" && (chatStore !== "file" || projectStore !== "file") ? "Your chats couldn't be read from their file this time, so no weekly backup is made until they can." : "")
      || (window.NH_STORE_DAMAGED ? "Your saved chats couldn't be read at the start, so weekly backups wait until New Horizon starts normally again." : "")
      || (window.NHRoute?.localOnly?.(null, null) ? "Local only is on for the whole app, so nothing is copied to the backup folder. Use Back up everything to save a file yourself." : "");
    if (notYet) { if (why) why.text = notYet; return null; }
    let st;
    try { st = await call("autobackup_get"); } catch { return null; }
    if (!st?.dir || (!force && Date.now() - (st.last || 0) < WEEK)) return null;
    autoBusy = true;
    try {
      const d = await make({ auto: true });
      return await call("autobackup_write", { text: JSON.stringify(d), date: localDay(), now: Date.now() });
    } catch (e) {
      console.error("Automatic backup", e);
      // Said once a day at most (the app waits a day before trying again when it was the writing that failed;
      // the day is kept here for a failure before that); Knowledge shows it too.
      let told = "";
      try { told = localStorage.getItem("nh-autobackup-told") || ""; } catch { /* */ }
      if (why || told !== localDay()) {
        try { localStorage.setItem("nh-autobackup-told", localDay()); } catch { /* */ }
        if (typeof setToast === "function") setToast(`The weekly backup couldn't be written: ${e?.message || e}`, 9000);
      }
      if (why) why.text = String(e?.message || e);
      return null;
    } finally { autoBusy = false; }
  }
  if (call && !window.NH_WEB) {
    // A minute after the start (the chats are loaded by then), then every few hours while the app is open.
    setTimeout(() => autoRun(false), 60_000);
    setInterval(() => autoRun(false), 3 * 3_600_000);
  }
  /** Knowledge: the row that turns weekly backups on or off. */
  function autoRow(box) {
    if (!call || window.NH_WEB) return;
    const row = document.createElement("div");
    row.className = "btn-row auto-backup";
    const words = document.createElement("span");
    words.className = "msg-line";
    const draw = (st) => {
      row.replaceChildren(words);
      if (st?.dir) {
        words.textContent = st.error ? `The last weekly backup to ${st.dir} couldn't be written: ${st.error}`
          : `Weekly backups go to ${st.dir}${st.last && st.file ? `; the last one was ${new Date(st.last).toLocaleDateString()}` : ""}. The newest five are kept. Chats kept on this computer and Local only projects are left out.`;
        const now = document.createElement("button"); now.type = "button"; now.className = "btn-outline small"; now.textContent = "Back up now";
        now.onclick = async () => {
          now.disabled = true;
          const why = {};
          const s = await autoRun(true, why);
          now.disabled = false;
          if (s) { draw(s); setToast(`Backed up to ${s.file}.`, 4000); } else { setToast(why.text || "Not backed up.", 6000); call("autobackup_get").then(draw).catch(() => {}); }
        };
        const off = document.createElement("button"); off.type = "button"; off.className = "btn-outline small"; off.textContent = "Turn off";
        off.onclick = async () => draw(await call("autobackup_off"));
        row.append(now, off);
      } else {
        words.textContent = "Back up automatically once a week to a folder you choose (a USB stick or a synced folder works well). Chats kept on this computer and Local only projects are left out.";
        const pick = document.createElement("button"); pick.type = "button"; pick.className = "btn-outline small"; pick.textContent = "Choose a folder";
        pick.onclick = async () => {
          try {
            const s = await call("autobackup_pick");
            if (!s) return;
            draw(s);
            const done = await autoRun(true);
            if (done) { draw(done); setToast(`Backed up to ${done.file}.`, 4000); }
          } catch (e) { setToast(String(e?.message || e), 7000); }
        };
        row.append(pick);
      }
    };
    call("autobackup_get").then(draw).catch(() => {});
    box.appendChild(row);
  }

  window.NHBackup = { make, restore, say, save, pickAndRestore, autoRun, autoRow, VERSION };
})();
