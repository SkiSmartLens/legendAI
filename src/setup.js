// New Horizon: setup and downloads made smoother (branch f-aud-setup).
// - "Download all" and the start screen only offer models that fit this computer's memory; the
//   start screen offers the one model recommended for this computer first (it used to offer every
//   model, about 31 GB).
// - A download that stops with an error keeps a line in the sidebar ("Download stopped: ...", opens
//   Models), and one that stopped for lack of internet resumes by itself when the computer is back online.
// - Discard for a paused download, a clearer Remove question, a "loading into memory" status for
//   big models, and an Updates line in Settings (version, last check, Check now). An update that
//   can't install itself offers the installer download instead.
// Loaded after main.js and uses its globals (models, engine, mode, invoke, listen, WEB, ramGb,
// freeBytes, fmtGB, isDownloading, queueDownloads, loadModels, refreshModelViews, renderGetMore,
// modelName, manualUpdate, checkUpdate, isMac). main.js calls window.NHSetup.
(() => {
  let stop = null;           // { id, message }: the last download that stopped with an error
  const offline = new Set(); // every download that stopped for lack of internet: all resume when it's back
  const getMoreHTML = $("get-more")?.innerHTML || "";

  /** Fits this computer's memory (unknown memory: everything counts as fitting). */
  const fits = (m) => !ramGb || !m.min_ram_gb || m.min_ram_gb <= ramGb;

  const nameOf = (id) => models.find((m) => m.id === id)?.name || "the model";

  /** A download paused, removed or running again: it no longer resumes by itself when the internet is back. */
  function forget(id) {
    offline.delete(id);
    for (const m of models) if (m.id === id || (m.shares || []).includes(id)) offline.delete(m.id);
  }

  /** Remembered by main.js runQueue when a download fails (not when it is paused). */
  function stopped(id, message) {
    stop = { id, message: String(message).replace(/^Error:\s*/, "") };
    if (/internet connection|download server/i.test(stop.message)) offline.add(id);
    renderDownloadBox();
  }

  /** The sidebar line while nothing downloads: shows the last download that stopped. Returns true if shown. */
  function stoppedBox(box) {
    if (!stop) return false;
    const m = models.find((x) => x.id === stop.id);
    if (!m || m.installed) { stop = null; return false; }
    $("dl-text").textContent = `${m.name}: download stopped. ${stop.message} Click to open Models.`;
    $("dl-bar").style.width = "0%";
    box.querySelector(".bar").hidden = true;
    box.title = "Open Models";
    return true;
  }

  // While a download runs, the bar is back (main.js fills it).
  if (listen) {
    listen("download-progress", (e) => {
      const d = e.payload || {};
      if (d.stage === "downloading" || d.stage === "checking" || d.stage === "done") {
        if (stop && (d.id === stop.id || (models.find((m) => m.id === stop.id)?.shares || []).includes(d.id))) stop = null;
        forget(d.id); // running again: not one to resume by itself any more
        const bar = $("dl-box")?.querySelector(".bar");
        if (bar) bar.hidden = false;
      }
    });
  }

  // Back online: a download that stopped for lack of internet carries on, and updates are checked again.
  window.addEventListener("online", () => {
    if (!invoke || WEB) return;
    if (offline.size) {
      const ids = [...offline].filter((id) => !models.find((m) => m.id === id)?.installed);
      offline.clear();
      if (stop && ids.includes(stop.id)) stop = null; // another download's own error stays shown
      const bar = $("dl-box")?.querySelector(".bar");
      if (bar) bar.hidden = false;
      if (ids.length) queueDownloads(ids);
    }
    invoke("update_check_now").catch(() => {});
  });

  /** "Discard" on a paused download: deletes its downloaded parts. */
  async function discard(m) {
    const got = m.partial ? ` (${fmtGB(m.partial)} downloaded so far)` : "";
    if (!confirm(`Throw away the unfinished download of ${m.name}${got}? This frees the space. You can download it again later.`)) return;
    try { await invoke("delete_model", { id: m.id }); } catch (err) { alert(String(err)); await loadModels(); refreshModelViews(); return; }
    if (stop?.id === m.id) stop = null;
    offline.delete(m.id);
    await loadModels();
    refreshModelViews();
  }

  /** The Remove question: what it frees, and which other model goes with it (Coder is Ultra's file). */
  function removeText(id) {
    const m = models.find((x) => x.id === id);
    if (!m) return "";
    const others = (m.shares || []).map((o) => models.find((x) => x.id === o)).filter((o) => o?.installed);
    const also = others.length ? ` ${others.map((o) => o.name).join(" and ")} ${others.length > 1 ? "use" : "uses"} the same file, so ${others.length > 1 ? "they go" : "it goes"} too.` : "";
    return `Remove ${m.name} from this computer? This frees ${fmtGB(m.size)}.${also} You can download it again later.`;
  }

  /** Models panel note when every model that fits is downloaded but bigger ones aren't. */
  function allText() {
    const big = models.filter((m) => m.downloadable && !m.installed && !fits(m));
    return big.length ? `Every model that fits this computer is downloaded. ${big.map((m) => m.name).join(", ")} ${big.length > 1 ? "need" : "needs"} more memory than this computer has.` : "";
  }

  /** Start screen: offer the model recommended for this computer (one download) before "all models". */
  function getMore() {
    const box = $("get-more");
    if (!box || !invoke || WEB) return false;
    const rec = window.nhRecommended && models.find((m) => m.id === window.nhRecommended);
    if (!rec || rec.installed || isDownloading(rec.id) || mode !== "chat") {
      if (box.dataset.rec) { box.innerHTML = getMoreHTML; delete box.dataset.rec; $("get-more-btn").onclick = () => queueDownloads(missing().map((m) => m.id)); }
      return false;
    }
    box.hidden = false;
    if (box.dataset.rec === rec.id) return true;
    box.dataset.rec = rec.id;
    box.innerHTML = "";
    const p = document.createElement("p");
    const strong = document.createElement("strong");
    strong.textContent = "Want smarter answers?";
    p.append(strong, ` ${rec.name} is the best fit for this computer. It's a ${fmtGB(rec.size - (rec.partial || 0))} download; switch to it from the menu under the message box when it's done.`);
    const b = document.createElement("button");
    b.type = "button";
    b.id = "get-more-btn";
    b.className = "btn-primary small";
    b.textContent = rec.partial ? `Resume ${rec.name}` : `Download ${rec.name}`;
    b.onclick = () => queueDownloads([rec.id]);
    box.append(p, b);
    return true;
  }

  /** The status while a model loads for longer than a few seconds. */
  function loadingText() {
    return `Loading ${modelName()} into memory. Big models can take a minute.`;
  }

  // ---------- updates ----------
  /** Restart now failed: say why in plain words and offer the installer download instead. */
  function installFailed(err) {
    manualUpdate = true;
    $("update-title").textContent = "Update needs a hand";
    $("update-text").textContent = String(err).replace(/^Error:\s*/, "");
    const btn = $("update-btn");
    btn.textContent = "Download";
    btn.disabled = false;
    btn.hidden = false;
    $("update-box").hidden = false;
    return true;
  }

  const UPDATE_TEXT = {
    idle: "Checks for updates a few seconds after New Horizon starts.",
    checking: "Checking for updates…",
    current: "You have the newest version.",
    ready: "An update is ready. It installs when you " + (isMac ? "quit New Horizon." : "close the app."),
  };
  let lastUpdate = { state: "idle" };
  let fellBack = false;

  function renderUpdates() {
    const box = $("updates-box");
    if (!box) return;
    const u = lastUpdate;
    let text = UPDATE_TEXT[u.state] || "";
    if (u.state === "downloading") text = `Downloading New Horizon ${u.version || ""}${u.total ? ` · ${Math.round((u.received / u.total) * 100)}%` : ""}…`;
    if (u.state === "error") text = u.message || "Couldn't check for updates. New Horizon will try again later.";
    if (u.checked_at && u.state !== "checking") {
      const t = new Date(u.checked_at * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      text += ` Last checked at ${t}.`;
    }
    $("updates-line").textContent = text;
    $("updates-check").disabled = u.state === "checking" || u.state === "downloading";
  }

  function buildUpdates() {
    const panel = $("settings-panel")?.querySelector(".panel");
    if (!panel || !invoke || WEB || $("updates-box")) return;
    const box = document.createElement("div");
    box.id = "updates-box";
    box.className = "set-section";
    const h = document.createElement("h3");
    h.className = "set-head";
    h.textContent = "Updates";
    const ver = document.createElement("p");
    ver.className = "m-sub";
    ver.id = "updates-version";
    ver.textContent = $("app-version")?.textContent || "New Horizon";
    const row = document.createElement("div");
    row.className = "row";
    const line = document.createElement("span");
    line.id = "updates-line";
    line.className = "m-sub";
    line.setAttribute("role", "status");
    const grow = document.createElement("span");
    grow.className = "grow";
    const b = document.createElement("button");
    b.type = "button";
    b.id = "updates-check";
    b.className = "btn-outline small";
    b.textContent = "Check now";
    b.onclick = () => {
      lastUpdate = { state: "checking" };
      renderUpdates();
      invoke("update_check_now").catch(() => {});
    };
    row.append(line, grow, b);
    box.append(h, ver, row);
    panel.appendChild(box);
    renderUpdates();
  }

  if (invoke && !WEB) {
    buildUpdates();
    (window.nhUpdateStatus || invoke("update_status")).then((u) => { if (u) { lastUpdate = u; renderUpdates(); } }).catch(() => {}); // main.js asked already
    $("open-settings")?.addEventListener("click", () => {
      const v = $("updates-version");
      if (v) v.textContent = $("app-version")?.textContent || "New Horizon";
      renderUpdates();
    });
  }
  if (listen) {
    listen("update-status", (e) => {
      lastUpdate = e.payload || lastUpdate;
      renderUpdates();
      // The automatic update couldn't be used: the older notice (with a download link) still can.
      if (lastUpdate.state === "error" && !fellBack) { fellBack = true; checkUpdate(); }
    });
  }

  window.NHSetup = { fits, stopped, forget, stoppedBox, discard, removeText, allText, getMore, loadingText, installFailed, nameOf };
  if (models.length) refreshModelViews(); // main.js may have loaded the models before this file ran
})();
