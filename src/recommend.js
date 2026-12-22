// "Recommended for this computer": the strongest model that runs comfortably here, worked out by
// the app from this computer's memory and free disk space (models.rs `recommended`, sent with
// list_models as window.nhRecommended). On first start a small card on the start screen offers it,
// with "Use this model" (downloads it if needed, then switches) and "See all models". Nothing
// downloads until the person presses the button. The model menu and the Models panel show a badge.
// Loaded after main.js and uses its globals (models, engine, mode, invoke, listen, busy, ramGb,
// freeBytes, fmtGB, baseLine, queueDownloads, useModel, openModels, renderGetMore).
(() => {
  const SEEN_KEY = "legend-ai-recommend-seen";
  let card = null;
  let useWhenReady = null; // model to switch to once its download finishes

  const seen = () => { try { return localStorage.getItem(SEEN_KEY) === "1"; } catch { return true; } };
  const markSeen = () => { try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* private mode */ } };
  const pick = () => (window.nhRecommended ? models.find((m) => m.id === window.nhRecommended) : null);

  function hide() {
    if (card) card.hidden = true;
    renderGetMore();
  }

  /** Shows or hides the first-run card. Returns true while it is showing. */
  function render() {
    const m = pick();
    // The model on this computer (a cloud model may be answering), or the one the first start is downloading.
    const inUse = (engine.local || engine).model || window.NHFirstRun?.starter || "legend";
    const show = !!invoke && !WEB && !seen() && mode === "chat" && !!m && m.id !== inUse && !useWhenReady && !window.NHFirstRun?.active;
    if (!show) {
      if (card) card.hidden = true;
      // Already using the best model for this computer: nothing to suggest, now or later.
      if (m && (engine.local || engine).model && m.id === (engine.local || engine).model) markSeen();
      return false;
    }
    if (!card) {
      card = document.createElement("div");
      card.className = "rec-card";
      card.setAttribute("role", "group");
      card.setAttribute("aria-label", "Recommended model");
      $("get-more").before(card);
    }
    card.hidden = false;
    const key = [m.id, m.installed, ramGb, Math.round(freeBytes / 1e8)].join("|");
    if (card.dataset.key === key) return true; // unchanged: keep the buttons (and focus) as they are
    card.dataset.key = key;
    card.innerHTML = "";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "close rec-x";
    close.setAttribute("aria-label", "Close");
    close.textContent = "×";
    close.onclick = () => { markSeen(); hide(); };
    const kicker = document.createElement("p");
    kicker.className = "rec-kicker";
    kicker.textContent = "Recommended for this computer";
    const name = document.createElement("p");
    name.className = "rec-name";
    name.textContent = m.name;
    const why = document.createElement("p");
    why.className = "m-sub";
    const room = freeBytes ? ` and ${fmtGB(freeBytes)} free` : "";
    why.textContent = `This computer has ${ramGb} GB of memory${room}, so this is the smartest model that runs comfortably here.` +
      (m.installed ? " It's already downloaded." : ` It's a ${fmtGB(m.size)} download.`);
    const row = document.createElement("div");
    row.className = "row";
    const use = document.createElement("button");
    use.type = "button";
    use.className = "btn-primary small";
    use.textContent = "Use this model";
    use.onclick = () => choose(m);
    const all = document.createElement("button");
    all.type = "button";
    all.className = "btn-outline small";
    all.textContent = "See all models";
    all.onclick = () => { markSeen(); hide(); openModels(); };
    row.append(use, all);
    card.append(close, kicker, name, baseLine(m, "m-base"), why, row);
    return true;
  }

  /** "Use this model": switch now if it's here, otherwise download it and switch when it's ready. */
  function choose(m) {
    markSeen();
    if (m.installed) { hide(); useModel(m.id); return; }
    useWhenReady = m.id;
    hide();
    queueDownloads([m.id]);
  }

  async function switchWhenFree(id) {
    while (busy) await new Promise((r) => setTimeout(r, 1000));
    if (engine.model !== id) await useModel(id);
  }

  if (listen) {
    listen("download-progress", (e) => {
      const d = e.payload || {};
      if (!useWhenReady || d.id !== useWhenReady) return;
      if (d.stage === "done") {
        const id = useWhenReady;
        useWhenReady = null;
        setTimeout(() => switchWhenFree(id), 500);
      } else if (d.stage === "error") {
        useWhenReady = null; // paused or failed: the Models panel shows Resume
      }
    });
  }

  /** "Recommended for this computer" next to a model's name in the menu and the Models panel. */
  function badge(el, id) {
    if (!el || !invoke || WEB || id !== window.nhRecommended) return;
    const b = document.createElement("span");
    b.className = "rec-badge";
    b.textContent = "Recommended for this computer";
    el.appendChild(b);
  }

  window.NHRecommend = { render, badge, showing: () => !!card && !card.hidden };
  if (models.length) renderGetMore(); // main.js may have loaded the models before this file ran
})();
