#!/usr/bin/env bash
# Makes the Mac automatic-update file from a released .dmg, without rebuilding the app:
# copies the .app out of the dmg, packs it as <out>/New.Horizon_aarch64.app.tar.gz (the same
# layout Tauri's own build makes) and signs it with the update key in TAURI_SIGNING_PRIVATE_KEY
# (TAURI_SIGNING_PRIVATE_KEY_PASSWORD may be empty). Run on a Mac from the repository folder,
# after `npm ci`. Usage: scripts/mac_update_file.sh <installer.dmg> <out dir> [expected version]
set -euo pipefail
DMG=$1; OUT=$2; WANT=${3:-}
: "${TAURI_SIGNING_PRIVATE_KEY:?the update key is not set}"
WORK=$(mktemp -d)
MNT="$WORK/mnt"
mkdir -p "$MNT" "$WORK/stage" "$OUT"
OUT=$(cd "$OUT" && pwd)
hdiutil attach -nobrowse -readonly -mountpoint "$MNT" "$DMG" >/dev/null
trap 'hdiutil detach "$MNT" -force >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
APP=$(ls -d "$MNT"/*.app | head -1)
VERSION=$(defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString)
echo "App in the dmg: $(basename "$APP") $VERSION"
if [ -n "$WANT" ] && [ "$VERSION" != "$WANT" ]; then
  echo "The dmg holds $VERSION, not $WANT"; exit 1
fi
codesign -v "$APP"
ditto "$APP" "$WORK/stage/New Horizon.app"
F="$OUT/New.Horizon_aarch64.app.tar.gz"
rm -f "$F" "$F.sig"
( cd "$WORK/stage" && COPYFILE_DISABLE=1 tar --no-mac-metadata -czf "$F.tmp" "New Horizon.app" )
mv "$F.tmp" "$F"
npx tauri signer sign -p "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" "$F" >/dev/null
test -s "$F.sig"
echo "Made $(basename "$F") ($(du -h "$F" | cut -f1)) and its signature"
