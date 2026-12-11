"""Download a big model file for CI tests with 8 parallel ranges (Hugging Face sometimes slows
one stream to 1-2 MB/s) and check its SHA-256. Keeps the file if it is already there and right.

Usage: python tests/download_model.py <url> <dest file> <size> <sha256>
"""
import hashlib
import os
import sys
import threading
import time
import urllib.request

URL, DEST, SIZE, SHA = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4].lower()
PARTS = 8


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 24), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(i, start, end, errors):
    path = f"{DEST}.p{i}"
    want = end - start + 1
    for attempt in range(20):
        have = os.path.getsize(path) if os.path.exists(path) else 0
        if have >= want:
            return
        req = urllib.request.Request(URL, headers={"Range": f"bytes={start + have}-{end}",
                                                   "User-Agent": "new-horizon-ci"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r, open(path, "ab") as f:
                while True:
                    chunk = r.read(1 << 20)
                    if not chunk:
                        break
                    f.write(chunk)
        except Exception as e:  # noqa: BLE001
            print(f"part {i}: {e}, retrying", flush=True)
            time.sleep(min(30, 2 * (attempt + 1)))
    errors.append(i)


def main():
    if os.path.exists(DEST) and os.path.getsize(DEST) == SIZE:
        if sha256(DEST) == SHA:
            print(f"Already downloaded: {DEST}")
            return
        os.remove(DEST)
    os.makedirs(os.path.dirname(os.path.abspath(DEST)), exist_ok=True)
    step = -(-SIZE // PARTS)
    errors, threads, t0 = [], [], time.time()
    for i in range(PARTS):
        start, end = i * step, min(SIZE, (i + 1) * step) - 1
        t = threading.Thread(target=fetch, args=(i, start, end, errors))
        t.start()
        threads.append(t)
    while any(t.is_alive() for t in threads):
        got = sum(os.path.getsize(f"{DEST}.p{i}") for i in range(PARTS) if os.path.exists(f"{DEST}.p{i}"))
        print(f"{got / 1e9:.2f} of {SIZE / 1e9:.2f} GB, {got / 1e6 / max(1, time.time() - t0):.0f} MB/s", flush=True)
        time.sleep(15)
    if errors:
        sys.exit(f"parts {errors} failed")
    with open(DEST, "wb") as out:
        for i in range(PARTS):
            with open(f"{DEST}.p{i}", "rb") as f:
                while chunk := f.read(1 << 24):
                    out.write(chunk)
            os.remove(f"{DEST}.p{i}")
    got = sha256(DEST)
    if os.path.getsize(DEST) != SIZE or got != SHA:
        os.remove(DEST)
        sys.exit(f"Checksum mismatch: {got}")
    print(f"Downloaded and checked {DEST} in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
