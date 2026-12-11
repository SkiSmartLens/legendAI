// Licence keys and the free trial (src-tauri/src/licence.rs). Switched off in this release:
// Settings shows "Licence: Free version" and nothing else changes. When the owner switches it on,
// Settings shows the trial days left or who the app is licensed to, with a box for a key, and
// after the trial a "Your free trial has ended" screen stops new chats until a key is entered.
(() => {
  const call = window.__TAURI__?.core?.invoke;
  const byId = (id) => document.getElementById(id);
  let status = null;

  function el(tag, props = {}, kids = []) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    for (const k of kids) e.append(k);
    return e;
  }

  // ---- the small Licence line in Settings ----
  const settings = byId("settings-panel")?.querySelector(".panel");
  const text = el("span", { id: "licence-text" });
  const keyInput = el("input", {
    id: "licence-key", className: "text-input mono", type: "text", autocomplete: "off",
    spellcheck: false, placeholder: "Enter key",
  });
  keyInput.setAttribute("aria-label", "Licence key");
  const useBtn = el("button", { id: "licence-use", type: "button", className: "btn-outline small", textContent: "Use key" });
  const buyBtn = el("button", { id: "licence-buy", type: "button", className: "btn-outline small", textContent: "Buy", hidden: true });
  const msg = el("span", { id: "licence-msg", className: "m-sub" });
  const keyRow = el("div", { id: "licence-key-row", className: "row licence-row", hidden: true }, [keyInput, useBtn, buyBtn]);
  const line = el("div", { id: "licence-line", className: "licence-line", hidden: true }, [
    el("p", { className: "m-sub" }, [el("strong", { textContent: "Licence: " }), text, " ", msg]),
    keyRow,
  ]);
  settings?.append(line);

  // ---- "Your free trial has ended" screen ----
  const endKey = el("input", {
    id: "licence-ended-key", className: "text-input mono", type: "text", autocomplete: "off",
    spellcheck: false, placeholder: "ABCDE-FGHIJ-KLMNO-…",
  });
  const endMsg = el("span", { id: "licence-ended-msg", className: "m-warn" });
  const endUse = el("button", { id: "licence-ended-use", type: "button", className: "btn-primary", textContent: "Use key" });
  const endBuy = el("button", { id: "licence-ended-buy", type: "button", className: "btn-outline", textContent: "Buy", hidden: true });
  for (const m of [msg, endMsg]) m.setAttribute("role", "status"); // "That key didn't work" is read out
  const endClose = el("button", { type: "button", className: "close", textContent: "×" });
  endClose.setAttribute("aria-label", "Close");
  const ended = el("div", { id: "licence-ended", className: "overlay", hidden: true }, [
    el("div", { className: "panel" }, [
      el("div", { className: "panel-head" }, [el("h2", { id: "licence-ended-title", textContent: "Your free trial has ended" }), endClose]),
      el("p", { className: "panel-sub", textContent: "Thanks for trying New Horizon. Your chats are still here. To keep chatting, enter your licence key." }),
      el("label", { className: "field-label", htmlFor: "licence-ended-key", textContent: "Licence key" }),
      endKey,
      el("div", { className: "row" }, [endMsg, el("span", { className: "grow" }), endBuy, endUse]),
    ]),
  ]);
  const dialog = ended.firstChild;
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "licence-ended-title");
  document.body.append(ended);
  endClose.onclick = () => { ended.hidden = true; };

  function describe(st) {
    if (!st.enforce) return "Free version";
    if (st.state === "licensed") return "Licensed to " + (st.name || st.email || "you");
    if (st.state === "trial") return `Free trial, ${st.days_left} ${st.days_left === 1 ? "day" : "days"} left`;
    return "Free trial ended";
  }

  /** Shows a licence status from the app (also used by the UI test). */
  function apply(st) {
    status = st;
    line.hidden = false;
    text.textContent = describe(st);
    keyRow.hidden = !st.enforce || st.state === "licensed";
    buyBtn.hidden = endBuy.hidden = !st.buy_url;
    if (st.state !== "ended") ended.hidden = true;
  }

  async function refresh() {
    if (!call) return;
    try { apply(await call("licence_status")); } catch { /* older app without licences */ }
  }

  async function useKey(input, out) {
    const key = input.value.trim();
    if (!key) { out.textContent = "Paste your licence key first."; return; }
    out.textContent = "Checking…";
    try {
      apply(await call("licence_enter", { key }));
      input.value = "";
      out.textContent = "Thank you! Your key works.";
      msg.textContent = "";
    } catch (e) {
      out.textContent = String(e);
    }
  }
  useBtn.onclick = () => useKey(keyInput, msg);
  endUse.onclick = () => useKey(endKey, endMsg);
  keyInput.onkeydown = (e) => { if (e.key === "Enter") useKey(keyInput, msg); };
  endKey.onkeydown = (e) => { if (e.key === "Enter") useKey(endKey, endMsg); };
  buyBtn.onclick = endBuy.onclick = () => call?.("licence_buy").catch(() => {});

  /** True (and shows the trial-ended screen) when new chats are blocked. Hooks in main.js call it. */
  function blocked() {
    if (!status || !status.enforce || status.state !== "ended") return false;
    endMsg.textContent = "";
    ended.hidden = false;
    endKey.focus();
    return true;
  }

  window.nhLicence = { apply, blocked, refresh };
  refresh().then(() => { if (status?.state === "ended") blocked(); });
  // The trial can run out while the app stays open.
  if (call) setInterval(refresh, 30 * 60 * 1000);
})();
