// Settings → Speed and memory (0.6, src-tauri/src/idle.rs): how much memory the AI uses right now,
// Free memory now, and how long it stays loaded with no question. The app only.
(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  const $ = (id) => document.getElementById(id);
  const text = $("memuse-text"), free = $("memuse-free"), after = $("memuse-after");
  if (!invoke || !text || !free || !after) return;

  const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

  /** Show what the AI uses now: its engine's memory, or that it isn't loaded. */
  async function show() {
    let info = null, mem = null;
    try { [info, mem] = await Promise.all([invoke("engine_info"), invoke("engine_memory")]); } catch { return; }
    const loaded = !!info?.port && !!mem?.bytes;
    if (loaded) text.textContent = `The AI is loaded and using ${gb(mem.bytes)}.`;
    else if (info?.port) text.textContent = "The AI is loading.";
    else text.textContent = "The AI isn't loaded, so it uses no memory. It loads when you start typing.";
    free.disabled = !info?.port || (typeof busy !== "undefined" && busy);
  }

  free.addEventListener("click", async () => {
    // Freeing the memory stops the engine: an answer being written would be cut off.
    if (typeof busy !== "undefined" && busy) { text.textContent = "Wait until the answer is finished, then free the memory."; return; }
    free.disabled = true;
    try { await invoke("engine_sleep"); } catch { /* shown below */ }
    await show();
  });

  after.addEventListener("change", async () => {
    try {
      const s = await invoke("memory_settings_save", { minutes: Number(after.value) });
      after.value = String(s.minutes);
    } catch { /* stays as chosen; the next start reads the saved value */ }
  });

  invoke("memory_settings").then((s) => { after.value = String(s.minutes); }).catch(() => {});
  window.__TAURI__?.event?.listen?.("engine-state", () => { if (!$("settings-panel")?.hidden) show(); });
  // Refresh whenever Settings opens, and every few seconds while it's open.
  const panel = $("settings-panel");
  if (panel) {
    new MutationObserver(() => { if (!panel.hidden) show(); }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    setInterval(() => { if (!panel.hidden && !document.hidden) show(); }, 5000);
  }
  window.nhMemUse = { show }; // for tests
})();
