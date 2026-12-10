#!/usr/bin/env python3
"""Download the New Horizon model (Microsoft BitNet b1.58 2B4T, MIT license) into
src-tauri/resources/models/ and check it is the exact file we tested.

Usage:  python scripts/fetch_model.py
"""
import hashlib
import sys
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


def download(url: str, path: Path):
    print(f"Downloading {url}", flush=True)
    tmp = path.with_suffix(path.suffix + ".part")
    with urllib.request.urlopen(url) as r, tmp.open("wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    tmp.replace(path)


def main():
    DEST.mkdir(parents=True, exist_ok=True)
    model = DEST / MODEL
    if not model.exists() or sha256(model) != SHA256:
        download(f"{REPO}/{MODEL}", model)
    if sha256(model) != SHA256:
        sys.exit("Model checksum does not match. Delete the file and try again.")
    download(LICENSE_URL, DEST / "MODEL-LICENSE.txt")
    print(f"Model ready: {model}")


if __name__ == "__main__":
    main()
