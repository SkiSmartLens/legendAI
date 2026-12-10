#!/usr/bin/env python3
"""Download the New Horizon model (Microsoft BitNet b1.58 2B4T, MIT license) into
src-tauri/resources/models/ and check it is the exact file we tested.

Usage:  python scripts/fetch_model.py
"""
import hashlib
import os
import shutil
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO = "https://huggingface.co/microsoft/bitnet-b1.58-2B-4T-gguf/resolve/main"
MODEL = "ggml-model-i2_s.gguf"
SHA256 = "4221b252fdd5fd25e15847adfeb5ee88886506ba50b8a34548374492884c2162"
LICENSE_URL = "https://huggingface.co/microsoft/bitnet-b1.58-2B-4T/resolve/main/LICENSE"

DEST = Path(__file__).resolve().parent.parent / "src-tauri" / "resources" / "models"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def download(url: str, path: Path, tries: int = 8):
    """Download url to path. If the connection drops (it did on a home network), carry on
    from where it stopped with an HTTP Range request instead of starting over."""
    print(f"Downloading {url}", flush=True)
    tmp = path.with_suffix(path.suffix + ".part")
    for attempt in range(1, tries + 1):
        have = tmp.stat().st_size if tmp.exists() else 0
        req = urllib.request.Request(url, headers={"Range": f"bytes={have}-"} if have else {})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                resumed = have and r.status == 206
                length = r.headers.get("Content-Length")
                expect = (have if resumed else 0) + int(length) if length else None
                with tmp.open("ab" if resumed else "wb") as f:
                    while chunk := r.read(1 << 20):
                        f.write(chunk)
            if expect is not None and tmp.stat().st_size < expect:
                raise OSError(f"incomplete download ({tmp.stat().st_size} of {expect} bytes)")
            tmp.replace(path)
            return
        except urllib.error.HTTPError as e:
            if e.code == 416 and have:  # already complete
                tmp.replace(path)
                return
            err = e
        except (OSError, urllib.error.URLError) as e:
            err = e
        if attempt == tries:
            raise err
        got = tmp.stat().st_size if tmp.exists() else 0
        print(f"  connection dropped at {got >> 20} MB ({err}); resuming (try {attempt + 1}/{tries})", flush=True)
        time.sleep(min(5 * attempt, 30))


def main():
    DEST.mkdir(parents=True, exist_ok=True)
    model = DEST / MODEL
    # LEGENDAI_MODEL_CACHE (set on the owner's own Mac) keeps one checked copy between builds,
    # because each build starts from a clean checkout.
    cache = Path(os.environ["LEGENDAI_MODEL_CACHE"]) / MODEL if os.environ.get("LEGENDAI_MODEL_CACHE") else None
    if cache and (not model.exists() or sha256(model) != SHA256):
        cache.parent.mkdir(parents=True, exist_ok=True)
        if not cache.exists() or sha256(cache) != SHA256:
            download(f"{REPO}/{MODEL}", cache)
        if sha256(cache) == SHA256:
            shutil.copy2(cache, model)
            print(f"Using the saved model from {cache}", flush=True)
    if not model.exists() or sha256(model) != SHA256:
        download(f"{REPO}/{MODEL}", model)
    if sha256(model) != SHA256:
        sys.exit("Model checksum does not match. Delete the file and try again.")
    download(LICENSE_URL, DEST / "MODEL-LICENSE.txt")
    print(f"Model ready: {model}")


if __name__ == "__main__":
    main()
