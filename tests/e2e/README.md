# End-to-end test of the real app (Linux)

Drives the release build through WebDriver like a person: chat, download New Horizon Plus,
switch models, start three MCP plugins, Workspace mode with the real folder dialog, API keys
and Share online.

```bash
apt-get install -y webkit2gtk-driver xvfb xdotool imagemagick
cargo install tauri-driver --locked
npm i webdriverio@9
npx tauri build --no-bundle            # from the repo root
Xvfb :99 -screen 0 1280x800x24 & export DISPLAY=:99
tauri-driver &
node tests/e2e/app.test.mjs            # STEPS=chat,switch,... to run some steps only
```

It expects a folder /tmp/e2e-ws with a notes.txt containing "eggs". On a machine with less
than 16 GB, link a small Gemma 4 GGUF (e.g. E2B) in place of the Pro file to test Workspace mode.
