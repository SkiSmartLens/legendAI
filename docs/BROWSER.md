# Use New Horizon in your browser

New Horizon's AI runs inside the app on your computer. These ways let you use it from a web
browser on the same computer. Nothing goes online; New Horizon has to be open.

## 1. The side panel extension (Chrome, Edge, Brave, Arc, Opera)

In New Horizon open **Use in browser** (sidebar, or the Tools menu by the + button) and press **Set up**.
That one button turns on the local API, saves the extension to Downloads ("New Horizon browser
extension", remembered by the app) and opens a small connect page in your browser. Then:

1. Open `chrome://extensions` (Edge: `edge://extensions`).
2. Turn on **Developer mode**.
3. Press **Load unpacked** and choose that folder.

The connect page notices the extension and connects it by itself (the extension adds its
script to the already open page when it is installed). The panel in the app shows one status
line: Not set up yet, Next: add it to your browser, Connected, or the problem.

Then click the New Horizon icon (pin it from the puzzle-piece menu), or press Ctrl+Shift+Y
(Cmd+Shift+Y on a Mac):

- **Use this page**: sends the text of the page you're on with your next question.
  The first time on each site, Chrome asks you to allow it. A page too long for the model's
  context is split into parts; each part is summarized ("Reading page part 2 of 5") and the
  answer comes from those notes.
- **Act on this page**: New Horizon reads the page (text plus numbered things to click or type
  in, like the app's own Chrome tools), and can click, type, scroll and open an address. Every
  click, typing and new address shows an Allow / Don't allow card first; it never types into
  password or card fields. Pro and Ultra use tool calls; New Horizon and Plus (no tool calling)
  answer with a small JSON action block. At most 15 steps per request.
- **Summarize this page**: right-click any page, or the button in the panel.
- **Ask about selected text**: select text, right-click, "Ask New Horizon about …".

Staying connected: the API key is kept across restarts (api.json). When the app is closed the
panel says "Reconnecting…" and tries again by itself (2 s, 4 s, 8 s … up to every 30 s), first on
the saved port, then on the default port 8788. When a newer app starts, it writes its extension
files over the folder it saved before; the extension sees the newer build in `/nh/info` and reloads
itself once (chrome.runtime.reload). The extension's manifest version is set to the app's version
when the app writes the folder.

## 2. The chat page with a private link (any browser: Chrome, Safari, Edge, Firefox)

Under **More** in the same panel: **Open in browser** opens New Horizon's own page at
`http://127.0.0.1:8789/` with a private key in the link. Chats are saved in that browser.

## Safety

- Everything listens on 127.0.0.1 only: other computers can't reach it.
- Every API request needs New Horizon's API key. Websites you visit don't have it.
- The page gets the key through a one-time code that works once, for two minutes.
- The extension only gets the key from New Horizon's own page on this computer (opened by the
  app with a one-time code), and it only reads a page when you ask (Use this page / Act on this
  page / Summarize / right-click). Clicking, typing and opening addresses need your Allow first.
- Making a new key in **API keys** disconnects the page and the extension until you connect again.

## Why not run the AI inside the browser itself?

Browser AI runtimes (WebGPU) can't run New Horizon's BitNet models, and every browser would have
to download the model again (1.5–6.7 GB). Using the app's AI is faster and keeps one copy.
