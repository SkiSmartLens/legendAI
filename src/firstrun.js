// New Horizon: the first start downloads the starter model (0.5.7). The model used to come inside the
// installer, which made every installer and every update about 1 GB; now the installer is small and the
// app fetches the model once (resumable, checked against its pinned SHA-256), then works offline.
// Loaded after setup.js. Uses main.js globals: engine, models, downloads, isDownloading, queueDownloads,
// useModel, setStatus, fmtGB, invoke, WEB, $. main.js waitForEngine calls window.NHFirstRun.handle.
(() => {
  if (!invoke || WEB) return;
  // New Horizon, or Mini on a processor without AVX2 (engine_info's starter, cpu.rs).
  let STARTER = "legend";
  let timer = null;
  let starting = false; // useModel({first}) is waiting or running: no second start
  let doneTicks = 0;
  let saved = null; // the start screen's own words, put back when the model is ready

  const starter = () => models.find((m) => m.id === STARTER);
  /** Any model on this computer: the starter, or one downloaded meanwhile from Models. */
  const ready = () => starter()?.installed ? starter() : models.find((m) => m.installed);

  function show(text, retry, again) {
    setStatus(retry ? "error" : "starting", text);
    const p = $("empty-text");
    if (p) p.textContent = retry ? text : "New Horizon is downloading its AI. This happens once, and after that everything runs on this computer, offline.";
    let b = $("firstrun-retry");
    if (retry && !b && p) {
      b = document.createElement("button");
      b.id = "firstrun-retry";
      b.type = "button";
      b.className = "btn-primary small";
      p.after(b);
    }
    if (b) {
      b.hidden = !retry;
      b.textContent = retry || "";
      b.onclick = () => { b.hidden = true; if (again) again(); else queueDownloads([STARTER]); tick(); };
    }
    // 0.8: no need to wait: a cloud model with your own key can answer while the download goes on.
    let c = $("firstrun-cloud");
    if (!c && p && window.NHShell) {
      c = document.createElement("button");
      c.id = "firstrun-cloud";
      c.type = "button";
      c.className = "link-btn";
      c.textContent = "Have an OpenAI, Anthropic or Gemini key? Use it while this downloads";
      c.onclick = () => NHShell.go("models", "providers");
      (b || p).after(c);
    }
  }

  function tick() {
    const m = ready();
    if (m) {
      clearInterval(timer);
      timer = null;
      $("firstrun-retry")?.remove();
      $("firstrun-cloud")?.remove();
      if (saved != null && $("empty-text")) $("empty-text").textContent = saved;
      starting = true;
      // starts the engine and waits for it (main.js); a cloud answer finishes first
      Promise.resolve(useModel(m.id, { first: true })).catch(() => {}).finally(() => { starting = false; });
      return;
    }
    const d = downloads[STARTER] || {};
    const total = d.total || starter()?.size || 1.19e9;
    if (isDownloading(STARTER) && d.stage !== "error") {
      if (d.stage === "checking") return show("Checking the download…");
      const pct = Math.min(99, Math.floor(((d.received || 0) * 100) / total));
      return show(`Downloading New Horizon's AI: ${pct}% of ${fmtGB(total)}`);
    }
    if (d.stage === "done") {
      // Finished: the model list is being read again. If that keeps failing, read it again here, then offer a retry.
      doneTicks++;
      if (doneTicks % 7 === 0 && typeof loadModels === "function") loadModels().catch(() => {});
      if (doneTicks < 40) return show("Getting ready…");
      return show("The download finished, but New Horizon couldn't read its models yet.", "Try again", () => {
        doneTicks = 0;
        if (typeof loadModels === "function") loadModels().catch(() => {});
      });
    }
    doneTicks = 0;
    // Stopped: paused from the sidebar, or an error (a lost connection resumes by itself, setup.js).
    const msg = String(d.message || "").replace(/^Error:\s*/, "");
    if (/paused/i.test(msg)) return show("The download is paused. It carries on from where it stopped.", "Continue");
    return show(`The download stopped. ${msg || "Check the internet connection."} It carries on from where it stopped.`, "Try again");
  }

  window.NHFirstRun = {
    /** A first download is being followed (recommend.js waits until it's done). */
    get active() { return timer != null; },
    get starter() { return STARTER; },
    /** Called with engine_info when the engine reports an error: true if this is a new install. */
    handle(info) {
      if (!info?.needs_model) return false;
      if (info.starter && !isDownloading(STARTER)) STARTER = info.starter;
      if (timer) return true;
      if (starting) return false; // the first start itself failed: main.js shows the engine's error
      if (saved == null) saved = $("empty-text")?.textContent ?? "";
      if (!ready() && !isDownloading(STARTER)) queueDownloads([STARTER]);
      tick();
      timer = setInterval(tick, 700);
      return true;
    },
  };
})();
