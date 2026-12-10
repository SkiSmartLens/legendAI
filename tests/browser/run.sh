#!/bin/sh
# Runs the browser test (Linux with WebKitGTK: apt install webkit2gtk-driver xvfb libwebkit2gtk-4.1-dev).
# Usage: tests/browser/run.sh   (from the repo root)
set -e
REPO=$(pwd)
OUT=$(mktemp -d)
ROOT=$(mktemp -d)
cp -r browser/extension/. "$ROOT"/
cp tests/browser/harness.html tests/browser/article.html "$ROOT"/
python3 tests/browser/fake_engine.py 18900 "$OUT" & E=$!
python3 -m http.server 18950 --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 & H=$!
Xvfb :99 >/dev/null 2>&1 & X=$!
(cd src-tauri && env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy NH_SERVE_PORT=18792 NH_ENGINE_PORT=18900 \
  cargo test --lib serve_for_browser_test -- --ignored >/dev/null 2>&1) & S=$!
DISPLAY=:99 WebKitWebDriver --port=4444 >/dev/null 2>&1 & W=$!
for i in $(seq 1 120); do curl -s -o /dev/null http://127.0.0.1:18792/ && break; sleep 2; done
sleep 1
status=0
python3 tests/browser/webdriver_test.py "$OUT" || status=$?
echo "Screenshots: $OUT"
kill $E $H $X $W 2>/dev/null; pkill -f serve_for_browser_test 2>/dev/null || true
exit $status
