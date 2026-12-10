"""Run on the owner's Mac (self-hosted runner): find why the installed New Horizon's
BitNet engine crashes. Prints the Mac's chip and macOS version, the crashed thread of the
newest bitnet-server crash report, then starts the installed engine the way the app does,
says "hi" like the app, and prints any new crash report.

Only engine crash details are printed (no other files from the Mac)."""
import glob
import json
import os
import subprocess
import sys
import time
import urllib.request

REPORTS = os.path.expanduser("~/Library/Logs/DiagnosticReports")
SYSTEM = ("You are New Horizon, a helpful assistant running fully offline on the user's computer. "
          "Answer clearly and concisely. If you are not sure, say so.")


def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout.strip()


def reports():
    return sorted(glob.glob(os.path.join(REPORTS, "*bitnet*")), key=os.path.getmtime)


def show_report(path):
    print(f"--- crash report {os.path.basename(path)}")
    with open(path, encoding="utf-8", errors="replace") as f:
        head = f.readline()
        body = f.read()
    try:
        h = json.loads(head)
        print("app:", h.get("app_name"), h.get("app_version"), "os:", h.get("os_version"))
        d = json.loads(body)
    except Exception as e:  # noqa: BLE001
        print("could not read the report as JSON:", e)
        print(body[:3000])
        return
    print("exception:", json.dumps(d.get("exception")), "termination:", json.dumps(d.get("termination", {}).get("indicator")))
    vm = d.get("vmSummary") or d.get("vmregioninfo")
    if isinstance(vm, str):
        print("vm region info:", vm[:400])
    images = d.get("usedImages", [])
    for ti, t in enumerate(d.get("threads", [])):
        if not t.get("triggered"):
            continue
        print(f"crashed thread {ti} ({t.get('queue') or t.get('name') or ''}):")
        for fr in t.get("frames", [])[:40]:
            img = images[fr["imageIndex"]] if fr.get("imageIndex") is not None and fr["imageIndex"] < len(images) else {}
            name = os.path.basename(img.get("path", "") or img.get("name", "?"))
            print(f"  {name:22s} {fr.get('symbol', '?')} +{fr.get('symbolLocation', fr.get('imageOffset'))}")
        regs = t.get("threadState", {})
        if regs:
            print("  far:", regs.get("far"), "esr:", regs.get("esr", {}).get("description") if isinstance(regs.get("esr"), dict) else regs.get("esr"))
    print("threads in process:", len(d.get("threads", [])))


def ask(port, text):
    body = json.dumps({"messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": text}],
                       "stream": True, "temperature": 0.6, "max_tokens": 60,
                       "stop": ["User:", "<|eot_id|>"]}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/v1/chat/completions", data=body,
                                 headers={"Content-Type": "application/json", "Origin": "tauri://localhost"})
    out = ""
    with urllib.request.urlopen(req, timeout=300) as r:
        for line in r:
            line = line.decode().strip()
            if line.startswith("data:") and line != "data: [DONE]":
                out += json.loads(line[5:])["choices"][0].get("delta", {}).get("content") or ""
    return out


def run_engine(binary, model, threads, port, questions):
    before = set(reports())
    log = open(f"engine-t{threads}.log", "w")
    p = subprocess.Popen([binary, "-m", model, "--host", "127.0.0.1", "--port", str(port), "-c", "4096",
                          "-t", str(threads), "--alias", "legend-ai"], stdout=log, stderr=subprocess.STDOUT)
    for _ in range(120):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2)
            break
        except Exception:  # noqa: BLE001
            if p.poll() is not None:
                break
            time.sleep(1)
    print(f"=== -t {threads}: engine {'running' if p.poll() is None else 'EXITED ' + str(p.returncode)}", flush=True)
    for q in questions:
        if p.poll() is not None:
            break
        try:
            a = ask(port, q)
            print(f"  {q!r} -> {a.strip()[:80]!r}", flush=True)
        except Exception as e:  # noqa: BLE001
            print(f"  {q!r} -> request failed: {e}", flush=True)
        time.sleep(0.5)
    time.sleep(1)
    crashed = p.poll() is not None
    print(f"  engine {'EXITED ' + str(p.returncode) if crashed else 'still running'}", flush=True)
    if not crashed:
        p.terminate()
        p.wait(10)
    log.close()
    if crashed:
        print("  engine log tail:")
        print("    " + "\n    ".join(open(f"engine-t{threads}.log", errors="replace").read().splitlines()[-25:]))
        time.sleep(8)  # macOS writes the crash report a few seconds later
        new = [r for r in reports() if r not in before]
        if new:
            show_report(new[-1])
    return crashed


print("chip:", sh("sysctl -n machdep.cpu.brand_string"), "| cores:", sh("sysctl -n hw.ncpu"),
      "| perf cores:", sh("sysctl -n hw.perflevel0.physicalcpu"), "| memory GB:",
      int(sh("sysctl -n hw.memsize") or 0) // 2**30, "| macOS:", sh("sw_vers -productVersion"))
print("cpu features:", sh("sysctl -a | grep -E 'hw.optional.arm.FEAT_(DotProd|I8MM|BF16)' | tr '\\n' ' '"))

old = reports()
print(f"{len(old)} earlier bitnet crash reports")
if old:
    show_report(old[-1])

apps = [a for a in glob.glob("/Applications/*.app") if "horizon" in a.lower() or "legend" in a.lower()]
print("installed apps:", apps)
app = next((a for a in apps if "horizon" in a.lower()), apps[0] if apps else None)
if not app:
    sys.exit("No New Horizon app in /Applications")
binary = os.path.join(app, "Contents", "MacOS", "bitnet-server")
model = next(iter(glob.glob(os.path.join(app, "Contents", "Resources", "**", "ggml-model-i2_s.gguf"), recursive=True)), None)
print("engine:", binary, os.path.exists(binary), "| model:", model)
print(sh(f"plutil -extract CFBundleShortVersionString raw '{app}/Contents/Info.plist'"))
if not (os.path.exists(binary) and model):
    sys.exit(1)

ncpu = int(sh("sysctl -n hw.ncpu") or 8)
app_threads = max(1, min(8, ncpu - 1))
qs = ["hi", "What is the capital of France?", "Write two sentences about the ocean."]
results = {}
for t in [app_threads, 1, 4]:
    results[t] = run_engine(binary, model, t, 8097, qs)
print("SUMMARY crashed by thread count:", results)
