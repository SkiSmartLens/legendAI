// New Horizon: "Faster answers" and download speed (0.5.5).
// Faster answers: some llama.cpp models have a small helper (a draft model, or the model's own
// multi-token-prediction head) that guesses the next few words while the big model checks them, so
// answers come sooner and are word for word what the model would write alone (speed.rs). It is an
// optional extra download, shown as one line on the model's card in the Models panel, off until it is
// downloaded, then a switch. Engine restarts wait until no answer is being written.
// Download speed: the small download line (#dl-box) shows how fast and how long is left.
// Loaded after main.js and uses its globals (models, engine, busy, invoke, listen, downloads, fmtGB,
// sameFile, loadModels, refreshModelViews, waitForEngine).
(() => {
  const rates = {}; // download id -> { t, received, rate } (bytes per second)
  let restartWanted = false;
  let failed = {};  // model id -> message from the last try

  const mb = (bytes) => (bytes >= 1e9 ? fmtGB(bytes) : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
  const draftIds = (m) => sameFile(m.id).map((x) => `${x}-draft`);
  const draftJob = (m) => draftIds(m).map((id) => downloads[id]).find((d) => d && (d.stage === "downloading" || d.stage === "checking"));

  /** " · 40 MB/s · about 6 min left" for a download, once its speed is known. */
  function rateText(id) {
    const r = rates[id], d = downloads[id];
    if (!r?.rate || !d || d.stage !== "downloading") return "";
    const left = Math.max(0, (d.total - d.received) / r.rate);
    const mins = Math.round(left / 60);
    const when = left < 60 ? "less than a minute left"
      : mins < 60 ? `about ${mins} min left`
      : `about ${Math.floor(mins / 60)} h ${mins % 60} min left`;
    return ` · ${(r.rate / 1e6).toFixed(r.rate < 1e7 ? 1 : 0)} MB/s · ${when}`;
  }

  /** Restart the engine for a change to Faster answers, once no answer is being written. */
  async function restartWhenIdle() {
    if (restartWanted) return;
    restartWanted = true;
    while (busy) await new Promise((r) => setTimeout(r, 500));
    restartWanted = false;
    try { await invoke("restart_engine"); } catch { /* the status line shows what went wrong */ }
    await waitForEngine();
    await loadModels();
    refreshModelViews();
  }

  async function getDraft(m) {
    delete failed[m.id];
    downloads[`${m.id}-draft`] = { id: `${m.id}-draft`, received: m.faster.partial || 0, total: m.faster.size, stage: "downloading" };
    refreshModelViews();
    try {
      const restart = await invoke("faster_download", { model: m.id });
      if (restart) restartWhenIdle();
    } catch (err) {
      if (!String(err).includes("paused")) failed[m.id] = String(err);
    }
    delete downloads[`${m.id}-draft`];
    await loadModels();
    refreshModelViews();
  }

  async function setOn(m, on) {
    try {
      const restart = await invoke("faster_set", { model: m.id, on });
      delete failed[m.id];
      if (restart) restartWhenIdle();
    } catch (err) {
      failed[m.id] = String(err);
      if (typeof setToast === "function") setToast(`Faster answers couldn't be turned ${on ? "on" : "off"}: ${String(err).replace(/^Error:\s*/, "")}`, 8000);
    }
    await loadModels();
    refreshModelViews();
  }

  /** The Faster answers line on a downloaded model's card (nothing for models without a helper).
   *  Laid out like a Settings row: "Faster answers" and one line about it, with its one button on the right;
   *  once downloaded it is a switch, like the switches in Settings. */
  function cardLine(info, m) {
    const f = m.faster;
    if (!f || !m.installed) return; // only the app lists models with a helper
    const job = draftJob(m);
    if (f.installed && !job) {
      const label = document.createElement("label");
      label.className = "switch-row m-faster m-faster-switch";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = !!f.on;
      input.onchange = () => setOn(m, input.checked);
      const words = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = "Faster answers";
      words.append(name, f.disabled
        ? ": couldn't start this time, so it's off until New Horizon restarts."
        : ": write sooner, with the same answers.");
      label.append(input, words);
      info.appendChild(label);
      return;
    }
    const box = document.createElement("div");
    box.className = "m-faster set-row";
    const text = document.createElement("span");
    text.className = "set-row-text";
    const name = document.createElement("strong");
    name.textContent = "Faster answers";
    const say = document.createElement("span");
    text.append(name, say);
    box.appendChild(text);
    const button = (label, cls, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = cls + " small"; b.textContent = label; b.onclick = fn;
      box.appendChild(b);
    };
    if (job) {
      const pct = Math.min(100, Math.round((job.received / (job.total || 1)) * 100));
      say.textContent = job.stage === "checking" ? "Checking the download…" : `Downloading · ${pct}%${rateText(job.id)}`;
      if (job.stage === "downloading" && job.id) button("Cancel", "btn-outline", () => invoke("cancel_download", { id: job.id }));
    } else {
      say.textContent = `A small helper that lets ${m.name} write sooner, with the same answers. ` +
        `One-time ${mb(f.size - (f.partial || 0))} download.`;
      button(f.partial ? "Resume" : "Get it", "btn-outline", () => getDraft(m));
      if (failed[m.id]) {
        const w = document.createElement("span");
        w.className = "m-warn";
        w.textContent = failed[m.id];
        text.appendChild(w);
      }
    }
    info.appendChild(box);
  }

  if (listen) {
    listen("download-progress", (e) => {
      const d = e.payload || {};
      if (!d.id || typeof d.received !== "number") return;
      const now = Date.now();
      const r = rates[d.id];
      if (!r || d.stage !== "downloading" || d.received < r.received) {
        rates[d.id] = { t: now, received: d.received, rate: r?.rate || 0 };
        return;
      }
      const dt = now - r.t;
      if (dt < 1000) return;
      const inst = ((d.received - r.received) / dt) * 1000;
      rates[d.id] = { t: now, received: d.received, rate: r.rate ? r.rate * 0.7 + inst * 0.3 : inst };
    });
  }

  window.NHFaster = { cardLine, rateText };
})();
