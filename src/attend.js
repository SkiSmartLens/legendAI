// 0.8: "Let me know when it's done". When an answer or a workflow run finishes while New Horizon isn't the
// window in front, the app asks for attention the computer's own way (the taskbar button flashes on Windows
// and Linux, the Dock icon bounces once on a Mac) and the window title starts with a dot until it is in front
// again. Nothing else: no sound, no popup, nothing about what the answer says. Settings → General can turn it
// off (localStorage "nh-attend" = "off").
(() => {
  "use strict";
  const KEY = "nh-attend";
  const DOT = "● ";
  const win = () => { try { return window.__TAURI__?.window?.getCurrentWindow?.() || null; } catch { return null; } };
  const on = () => { try { return localStorage.getItem(KEY) !== "off"; } catch { return true; } };
  const away = () => document.hidden || !document.hasFocus();
  let marked = false;
  let base = null; // the window's own title before the dot

  // The page's title and the window's (the app's title bar doesn't follow the page's by itself).
  function setTitles(t) {
    document.title = t;
    try { win()?.setTitle?.(t)?.catch?.(() => {}); } catch { /* not allowed: the page's title still has it */ }
  }
  function unmark() {
    if (!marked) return;
    marked = false;
    setTitles(base ?? document.title.replace(DOT, ""));
  }
  window.addEventListener("focus", unmark);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && document.hasFocus()) unmark(); });

  /** Something the person was waiting for is done (main.js after an answer, workflows.js after a run). */
  function done() {
    if (!on() || !away()) return;
    if (!marked) { marked = true; base = document.title.startsWith(DOT) ? document.title.slice(DOT.length) : document.title; setTitles(DOT + base); }
    const w = win();
    const kind = window.__TAURI__?.window?.UserAttentionType?.Informational ?? 2;
    try { w?.requestUserAttention?.(kind)?.catch?.(() => {}); } catch { /* the app doesn't allow it: the dot is enough */ }
  }

  // Settings → General: a switch under the theme.
  function addSetting() {
    const after = document.getElementById("set-theme-row");
    if (!after || document.getElementById("set-attend-row")) return;
    const row = document.createElement("div");
    row.id = "set-attend-row";
    row.className = "set-row";
    const lab = document.createElement("label");
    lab.className = "set-row-text";
    lab.htmlFor = "set-attend";
    const strong = document.createElement("strong");
    strong.textContent = "Let me know when it's done";
    const sub = document.createElement("span");
    sub.textContent = "When an answer or a workflow finishes while you're in another window, the taskbar button or Dock icon asks for attention.";
    lab.append(strong, sub);
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.id = "set-attend";
    cb.checked = on();
    cb.onchange = () => { try { if (cb.checked) localStorage.removeItem(KEY); else localStorage.setItem(KEY, "off"); } catch { /* not kept */ } };
    row.append(lab, cb);
    after.after(row);
  }
  addSetting();

  window.NHAttend = { done, get on() { return on(); } };
})();
