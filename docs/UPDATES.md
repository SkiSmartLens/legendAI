# Automatic updates

From version 0.4.0, New Horizon checks for a new version when it starts (and every 6 hours),
downloads it in the background, and installs it when the app closes. People can also press
**Restart now** in the sidebar box.

How it works:
- The app reads `latest.json` from the permanent `downloads` release.
- Every update file is signed with the New Horizon update key. The public half is in
  `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`); the app refuses anything not signed
  with the matching private key.
- `release.yml` makes the signed update files only when the repository secret
  `TAURI_SIGNING_PRIVATE_KEY` is set, then `scripts/updater_json.py` writes `latest.json`.

## One-time setup (the owner)

1. Open github.com/SkiSmartLens/legendAI → **Settings** → **Secrets and variables** → **Actions**.
2. **New repository secret**. Name: `TAURI_SIGNING_PRIVATE_KEY`. Value: everything in the file
   `legend-ai-update-key.txt` you were given. Save.
3. Keep that file somewhere safe (a password manager). Never post it or put it in the repository.
   Without it, future versions can't update existing installs automatically (people would
   need to download once by hand).

The key has no password, so no second secret is needed.

## Releasing an update

Bump the version in package.json, src-tauri/Cargo.toml and src-tauri/tauri.conf.json and push.
When the builds finish, installed apps pick the update up by themselves.

Notes: macOS installs must be in Applications to update. Each update is about 1 GB because
the built-in model ships inside the app.
