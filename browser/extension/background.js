// New Horizon extension: opens the side panel, adds right-click items, and keeps the connection
// to the New Horizon app (address + API key) that the app's own page hands over.
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}\/v1$/;

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "nh-ask", title: "Ask New Horizon about “%s”", contexts: ["selection"] });
    chrome.contextMenus.create({ id: "nh-summarize", title: "Summarize this page with New Horizon", contexts: ["page"] });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Open the panel first, while the click still counts as the user's own action.
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  const job = info.menuItemId === "nh-ask"
    ? { kind: "selection", text: info.selectionText || "", title: tab.title || "", url: tab.url || info.pageUrl || "", at: Date.now() }
    : { kind: "summarize", tabId: tab.id, at: Date.now() };
  chrome.storage.session.set({ "nh-job": job });
});

// Only New Horizon's own page (on this computer) may hand over the connection, and only
// after the user pressed "Connect the extension" there.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== "nh-connect") return;
  const from = sender.url ? new URL(sender.url) : null;
  const okSender = sender.id === chrome.runtime.id && from && from.protocol === "http:" && ["127.0.0.1", "localhost"].includes(from.hostname);
  if (!okSender || !LOOPBACK.test(msg.base || "") || typeof msg.key !== "string" || msg.key.length < 20) {
    reply({ ok: false });
    return;
  }
  chrome.storage.local.set({ "nh-connection": { base: msg.base, key: msg.key } }, () => reply({ ok: true }));
  return true;
});
