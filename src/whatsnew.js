// New Horizon 0.8: a short welcome to the new workspace, shown once (roadmap Stage 5, onboarding).
// It says plainly that everything still runs on this computer unless a cloud provider is added, since
// that is the one change people need to understand. Loaded last.
(() => {
  "use strict";
  const KEY = "nh-seen-080";
  try { if (localStorage.getItem(KEY)) return; } catch { return; }
  if (!window.NHShell || !window.__TAURI__?.core?.invoke) return;
  const el = NHShell.el;
  function show() {
    if (document.querySelector(".overlay:not([hidden])")) { setTimeout(show, 3000); return; }
    const o = el("div", "overlay");
    const p = el("div", "panel");
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-modal", "true");
    p.setAttribute("aria-labelledby", "wn-title");
    const h = el("div", "panel-head");
    const t = el("h2", null, "New Horizon is now a workspace");
    t.id = "wn-title";
    const x = el("button", "close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    h.append(t, x);
    p.appendChild(h);
    p.appendChild(el("p", "panel-sub", "Your chats and models are where you left them. Here's what's new:"));
    const list = el("div", "row-list");
    for (const [b, s] of [
      ["Sections on the left", "Chat, Projects, Knowledge, Workflows, Models and Extensions, each a full page."],
      ["Cloud models, only if you want them", "Add your own OpenAI, Anthropic, Gemini, Groq, OpenRouter or Ollama key in Models, or paste several keys at once and New Horizon sorts them out. Until you do, nothing leaves this computer. Each answer says where it ran."],
      ["Projects that remember", "A project keeps its chats, files, tasks with due dates and a memory of decisions that you approve. A single chat can have notes of its own too."],
      ["Routing your way", "Pick how a model is chosen for each question, or make rules: code to one model, writing kept on this computer."],
      ["Workflows", "Saved steps you can run again, on a schedule, or when new files land in a folder: research with sources, documents to a spreadsheet, plan-then-code."],
      ["Ask your knowledge", "In Knowledge, or on a project's page: one answer from your chats, memory and files, with where each part came from."],
      ["Find anything with Ctrl K", "Chats, projects, workflows, models and actions by a few letters. Type / in the message box for saved prompts."],
      ["Back up everything", "Chats, projects, memory, workflows and prompts in one file (never keys), from Knowledge. A deleted chat or project waits 30 days in Recently deleted."],
      ["For school", "Math written properly, graphs and charts in answers, review cards that come back when you're about to forget, lecture recordings written down offline, citations in MLA, APA or Chicago, a check of your essay against the rubric, a checker that finds the first wrong step in your math, focus timers on your tasks, and homework hints that don't give the answer away."],
      ["Math tools, offline", "24 precalculus tools in the + menu that work answers out exactly on this computer: equations and inequalities, logarithms, limits, triangles, vectors, matrices, statistics, sums and more. A math question in chat comes with the checked answer for the model to compare with."],
      ["The browser extension", "If you use it, connect it once more: in Use in browser, press Open the connect page again. It now has a key of its own for working in your tabs."],
    ]) {
      const r = el("div", "row-item");
      const g = el("div", "grow");
      g.append(el("div", "ri-title", b), el("div", "ri-sub", s));
      r.appendChild(g);
      list.appendChild(r);
    }
    p.appendChild(list);
    const bar = el("div", "btn-row");
    bar.style.marginTop = "14px";
    const ok = el("button", "btn-primary small", "Got it"); ok.type = "button";
    const look = el("button", "btn-outline small", "Show me the workflows"); look.type = "button";
    bar.append(ok, look);
    p.appendChild(bar);
    o.appendChild(p);
    document.body.appendChild(o);
    const close = () => { try { localStorage.setItem(KEY, "1"); } catch { /* */ } o.remove(); };
    x.onclick = ok.onclick = close;
    look.onclick = () => { close(); NHShell.go("workflows"); };
    o.addEventListener("click", (e) => { if (e.target === o) close(); });
    o.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    ok.focus();
  }
  // Someone new (no chats yet, the first-run screen) isn't told what changed: it's all new to them.
  setTimeout(() => {
    if (typeof chats !== "undefined" && !chats.length) { try { localStorage.setItem(KEY, "1"); } catch { /* */ } return; }
    show();
  }, 3000);
})();
