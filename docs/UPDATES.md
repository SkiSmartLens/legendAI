# Automatic updates

From version 0.4.1, New Horizon checks for a new version when it starts (and every 6 hours),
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

## Mac

Mac builds made no update file until the `app` bundle target was added (after 0.5.1): with only
`dmg`, Tauri skipped the updater bundle ("no updater-enabled targets were built"). Every Mac app
from 0.4.1 on already has the updater, so they update themselves as soon as `latest.json` lists
`darwin-aarch64`. For a version whose Mac installer was built without it, write the version into
`.github/mac-update-file` and push: `mac-update-file.yml` makes the update file from the
released .dmg (`scripts/mac_update_file.sh`), signs it and rewrites `latest.json`.
`mac-update-test.yml` checks on GitHub's Mac that an installed old copy updates itself (both
"New Horizon.app" and the old "Legend AI.app" name keep their name and get the new version).

Notes: macOS installs must be in Applications to update. Each update is about 1 GB because
the built-in model ships inside the app.
