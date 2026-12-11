// New Horizon: the last small tidy-ups after the polish pass. Loaded last (after polish.js). It uses
// main.js's globals (current, startRename, closeChatMenu) and adds no new screens:
// - Chat options (the … in the top bar) has "Rename": the same rename box as the chat list
//   (main.js startRename: Enter or leaving the box keeps the name, Escape keeps the old one), shown in
//   place of the chat's title in the top bar.
// - The Models panel reads like Settings: the models sit in a group with the same heading look
//   ("Chat models"), the picture model's "For pictures" label is a group heading too, and each model is
//   one row with its buttons on the right (tidy.css). Nothing a button does changes.
// The keyboard for every menu (open with Enter, Space or Down, arrows, Escape back to the button) is in a11y.js.
(() => {
  "use strict";
  const byId = (id) => document.getElementById(id);

  // ---------------- Chat options → Rename ----------------
  const chatMenu = byId("chat-menu"), title = byId("chat-title"), menuBtn = byId("chat-menu-btn");
  function renameInTopBar() {
    if (!title || title.hidden || typeof startRename !== "function") return; // already renaming
    const c = current;
    const box = document.createElement("div");
    box.className = "title-rename";
    let byKey = false; // Enter or Escape (not a click elsewhere): focus goes back to Chat options
    box.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === "Escape") byKey = true; }, true);
    title.hidden = true;
    title.after(box);
    startRename(box, c, () => {
      box.remove();
      title.hidden = false; // startRename already wrote the new name into the title
      if (byKey) (menuBtn && !menuBtn.hidden ? menuBtn : byId("prompt"))?.focus();
    });
  }
  if (chatMenu && title) {
    const b = document.createElement("button");
    b.id = "cm-rename";
    b.type = "button";
    b.className = "menu-item";
    b.setAttribute("role", "menuitem");
    b.innerHTML = '<span class="mi-text"><p class="mi-name">Rename</p></span>';
    chatMenu.prepend(b);
    b.addEventListener("click", () => {
      if (typeof closeChatMenu === "function") closeChatMenu();
      renameInTopBar();
    });
  }

  // ---------------- the Models panel in groups, like Settings ----------------
  const panel = document.querySelector("#models-panel .panel"), list = byId("model-list");
  if (panel && list && !byId("models-chat")) {
    panel.classList.add("models-grouped");
    const group = document.createElement("section");
    group.id = "models-chat";
    group.className = "set-group";
    group.setAttribute("aria-labelledby", "models-chat-title");
    const head = document.createElement("h3");
    head.id = "models-chat-title";
    head.className = "set-group-title";
    head.textContent = "Chat models";
    const allRow = panel.querySelector(".all-row"), soon = panel.querySelector(".model-card.soon");
    (allRow || list).before(group);
    group.append(head, ...(allRow ? [allRow] : []), list, ...(soon ? [soon] : []));
    // imagine.js adds "For pictures" and the picture model after the chat models: read it as a heading.
    const headings = () => {
      for (const p of list.querySelectorAll(".img-label")) {
        if (p.getAttribute("role") !== "heading") { p.setAttribute("role", "heading"); p.setAttribute("aria-level", "3"); }
      }
    };
    new MutationObserver(headings).observe(list, { childList: true });
    headings();
  }

  window.NHTidy = { renameInTopBar };
})();
