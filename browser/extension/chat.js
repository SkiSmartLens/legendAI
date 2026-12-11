// New Horizon in the browser: the chat used by the extension's side panel and by the page
// the desktop app serves at http://127.0.0.1:8788/. It talks to the app's local API
// (OpenAI-compatible, key required). The host page passes an `env` object with storage,
// the connection and (in the extension) a way to read the current web page.
(() => {
  "use strict";

  const SYSTEM =
    "You are New Horizon, a helpful assistant running fully offline on the user's computer. " +
    "Answer clearly and concisely. If you are not sure, say so.";
  // Context sizes of the app's models (tokens). Unknown models get the smallest.
  const CONTEXT = { "legend-ai": 4096, "legend-ai-plus": 4096, "legend-ai-pro": 16384, "legend-ai-ultra": 16384 };
  const NAMES = { "legend-ai": "New Horizon", "legend-ai-plus": "New Horizon Plus", "legend-ai-pro": "New Horizon Pro", "legend-ai-ultra": "New Horizon Ultra" };
  // The same five effort levels as the app (src/main.js EFFORTS).
  const EFFORTS = {
    low: { label: "Low", max: 512, temp: 0.4, think: false, note: "Answer briefly, in a few sentences at most." },
    medium: { label: "Medium", max: 1500, temp: 0.6, think: false, note: "" },
    high: { label: "High", max: 3000, temp: 0.6, think: true, note: "Think it through first, then give a clear and complete answer." },
    xhigh: { label: "Extra high", max: 6000, temp: 0.6, think: true, note: "Think through the problem step by step, check your work, then give a clear final answer." },
    max: { label: "Max", max: 8192, temp: 0.6, think: true, note: "Take your time. Work through the problem step by step, consider other approaches, check your work carefully, then give a thorough, well-organized final answer." },
  };
  const MAX_CHATS = 40;
  const LOGO = '<svg class="logo" viewBox="0 0 34 34" aria-hidden="true"><defs><linearGradient id="nhk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0B2A7A"/><stop offset="1" stop-color="#3B82F6"/></linearGradient></defs><rect width="34" height="34" rx="8" fill="url(#nhk)"/><path d="M9.5 21a7.5 7.5 0 0 1 15 0z" fill="#fff"/><rect y="21" width="34" height="13" fill="#1E40AF"/><path d="M3.5 21h27" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path d="M11.5 24.7h11M14 27.9h6" stroke="#BFDBFE" stroke-width="1.5" stroke-linecap="round"/></svg>';
  const ICON = {
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>',
  };

  // ---------- small, safe Markdown (everything escaped first) ----------
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  function inline(t) {
    return t
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  }
  function markdown(src) {
    const out = [];
    String(src).split(/```/).forEach((part, i) => {
      if (i % 2 === 1) {
        const nl = part.indexOf("\n");
        const body = nl >= 0 && /^[\w+-]*$/.test(part.slice(0, nl).trim()) ? part.slice(nl + 1) : part;
        out.push(`<pre><code>${esc(body.replace(/\n$/, ""))}</code></pre>`);
        return;
      }
      let list = null, para = [];
      const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
      const flush = () => { if (para.length) { out.push(`<p>${para.map((l) => inline(esc(l))).join("<br>")}</p>`); para = []; } };
      for (const line of part.split("\n")) {
        let m;
        if (!line.trim()) { flush(); continue; }
        if ((m = line.match(/^(#{1,4})\s+(.*)/))) { flush(); close(); out.push(`<h${m[1].length + 2}>${inline(esc(m[2]))}</h${m[1].length + 2}>`); continue; }
        if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { flush(); if (list !== "ul") { close(); out.push("<ul>"); list = "ul"; } out.push(`<li>${inline(esc(m[1]))}</li>`); continue; }
        if ((m = line.match(/^\s*(\d+)[.)]\s+(.*)/))) { flush(); if (list !== "ol") { close(); out.push(`<ol start="${m[1]}">`); list = "ol"; } out.push(`<li>${inline(esc(m[2]))}</li>`); continue; }
        close();
        para.push(line);
      }
      flush(); close();
    });
    return out.join("");
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back */ }
    const t = document.createElement("textarea");
    t.value = text; t.style.cssText = "position:fixed;top:-1000px;opacity:0";
    document.body.appendChild(t); t.select();
    let ok = false; try { ok = document.execCommand("copy"); } catch { ok = false; }
    t.remove();
    return ok;
  }
  function flash(btn, ok, label) {
    btn.textContent = ok ? "Copied" : "Couldn't copy";
    setTimeout(() => (btn.textContent = label), 1400);
  }

  /** Builds the messages for the API: newest first until the model's context is full. */
  function buildMessages(items, modelId, effortId) {
    const e = EFFORTS[effortId] || EFFORTS.medium;
    const ctxTokens = CONTEXT[modelId] || 4096;
    const maxTokens = Math.min(e.max, Math.floor(ctxTokens / 2.5));
    const budget = Math.max(1500, Math.floor((ctxTokens - maxTokens - 200) * 3.2)); // characters
    const lastCtx = items.map((it, i) => (it.role === "user" && it.ctx?.length ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    const out = [];
    let used = SYSTEM.length;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.role !== "user" && it.role !== "assistant") continue;
      if (it.role === "assistant" && it.error) continue;
      let content = it.content;
      if (it.role === "user" && it.ctx?.length) {
        if (i === lastCtx) {
          const room = Math.floor(budget * 0.7);
          const each = Math.floor(room / it.ctx.length);
          const blocks = it.ctx.map((c) => {
            const text = c.text.length > each ? c.text.slice(0, each) + "\n[…the rest was cut to fit]" : c.text;
            return c.kind === "selection"
              ? `Here is text the user selected on the web page "${c.title}" (${c.url}):\n\n${text}`
              : `Here is the web page "${c.title}" (${c.url}):\n\n${text}`;
          });
          content = `${blocks.join("\n\n---\n\n")}\n\n---\n\n${content}`;
        } else {
          content = `(About the web page "${it.ctx[0].title}") ${content}`;
        }
      }
      if (out.length && used + content.length > budget) break;
      used += content.length;
      out.unshift({ role: it.role, content });
    }
    while (out.length && out[0].role !== "user") out.shift();
    // The small models ignore system messages, so the effort note rides on the last question.
    const last = out[out.length - 1];
    const thinker = modelId === "legend-ai-pro" || modelId === "legend-ai-ultra";
    if (e.note && !thinker && last?.role === "user") last.content += `\n\n(${e.note})`;
    const body = { messages: [{ role: "system", content: SYSTEM }, ...out], stream: true, max_tokens: maxTokens, temperature: e.temp };
    if (thinker) body.chat_template_kwargs = { enable_thinking: e.think };
    // Pro and Ultra (Qwen models): Qwen's recommended sampling, and Ultra thinks at three depths (same as the app).
    if (thinker) {
      const depth = { high: "low", xhigh: "medium", max: "xhigh" }[effortId];
      if (depth && modelId === "legend-ai-ultra") body.chat_template_kwargs.reasoning_effort = depth;
      Object.assign(body, e.think ? { temperature: 1.0, top_p: 0.95 } : { temperature: 0.7, top_p: 0.8 }, { top_k: 20, min_p: 0 });
    }
    if (modelId === "legend-ai") body.stop = ["User:", "<|eot_id|>"];
    return body;
  }

  function start(root, env) {
    root.innerHTML = `
      <div class="nh">
        <header class="nh-head">
          ${LOGO}
          <div class="nh-title"><strong>New Horizon</strong><span class="status">Connecting…</span></div>
          <span class="grow"></span>
          <span class="head-extra"></span>
          <button class="icon-btn b-new" type="button" title="New chat (Ctrl+Shift+O)">${ICON.plus}<span class="sr">New chat</span></button>
          <button class="icon-btn b-chats" type="button" title="Your chats">${ICON.list}<span class="sr">Your chats</span></button>
          <button class="icon-btn b-settings" type="button" title="Settings">${ICON.gear}<span class="sr">Settings</span></button>
        </header>
        <div class="banner" hidden></div>
        <main class="nh-log" aria-live="polite"></main>
        <footer class="nh-foot">
          <div class="context-row"></div>
          <form class="composer">
            <label class="sr" for="nh-q">Message New Horizon</label>
            <textarea id="nh-q" rows="1" placeholder="Ask New Horizon…"></textarea>
            <button class="send" type="submit" title="Send">${ICON.send}</button>
          </form>
          <div class="hint">Runs on your own computer. Answers: <select class="effort" aria-label="Effort"></select></div>
        </footer>
        <div class="sheet s-settings" hidden><div class="card" role="dialog" aria-modal="true" aria-label="Settings">
          <h2>Connect to New Horizon</h2>
          <p class="s-help"></p>
          <label for="nh-base">Address</label>
          <input id="nh-base" spellcheck="false" autocomplete="off">
          <label for="nh-key">API key</label>
          <input id="nh-key" type="password" spellcheck="false" autocomplete="off" placeholder="lgd-…">
          <div class="row"><span class="msgline grow"></span><button class="btn b-cancel" type="button">Close</button><button class="btn primary b-save" type="button">Save</button></div>
        </div></div>
        <div class="sheet s-chats" hidden><div class="card" role="dialog" aria-modal="true" aria-label="Your chats">
          <h2>Your chats</h2>
          <p>Saved in this browser only.</p>
          <ul class="chat-list"></ul>
          <div class="row"><span class="grow"></span><button class="btn b-close" type="button">Close</button></div>
        </div></div>
      </div>`;
    const $ = (s) => root.querySelector(s);
    const log = $(".nh-log"), q = $("textarea"), sendBtn = $(".send"), statusEl = $(".status"), ctxRow = $(".context-row");
    const banner = $(".banner"), effortSel = $(".effort");

    let chats = [], current = null, modelId = null, busy = false, abort = null, effort = "medium";
    let pending = []; // context waiting for the next question (selected text)
    let usePage = false; // extension: include the current page with the next question

    for (const [id, e] of Object.entries(EFFORTS)) effortSel.add(new Option(e.label, id));

    // ---------- connection ----------
    async function conn() { return await env.getConnection(); }
    function setStatus(text, cls) { statusEl.textContent = text; statusEl.className = "status " + (cls || ""); }
    function showBanner(title, text, button) {
      banner.innerHTML = `<strong>${esc(title)}</strong>${esc(text)}`;
      if (button) {
        const b = document.createElement("button");
        b.className = "btn primary"; b.type = "button"; b.style.marginTop = "8px"; b.textContent = button.label;
        b.onclick = button.onclick;
        banner.appendChild(document.createElement("br"));
        banner.appendChild(b);
      }
      banner.hidden = false;
    }
    async function checkConnection() {
      const c = await conn();
      if (!c?.key) {
        setStatus("Not connected", "bad");
        showBanner("Connect to your New Horizon app", env.connectHelp, { label: "Enter key", onclick: openSettings });
        return false;
      }
      try {
        const r = await fetch(`${c.base}/models`, { headers: { Authorization: `Bearer ${c.key}` } });
        if (r.status === 401) {
          setStatus("Key not accepted", "bad");
          showBanner("New Horizon didn't accept the key", "The key may have changed in the app. " + env.connectHelp, { label: "Enter key", onclick: openSettings });
          return false;
        }
        const d = await r.json();
        modelId = d.data?.[0]?.id || null;
        setStatus(modelId ? NAMES[modelId] || modelId : "Starting the AI…", modelId ? "on" : "");
        banner.hidden = true;
        return true;
      } catch {
        setStatus("App not running", "bad");
        showBanner("Can't reach New Horizon", "Open the New Horizon app on this computer. " + (env.offlineHelp || ""), { label: "Try again", onclick: checkConnection });
        return false;
      }
    }

    // ---------- chats ----------
    async function loadChats() {
      chats = (await env.load("nh-chats")) || [];
      const curId = await env.load("nh-current");
      current = chats.find((c) => c.id === curId) || null;
      effort = (await env.load("nh-effort")) || "medium";
      if (!EFFORTS[effort]) effort = "medium";
      effortSel.value = effort;
    }
    async function saveChats() {
      chats.sort((a, b) => b.updated - a.updated);
      chats = chats.slice(0, MAX_CHATS);
      await env.save("nh-chats", JSON.parse(JSON.stringify(chats))); // plain data only
      await env.save("nh-current", current?.id || null);
    }
    function newChat() {
      if (busy) abort?.abort();
      current = null;
      pending = [];
      env.save("nh-current", null);
      render();
      q.focus();
    }

    // ---------- rendering ----------
    function render() {
      log.innerHTML = "";
      if (!current || !current.items.length) {
        const starters = env.starters || [];
        const el = document.createElement("div");
        el.className = "empty";
        el.innerHTML = `<div class="sun"></div><h1>${esc(env.greeting || "What can I help with?")}</h1><p>${esc(env.subtitle || "Private AI that runs on your own computer.")}</p><div class="starters"></div>`;
        for (const s of starters) {
          const b = document.createElement("button");
          b.type = "button"; b.className = "starter";
          b.innerHTML = `${esc(s.label)}<small>${esc(s.sub || "")}</small>`;
          b.onclick = () => (s.prompt ? send(s.prompt, { usePage: !!s.usePage }) : (q.value = s.fill || "", q.focus(), grow()));
          el.querySelector(".starters").appendChild(b);
        }
        log.appendChild(el);
      } else {
        current.items.forEach((it, i) => addMessage(it, i === current.items.length - 1));
      }
      renderContext();
      log.scrollTop = log.scrollHeight;
    }

    function addMessage(it, isLast) {
      const row = document.createElement("div");
      row.className = "msg " + (it.role === "user" ? "user" : "ai") + (it.error ? " error" : "");
      if (it.role === "user") {
        for (const c of it.ctx || []) {
          const chip = document.createElement("div");
          chip.className = "ctx-chip";
          chip.textContent = (c.kind === "selection" ? "Selected text from " : "Page: ") + c.title;
          row.appendChild(chip);
        }
        const b = document.createElement("div");
        b.className = "bubble"; b.textContent = it.content;
        row.appendChild(b);
      } else {
        const who = document.createElement("span");
        who.className = "who"; who.textContent = it.model || "New Horizon";
        row.appendChild(who);
        const b = document.createElement("div");
        b.className = "bubble";
        row.appendChild(b);
        setAnswer(b, it.content, it.thinking);
        const actions = document.createElement("div");
        actions.className = "actions";
        if (it.allow) {
          const allow = document.createElement("button");
          allow.type = "button"; allow.textContent = "Allow reading this site";
          allow.style.cssText = "color:var(--brand);font-weight:600";
          allow.onclick = async () => {
            // Must run straight from the click: the browser asks the user.
            const ok = await it.allow();
            if (ok) retry();
          };
          actions.appendChild(allow);
        }
        if (!it.error) {
          const copy = document.createElement("button");
          copy.type = "button"; copy.textContent = "Copy";
          copy.onclick = async () => flash(copy, await copyText(it.content), "Copy");
          actions.appendChild(copy);
        }
        if (isLast) {
          const again = document.createElement("button");
          again.type = "button"; again.textContent = "Try again";
          again.onclick = retry;
          actions.appendChild(again);
        }
        row.appendChild(actions);
      }
      log.appendChild(row);
      return row;
    }

    function setAnswer(bubble, text, thinking, open) {
      bubble.innerHTML = "";
      if (thinking) {
        const d = document.createElement("details");
        d.className = "thought"; d.open = !!open;
        d.innerHTML = `<summary>${open ? "Thinking…" : "Thought it through"}</summary><div></div>`;
        d.lastChild.textContent = thinking;
        bubble.appendChild(d);
      }
      const body = document.createElement("div");
      body.innerHTML = markdown(text);
      bubble.appendChild(body);
      body.querySelectorAll("pre").forEach((pre) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "copy-code"; b.textContent = "Copy";
        b.onclick = async () => flash(b, await copyText(pre.querySelector("code").textContent), "Copy");
        pre.appendChild(b);
      });
    }

    function renderContext() {
      ctxRow.innerHTML = "";
      if (env.readPage) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip toggle" + (usePage ? " on" : "");
        chip.setAttribute("aria-pressed", String(usePage));
        chip.innerHTML = `<span>${usePage ? "✓ Using this page" : "+ Use this page"}</span>`;
        chip.title = "Send the text of the page you're looking at with your next question";
        chip.onclick = () => { usePage = !usePage; renderContext(); q.focus(); };
        ctxRow.appendChild(chip);
      }
      pending.forEach((c, i) => {
        const chip = document.createElement("span");
        chip.className = "chip on";
        chip.innerHTML = `<span></span><button type="button" aria-label="Remove">×</button>`;
        chip.firstChild.textContent = `Selected: “${c.text.slice(0, 60)}${c.text.length > 60 ? "…" : ""}”`;
        chip.lastChild.onclick = () => { pending.splice(i, 1); renderContext(); };
        ctxRow.appendChild(chip);
      });
      ctxRow.hidden = !ctxRow.children.length;
    }

    function setBusy(b) {
      busy = b;
      sendBtn.innerHTML = b ? ICON.stop : ICON.send;
      sendBtn.title = b ? "Stop" : "Send";
      sendBtn.type = b ? "button" : "submit";
    }

    function grow() { q.style.height = "auto"; q.style.height = Math.min(q.scrollHeight, 180) + "px"; }

    // ---------- sending ----------
    async function send(text, opts = {}) {
      text = (text || "").trim();
      if (!text || busy) return;
      const c = await conn();
      if (!c?.key) { await checkConnection(); return; }
      if (!current) {
        current = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: text.slice(0, 60), items: [], updated: Date.now() };
        chats.unshift(current);
      }
      const ctx = pending.splice(0);
      const wantPage = !!((opts.usePage || usePage) && env.readPage);
      const item = { role: "user", content: text, ctx, wantPage: wantPage || undefined };
      current.items.push(item);
      current.updated = Date.now();
      q.value = ""; grow();
      q.placeholder = "Ask New Horizon…";
      usePage = false;
      render();
      if (wantPage && !(await readPageInto(item))) return;
      await answer();
    }

    async function retry() {
      if (busy || !current) return;
      while (current.items.length && current.items[current.items.length - 1].role === "assistant") current.items.pop();
      const last = current.items[current.items.length - 1];
      if (!last) return;
      render();
      // The page couldn't be read last time (for example before the user allowed it): read it again.
      if (last.wantPage && env.readPage && !last.ctx.some((c) => c.kind === "page")) {
        if (!(await readPageInto(last))) return;
      }
      await answer();
    }

    async function readPageInto(item) {
      try {
        const page = await env.readPage();
        if (!page.text.trim()) throw new Error("I couldn't find any text on this page. Pages like PDFs, the browser's own pages and some apps can't be read.");
        item.ctx.push({ kind: "page", title: page.title || page.url, url: page.url, text: page.text });
        render();
        return true;
      } catch (err) {
        current.items.push({ role: "assistant", content: err.message, error: true, allow: err.allow });
        render();
        await saveChats();
        return false;
      }
    }

    async function answer() {
      const c = await conn();
      if (!modelId) await checkConnection();
      const who = NAMES[modelId] || "New Horizon";
      const row = addMessage({ role: "assistant", content: "", model: who }, false);
      row.classList.add("live");
      row.querySelector(".actions").remove();
      const bubble = row.querySelector(".bubble");
      bubble.innerHTML = '<span class="waiting"><i></i>Thinking…</span>';
      log.scrollTop = log.scrollHeight;
      setBusy(true);
      abort = new AbortController();
      let reply = "", thought = "", error = false;
      try {
        const res = await fetch(`${c.base}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.key}` },
          body: JSON.stringify(buildMessages(current.items, modelId, effort)),
          signal: abort.signal,
        });
        if (!res.ok || !res.body) {
          let msg = `New Horizon answered with an error (${res.status}).`;
          try { msg = (await res.json()).error?.message || msg; } catch { /* keep */ }
          if (res.status === 401) checkConnection();
          throw Object.assign(new Error(msg), { shown: true });
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop();
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (!data || data === "[DONE]") continue;
            try {
              const d = JSON.parse(data).choices?.[0]?.delta || {};
              if (d.reasoning_content) thought += d.reasoning_content;
              if (d.content) reply += d.content;
              if (d.reasoning_content || d.content) {
                const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
                setAnswer(bubble, reply, thought, !reply);
                if (nearBottom) log.scrollTop = log.scrollHeight;
              }
            } catch { /* partial line */ }
          }
        }
      } catch (err) {
        if (err.name !== "AbortError") {
          error = !reply;
          if (!reply) reply = err.shown ? err.message : "Couldn't reach New Horizon. Make sure the app is open, then press Try again.";
        }
      }
      abort = null;
      setBusy(false);
      current.items.push({ role: "assistant", content: reply.trim() || "(stopped)", thinking: thought || undefined, model: who, error: error || undefined });
      current.updated = Date.now();
      render();
      await saveChats();
    }

    // ---------- sheets ----------
    async function openSettings() {
      const c = (await conn()) || {};
      const sheet = $(".s-settings");
      $("#nh-base").value = c.base || env.defaultBase;
      $("#nh-base").readOnly = !!env.fixedBase;
      $("#nh-key").value = c.key || "";
      $(".s-help").textContent = env.settingsHelp || "";
      sheet.querySelector(".msgline").textContent = "";
      sheet.hidden = false;
      $("#nh-key").focus();
    }
    $(".b-save").onclick = async () => {
      const line = $(".s-settings .msgline");
      const base = $("#nh-base").value.trim().replace(/\/+$/, "");
      const key = $("#nh-key").value.trim();
      if (!/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}\/v1$/.test(base)) {
        line.className = "msgline bad grow"; line.textContent = "Use an address like http://127.0.0.1:8788/v1"; return;
      }
      if (key.length < 20) { line.className = "msgline bad grow"; line.textContent = "Paste the whole key."; return; }
      await env.saveConnection({ base, key });
      line.className = "msgline grow"; line.textContent = "Checking…";
      if (await checkConnection()) { line.className = "msgline ok grow"; line.textContent = "Connected"; setTimeout(() => ($(".s-settings").hidden = true), 700); }
      else { line.className = "msgline bad grow"; line.textContent = statusEl.textContent; }
    };
    function openChats() {
      const list = $(".chat-list");
      list.innerHTML = "";
      if (!chats.length) list.innerHTML = '<li><small style="color:var(--muted);padding:8px 10px">No chats yet.</small></li>';
      for (const chat of chats) {
        const li = document.createElement("li");
        if (chat === current) li.className = "cur";
        li.innerHTML = '<button class="open" type="button"><span></span><small></small></button><button class="icon-btn del" type="button" aria-label="Delete chat">×</button>';
        li.querySelector("span").textContent = chat.title;
        li.querySelector("small").textContent = new Date(chat.updated).toLocaleString();
        li.querySelector(".open").onclick = () => { if (busy) abort?.abort(); current = chat; env.save("nh-current", chat.id); $(".s-chats").hidden = true; render(); };
        li.querySelector(".del").onclick = async () => {
          chats = chats.filter((x) => x !== chat);
          if (current === chat) { current = null; render(); }
          await saveChats();
          openChats();
        };
        list.appendChild(li);
      }
      $(".s-chats").hidden = false;
    }
    root.querySelectorAll(".b-cancel, .b-close").forEach((b) => (b.onclick = () => (b.closest(".sheet").hidden = true)));
    root.querySelectorAll(".sheet").forEach((s) => s.addEventListener("click", (e) => { if (e.target === s) s.hidden = true; }));

    // ---------- events ----------
    $(".b-new").onclick = newChat;
    $(".b-chats").onclick = openChats;
    $(".b-settings").onclick = openSettings;
    effortSel.onchange = () => { effort = effortSel.value; env.save("nh-effort", effort); };
    $(".composer").addEventListener("submit", (e) => { e.preventDefault(); send(q.value); });
    sendBtn.addEventListener("click", (e) => { if (busy) { e.preventDefault(); abort?.abort(); } });
    q.addEventListener("input", grow);
    q.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(q.value); }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") root.querySelectorAll(".sheet").forEach((s) => (s.hidden = true));
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") { e.preventDefault(); newChat(); }
    });
    setInterval(() => { if (document.visibilityState === "visible" && !busy) checkConnection(); }, 20000);

    const api = {
      send,
      newChat,
      checkConnection,
      /** Text the user selected on a page: shown as a chip and sent with the next question. */
      addSelection(sel) {
        pending.push({ kind: "selection", title: sel.title || sel.url, url: sel.url, text: sel.text.slice(0, 20000) });
        renderContext();
        q.placeholder = "Ask about the selected text…";
        q.focus();
      },
      headExtra: $(".head-extra"),
      showBanner,
    };
    return (async () => {
      await loadChats();
      render();
      await checkConnection();
      q.focus();
      return api;
    })();
  }

  window.NHChat = { start, buildMessages, markdown };
})();
