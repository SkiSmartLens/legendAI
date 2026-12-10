# Building the Mac version on your own Mac

GitHub's free Apple Silicon machines are often all busy, and then the Mac build waits or
gets cancelled. You can let GitHub use your own Apple Silicon Mac for the Mac build instead.
Windows and Linux builds still run on GitHub's machines.

## How the switch works

The file `.github/mac-runner` decides where Mac builds run:

- `github`: on GitHub's Macs (`macos-15`), as before.
- `mine`: on your Mac, which must be registered with the label `legendai-mac` (steps below).

Both `Build installers` (release.yml) and `Build Mac installer only` (mac.yml) read it in their
first job. Your Mac is used only for pushes to `main` and manual runs started by the repository
owner. Anything else, and any other word in the file, falls back to GitHub's Mac. Nothing else
in this repository (for example the "Test the Mac engine" check) runs on your Mac.

If your Mac is off or asleep while the file says `mine`, the Mac build waits until your Mac
comes back (GitHub gives up after 24 hours). To go back to GitHub's Macs, set the file to
`github` and push.

## One-time setup on your Mac

**Quick way:** do step 2 below on GitHub, then paste this one line into Terminal. It does steps 1,
3, 4 and 5 for you (it may ask you to click Install, and to sign in to GitHub in the browser):

```
bash <(curl -fsSL https://raw.githubusercontent.com/SkiSmartLens/legendAI/main/scripts/setup-mac-runner.sh)
```

**By hand:**

You need an Apple Silicon Mac (M1 or newer), about 15 GB of free space, and the GitHub account
that owns this repository. To open Terminal, press Command + Space, type Terminal, and press Return.
Paste a command with Command + V and press Return to run it.

1. **Install Apple's developer tools.** In Terminal, run `xcode-select --install` and click
   Install in the window that opens. If it says they are already installed, go on.
2. **Make strangers' code ask first.** This repository is public, so anyone can propose changes.
   On GitHub, open the repository, then **Settings > Actions > General**. Under "Approval for
   running fork pull request workflows from contributors", choose **Require approval for all
   external contributors**, then **Save**. Never approve a run on a pull request from someone else.
3. **Register your Mac.** On GitHub, open **Settings > Actions > Runners > New self-hosted runner**.
   Choose **macOS** and **ARM64**. GitHub shows two boxes of commands.
   - Under **Download**, paste each line into Terminal, one at a time, in order.
   - Under **Configure**, paste only the line that starts with `./config.sh`. It asks a few questions.
     Press Return to accept each suggested answer, except "additional labels": there, type
     `legendai-mac` and press Return.
   - Don't run `./run.sh`. The next step starts it for you instead.
   The commands hold a one-time code from GitHub. Paste it only into Terminal, never into a chat.
4. **Start it now and every time you log in.** In the same Terminal window, run
   `./svc.sh install` and then `./svc.sh start`. (If you closed Terminal, run `cd ~/actions-runner` first.)
5. **Check that it is online.** Back in **Settings > Actions > Runners**, your Mac should show a
   green dot and "Idle". Then set `.github/mac-runner` to `mine` (or ask Claude to).
6. **Keep it awake for builds.** The runner works while you are logged in and the Mac is awake.
   On a laptop: **System Settings > Battery > Options**, turn on "Prevent automatic sleeping on power
   adapter when the display is off", and keep it plugged in while a build runs.

## What a build does on your Mac

- It uses the Mac for about 10 minutes and works in `~/actions-runner/_work`.
- The first build installs Rust (in `~/.rustup` and `~/.cargo`, without touching your shell
  settings), plus Node, a Python venv made from the Mac's own Python 3, and cmake (all inside
  `~/actions-runner/_work/_tool`). Later builds reuse them.
- It keeps one checked copy of the 1.5 GB model in `~/actions-runner/_work/_tool/legendai-models`,
  so it is downloaded once (a dropped download resumes where it stopped). Space use grows to roughly 10 GB.
- Uploading the 1 GB installer twice (to the version's release and the website's download link)
  takes a while on a home connection; the first build on this Mac took about 35 minutes in all.
- It runs as your user account. If you'd rather keep it apart from your files, make a separate
  macOS user for it and do steps 3 to 5 while logged in as that user.

## Turning it off

- Set `.github/mac-runner` to `github` and push. Mac builds go back to GitHub's Macs.
- To remove it from your Mac: in Terminal run `cd ~/actions-runner`, then `./svc.sh stop`, then
  `./svc.sh uninstall`. On GitHub, open **Settings > Actions > Runners**, click your Mac,
  choose **Remove**, and paste the removal command it shows into Terminal. Then you can delete
  the `actions-runner` folder.
