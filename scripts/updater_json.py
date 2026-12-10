"""Writes latest.json (the list automatic updates read) for this version's release, from
the signed update files the builds uploaded, and puts it on the permanent "downloads"
release. Built from the release itself so the three builds can't overwrite each other.
Needs the gh CLI with GH_TOKEN. Does nothing if this version has no signed update files."""
import datetime, json, os, subprocess, sys, pathlib

repo = os.environ.get("GITHUB_REPOSITORY", "SkiSmartLens/legendAI")
version = sys.argv[1] if len(sys.argv) > 1 else json.load(open("package.json"))["version"]
tag = f"v{version}"
release = json.loads(subprocess.check_output(["gh", "api", f"repos/{repo}/releases/tags/{tag}"]))
assets = release["assets"]
by_name = {a["name"]: a for a in assets}

def platform(name: str):
    if name.endswith(".exe"):
        return "windows-x86_64"
    if name.endswith(".app.tar.gz"):
        return "darwin-aarch64"
    if name.endswith(".AppImage"):
        return "linux-x86_64"
    return None

platforms = {}
for a in assets:
    if not a["name"].endswith(".sig"):
        continue
    target = a["name"][: -len(".sig")]
    key = platform(target)
    if not key or target not in by_name:
        continue
    sig = subprocess.check_output(
        ["gh", "api", "-H", "Accept: application/octet-stream", f"repos/{repo}/releases/assets/{a['id']}"]
    ).decode().strip()
    platforms[key] = {"signature": sig, "url": by_name[target]["browser_download_url"]}

if not platforms:
    print(f"No signed update files in {tag}: latest.json left as it was.")
    sys.exit(0)

manifest = {
    "version": version,
    "notes": f"New Horizon {version}",
    "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "platforms": platforms,
}
out = pathlib.Path("latest.json")
out.write_text(json.dumps(manifest, indent=2))
print(out.read_text())
if "--dry-run" not in sys.argv:
    subprocess.check_call(["gh", "release", "upload", tag, str(out), "--clobber", "-R", repo])
    subprocess.check_call(["gh", "release", "upload", "downloads", str(out), "--clobber", "-R", repo])
print("Published latest.json for", ", ".join(sorted(platforms)))
