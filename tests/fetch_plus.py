"""Download New Horizon Plus (Falcon3 10B 1.58-bit, x86 layout) to a file, 8 connections at
once with resume, and check its SHA-256. Usage: python tests/fetch_plus.py <dest.gguf>"""
import hashlib
import sys
import threading
import time
import urllib.request
from pathlib import Path

URL = "https://huggingface.co/tiiuae/Falcon3-10B-Instruct-1.58bit-GGUF/resolve/main/ggml-model-i2_s.gguf"
SIZE = 3_991_393_696
SHA256 = "e37945ee82693a6541b5fa5484f0e24787c04a9ce95e6e377f68a6b15f139c1f"
dest = Path(sys.argv[1])


def sha(p):
    h = hashlib.sha256()
    with p.open("rb") as f:
        for c in iter(lambda: f.read(1 << 22), b""):
            h.update(c)
    return h.hexdigest()


if dest.exists() and dest.stat().st_size == SIZE and sha(dest) == SHA256:
    print(f"Using the saved file {dest}")
    sys.exit(0)
dest.parent.mkdir(parents=True, exist_ok=True)
N = 8
step = -(-SIZE // N)
errors = []


def piece(i):
    start, end = i * step, min((i + 1) * step, SIZE) - 1
    part = dest.with_name(f"{dest.name}.p{i}")
    for attempt in range(12):
        have = part.stat().st_size if part.exists() else 0
        if have >= end - start + 1:
            return
        req = urllib.request.Request(URL, headers={"Range": f"bytes={start + have}-{end}"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r, part.open("ab") as f:
                while c := r.read(1 << 20):
                    f.write(c)
        except Exception as e:  # noqa: BLE001
            print(f"  piece {i}: {e}; retrying", flush=True)
            time.sleep(min(5 * (attempt + 1), 30))
    if not part.exists() or part.stat().st_size < end - start + 1:
        errors.append(f"piece {i} incomplete")


t0 = time.time()
threads = [threading.Thread(target=piece, args=(i,)) for i in range(N)]
[t.start() for t in threads]
[t.join() for t in threads]
if errors:
    sys.exit(", ".join(errors))
with dest.open("wb") as out:
    for i in range(N):
        p = dest.with_name(f"{dest.name}.p{i}")
        out.write(p.read_bytes())
        p.unlink()
print(f"Downloaded in {time.time() - t0:.0f} s")
if sha(dest) != SHA256:
    dest.unlink()
    sys.exit("SHA-256 mismatch")
print("SHA-256 OK")
