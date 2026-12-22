// Runs only on pages at http://127.0.0.1 and http://localhost. On New Horizon's own page it
// lets the page hand this extension the app's address and key (when the user presses
// "Connect the extension", or by itself right after the app's setup opened the page).
// Every other page is left alone.
(() => {
  if (!document.querySelector('meta[name="new-horizon-page"]')) return;
  if (window.__nhConnectReady) return; // already running in this page (it can be added again on install)
  window.__nhConnectReady = true;
  document.documentElement.dataset.nhExtension = "ready";
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data;
    if (d?.type !== "nh-connect-extension") return;
    try {
      chrome.runtime.sendMessage({ type: "nh-connect", base: d.base, key: d.key, tabs: typeof d.tabs === "string" ? d.tabs : "" }, (r) => {
        window.postMessage({ type: "nh-extension-connected", ok: !!r?.ok }, location.origin);
      });
    } catch { /* this copy belongs to an older, reloaded extension */ }
  });
  window.dispatchEvent(new CustomEvent("nh-extension-ready"));
})();
