// New Horizon 0.8: the Models section (roadmap Stages 1 and 2).
// Tabs: On this computer (the downloaded models, with the existing Models panel for downloads), Cloud
// providers (add a provider and its key, choose its models, test them, set prices and a monthly limit),
// Routing (how New Horizon picks a model for each question) and Usage (tokens and cost per model).
// Keys go straight to the app's password store (providers.rs); this page only ever sees their last four
// characters. Loaded after main.js and shell.js.
(() => {
  "use strict";
  const T = window.__TAURI__?.core;
  if (!window.NHShell) return;
  const el = NHShell.el;
  let tab = "computer";
  let adding = null;   // {preset} while the add form is open
  let editingId = null;  // provider whose models are being edited
  let picking = null;    // {id, list, chosen:Set}: choosing models from the provider's list
  let pasteSaid = null;  // what happened to the keys pasted last, shown in the Paste your keys card

  const money = (v) => (v == null ? "–" : v < 0.01 && v > 0 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`);
  const num = (n) => Number(n || 0).toLocaleString();
  const say = (box, text, kind) => { box.textContent = text; box.className = "msg-line" + (kind ? " " + kind : ""); };

  NHShell.register("models", {
    title: "Models",
    render(body, arg) {
      if (arg && ["computer", "providers", "routing", "usage"].includes(arg)) tab = arg;
      const tabs = el("div", "tabs");
      tabs.setAttribute("role", "tablist");
      tabs.setAttribute("aria-label", "Models");
      const TABS = [["computer", "On this computer"], ["providers", "Cloud providers"], ["routing", "Routing"], ["usage", "Usage"]];
      // A tab keeps the focus when it's picked (the page is drawn again), and ← → Home End move between them.
      const pick = (id) => { tab = id; NHShell.go("models", id); setTimeout(() => document.querySelector(".tabs .tab.on")?.focus(), 0); };
      for (const [id, name] of TABS) {
        const b = el("button", "tab" + (tab === id ? " on" : ""), name);
        b.type = "button";
        b.id = `models-tab-${id}`;
        b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", String(tab === id));
        b.setAttribute("aria-controls", "models-tabpanel");
        b.tabIndex = tab === id ? 0 : -1;
        b.onclick = () => pick(id);
        b.onkeydown = (e) => {
          const i = TABS.findIndex(([x]) => x === id);
          const to = { ArrowRight: (i + 1) % TABS.length, ArrowLeft: (i - 1 + TABS.length) % TABS.length, Home: 0, End: TABS.length - 1 }[e.key];
          if (to == null) return;
          e.preventDefault();
          pick(TABS[to][0]);
        };
        tabs.appendChild(b);
      }
      body.appendChild(tabs);
      const pane = el("div");
      pane.id = "models-tabpanel";
      pane.setAttribute("role", "tabpanel");
      pane.setAttribute("aria-labelledby", `models-tab-${tab}`);
      body.appendChild(pane);
      if (!T?.invoke && tab !== "computer") {
        pane.appendChild(el("p", "empty-note", "Cloud providers can be set up in the New Horizon app."));
        return;
      }
      ({ computer, providers, routing, usage })[tab](pane);
    },
  });

  // ---------------- On this computer ----------------
  function computer(pane) {
    pane.appendChild(el("p", "page-sub", "These models run on this computer: nothing you type leaves it. Bigger models are smarter but need more memory. Only one runs at a time; the app loads it when you type and frees the memory when you stop."));
    const hw = el("div", "card-grid");
    hw.style.marginBottom = "16px";
    const card = (label, value) => { const c = el("div", "x-card"); c.append(el("p", null, label), el("div", "big-number", value)); hw.appendChild(c); };
    if (typeof ramGb !== "undefined" && ramGb) card("Memory", `${ramGb} GB`);
    if (typeof freeBytes !== "undefined" && freeBytes) card("Free for models", typeof fmtGB === "function" ? fmtGB(freeBytes) : `${Math.round(freeBytes / 1e9)} GB`);
    const rec = (typeof models !== "undefined" ? models : []).find((m) => m.id === window.nhRecommended);
    if (rec) card("Best fit for this computer", rec.name);
    if (hw.children.length) pane.appendChild(hw);
    // 0.8: the graphics card (gpu.rs), and what a dedicated one makes possible.
    const T = window.__TAURI__?.core;
    if (T?.invoke) {
      const tip = el("p", "msg-line");
      hw.after(tip);
      T.invoke("gpu_info").then((g) => {
        if (!g) return;
        card("Graphics", g.name);
        if (!hw.parentNode) { pane.firstChild.after(hw); hw.after(tip); }
        if (g.dedicated) tip.textContent = `New Horizon's own models run on the processor. To run bigger models faster on your ${g.kind === "nvidia" ? "NVIDIA" : "AMD"} card, install Ollama or LM Studio: New Horizon finds them and adds their models under Cloud providers, and they still run on this computer.`;
        else if (g.kind === "apple") tip.textContent = "Apple chips share memory with the graphics, so the Memory above is what models can use.";
      }).catch(() => {});
    }
    const list = (typeof models !== "undefined" ? models : []).filter((m) => m.installed);
    const rows = el("div", "row-list");
    if (!list.length) rows.appendChild(el("p", "empty-note", "No model is downloaded yet."));
    for (const m of list) {
      const r = el("div", "row-item");
      const g = el("div", "grow");
      g.append(el("div", "ri-title", m.name), el("div", "ri-sub", [m.base, m.params, m.tools ? "uses tools" : "", typeof fmtGB === "function" ? fmtGB(m.size) : ""].filter(Boolean).join(" · ")));
      r.appendChild(g);
      const local = typeof engine === "object" ? (engine.local || engine) : {};
      if (local.model === m.id && !engine.cloud) r.appendChild(el("span", "pill ok", "In use"));
      else {
        const use = el("button", "btn-outline small", "Use");
        use.type = "button";
        use.onclick = () => {
          // Already loaded (a cloud model was picked): back to it, without starting it again.
          if (engine.cloud && local.model === m.id && window.NHRoute?.localPicked) { NHShell.go("chat"); NHRoute.localPicked(); return; }
          if (typeof useModel === "function") { NHShell.go("chat"); useModel(m.id); }
        };
        r.appendChild(use);
      }
      rows.appendChild(r);
    }
    pane.appendChild(rows);
    const bar = el("div", "btn-row");
    bar.style.marginTop = "14px";
    const manage = el("button", "btn-primary small", "Download and manage models");
    manage.type = "button";
    manage.onclick = () => { if (typeof openModels === "function") openModels(); };
    bar.appendChild(manage);
    pane.appendChild(bar);
  }

  // ---------------- Cloud providers ----------------
  async function providers(pane) {
    pane.appendChild(el("p", "page-sub", "Add a cloud model with your own key: you pay the provider directly, and New Horizon never sees or pays for it. Keys are kept in your computer's password store and only sent to that provider. Nothing changes until you add one: New Horizon stays fully offline by default."));
    const box = el("div");
    pane.appendChild(box);
    box.appendChild(el("p", "msg-line", "Loading…"));
    let ov;
    try { ov = await NHRoute.refresh(); } catch (e) { box.textContent = String(e); return; }
    box.innerHTML = "";

    const lo = el("label", "switch-row");
    const cb = el("input");
    cb.type = "checkbox";
    cb.checked = !!ov.local_only;
    cb.onchange = async () => {
      try { NHRoute._set(await T.invoke("providers_local_only", { on: cb.checked })); await NHRoute.refresh(); } catch (e) { alert(e); }
      NHShell.redraw();
    };
    const t = el("div");
    t.append(el("b", null, "Local only"), el("span", null, "Nothing leaves this computer, whatever is picked: cloud models are refused by the app itself. Projects have their own Local only switch too."));
    lo.append(cb, t);
    box.appendChild(lo);
    if (ov.where_kept === "file") box.appendChild(el("p", "msg-line", "This computer has no password store running, so keys are kept in a private file readable only by you."));

    // Ollama or LM Studio already running here: offer them in one click (the app looks at their usual addresses).
    const found = el("div");
    box.appendChild(found);
    T.invoke("providers_detect").then((list) => {
      for (const d of list || []) {
        const c = el("div", "x-card found-card");
        const n = d.models.length;
        c.append(el("h3", null, `${d.name.replace(/ \(this computer\)$/, "")} is running on this computer`), el("p", null, n ? `${n} model${n > 1 ? "s" : ""}: ${d.models.slice(0, 4).join(", ")}${n > 4 ? "…" : ""}. Add it to use them here, offline and free.` : "It has no models yet. Add some in it, then add it here."));
        const msg = el("p", "msg-line");
        const b = el("button", "btn-primary small", "Add it"); b.type = "button";
        b.onclick = async () => {
          b.disabled = true;
          const ok = await saveProvider({ id: "", kind: "compatible", name: d.name, base_url: d.base_url, models: [], enabled: true, monthly_limit: null, preset: d.preset, key_for: null, key_tail: null }, null, msg);
          if (!ok) { b.disabled = false; return; }
          const p = NHRoute.overview.providers.find((x) => x.base_url === d.base_url);
          if (!p) return;
          try {
            const list2 = await T.invoke("provider_models", { id: p.id });
            picking = { id: p.id, list: list2, chosen: new Set(list2.map((m) => m.id).slice(0, 6)) };
            NHShell.redraw();
          } catch (e) { setToast(String(e), 6000); }
        };
        c.append(b, msg);
        found.appendChild(c);
      }
    }).catch(() => {});

    box.appendChild(el("h2", "section-title", "Your providers"));
    const list = el("div", "card-grid");
    if (!ov.providers.length) list.appendChild(el("p", "empty-note", "No cloud provider yet. Add one below."));
    const cards = ov.providers.map(providerCard);
    for (const c of cards) list.appendChild(c);
    // Every switched-on provider at once, one after the other (each asks its first model a word).
    const testable = cards.filter((c) => c._test);
    if (testable.length > 1) {
      const row = el("div", "btn-row");
      const all = el("button", "btn-outline small", "Test all"); all.type = "button";
      all.title = "Asks the first model of each switched-on provider for a word (a tiny request each)";
      const said = el("span", "msg-line");
      all.onclick = async () => {
        all.disabled = true;
        const own = [...list.querySelectorAll(".provider-card button")].filter((b) => b.textContent === "Test");
        own.forEach((b) => { b.disabled = true; });
        let ok = 0, done = 0;
        for (const [n, c] of testable.entries()) {
          if (!all.isConnected) return; // the page was drawn again: the rest isn't tested
          said.textContent = `Testing ${n + 1} of ${testable.length}…`;
          if (await c._test()) ok++;
          done++;
        }
        own.forEach((b) => { b.disabled = false; });
        if (done < testable.length) return;
        said.textContent = ok === testable.length ? `All ${ok} answered.` : `${ok} of ${testable.length} answered. The others say why on their card.`;
        said.className = "msg-line " + (ok === testable.length ? "ok" : "bad");
        all.disabled = false;
      };
      row.append(all, said);
      box.appendChild(row);
    }
    box.appendChild(list);

    if (picking) box.appendChild(pickModels(ov));
    else if (editingId) { const p = ov.providers.find((x) => x.id === editingId); if (p) box.appendChild(editModels(p)); }

    box.appendChild(pasteKeys(ov));

    box.appendChild(el("h2", "section-title", "Add a provider"));
    if (!adding) {
      const grid = el("div", "card-grid");
      for (const pr of ov.presets) {
        const c = el("button", "x-card clickable");
        c.type = "button";
        c.append(el("h3", null, pr.name), el("p", null, pr.id === "custom" ? "Any service that speaks OpenAI's format" : pr.needs_key ? (pr.kind === "compatible" ? "OpenAI-compatible, your own key" : "Your own key") : "Runs on this computer, no key needed"));
        c.onclick = () => { adding = { preset: pr }; NHShell.redraw(); };
        grid.appendChild(c);
      }
      box.appendChild(grid);
    } else box.appendChild(addForm(adding.preset));
  }

  function providerCard(p) {
    const c = el("div", "x-card provider-card");
    const head = el("div", "pc-head");
    head.appendChild(el("h3", null, p.name));
    if (p.needs_key) head.appendChild(el("span", "pill " + (p.has_key ? "ok" : "warn"), p.has_key ? (p.key_tail ? `Key ••••${p.key_tail}` : "Key saved") : "No key"));
    else head.appendChild(el("span", "pill ok", "This computer"));
    if (!p.enabled) head.appendChild(el("span", "pill", "Off"));
    c.appendChild(head);
    c.appendChild(el("p", null, p.base_url));
    const chips = el("div", "model-chips");
    if (!p.models.length) chips.appendChild(el("span", "msg-line", "No models chosen yet."));
    for (const m of p.models.slice(0, 8)) chips.appendChild(el("span", "model-chip", m.name || m.id));
    if (p.models.length > 8) chips.appendChild(el("span", "model-chip", `+${p.models.length - 8} more`));
    c.appendChild(chips);
    if (p.monthly_limit) c.appendChild(el("p", null, `This month: ${money(p.spent_month)} of your ${money(p.monthly_limit)} limit`));
    else if (p.spent_month > 0) c.appendChild(el("p", null, `This month: ${money(p.spent_month)}`));
    const msg = el("p", "msg-line");
    const bar = el("div", "btn-row");
    const btn = (text, fn, cls = "btn-outline small") => { const b = el("button", cls, text); b.type = "button"; b.onclick = fn; bar.appendChild(b); return b; };
    btn("Choose models", async () => {
      say(msg, "Asking the provider for its models…");
      try {
        const list = await T.invoke("provider_models", { id: p.id });
        picking = { id: p.id, list, chosen: new Set(p.models.map((m) => m.id)) };
        editingId = null;
        NHShell.redraw();
      } catch (e) { say(msg, String(e), "bad"); }
    });
    if (p.models.length) btn("Edit models", () => { editingId = p.id; picking = null; NHShell.redraw(); });
    if (p.models.length) {
      const run = async () => {
        test.disabled = true;
        say(msg, `Asking ${p.models[0].name || p.models[0].id}…`);
        let ok = false;
        try { say(msg, await T.invoke("provider_test", { id: p.id, model: p.models[0].id }), "ok"); ok = true; }
        catch (e) { say(msg, String(e), "bad"); }
        test.disabled = false;
        return ok;
      };
      const test = btn("Test", run);
      if (p.enabled) c._test = run; // Test all (above the cards)
    }
    btn(p.enabled ? "Switch off" : "Switch on", () => saveProvider({ ...strip(p), enabled: !p.enabled }, null, msg));
    btn("Settings", () => { adding = { preset: { id: p.preset || "custom", name: p.name, base_url: p.base_url, kind: p.kind, needs_key: p.needs_key }, edit: p }; NHShell.redraw(); });
    btn("Remove", async () => {
      if (!confirm(`Remove ${p.name}? Its key is deleted from this computer. The usage log stays.`)) return;
      try { NHRoute._set(await T.invoke("providers_remove", { id: p.id })); await NHRoute.refresh(); NHShell.redraw(); } catch (e) { say(msg, String(e), "bad"); }
    }, "btn-outline small danger");
    c.append(bar, msg);
    return c;
  }

  /** The provider as the app stores it (without the page's extra fields). */
  function strip(p) {
    return { id: p.id, kind: p.kind, name: p.name, base_url: p.base_url, models: p.models, enabled: p.enabled, monthly_limit: p.monthly_limit ?? null, preset: p.preset ?? null, key_for: p.key_for ?? null, key_tail: p.key_tail ?? null };
  }

  /** 0.8: several keys at once (or a .env file's lines), each tried with its provider before it's saved. */
  function pasteKeys(ov) {
    const c = el("div", "x-card key-paste-card");
    c.append(el("h3", null, "Paste your keys"), el("p", "m-sub", "Paste one or more API keys at once, or the lines of a .env file. New Horizon tells them apart by how each starts (gsk_ is Groq, sk-ant- is Anthropic, sk-or- is OpenRouter …) or by the name in front (MISTRAL_API_KEY=…), tries each with its service, and saves only the ones that work, in your computer's password store."));
    const ta = el("textarea", "key-paste");
    ta.rows = 3; ta.spellcheck = false; ta.autocomplete = "off";
    ta.setAttribute("autocapitalize", "off");
    ta.setAttribute("aria-label", "API keys to add, one or more");
    ta.placeholder = "gsk_…\nsk-ant-…\nOPENROUTER_API_KEY=sk-or-…";
    const go = el("button", "btn-primary small", "Add these keys"); go.type = "button";
    const msg = el("p", "msg-line");
    msg.setAttribute("aria-live", "polite");
    const row = el("div", "btn-row"); row.append(go);
    const out = el("ul", "key-paste-out");
    if (pasteSaid) for (const [text, kind, act] of pasteSaid) {
      const li = el("li", kind ? "msg-line " + kind : "msg-line", text);
      if (act) {
        const b = el("button", "btn-outline small", act.label); b.type = "button";
        b.onclick = async () => { b.disabled = true; await act.run(li); };
        li.append(" ", b);
      }
      out.append(li);
    }
    c.append(ta, row, msg, out);
    // One key for many models: OpenRouter is one account and one key for many services' models. Keys from
    // different services can't be merged into one, because each service checks its own.
    const one = el("p", "m-sub");
    one.append("Want one key for many models? An OpenRouter key reaches models from OpenAI, Anthropic, Google, Meta, Mistral and others through one account (OpenRouter adds a small fee). Keys from different services can't be joined into one, because each service checks its own key. ");
    const orp = ov.presets.find((x) => x.id === "openrouter");
    if (orp && !ov.providers.some((x) => x.preset === "openrouter")) {
      const b = el("button", "btn-outline small", "Add OpenRouter"); b.type = "button";
      b.onclick = () => { adding = { preset: orp }; NHShell.redraw(); setTimeout(() => document.querySelector(".x-card form, form.x-card")?.scrollIntoView?.({ block: "center" }), 0); };
      one.append(b);
    }
    c.append(one);
    go.onclick = async () => {
      const { found, unknown } = NHKeys.detect(ta.value);
      ta.value = "";
      if (!found.length && !unknown.length) { say(msg, "No key found in that. Paste the key itself, like gsk_…", "bad"); return; }
      go.disabled = true; ta.disabled = true;
      const lines = [];
      const names = Object.fromEntries(ov.presets.map((x) => [x.id, x.name]));
      const done = new Set();
      for (const f of found) {
        const name = names[f.preset] || f.preset;
        if (done.has(f.preset)) { lines.push([`${name} ••••${f.tail}: not used, since a ${name} key earlier in what you pasted was saved.`, ""]); continue; }
        say(msg, `Trying the ${name} key…`);
        let models;
        try { models = await T.invoke("provider_try_key", { preset: f.preset, key: f.key }); } catch (e) { lines.push([`${name} ••••${f.tail}: not saved. ${e}`, "bad"]); continue; }
        try {
          const pr0 = ov.presets.find((x) => x.id === f.preset);
          const same = (a, b) => String(a || "").replace(/\/+$/, "") === String(b || "").replace(/\/+$/, "");
          // Only a provider at the address the key was tried at can take it (one moved to a gateway can't).
          const had = (NHRoute.overview?.providers || []).find((x) => x.preset === f.preset && same(x.base_url, pr0?.base_url));
          // A different key already saved there is replaced only when the person says so.
          if (had?.has_key) {
            if (had.key_tail && had.key_tail === f.tail) { lines.push([`${name} ••••${f.tail}: works, and is the key already saved.`, "ok"]); done.add(f.preset); continue; }
            let key = f.key;
            const id = had.id, entry = [`${name} ••••${f.tail}: works, but a ${name} key${had.key_tail ? ` (••••${had.key_tail})` : ""} is already saved.`, ""];
            entry[2] = { label: "Replace it", run: async (li) => {
              const now = (NHRoute.overview?.providers || []).find((x) => x.id === id);
              const k = key;
              key = null; // used once, then not kept
              entry.length = 2;
              // Only where it was tried: a provider moved to another address since then doesn't get it.
              if (!now || !k || !same(now.base_url, pr0?.base_url)) entry[0] = `${name} ••••${f.tail}: not saved, since ${name} was removed or moved to another address. Paste the key again.`, entry[1] = "bad";
              else {
                try {
                  NHRoute._set(await T.invoke("providers_save", { provider: strip(now), key: k, forgetKey: false }));
                  entry[0] = `${name} ••••${f.tail}: saved in place of the old key.`; entry[1] = "ok";
                } catch (e) { entry[0] = `${name} ••••${f.tail}: couldn't be saved. ${e}`; entry[1] = "bad"; }
              }
              if (!li.isConnected) return;
              try { await NHRoute.refresh(); } catch { /* the page shows what it has */ }
              NHShell.redraw();
            } };
            lines.push(entry);
            continue;
          }
          let p;
          if (had) p = strip(had);
          else {
            const pr = ov.presets.find((x) => x.id === f.preset);
            const chosen = [];
            for (const tier of ["best", "balanced", "fast"]) { const m = models.find((x) => x.tier === tier && !chosen.includes(x)); if (m) chosen.push(m); }
            if (!chosen.length) chosen.push(...models.slice(0, 3));
            p = { id: "", kind: pr.kind, name: pr.name, base_url: pr.base_url, models: chosen, enabled: true, monthly_limit: null, preset: pr.id, key_for: null, key_tail: null };
          }
          NHRoute._set(await T.invoke("providers_save", { provider: p, key: f.key, forgetKey: false }));
          done.add(f.preset);
          lines.push([had ? `${name} ••••${f.tail}: works, and is saved.` : `${name} ••••${f.tail}: works. Added with ${p.models.length} model${p.models.length === 1 ? "" : "s"}${p.models.length ? `: ${p.models.map((m) => m.name || m.id).join(", ")}` : ""}. Choose more on its card.`, "ok"]);
        } catch (e) { lines.push([`${name} ••••${f.tail}: it works, but couldn't be saved. ${e}`, "bad"]); }
      }
      for (const t of unknown) lines.push([`••••${t}: New Horizon couldn't tell which service this key is for. Add it with its provider below, or paste it with its name in front, like MISTRAL_API_KEY=…`, "bad"]);
      pasteSaid = lines;
      try { await NHRoute.refresh(); } catch { /* the page shows what it has */ }
      NHShell.redraw();
    };
    return c;
  }

  async function saveProvider(p, key, msg, forgetKey) {
    try {
      NHRoute._set(await T.invoke("providers_save", { provider: p, key: key || null, forgetKey: !!forgetKey }));
      await NHRoute.refresh();
      NHShell.redraw();
      return true;
    } catch (e) { if (msg) say(msg, String(e), "bad"); else alert(e); return false; }
  }

  function addForm(preset) {
    const edit = adding.edit;
    const f = el("form", "x-card");
    f.appendChild(el("h3", null, edit ? `${edit.name} settings` : `Add ${preset.name}`));
    const grid = el("div", "form-grid");
    const field = (label, input, hint, full) => {
      const l = el("label", "field" + (full ? " full" : ""));
      l.append(label, input);
      if (hint) l.appendChild(hint instanceof Node ? hint : el("span", "hint-text", hint));
      grid.appendChild(l);
      return input;
    };
    const name = el("input"); name.value = edit?.name || preset.name.replace(/ \(this computer\)$/, ""); name.maxLength = 60;
    field("Name", name);
    const url = el("input"); url.value = edit?.base_url || preset.base_url || ""; url.placeholder = "https://…/v1";
    field("Address", url, preset.kind === "compatible" ? "The address that ends in /v1 for most services." : "Leave as it is unless you use a gateway.");
    let kind = edit?.kind || preset.kind;
    if (preset.id === "custom" && !edit) {
      const sel = el("select");
      for (const [v, t] of [["compatible", "OpenAI-compatible"], ["openai", "OpenAI"], ["anthropic", "Anthropic"], ["gemini", "Google Gemini"]]) { const o = el("option", null, t); o.value = v; sel.appendChild(o); }
      sel.onchange = () => { kind = sel.value; };
      field("Speaks the format of", sel);
    }
    const key = el("input"); key.type = "password"; key.autocomplete = "off"; key.spellcheck = false;
    key.placeholder = edit?.has_key ? `Saved${edit.key_tail ? `: ••••${edit.key_tail}` : ""} (type a new one to replace it)` : preset.needs_key ? "Paste your key" : "Not needed for a server on this computer";
    let hint = "Kept in your computer's password store. You won't see it again here, only its last four characters.";
    if (preset.key_help) {
      const h = el("span", "hint-text");
      const a = el("a", "md-link", "Get a key");
      a.href = preset.key_help;
      h.append(hint + " ", a);
      hint = h;
    }
    field("API key", key, hint, true);
    const limit = el("input"); limit.type = "number"; limit.min = "0"; limit.step = "1"; limit.placeholder = "No limit";
    if (edit?.monthly_limit) limit.value = edit.monthly_limit;
    field("Monthly limit in dollars (optional)", limit, "Cloud calls to this provider stop when the logged cost for the month reaches it. Costs are counted only for models you give prices.");
    f.appendChild(grid);
    const msg = el("p", "msg-line");
    const bar = el("div", "btn-row");
    const save = el("button", "btn-primary small", edit ? "Save" : "Add and choose models"); save.type = "submit";
    const cancel = el("button", "btn-outline small", "Cancel"); cancel.type = "button";
    cancel.onclick = () => { adding = null; NHShell.redraw(); };
    bar.append(save, cancel);
    if (edit?.has_key) {
      const forget = el("button", "btn-outline small danger", "Delete the key"); forget.type = "button";
      forget.onclick = () => { if (confirm("Delete the saved key from this computer?")) saveProvider({ ...strip(edit) }, null, msg, true).then((ok) => { if (ok) adding = null; NHShell.redraw(); }); };
      bar.appendChild(forget);
    }
    f.append(bar, msg);
    f.onsubmit = async (e) => {
      e.preventDefault();
      save.disabled = true;
      // The provider as it is now (models or the switch may have been saved while this form was open).
      const now = edit ? (NHRoute.overview.providers || []).find((x) => x.id === edit.id) || edit : null;
      const p = now ? { ...strip(now) } : { id: "", kind, name: "", base_url: "", models: [], enabled: true, monthly_limit: null, preset: preset.id === "custom" ? null : preset.id, key_for: null };
      p.name = name.value.trim();
      p.base_url = url.value.trim();
      p.kind = kind;
      p.monthly_limit = limit.value ? Math.max(0, Number(limit.value)) : null;
      if (!edit && preset.needs_key && !key.value.trim() && !/^http:\/\/(127\.0\.0\.1|localhost)/.test(p.base_url)) { say(msg, "Paste the key from your account at the provider.", "bad"); save.disabled = false; return; }
      say(msg, "Saving…");
      const ok = await saveProvider(p, key.value.trim(), msg);
      key.value = "";
      save.disabled = false;
      if (!ok) return;
      adding = null;
      if (!edit) {
        const added = NHRoute.overview.providers[NHRoute.overview.providers.length - 1];
        if (added) {
          try {
            const list = await T.invoke("provider_models", { id: added.id });
            // A few to start with: the provider's own guess of fast, balanced and best.
            const chosen = new Set();
            for (const tier of ["best", "balanced", "fast"]) { const m = list.find((x) => x.tier === tier && !chosen.has(x.id)); if (m) chosen.add(m.id); }
            picking = { id: added.id, list, chosen };
          } catch (err) { setTimeout(() => alert(`${added.name} was added, but its models couldn't be listed: ${err}`), 50); }
        }
      }
      NHShell.redraw();
    };
    return f;
  }

  function pickModels(ov) {
    const p = ov.providers.find((x) => x.id === picking.id);
    const c = el("div", "x-card");
    if (!p) { picking = null; return c; }
    c.appendChild(el("h3", null, `Choose ${p.name} models`));
    c.appendChild(el("p", null, `${picking.list.length} models. The ones you tick appear in the model menu and in routing. You can set prices and what each one can do afterwards.`));
    const q = el("input", "text-in"); q.placeholder = "Filter models"; q.type = "search";
    c.appendChild(q);
    const list = el("div", "pick-list");
    const draw = () => {
      list.innerHTML = "";
      const f = q.value.trim().toLowerCase();
      for (const m of picking.list) {
        if (f && !`${m.id} ${m.name}`.toLowerCase().includes(f)) continue;
        const l = el("label");
        const cb = el("input"); cb.type = "checkbox"; cb.checked = picking.chosen.has(m.id);
        cb.onchange = () => { if (cb.checked) picking.chosen.add(m.id); else picking.chosen.delete(m.id); };
        const t = el("span"); t.append(m.name || m.id);
        if (m.name && m.name !== m.id) t.append(el("span", "pl-sub", ` ${m.id}`));
        const bits = [m.tier, m.vision ? "pictures" : "", m.context ? `${Math.round(m.context / 1000)}K` : "", m.price_in != null ? `$${m.price_in}/$${m.price_out}` : ""].filter(Boolean).join(" · ");
        l.append(cb, t, el("span", "pl-sub", bits));
        list.appendChild(l);
      }
    };
    q.oninput = draw;
    draw();
    c.appendChild(list);
    const bar = el("div", "btn-row");
    const save = el("button", "btn-primary small", "Save"); save.type = "button";
    const cancel = el("button", "btn-outline small", "Cancel"); cancel.type = "button";
    const msg = el("p", "msg-line");
    save.onclick = async () => {
      const keep = p.models.filter((m) => picking.chosen.has(m.id));
      const added = picking.list.filter((m) => picking.chosen.has(m.id) && !keep.some((k) => k.id === m.id));
      if (await saveProvider({ ...strip(p), models: [...keep, ...added] }, null, msg)) { picking = null; NHShell.redraw(); }
    };
    cancel.onclick = () => { picking = null; NHShell.redraw(); };
    bar.append(save, cancel);
    c.append(bar, msg);
    return c;
  }

  function editModels(p) {
    const c = el("div", "x-card");
    c.appendChild(el("h3", null, `${p.name} models`));
    c.appendChild(el("p", null, "Prices are dollars per million tokens (in, out), from the provider's price page. With prices, New Horizon shows costs, warns before an expensive question and keeps your monthly limit. Tier tells routing how strong a model is."));
    const rows = el("div", "row-list");
    const draft = p.models.map((m) => ({ ...m }));
    draft.forEach((m, i) => {
      const r = el("div", "model-edit");
      const name = el("input"); name.value = m.name || m.id; name.title = m.id; name.oninput = () => { m.name = name.value; };
      const pin = el("input"); pin.type = "number"; pin.step = "0.01"; pin.min = "0"; pin.placeholder = "$ in"; pin.value = m.price_in ?? ""; pin.oninput = () => { m.price_in = pin.value === "" ? null : Number(pin.value); };
      const pout = el("input"); pout.type = "number"; pout.step = "0.01"; pout.min = "0"; pout.placeholder = "$ out"; pout.value = m.price_out ?? ""; pout.oninput = () => { m.price_out = pout.value === "" ? null : Number(pout.value); };
      const tier = el("select");
      for (const t of ["fast", "balanced", "best"]) { const o = el("option", null, t); o.value = t; if ((m.tier || "balanced") === t) o.selected = true; tier.appendChild(o); }
      tier.onchange = () => { m.tier = tier.value; };
      const box = (label, key) => { const l = el("label"); const cb = el("input"); cb.type = "checkbox"; cb.checked = !!m[key]; cb.onchange = () => { m[key] = cb.checked; }; l.append(cb, label); return l; };
      const del = el("button", "btn-outline small danger", "×"); del.type = "button"; del.title = "Remove this model"; del.setAttribute("aria-label", `Remove ${m.id}`);
      del.onclick = () => { const k = draft.indexOf(m); if (k >= 0) draft.splice(k, 1); r.remove(); }; // its own model (indexes move after a removal)
      r.append(name, pin, pout, tier, box("tools", "tools"), box("pictures", "vision"), del);
      rows.appendChild(r);
    });
    c.appendChild(rows);
    const msg = el("p", "msg-line");
    const bar = el("div", "btn-row");
    const save = el("button", "btn-primary small", "Save"); save.type = "button";
    save.onclick = async () => { if (await saveProvider({ ...strip(p), models: draft }, null, msg)) { editingId = null; NHShell.redraw(); } };
    const cancel = el("button", "btn-outline small", "Close"); cancel.type = "button";
    cancel.onclick = () => { editingId = null; NHShell.redraw(); };
    bar.append(save, cancel);
    c.append(bar, msg);
    return c;
  }

  // ---------------- Routing ----------------
  function routing(pane) {
    pane.appendChild(el("p", "page-sub", "How New Horizon picks the model for each question. Every answer says where it ran and why, and the model menu under the message box changes it any time. Projects set to Local only, and Local only for the whole app, always win."));
    const n = NHRoute.cloudModels().length;
    if (!n) pane.appendChild(el("p", "empty-note", "Routing needs at least one cloud model (Cloud providers tab). Until then everything runs on this computer."));
    const list = el("div", "row-list");
    const more = {
      manual: "Nothing automatic: the model shown under the message box answers every question.",
      local: "This computer answers. Only when it can't (pictures it can't see, a message longer than it can read, no model ready) does the strongest cloud model that can take it.",
      best: "Your strongest cloud model (tier \"best\") answers everything that may leave this computer.",
      budget: "Free first: this computer answers when it can; otherwise the cheapest cloud model that can do the job (models with prices first).",
      auto: "Privacy first, then what the question needs (pictures, length, tools), then how hard it looks (code, proofs, long multi-part questions and the higher effort levels go to the strongest model; quick questions stay on this computer).",
    };
    for (const [id, m] of Object.entries(NHRoute.MODES)) {
      const l = el("label", "switch-row");
      const r = el("input"); r.type = "radio"; r.name = "route-mode"; r.checked = NHRoute.state.mode === id; r.disabled = id !== "manual" && !n;
      r.onchange = () => { NHRoute.setMode(id); NHShell.redraw(); };
      const t = el("div"); t.append(el("b", null, m.label), el("span", null, more[id]));
      l.append(r, t);
      list.appendChild(l);
    }
    pane.appendChild(list);
    tryIt(pane);
    rules(pane, n);
    pane.appendChild(el("h2", "section-title", "Before an expensive question"));
    const l = el("label", "field");
    const inp = el("input"); inp.type = "number"; inp.min = "0"; inp.step = "0.01"; inp.value = NHRoute.state.ask;
    inp.onchange = () => NHRoute.setAsk(inp.value);
    l.append("Ask first when a question may cost more than (dollars)", inp, el("span", "hint-text", "Worked out from the chat's length and the model's prices before it is sent. 0 asks every time; models without prices never ask."));
    pane.appendChild(l);
    // What comparisons taught routing (compare.js → router.js).
    const picks = Object.entries(NHRoute.state.picks || {}).filter(([, v]) => v.won || v.lost || v.up || v.down);
    pane.appendChild(el("h2", "section-title", "What your comparisons and ratings taught it"));
    if (!picks.length) pane.appendChild(el("p", "empty-note", "Rate answers with the thumbs under them, or compare two models (in the model menu) and keep the better answer: Automatic, Best quality and Local first then lean toward the models you prefer."));
    else {
      const t = el("table", "small-table");
      t.innerHTML = "<thead><tr><th>Model</th><th class=num>Kept</th><th class=num>Not kept</th><th class=num>Good</th><th class=num>Not good</th></tr></thead>";
      const tb = el("tbody");
      const nameOf = (k) => (k === "local" ? "The model on this computer" : NHRoute.byKey(k)?.name || k.replace(/^cloud:/, ""));
      const score = (v) => (v.won || 0) - (v.lost || 0) + ((v.up || 0) - (v.down || 0)) / 2;
      for (const [k, v] of picks.sort((a, b) => score(b[1]) - score(a[1]))) {
        const tr = el("tr");
        for (const [x, c] of [[nameOf(k)], [num(v.won || 0), "num"], [num(v.lost || 0), "num"], [num(v.up || 0), "num"], [num(v.down || 0), "num"]]) tr.appendChild(el("td", c || null, x));
        tb.appendChild(tr);
      }
      t.appendChild(tb);
      pane.appendChild(t);
      const r = el("button", "btn-outline small", "Forget these"); r.type = "button"; r.style.marginTop = "8px";
      r.onclick = () => { NHRoute.resetPicks(); NHShell.redraw(); };
      pane.appendChild(r);
    }
    pane.appendChild(el("h2", "section-title", "When you're offline"));
    const fb = el("label", "check-row");
    const box = el("input"); box.type = "checkbox"; box.checked = NHRoute.state.fallback !== false;
    box.onchange = () => NHRoute.setFallback(box.checked);
    fb.append(box, el("span", null, "If a cloud model can't be reached, let the model on this computer answer instead"));
    pane.appendChild(fb);
  }

  /** "Try a question": which model would answer it now, and why, without sending anything. */
  function tryIt(pane) {
    const f = el("form", "btn-row route-try");
    f.style.marginTop = "12px";
    const q = el("input", "text-in"); q.type = "text"; q.placeholder = "Try a question for the open chat, e.g. Fix this Python error…"; q.style.flex = "1";
    q.setAttribute("aria-label", "A question to try routing with");
    const pics = el("label", "check-row"); const pc = el("input"); pc.type = "checkbox"; pics.append(pc, el("span", null, "with a picture"));
    const b = el("button", "btn-outline small", "Which model?"); b.type = "submit";
    const out = el("p", "msg-line");
    out.setAttribute("aria-live", "polite");
    f.append(q, pics, b);
    f.onsubmit = (e) => {
      e.preventDefault();
      const text = q.value.trim();
      if (!text) { q.focus(); return; }
      // As for the open chat: its own model, its project and its privacy count, as when it's sent.
      const cur = typeof current === "object" ? current : null;
      const d = NHRoute.decide({ text, images: pc.checked ? 1 : 0, history: 0, project: cur?.project || null, chat: cur });
      const m = d.key ? NHRoute.byKey(d.key) : null;
      const who = m ? `${m.name} (${m.providerName})` : "the model on this computer";
      const why = (d.why || "").replace(/^[^:]*:\s*/, "").replace(/this computer answered/, "this computer would answer");
      out.textContent = `${who} would answer it${why ? ` (${why})` : ""}. Nothing was sent.`;
      out.className = "msg-line ok";
    };
    pane.append(f, out);
  }

  /** Your rules: a kind of question and the model it goes to (router.js). */
  function rules(pane, n) {
    pane.appendChild(el("h2", "section-title", "Your rules"));
    pane.appendChild(el("p", "page-sub", "In every mode but the first, a question that fits a rule goes to that rule's model, when the model can take it (pictures, length, tools). The first rule that fits wins. Private chats and Local only projects still stay on this computer."));
    const K = NHRoute.RULE_KINDS;
    const nameOf = (k) => (k === "local" ? "the model on this computer" : NHRoute.byKey(k)?.name || "a model that isn't set up now");
    const rs = NHRoute.state.rules || [];
    const list = el("div", "row-list");
    if (!rs.length) list.appendChild(el("p", "empty-note", "No rules yet. For example: Code questions go to your strongest model, and Writing stays on this computer."));
    rs.forEach((r, i) => {
      const row = el("div", "row-item");
      const what = r.kind === "words" ? `Questions with ${String(r.words).split(",").map((w) => `"${w.trim()}"`).filter((w) => w !== '""').join(" or ")}` : `${K[r.kind]?.label || r.kind} questions`;
      row.appendChild(el("div", "grow ri-title", `${i + 1}. ${what} go to ${nameOf(r.key)}`));
      const up = el("button", "btn-outline small", "↑"); up.type = "button"; up.disabled = i === 0; up.setAttribute("aria-label", "Move up");
      up.onclick = () => { NHRoute.moveRule(r.id, -1); NHShell.redraw(); };
      const rm = el("button", "btn-outline small", "Remove"); rm.type = "button";
      rm.onclick = () => { NHRoute.removeRule(r.id); NHShell.redraw(); };
      row.append(up, rm);
      list.appendChild(row);
    });
    pane.appendChild(list);
    const f = el("form", "btn-row rule-form");
    const kind = el("select", "text-in"); kind.setAttribute("aria-label", "Kind of question");
    for (const [id, k] of Object.entries(K)) { const o = el("option", null, k.label); o.value = id; kind.appendChild(o); }
    const words = el("input", "text-in"); words.placeholder = "Words, with commas"; words.hidden = true; words.setAttribute("aria-label", "Words that make the rule fit");
    const to = el("select", "text-in"); to.setAttribute("aria-label", "Model");
    const lo = el("option", null, "This computer"); lo.value = "local"; to.appendChild(lo);
    for (const m of NHRoute.cloudModels(true)) { const o = el("option", null, `${m.name} (${m.providerName})`); o.value = m.key; to.appendChild(o); }
    kind.onchange = () => { words.hidden = kind.value !== "words"; };
    const add = el("button", "btn-primary small", "Add rule"); add.type = "submit";
    const msg = el("span", "msg-line");
    f.append("When it's", kind, words, "send it to", to, add, msg);
    f.onsubmit = (e) => {
      e.preventDefault();
      if (kind.value === "words" && !words.value.trim()) { msg.textContent = "Type the words first."; words.focus(); return; }
      if (NHRoute.addRule({ kind: kind.value, words: words.value, key: to.value })) NHShell.redraw();
    };
    if (!n) { for (const x of [kind, words, to, add]) x.disabled = true; }
    pane.appendChild(f);
    if (rs.length && NHRoute.state.mode === "manual") pane.appendChild(el("p", "hint-text", "Rules aren't used while \"" + (NHRoute.MODES.manual?.label || "Manual") + "\" is picked above."));
  }

  // ---------------- Usage ----------------
  /** The monthly budget for all cloud models together, and how much of it is used. */
  function budget(box, u) {
    const ov = NHRoute.overview;
    box.appendChild(el("h2", "section-title", "Monthly budget"));
    const has = ov.monthly_budget > 0;
    if (has) {
      const used = Math.min(1, u.month_cost / ov.monthly_budget);
      const bar = el("div", "budget-bar" + (used >= 1 ? " over" : used >= 0.8 ? " near" : ""));
      bar.setAttribute("role", "meter");
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", String(ov.monthly_budget));
      bar.setAttribute("aria-valuenow", String(u.month_cost));
      bar.setAttribute("aria-label", "Cloud budget used this month");
      const fill = el("span"); fill.style.width = `${Math.round(used * 100)}%`;
      bar.appendChild(fill);
      box.append(bar, el("p", "msg-line", used >= 1 ? `${money(u.month_cost)} of ${money(ov.monthly_budget)}: the budget is used up, so cloud models stop until next month (models on this computer still work).` : `${money(u.month_cost)} of ${money(ov.monthly_budget)} used this month.`));
    }
    const f = el("form", "btn-row");
    const inp = el("input", "text-in"); inp.type = "number"; inp.min = "0"; inp.step = "0.01"; inp.placeholder = "No budget"; inp.value = has ? ov.monthly_budget : ""; inp.style.width = "130px";
    inp.setAttribute("aria-label", "Monthly budget in dollars");
    const b = el("button", "btn-outline small", has ? "Change" : "Set budget"); b.type = "submit";
    f.append("$", inp, b);
    if (has) { const off = el("button", "btn-outline small", "No budget"); off.type = "button"; off.onclick = () => setBudget(null); f.appendChild(off); }
    f.onsubmit = (e) => { e.preventDefault(); setBudget(Number(inp.value) > 0 ? Number(inp.value) : null); };
    box.append(f, el("p", "hint-text", "The most all cloud models together may cost in a calendar month, by the prices you set. Past it, New Horizon stops sending questions to them. Each provider can also have its own limit."));
  }
  async function setBudget(v) {
    try { NHRoute._set(await T.invoke("providers_budget", { dollars: v })); await NHRoute.refresh(); NHShell.redraw(); } catch (e) { alert(e); }
  }

  /** Cost (or tokens, when no model has prices) per day for the last 30 days, as bars. */
  function chart(box, days) {
    if (!days.length) return;
    box.appendChild(el("h2", "section-title", "Last 30 days"));
    const byCost = days.some((d) => d.cost > 0);
    const val = (d) => (byCost ? d.cost : d.tokens);
    const map = new Map(days.map((d) => [d.day, d]));
    const list = [];
    const today = new Date();
    for (let i = 29; i >= 0; i--) {
      const t = new Date(today); t.setDate(t.getDate() - i);
      const key = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
      list.push({ key, date: t, d: map.get(key) });
    }
    const max = Math.max(...list.map((x) => (x.d ? val(x.d) : 0)), 1e-9);
    const W = 600, H = 120, bw = W / 30;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H + 18}`);
    svg.setAttribute("class", "usage-chart");
    svg.setAttribute("role", "img");
    const total = list.reduce((t, x) => t + (x.d ? val(x.d) : 0), 0);
    svg.setAttribute("aria-label", byCost ? `Cloud cost per day for the last 30 days, ${money(total)} in all` : `Cloud tokens per day for the last 30 days, ${num(total)} in all`);
    list.forEach((x, i) => {
      const v = x.d ? val(x.d) : 0;
      const h = v ? Math.max(2, (v / max) * H) : 0;
      const r = document.createElementNS(ns, "rect");
      r.setAttribute("x", String(i * bw + 2)); r.setAttribute("y", String(H - h)); r.setAttribute("width", String(bw - 4)); r.setAttribute("height", String(h)); r.setAttribute("rx", "3");
      const tip = document.createElementNS(ns, "title");
      tip.textContent = `${x.date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${x.d ? `${byCost ? money(x.d.cost) : `${num(x.d.tokens)} tokens`}, ${num(x.d.requests)} request${x.d.requests === 1 ? "" : "s"}` : "nothing"}`;
      r.appendChild(tip);
      svg.appendChild(r);
      if (i % 7 === 0 || i === 29) {
        const tx = document.createElementNS(ns, "text");
        tx.setAttribute("x", String(i * bw + bw / 2)); tx.setAttribute("y", String(H + 14)); tx.setAttribute("text-anchor", "middle");
        tx.textContent = x.date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        svg.appendChild(tx);
      }
    });
    box.appendChild(svg);
  }

  async function usage(pane) {
    pane.appendChild(el("p", "page-sub", "Every cloud request is logged on this computer with the tokens the provider reported. Costs use the prices you set for each model, so check them against your provider's own bill."));
    const box = el("div");
    pane.appendChild(box);
    let u;
    try { u = await T.invoke("usage_get", { days: 30 }); } catch (e) { box.appendChild(el("p", "msg-line bad", String(e))); return; }
    const top = el("div", "card-grid");
    const card = (label, value) => { const c = el("div", "x-card"); c.append(el("p", null, label), el("div", "big-number", value)); top.appendChild(c); };
    const reqs = u.by_model.reduce((t, r) => t + r.requests, 0);
    card("Cost this month", money(u.month_cost));
    card("Cloud requests, last 30 days", num(reqs));
    card("Tokens, last 30 days", num(u.by_model.reduce((t, r) => t + r.input + r.output, 0)));
    box.appendChild(top);
    budget(box, u);
    chart(box, u.by_day || []);
    // By project: which work the cloud spending went to.
    const bp = (u.by_project || []).filter((r) => r.requests);
    if (bp.length > 1 || (bp.length === 1 && bp[0].project)) {
      box.appendChild(el("h2", "section-title", "By project, last 30 days"));
      const t = el("table", "small-table");
      t.innerHTML = "<thead><tr><th>Project</th><th class=num>Requests</th><th class=num>Tokens</th><th class=num>Cost</th></tr></thead>";
      const tb = el("tbody");
      for (const r of bp) {
        const name = r.project ? (typeof projects !== "undefined" && projects.find((p) => p.id === r.project)?.name) || "A deleted project" : "Not in a project";
        const tr = el("tr");
        for (const [v, cls] of [[name], [num(r.requests), "num"], [num(r.tokens), "num"], [money(r.cost), "num"]]) tr.appendChild(el("td", cls || null, v));
        tb.appendChild(tr);
      }
      t.appendChild(tb);
      box.appendChild(t);
    }
    box.appendChild(el("h2", "section-title", "By model, last 30 days"));
    if (!u.by_model.length) box.appendChild(el("p", "empty-note", "No cloud requests yet. Everything ran on this computer."));
    else {
      const t = el("table", "small-table");
      t.innerHTML = "<thead><tr><th>Model</th><th>Provider</th><th class=num>Requests</th><th class=num>Tokens in</th><th class=num>Tokens out</th><th class=num>Cost</th></tr></thead>";
      const tb = el("tbody");
      for (const r of u.by_model) {
        const tr = el("tr");
        const cost = r.cost == null ? "no prices" : money(r.cost) + (r.unpriced ? " +" : "");
        for (const [v, cls] of [[r.model], [r.provider_name], [num(r.requests), "num"], [num(r.input), "num"], [num(r.output) + (r.estimated ? "*" : ""), "num"], [cost, "num"]]) tr.appendChild(el("td", cls || null, v));
        tb.appendChild(tr);
      }
      t.appendChild(tb);
      box.appendChild(t);
      if (u.by_model.some((r) => r.estimated)) box.appendChild(el("p", "msg-line", "* Some answers came without token counts; those were estimated from their length."));
    }
    if (u.by_model.length && typeof saveText === "function") {
      const ex = el("button", "btn-outline small", "Save as a spreadsheet (CSV)");
      ex.type = "button";
      ex.style.marginTop = "10px";
      const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      ex.onclick = () => saveText("new-horizon-cloud-usage.csv", ["model,provider,requests,tokens_in,tokens_out,cost_usd", ...u.by_model.map((r) => [q(r.model), q(r.provider_name), r.requests, r.input, r.output, r.cost == null ? "" : r.cost.toFixed(6)].join(","))].join("\n") + "\n").catch((e) => alert(e));
      box.appendChild(ex);
    }
    if (u.recent.length) {
      box.appendChild(el("h2", "section-title", "Latest requests"));
      const t = el("table", "small-table");
      t.innerHTML = "<thead><tr><th>When</th><th>Model</th><th>For</th><th class=num>Tokens</th><th class=num>Cost</th></tr></thead>";
      const tb = el("tbody");
      for (const r of u.recent) {
        const tr = el("tr");
        for (const [v, cls] of [[new Date(r.ts * 1000).toLocaleString()], [`${r.model} · ${r.provider_name}`], [r.purpose], [num(r.input + r.output), "num"], [money(r.cost), "num"]]) tr.appendChild(el("td", cls || null, v));
        tb.appendChild(tr);
      }
      t.appendChild(tb);
      box.appendChild(t);
    }
  }

  // Settings → Models: a way to the cloud providers and routing (polish.js puts it in its group).
  const setPanel = document.querySelector("#settings-panel .panel");
  if (setPanel && T?.invoke) {
    const sec = el("div", "set-section");
    sec.dataset.group = "models";
    sec.append(el("h4", "set-head", "Cloud models and routing"), el("p", "m-sub", "Add OpenAI, Anthropic, Gemini, OpenRouter, Ollama or another provider with your own key, choose how New Horizon picks a model for each question, turn on Local only, and see what cloud answers cost."));
    const b = el("button", "btn-outline small", "Open cloud providers");
    b.type = "button";
    b.onclick = () => { document.getElementById("settings-panel").hidden = true; NHShell.go("models", "providers"); };
    sec.appendChild(b);
    setPanel.appendChild(sec);
  }

  // The old Models link and the model menu's "Manage models" open this section; downloads keep their panel.
  document.getElementById("open-models")?.addEventListener("click", (e) => { e.stopImmediatePropagation(); NHShell.go("models", "computer"); }, true);
})();
