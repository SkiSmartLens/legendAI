"""Puts empty stand-ins for the engine programs in src-tauri/binaries, so `cargo test` can build
without building the real engines (tauri-build checks that every externalBin file exists).
Used by .github/workflows/checks.yml. Never run it before a real build: the installer would carry
the stand-ins. Leaves files that already exist alone."""
import json, os, pathlib, platform, subprocess

root = pathlib.Path(__file__).resolve().parent.parent / "src-tauri"
triple = next(l.split(": ", 1)[1] for l in subprocess.check_output(["rustc", "-vV"], text=True).splitlines() if l.startswith("host: "))
system = platform.system()
names = set(json.loads((root / "tauri.conf.json").read_text())["bundle"]["externalBin"])
extra = {"Windows": "tauri.windows.conf.json", "Linux": "tauri.linux.conf.json", "Darwin": "tauri.macos.conf.json"}.get(system)
if extra and (root / extra).exists():
    names |= set(json.loads((root / extra).read_text()).get("bundle", {}).get("externalBin", []))
for n in sorted(names):
    p = root / f"{n}-{triple}{'.exe' if system == 'Windows' else ''}"
    p.parent.mkdir(parents=True, exist_ok=True)
    if not p.exists():
        p.write_text("#!/bin/sh\n")
        os.chmod(p, 0o755)
        print("stand-in:", p.name)
