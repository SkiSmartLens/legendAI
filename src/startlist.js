// 0.8: "Get started" on the empty start screen: the few things that make New Horizon one workspace, ticked off
// as they're done (a chat, a project, a cloud model, a workflow, memory). Gone once all are done or hidden.
(() => {
  "use strict";
  const KEY = "nh-start-hidden";
  const empty = document.getElementById("empty");
  if (!empty) return;
  const box = document.createElement("div");
  box.className = "start-list";
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", "Get started");
  box.hidden = true;

  const go = (s, a) => window.NHShell?.go(s, a);
  function steps() {
    const list = [
      { name: "Ask your first question", done: (typeof chats !== "undefined" ? chats : []).some((c) => c.items?.length), run: () => document.getElementById("prompt")?.focus() },
      { name: "Make a project for something you're working on", done: (typeof projects !== "undefined" ? projects : []).length > 0, run: () => go("projects") },
    ];
    if (window.__TAURI__ && window.NHRoute) list.push({ name: "Add a cloud model with your own key (optional)", done: NHRoute.cloudModels(true).length > 0, run: () => go("models", "providers") });
    if (window.NHWorkflows) list.push({ name: "Run a workflow, like Plan my day", done: (NHWorkflows.runs || []).length > 0, run: () => go("workflows") });
    if (typeof memory === "object") list.push({ name: "Tell New Horizon something to remember about you", done: (memory.facts || []).length > 0, run: () => window.NHKnowledge?.filter("memory") });
    return list;
  }

  function draw() {
    if (empty.hidden) return;
    let hidden = false;
    try { hidden = localStorage.getItem(KEY) === "1"; } catch { /* none */ }
    const list = steps();
    const n = list.filter((s) => s.done).length;
    box.textContent = "";
    box.hidden = hidden || n === list.length;
    if (box.hidden) return;
    if (!box.isConnected) {
      // After "Pick up where you left off", before "Your AI tools".
      const tools = empty.querySelector(".ai-tools");
      const anchor = tools?.previousElementSibling || tools || document.getElementById("ideas");
      if (anchor) anchor.before(box); else empty.appendChild(box);
    }
    const head = document.createElement("div");
    head.className = "start-head";
    const t = document.createElement("p");
    t.className = "ai-tools-label";
    t.textContent = `Get started · ${n} of ${list.length} done`;
    const x = document.createElement("button");
    x.type = "button";
    x.className = "link-btn";
    x.textContent = "Hide";
    x.onclick = () => { try { localStorage.setItem(KEY, "1"); } catch { /* full */ } box.hidden = true; };
    head.append(t, x);
    box.appendChild(head);
    const ul = document.createElement("div");
    ul.className = "start-steps";
    for (const s of list) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "start-step" + (s.done ? " done" : "");
      b.innerHTML = '<span class="tick" aria-hidden="true"></span><span class="txt"></span>';
      b.querySelector(".tick").textContent = s.done ? "✓" : "";
      b.querySelector(".txt").textContent = s.name;
      b.setAttribute("aria-label", `${s.name}${s.done ? " (done)" : ""}`);
      b.onclick = s.run;
      ul.appendChild(b);
    }
    box.appendChild(ul);
  }
  document.addEventListener("nh:rendered", draw);
  setTimeout(draw, 0);
  window.NHStartList = { draw, steps };
})();
