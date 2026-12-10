# Use New Horizon in your browser

New Horizon's AI runs inside the app on your computer. These two ways let you use it from a web
browser on the same computer. Nothing goes online; New Horizon has to be open.

## 1. The chat page (any browser: Chrome, Safari, Edge, Firefox)

In New Horizon: sidebar → **Use in browser** → **Open in my browser**.

Your browser opens New Horizon's chat at `http://127.0.0.1:8788/`. It remembers the connection,
so you can bookmark that address. Chats are saved in that browser.
(This turns on the API in **API keys**, because the page uses it.)

## 2. The side panel extension (Chrome, Edge, Brave, Arc, Opera)

1. In New Horizon: **Use in browser** → **Get the extension**. A folder called
   "New Horizon browser extension" appears in Downloads. Keep it there.
2. In Chrome open `chrome://extensions` (Edge: `edge://extensions`), turn on **Developer mode**,
   press **Load unpacked**, and choose that folder.
3. In New Horizon press **Open in my browser**, then on that page press **Connect the extension**.

Then click the New Horizon icon (pin it from the puzzle-piece menu), or press Ctrl+Shift+Y
(Cmd+Shift+Y on a Mac):

- **Use this page**: sends the text of the page you're on with your next question.
  The first time on each site, Chrome asks you to allow it.
- **Summarize this page**: right-click any page, or the button in the panel.
- **Ask about selected text**: select text, right-click, "Ask New Horizon about …".

To put the extension in the Chrome Web Store (so others can install it with one click), the owner
needs a Chrome Web Store developer account (one-time fee) and uploads a zip of the folder.

## Safety

- Everything listens on 127.0.0.1 only: other computers can't reach it.
- Every API request needs New Horizon's API key. Websites you visit don't have it.
- The page gets the key through a one-time code that works once, for two minutes.
- The extension only gets the key when you press "Connect the extension" on New Horizon's page,
  and it only reads a page when you ask (Use this page / Summarize / right-click).
- Making a new key in **API keys** disconnects the page and the extension until you connect again.

## Why not run the AI inside the browser itself?

Browser AI runtimes (WebGPU) can't run New Horizon's BitNet models, and every browser would have
to download the model again (1.5–6.7 GB). Using the app's AI is faster and keeps one copy.
