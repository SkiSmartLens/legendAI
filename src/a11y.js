/* New Horizon: keyboard and screen reader help for the whole page (loaded after main.js).
   - The "+" attach button works from the keyboard (Enter or Space opens the file picker).
   - Menus (role="menu"): focus moves to the first item when one opens, Up/Down/Home/End move between
     items, and focus goes back to the menu's button when it closes (Escape, a click, leaving with Tab).
     A menu's button opens it with Enter or Space (it is a button), and with Down (first item) or Up (last item).
     A menu main.js doesn't know closes with Escape too.
   - The sidebar's "More" list: Down/Up/Home/End move between the button and its links, Escape closes it and
     goes back to the button.
   - Panels (.overlay): focus moves into the panel when it opens, Tab stays inside it, and focus goes
     back to what opened it when it closes.
   - Answers: the message list is not "live" (a streaming answer would be read out again and again);
     a quiet announcer says when New Horizon starts answering and reads the finished answer once
     (main.js calls NHA11y.answering() and NHA11y.answered()).
   Works the same in the app and in the browser version. Nothing here changes what the page does. */
(() => {
  const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const shown = (el) => !el.closest("[hidden]") && !el.hidden && getComputedStyle(el).visibility !== "hidden";
  const focusables = (root) => [...root.querySelectorAll(FOCUSABLE)].filter(shown);
  const isMenu = (el) => el?.getAttribute?.("role") === "menu";
  const isOverlay = (el) => el?.classList?.contains("overlay");
  // Each menu's own close function in main.js, so leaving a menu with Tab closes it the normal way.
  const CLOSERS = { "model-menu": "closeMenu", "tools-menu": "closeToolsMenu", "chat-menu": "closeChatMenu" };
  // Menus that start on their first item even when an item further down is checked (Chat options: the project).
  const FIRST_ITEM = new Set(["chat-menu"]);
  // A menu's button: aria-controls, else the button with aria-haspopup next to it.
  const buttonOf = (menu) => (menu.id && document.querySelector(`[aria-controls="${menu.id}"]`))
    || menu.parentElement?.querySelector(':scope > [aria-haspopup="menu"]');
  const menuOf = (btn) => (btn.getAttribute("aria-controls") && document.getElementById(btn.getAttribute("aria-controls")))
    || btn.parentElement?.querySelector(':scope > [role="menu"]');
  const startAtEnd = new WeakSet(); // opened with Up: start on the last item

  // ---------- the "+" attach button (a label around a hidden file input) ----------
  // It is a real <button> now (a label can't be a button for screen readers); an older page had a <label>.
  const attach = document.getElementById("attach-label");
  if (attach) {
    const pick = () => document.getElementById("file")?.click();
    if (attach.tagName === "BUTTON") attach.addEventListener("click", pick);
    else { attach.tabIndex = 0; attach.setAttribute("role", "button"); }
    attach.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault(); // no second "click" from the button itself
      pick();
    });
  }

  // ---------- where focus goes back to ----------
  const openers = new WeakMap();
  // The last few places focus was, so a box that focuses its own field at once still knows its opener.
  const recent = [];
  document.addEventListener("focusin", (e) => { recent.push(e.target); if (recent.length > 8) recent.shift(); }, true);
  function rememberOpener(box) {
    const a = document.activeElement;
    const from = a && a !== document.body && !box.contains(a) ? a : [...recent].reverse().find((el) => el.isConnected && !box.contains(el));
    if (from) openers.set(box, from);
  }
  function giveBack(box) {
    const opener = openers.get(box);
    openers.delete(box);
    const a = document.activeElement;
    // Only when focus was in the closed box or was lost; never pull it away from where the person went.
    if (a && a !== document.body && !box.contains(a)) return;
    if (opener?.isConnected && shown(opener)) opener.focus();
  }

  // ---------- menus ----------
  // Everything you can use in a role="menu" must be a menu item for screen readers: the buttons at the
  // bottom (Download all, Manage models, Open terminal...) become menuitem, the Tools switches menuitemcheckbox.
  function menuRoles(menu) {
    for (const b of menu.querySelectorAll("button:not([role]), a[href]:not([role])")) b.setAttribute("role", "menuitem");
    for (const c of menu.querySelectorAll('input[type="checkbox"]:not([role])')) c.setAttribute("role", "menuitemcheckbox");
  }
  for (const m of document.querySelectorAll('[role="menu"]')) menuRoles(m);
  function openedMenu(menu) {
    menuRoles(menu);
    rememberOpener(menu);
    // After main.js has filled the menu.
    setTimeout(() => {
      if (menu.hidden || menu.contains(document.activeElement)) return;
      const items = focusables(menu);
      if (startAtEnd.has(menu)) { startAtEnd.delete(menu); items[items.length - 1]?.focus(); return; }
      ((!FIRST_ITEM.has(menu.id) && items.find((b) => b.getAttribute("aria-checked") === "true")) || items[0])?.focus();
    }, 0);
  }
  // On a menu's button: Down opens it on its first item, Up on its last (or moves into it when it is open).
  document.addEventListener("keydown", (e) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey) return;
    const btn = e.target.closest?.('[aria-haspopup="menu"]');
    const menu = btn && menuOf(btn);
    if (!menu) return;
    e.preventDefault();
    if (menu.hidden) {
      if (e.key === "ArrowUp") startAtEnd.add(menu);
      btn.click();
      return;
    }
    const items = focusables(menu);
    (e.key === "ArrowUp" ? items[items.length - 1] : items[0])?.focus();
  });
  // Escape in a menu main.js doesn't close itself (its own Escape runs first): close it here.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const menu = e.target.closest?.('[role="menu"]');
    if (!menu || menu.hidden || CLOSERS[menu.id]) return;
    e.preventDefault();
    const opener = buttonOf(menu); // found before the menu may leave the page
    // A menu made for the moment (the canvas Download menu, a pop-up menu) has its own close, or goes away whole:
    // left hidden in the page, its button would take it for open and close it on the next press.
    const had = menu.contains(document.activeElement);
    if (menu._nhClose) menu._nhClose();
    else if (menu.id) menu.hidden = true;
    else menu.remove();
    opener?.setAttribute("aria-expanded", "false");
    if (had && opener?.isConnected && (!menu.isConnected || menu.hidden)) opener.focus(); // back to where the person was
  });
  document.addEventListener("keydown", (e) => {
    const menu = e.target.closest?.('[role="menu"]');
    if (!menu || menu.hidden) return;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    if (e.target.matches("input[type=text], input:not([type]), textarea, select")) return; // typing keys stay with the box
    const items = focusables(menu);
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
      : e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next].focus();
  });
  // Tab out of an open menu (focus lands outside the menu and its button): close it.
  // Only menus with a close function can be closed here, so only those are looked at, by id
  // (no search through the whole page on every focus: that took about 24 ms with a long chat).
  document.addEventListener("focusin", (e) => {
    for (const id in CLOSERS) {
      const menu = document.getElementById(id);
      if (!isMenu(menu) || menu.hidden || menu.contains(e.target) || openers.get(menu) === e.target) continue;
      const close = window[CLOSERS[menu.id]];
      if (typeof close === "function") { openers.delete(menu); close(); }
    }
  });
  // A menu that is re-drawn while open (the model menu updates its memory figures) keeps the focus place.
  const lastIndex = new WeakMap();
  document.addEventListener("focusin", (e) => {
    const menu = e.target.closest?.('[role="menu"]');
    if (menu) lastIndex.set(menu, focusables(menu).indexOf(e.target));
  });
  function redrawn(menu) {
    if (menu.hidden || menu.contains(document.activeElement)) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const i = lastIndex.get(menu);
    if (i === undefined || i < 0) return;
    const items = focusables(menu);
    items[Math.min(i, items.length - 1)]?.focus();
  }

  // ---------- the sidebar's "More" list (a button that shows four links; polish.js opens and closes it) ----------
  const moreBtn = document.getElementById("side-more-btn"), more = document.getElementById("side-more");
  if (moreBtn && more) {
    moreBtn.parentElement.addEventListener("keydown", (e) => {
      if (e.target !== moreBtn && !more.contains(e.target)) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "Escape") {
        if (more.hidden) return; // closed: Escape does what it does elsewhere (closes the drawer)
        e.preventDefault();
        e.stopPropagation();
        moreBtn.click();
        moreBtn.focus();
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      if (more.hidden) {
        if (e.target === moreBtn && e.key === "ArrowDown") { moreBtn.click(); focusables(more)[0]?.focus(); }
        return;
      }
      const stops = [moreBtn, ...focusables(more)];
      const i = stops.indexOf(document.activeElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? stops.length - 1
        : e.key === "ArrowDown" ? (i + 1) % stops.length : (i - 1 + stops.length) % stops.length;
      stops[next].focus();
    });
  }

  // ---------- panels ----------
  // Settings is grouped (General, Models, Voice...: h3); the parts other scripts add inside a group
  // (Memory, Web search, Coder...) are written as h3 too, so screen readers hear them one level down.
  function settingsHeadings(o) {
    if (o.id !== "settings-panel") return;
    for (const h of o.querySelectorAll("h3:not(.set-group-title):not([aria-level])")) h.setAttribute("aria-level", "4");
  }
  function openedPanel(o) {
    settingsHeadings(o);
    rememberOpener(o);
    setTimeout(() => {
      if (o.hidden || o.contains(document.activeElement)) return; // the panel already focused something
      const panel = o.querySelector('[role="dialog"]') || o.firstElementChild || o;
      if (!panel.hasAttribute("tabindex")) panel.setAttribute("tabindex", "-1");
      panel.focus();
    }, 0);
  }
  const topPanel = () => [...document.querySelectorAll(".overlay")].filter((o) => !o.hidden).pop();
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const o = topPanel();
    if (!o) return;
    const items = focusables(o);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0], last = items[items.length - 1];
    const a = document.activeElement;
    if (!o.contains(a)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    else if (e.shiftKey && (a === first || !items.includes(a) && a.getAttribute("role") === "dialog")) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
  });

  // ---------- watching menus and panels open and close ----------
  const watch = new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target;
      if (r.type === "attributes") {
        const was = r.oldValue !== null; // had `hidden`
        if (was === el.hidden) continue;
        if (isMenu(el)) el.hidden ? giveBack(el) : openedMenu(el);
        else if (isOverlay(el)) el.hidden ? giveBack(el) : openedPanel(el);
        else if (isSide(el)) el.hidden ? giveBack(el) : rememberOpener(el);
      } else if (r.type === "childList") {
        for (const n of r.addedNodes) if (isOverlay(n) && !n.hidden) openedPanel(n);
        for (const n of r.removedNodes) if (isOverlay(n)) giveBack(n);
        const menu = isMenu(el) ? el : el.closest?.('[role="menu"]');
        if (menu) { menuRoles(menu); redrawn(menu); }
      }
    }
  });
  watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"], attributeOldValue: true });

  // ---------- side panels (preview, canvas, terminal, code) ----------
  // They open beside the chat without taking focus (an answer can open one while you type), but when one
  // closes with focus inside it, focus goes back to where you were instead of being lost.
  const isSide = (el) => el?.tagName === "ASIDE" && el.classList?.contains("doc-panel");

  // ---------- small names and live messages ----------
  // The Tools button shows a number when tools are on: its name says it too ("Tools, 2 on").
  const toolsBtn = document.getElementById("tools-button"), toolsCount = document.getElementById("tools-count");
  if (toolsBtn && toolsCount) {
    const name = () => {
      const n = !toolsCount.hidden && toolsCount.textContent.trim();
      const want = n ? `Tools, ${n} on` : "Tools";
      if (toolsBtn.getAttribute("aria-label") !== want) toolsBtn.setAttribute("aria-label", want);
    };
    new MutationObserver(name).observe(toolsCount, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    name();
  }
  // The download bar in the sidebar is a progress bar for screen readers.
  const dlBar = document.getElementById("dl-bar");
  const dlTrack = dlBar?.parentElement;
  if (dlBar && dlTrack) {
    dlTrack.setAttribute("role", "progressbar");
    dlTrack.setAttribute("aria-label", "Download progress");
    dlTrack.setAttribute("aria-valuemin", "0");
    dlTrack.setAttribute("aria-valuemax", "100");
    const sync = () => {
      const pct = Math.round(parseFloat(dlBar.style.width) || 0);
      if (dlTrack.getAttribute("aria-valuenow") !== String(pct)) dlTrack.setAttribute("aria-valuenow", String(pct));
    };
    new MutationObserver(sync).observe(dlBar, { attributes: true, attributeFilter: ["style"] });
    sync();
  }
  // Short messages that appear after you press something (an error, "Saved", "Connected") are read out.
  // (Not the lines a panel redraws every few seconds, which would be read out again and again.)
  for (const id of ["mcp-msg", "share-err", "api-err", "pf-msg", "ext-err", "ext-connect-msg", "browser-err", "canvas-msg"]) {
    const el = document.getElementById(id);
    if (el && !el.hasAttribute("role") && !el.hasAttribute("aria-live")) el.setAttribute("role", "status");
  }

  // ---------- the answer announcer ----------
  const messages = document.getElementById("messages");
  messages?.removeAttribute("aria-live");
  messages?.setAttribute("aria-label", "Conversation");
  const say = document.createElement("div");
  say.id = "nh-announce";
  say.className = "sr-only";
  say.setAttribute("role", "status");
  say.setAttribute("aria-live", "polite");
  document.body.appendChild(say);
  /** The last ".msg.ai .bubble" in the chat, looking from the newest row back (not at every answer). */
  function lastAnswer() {
    for (let row = messages?.lastElementChild; row; row = row.previousElementSibling) {
      const found = row.matches(".msg.ai") ? row.querySelectorAll(".bubble") : row.querySelectorAll(".msg.ai .bubble");
      if (found.length) return found[found.length - 1];
    }
    return null;
  }
  function announce(text) {
    say.textContent = "";
    // A new text node a moment later, so the same words twice are read twice.
    setTimeout(() => (say.textContent = text), 60);
  }
  window.NHA11y = {
    announce,
    answering() {
      messages?.setAttribute("aria-busy", "true");
      announce("New Horizon is answering.");
    },
    answered() {
      messages?.removeAttribute("aria-busy");
      const last = lastAnswer();
      const text = (last?.textContent || "").replace(/\s+/g, " ").trim();
      if (!text) return;
      announce(text.length > 1500 ? text.slice(0, 1500) + "… (the rest is on screen)" : text);
    },
  };
})();
