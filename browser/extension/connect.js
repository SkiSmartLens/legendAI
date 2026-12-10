// Runs only on pages at http://127.0.0.1 and http://localhost. On New Horizon's own page it
// shows a "Connect the extension" button there; pressing it hands this extension the app's
// address and key. Every other page is left alone.
(() => {
  if (!document.querySelector('meta[name="new-horizon-page"]')) return;
  document.documentElement.dataset.nhExtension = "ready";
  window.dispatchEvent(new CustomEvent("nh-extension-ready"));
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data;
    if (d?.type !== "nh-connect-extension") return;
    chrome.runtime.sendMessage({ type: "nh-connect", base: d.base, key: d.key }, (r) => {
      window.postMessage({ type: "nh-extension-connected", ok: !!r?.ok }, location.origin);
    });
  });
})();
