#!/bin/bash
# Sets up this Apple Silicon Mac as a GitHub Actions runner for SkiSmartLens/legendAI
# (label legendai-mac), following docs/MAC-RUNNER.md. Run it in Terminal:
#   bash <(curl -fsSL https://raw.githubusercontent.com/SkiSmartLens/legendAI/main/scripts/setup-mac-runner.sh)
# The one-time registration code is fetched with gh and handed straight to config.sh; it is never shown.
set -euo pipefail

REPO="SkiSmartLens/legendAI"
LABEL="legendai-mac"
DIR="$HOME/actions-runner"
step() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }

[ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ] || { echo "This needs an Apple Silicon Mac."; exit 1; }

step "1/6 Apple developer tools"
if xcode-select -p >/dev/null 2>&1; then
  echo "Already installed."
else
  xcode-select --install || true
  echo "Click Install in the window that opened. Waiting for it to finish…"
  until xcode-select -p >/dev/null 2>&1; do sleep 10; done
  echo "Installed."
fi

step "2/6 GitHub command-line tool (gh)"
if ! command -v gh >/dev/null 2>&1; then
  for b in /opt/homebrew/bin/brew "$HOME/.homebrew/bin/brew" /usr/local/bin/brew; do
    [ -x "$b" ] && eval "$("$b" shellenv)" && break
  done
  if command -v brew >/dev/null 2>&1; then
    brew install gh
  else
    V=$(curl -fsSL https://api.github.com/repos/cli/cli/releases/latest | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p' | head -1)
    T=$(mktemp -d)
    curl -fsSL -o "$T/gh.zip" "https://github.com/cli/cli/releases/download/v$V/gh_${V}_macOS_arm64.zip"
    unzip -q "$T/gh.zip" -d "$T"
    mkdir -p "$HOME/.local/bin" && cp "$T"/gh_*/bin/gh "$HOME/.local/bin/gh"
    export PATH="$HOME/.local/bin:$PATH"
  fi
fi
if ! gh auth status -h github.com >/dev/null 2>&1; then
  echo "Sign in to GitHub: copy the code shown below, press Return, and finish in the browser."
  gh auth login -h github.com -p https -w
fi
gh api "repos/$REPO" --jq '.permissions.admin' | grep -qx true || {
  echo "The signed-in GitHub account isn't an admin of $REPO. Sign in as the owner (gh auth logout, then run this again)."
  exit 1
}

step "3/6 Download the runner (macOS ARM64)"
mkdir -p "$DIR" && cd "$DIR"
if [ -x ./config.sh ]; then
  echo "Runner files already in $DIR."
else
  REL=$(gh api repos/actions/runner/releases/latest)
  V=$(printf '%s' "$REL" | python3 -c 'import json,sys;print(json.load(sys.stdin)["tag_name"].lstrip("v"))')
  F="actions-runner-osx-arm64-$V.tar.gz"
  # The release notes list each file's SHA-256; check the download against it.
  SHA=$(printf '%s' "$REL" | F="$F" python3 -c '
import json, os, re, sys
b = json.load(sys.stdin).get("body") or ""
m = re.search(r"<!-- BEGIN SHA osx-arm64 -->([0-9a-f]{64})", b) or re.search(re.escape(os.environ["F"]) + r"\W+([0-9a-f]{64})", b)
print(m.group(1) if m else "")')
  curl -fL -o "$F" "https://github.com/actions/runner/releases/download/v$V/$F"
  if [ -n "$SHA" ]; then echo "$SHA  $F" | shasum -a 256 -c; fi
  tar xzf "$F" && rm -f "$F"
  echo "Runner $V downloaded."
fi

step "4/6 Register this Mac (label $LABEL)"
if [ -f .runner ]; then
  echo "Already registered."
else
  ./config.sh --url "https://github.com/$REPO" \
    --token "$(gh api -X POST "repos/$REPO/actions/runners/registration-token" --jq .token)" \
    --labels "$LABEL" --unattended
fi

step "5/6 Start it now and at every login"
./svc.sh install || true
./svc.sh start
sleep 8
./svc.sh status | tail -3 || true

step "6/6 Check on GitHub"
NAME=$(python3 -c 'import json;print(json.load(open(".runner"))["agentName"])' 2>/dev/null || hostname -s)
for _ in 1 2 3 4 5 6; do
  LINE=$(gh api "repos/$REPO/actions/runners" --jq ".runners[] | select(.name==\"$NAME\") | \"\(.name): \(.status), busy=\(.busy), labels=\([.labels[].name]|join(\",\"))\"")
  echo "$LINE"
  case "$LINE" in *"online, busy=false"*) echo; echo "Done: this Mac is online and idle."; exit 0;; esac
  sleep 5
done
echo "The runner isn't showing online yet. Check System Settings and run: cd ~/actions-runner && ./svc.sh status"
exit 1
