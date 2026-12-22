// 0.8: "Check this answer" (an answer's More menu). Another model reads the question and the answer and lists
// mistakes, wrong facts, bugs or important missing points, or says it looks right. Its note is kept on the
// answer (item.check {by, text, ts}) and shown folded under it ("Second look by …"). The checking model is
// picked from the models that may read this chat: a private chat or a Local only project offers only the
// model on this computer (ask.js and the app check again).
(() => {
  "use strict";
  const SYSTEM = "You check another assistant's answer for the person who asked. Read the question and the answer. " +
    "List each mistake, wrong fact, bug or important missing point on its own line, starting with \"- \", and say what is right instead. " +
    "Be specific and brief. Don't rewrite the whole answer. If you find nothing wrong, start with \"Looks right\" and say why in one sentence.";
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  /** The chat item an answer's bubble shows (main.js shownRows: item -> row). */
  function itemOf(bubble) {
    const row = bubble.closest(".msg");
    if (typeof shownRows === "undefined" || !row) return null;
    for (const [it, r] of shownRows) if (r === row) return it;
    return null;
  }
  /** The question an answer item answered: the user message before it. */
  function questionOf(it) {
    const i = current.items.indexOf(it);
    for (let k = i - 1; k >= 0; k--) {
      const x = current.items[k];
      if (x.role === "user" && typeof x.content === "string") return x.content;
    }
    return "";
  }

  /** The models that may check an answer in this chat. */
  function checkers(it) {
    const out = [];
    const loc = engine.local || engine;
    const wrote = (key) => (key ? it.model === NHRoute.byKey(key)?.name : !it.route?.cloud);
    if (loc.model && !loc.error && baseUrl) out.push({ key: null, name: typeof modelName === "function" ? modelName(loc) : "This computer", sub: "This computer" });
    if (window.NHRoute && !NHRoute.localOnly(current.project, current)) for (const m of NHRoute.cloudModels()) out.push({ key: m.key, name: m.name, sub: m.providerName });
    // The model that wrote the answer goes last: another model is more likely to see what it missed.
    for (const o of out) if (wrote(o.key)) o.sub = `${o.sub} · wrote this answer`;
    return [...out.filter((o) => !wrote(o.key)), ...out.filter((o) => wrote(o.key))];
  }

  async function run(bubble, it, who) {
    const chat = current;
    const q = questionOf(it);
    const a = String(it.content || "").slice(0, 12000);
    if (!a.trim()) return;
    const m = who.key ? NHRoute.byKey(who.key) : null;
    const route = m ? { provider: m.provider, model: m.model, providerName: m.providerName, local: m.local, price_in: m.price_in, price_out: m.price_out } : "local";
    setToast(`${who.name} is checking the answer…`, 8000);
    try {
      const text = await NHProjects.askOnce(SYSTEM, `Question:\n${q.slice(0, 4000) || "(none)"}\n\nAnswer to check:\n${a}`, 700, "check", undefined, { chat, route }); // ask.js and the app check the chat and its project
      if (!text) { setToast("The model gave no answer. Try again or pick another model.", 6000); return; }
      it.check = { by: who.name, text: text.slice(0, 6000), ts: Date.now() };
      saveChats();
      if (chat === current) render();
      setToast(/^looks right/i.test(text) ? `${who.name}: looks right.` : `${who.name} found something: see under the answer.`, 5000);
    } catch (e) {
      setToast(String(e?.message || e), 7000);
    }
  }

  function answerItems(bubble) {
    if (typeof current !== "object" || !current || !window.NHProjects?.askOnce) return [];
    return [{
      name: "Check this answer",
      sub: "Another model looks for mistakes",
      run: () => {
        const it = itemOf(bubble);
        if (!it || it.failed || bubble.closest(".msg")?.classList.contains("live")) { setToast("Check a finished answer: this one is still being written, or it failed.", 5000); return; }
        if (typeof busy !== "undefined" && busy) { setToast("Wait for the answer to finish, then check it.", 4000); return; }
        const list = checkers(it);
        if (!list.length) { setToast("No model can check it yet: the model on this computer is still starting.", 5000); return; }
        const btn = bubble.closest(".msg")?.querySelector(".msg-actions button:last-of-type") || bubble;
        NHShell.popMenu(btn, list.slice(0, 12).map((o) => ({ name: o.name, sub: o.sub, run: () => run(bubble, it, o) })), "Which model checks it?");
      },
    }];
  }

  /** The folded note under an answer (main.js makeRow). */
  function draw(bubble, check) {
    const d = el("details", "check-note");
    const s = el("summary", null, `Second look by ${check.by}${/^looks right/i.test(check.text) ? ": looks right" : ""}`);
    d.appendChild(s);
    const body = el("div", "md");
    if (typeof setAnswer === "function") setAnswer(body, check.text); else body.textContent = check.text;
    const forget = el("button", "link-btn", "Remove this note"); forget.type = "button";
    forget.onclick = () => {
      const it = itemOf(bubble);
      if (it) { delete it.check; saveChats(); render(); }
    };
    d.append(body, forget);
    bubble.after(d);
    return d;
  }

  window.NHCheck = { answerItems, draw, checkers };
})();
