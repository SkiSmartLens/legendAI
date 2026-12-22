// New Horizon 0.8: compare two models side by side (roadmap Stage 2).
// The same question goes to two models at once, and both answers stream in next to each other. Only
// one model runs on this computer at a time, so a comparison is two cloud models, or this computer's
// model and a cloud model (the audit's advice: two local models would answer one after the other).
// After both have answered, one can review the other's answer (critique), and either answer can be
// kept in the chat. The cost of the extra request is said up front.
// Loaded after main.js and router.js.
(() => {
  "use strict";
  if (!window.NHShell || !window.NHRoute) return;
  const el = NHShell.el;
  let overlay = null;
  let aborts = [];

  function options(sel, value) {
    const loc = engine.local || engine;
    const list = [];
    if (loc.model && !loc.error) list.push(["local", `${(models.find((m) => m.id === loc.model) || {}).name || "This computer"} · this computer`]);
    for (const m of NHRoute.cloudModels()) list.push([m.key, `${m.name} · ${m.providerName}`]);
    sel.innerHTML = "";
    for (const [v, t] of list) { const o = el("option", null, t); o.value = v; if (v === value) o.selected = true; sel.appendChild(o); }
    return list.length;
  }
  const routeOf = (v) => {
    if (v === "local") return "local";
    const m = NHRoute.byKey(v);
    return m ? { provider: m.provider, model: m.model, providerName: m.providerName } : "local";
  };
  const nameOf = (sel) => sel.options[sel.selectedIndex]?.textContent || "";
  /** The name of the model behind a picker value ("local" or a cloud key), whatever the picker shows now. */
  const nameFor = (sel, v) => [...sel.options].find((o) => o.value === v)?.textContent || (v === "local" ? "This computer" : v);

  function body(question, v, history) {
    const cloud = v !== "local";
    const loc = engine.local || engine;
    const msgs = [{ role: "system", content: CHAT_SYSTEM }, ...history, { role: "user", content: question }];
    const b = { messages: msgs, stream: true, max_tokens: cloud ? 3000 : Math.min(1500, Math.floor((loc.context || 4096) / 3)), temperature: 0.6 };
    if (!cloud) {
      if (loc.tools) b.chat_template_kwargs = { enable_thinking: false };
      const tr = NHAsk.traits(loc.model);
      if (tr.stop.length) b.stop = [...tr.stop];
    }
    return b;
  }

  // Whether the open chat goes with the questions ("Include this chat"): only then is it named to the app,
  // so a project's privacy and its files' consent are asked about only when something of the project is sent.
  let chatIncluded = () => false;
  async function ask(pane, v, b) {
    const out = pane.querySelector(".cp-body");
    const foot = pane.querySelector(".cp-foot");
    out.textContent = "";
    foot.textContent = "Asking…";
    const ctl = new AbortController();
    aborts.push(ctl);
    const started = Date.now();
    let text = "", thought = "";
    try {
      if (v === "local" && !baseUrl) throw new Error("The model on this computer isn't ready yet.");
      const res = await NHAsk.post(b, ctl.signal, { route: routeOf(v), purpose: "compare", quiet: true, chat: chatIncluded() && typeof current === "object" ? current : null });
      if (!res.ok || !res.body) throw await engineError(res);
      const paint = window.NHChat?.painter(() => setAnswer(out, text || (thought ? "(thinking…)" : ""))) || { schedule: () => setAnswer(out, text), flush() {} };
      await NHAsk.read(res, (j) => {
        const d = j.choices?.[0]?.delta || {};
        if (d.reasoning_content) thought += d.reasoning_content;
        if (d.content) text += d.content;
        paint.schedule();
      });
      paint.flush();
      setAnswer(out, text.trim() || "(no answer)");
      foot.textContent = `${Math.max(1, Math.round((Date.now() - started) / 1000))} s · ${text.length.toLocaleString()} characters`;
    } catch (e) {
      if (e?.name === "AbortError") { foot.textContent = "Stopped."; return text; }
      out.textContent = e?.message || String(e);
      foot.textContent = "Failed.";
      return null;
    }
    return text.trim();
  }

  function open(question) {
    if (overlay) overlay.remove();
    overlay = el("div", "overlay");
    const panel = el("div", "panel wide");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.style.maxWidth = "1100px";
    const head = el("div", "panel-head");
    head.appendChild(el("h2", null, "Compare two models"));
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    head.appendChild(x);
    panel.appendChild(head);
    panel.appendChild(el("p", "panel-sub", "The same question goes to both models at once. A cloud model costs what that provider charges for each answer, so a comparison costs one extra answer. Only one model runs on this computer at a time."));
    const q = el("textarea", "text-in");
    q.rows = 3;
    q.style.width = "100%";
    q.value = question || "";
    q.placeholder = "Your question";
    panel.appendChild(q);
    const withChat = el("label", "switch-row");
    withChat.style.margin = "10px 0";
    const wc = el("input"); wc.type = "checkbox"; wc.checked = !!current?.items.length;
    chatIncluded = () => wc.checked;
    const wt = el("div"); wt.append(el("b", null, "Include this chat"), el("span", null, "Both models read the open chat first, as if it continued."));
    withChat.append(wc, wt);
    if (current?.items.length) panel.appendChild(withChat);
    const panes = el("div", "compare-panes");
    const mk = () => {
      const p = el("section", "compare-pane");
      const h = el("header");
      const sel = el("select");
      h.appendChild(sel);
      const b = el("div", "cp-body");
      const f = el("div", "cp-foot");
      p.append(h, b, f);
      panes.appendChild(p);
      return { p, sel };
    };
    const A = mk(), B = mk();
    const n = options(A.sel, engine.cloud ? engine.model : "local");
    const all = [...A.sel.options].map((o) => o.value);
    options(B.sel, all.find((v) => v !== A.sel.value) || all[0]);
    const bar = el("div", "btn-row");
    bar.style.margin = "12px 0";
    const go = el("button", "btn-primary small", "Ask both"); go.type = "button";
    const stop = el("button", "btn-outline small", "Stop"); stop.type = "button"; stop.hidden = true;
    const crit = el("button", "btn-outline small", "Have A review B"); crit.type = "button"; crit.hidden = true;
    const keepA = el("button", "btn-outline small", "Keep A's answer in the chat"); keepA.type = "button"; keepA.hidden = true;
    const keepB = el("button", "btn-outline small", "Keep B's answer in the chat"); keepB.type = "button"; keepB.hidden = true;
    const merge = el("button", "btn-outline small", "Combine the best of both"); merge.type = "button"; merge.hidden = true;
    merge.title = "Model A writes one answer from both: what each got right, without what either got wrong.";
    const msg = el("p", "msg-line");
    bar.append(go, stop, crit, merge, keepA, keepB);
    // The combined answer, under the two (made by model A when asked).
    const C = el("section", "compare-pane combined");
    C.hidden = true;
    const ch = el("header"); ch.appendChild(el("b", null, "Combined"));
    const keepC = el("button", "btn-outline small", "Keep this in the chat"); keepC.type = "button"; keepC.hidden = true;
    ch.appendChild(keepC);
    C.append(ch, el("div", "cp-body"), el("div", "cp-foot"));
    panel.append(bar, msg, panes, C);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    if (n < 2) { msg.textContent = "Add a cloud model (Models → Cloud providers) to compare: only one model runs on this computer at a time."; go.disabled = true; }
    const close = () => { for (const a of aborts) a.abort(); aborts = []; overlay?.remove(); overlay = null; };
    x.onclick = close;
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
    overlay.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    let answers = [null, null];
    let asked = "";
    let used = [null, null]; // the models that gave `answers` (the pickers may change afterwards)
    let combined = null;
    let combiner = null;
    const history = () => {
      if (!wc.checked || !current) return [];
      return current.items.filter((it) => (it.role === "user" || it.role === "assistant") && !it.failed && typeof it.content === "string").slice(-12).map((it) => ({ role: it.role, content: it.content }));
    };
    go.onclick = async () => {
      const text = q.value.trim();
      if (!text) { q.focus(); return; }
      if (A.sel.value === B.sel.value) { msg.textContent = "Pick two different models."; return; }
      msg.textContent = "";
      asked = text;
      go.disabled = true; stop.hidden = false; crit.hidden = merge.hidden = keepA.hidden = keepB.hidden = true;
      C.hidden = true; combined = null;
      const h = history();
      used = [A.sel.value, B.sel.value];
      answers = await Promise.all([ask(A.p, A.sel.value, body(text, A.sel.value, h)), ask(B.p, B.sel.value, body(text, B.sel.value, h))]);
      aborts = [];
      go.disabled = false; stop.hidden = true;
      crit.hidden = merge.hidden = !(answers[0] && answers[1]);
      keepA.hidden = !answers[0];
      keepB.hidden = !answers[1];
    };
    stop.onclick = () => { for (const a of aborts) a.abort(); aborts = []; };
    crit.onclick = async () => {
      crit.disabled = true;
      const prompt = `Question: ${asked}\n\nAnother assistant answered:\n\n${answers[1]}\n\nReview that answer: what is right, what is wrong or missing, and how you would improve it. Be specific and brief.`;
      const b = body(prompt, used[0], []);
      const r = await ask(A.p, used[0], b);
      if (r) {
        A.p.querySelector(".cp-foot").textContent = `Review of B by ${nameFor(A.sel, used[0])}`;
        // Pane A shows the review now: Keep keeps that, and Combine (which needs A's own answer) goes.
        answers[0] = r;
        keepA.textContent = "Keep the review in the chat";
        merge.hidden = true;
      }
      crit.disabled = false;
    };
    const keep = (k, sel) => () => {
      if (!answers[k] || !current) return;
      if (typeof startTurn === "function" && !busy) {
        // Routing learns from it: the model that gave the kept answer counts as preferred (router.js).
        NHRoute.recordPick(used[k], used[1 - k]);
        startTurn(asked);
        const nm = nameFor(sel, used[k]);
        current.items.push({ ts: Date.now(), role: "assistant", content: answers[k], model: nm.split(" · ")[0], route: { cloud: used[k] !== "local", provider: nm.split(" · ")[1], why: "Kept from a comparison" } });
        saveChats();
        render();
        close();
      }
    };
    merge.onclick = async () => {
      merge.disabled = true;
      C.hidden = false;
      keepC.hidden = true;
      const prompt = `Question: ${asked}\n\nAnswer 1:\n\n${answers[0]}\n\nAnswer 2:\n\n${answers[1]}\n\nWrite the single best answer to the question from these two: keep what each gets right, fix or leave out what either gets wrong, and don't mention that there were two answers.`;
      // The cloud model of the pair combines (the model here may not have room for both answers).
      const by = used[0] !== "local" ? used[0] : used[1];
      combiner = by;
      const r = await ask(C, by, body(prompt, by, []));
      if (r) { combined = r; keepC.hidden = false; C.querySelector(".cp-foot").textContent += ` · combined by ${nameFor(A.sel, by)}`; }
      merge.disabled = false;
    };
    keepC.onclick = () => {
      if (!combined || !current || typeof startTurn !== "function" || busy) return;
      startTurn(asked);
      const nm = nameFor(A.sel, combiner);
      current.items.push({ ts: Date.now(), role: "assistant", content: combined, model: `${nm.split(" · ")[0]} (combined)`, route: { cloud: combiner !== "local", provider: nm.split(" · ")[1], why: "Combined from two models' answers" } });
      saveChats();
      render();
      close();
    };
    keepA.onclick = keep(0, A.sel);
    keepB.onclick = keep(1, B.sel);
    q.focus();
  }

  window.NHCompare = { open };

  // The model menu offers it under the cloud models.
  const prevMenu = NHRoute.menu;
  NHRoute.menu = (box, ...rest) => {
    prevMenu(box, ...rest);
    const b = el("button", "menu-item");
    b.type = "button";
    b.innerHTML = '<span class="check"></span><span class="mi-text"><p class="mi-name">Compare two models…</p><p class="mi-sub">Ask two models the same question, side by side</p></span>';
    b.onclick = (e) => { e.stopPropagation(); if (typeof closeMenu === "function") closeMenu(); open(els.prompt.value.trim() || [...(current?.items || [])].reverse().find((it) => it.role === "user")?.content || ""); };
    box.appendChild(b);
  };
})();
