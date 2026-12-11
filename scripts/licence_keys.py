#!/usr/bin/env python3
"""Make New Horizon licence keys on your own computer (offline).

Needs:  pip install cryptography

  python scripts/licence_keys.py make-keys
      Makes your key pair ONCE. The private key is saved outside this repository
      (default ~/.newhorizon-licence/private.key). Prints the public key to paste into
      src-tauri/src/licence.rs (PUBLIC_KEY_HEX). Keep the private key safe and backed up:
      without it you can't make keys that the released app accepts.

  python scripts/licence_keys.py issue --name "Jane Smith" --email jane@example.com [--plan personal]
      Prints a licence key for one customer (send it to them by email).

  python scripts/licence_keys.py check KEY
      Shows who a key was made for, and whether it matches your key pair.

  python scripts/licence_keys.py public
      Prints your public key again.

Key format (must match src-tauri/src/licence.rs):
  payload = [version 1][issue day since 1970-01-01, 2 bytes big-endian]
            [plan length][plan][name length][name][email length][email]
  key     = base32(payload + Ed25519 signature of ("NewHorizonLicence1" + payload)),
            no padding, groups of 5 letters joined by dashes.
"""
import argparse
import base64
import datetime
import os
import re
import stat
import sys
from pathlib import Path

SIGN_CONTEXT = b"NewHorizonLicence1"
VERSION = 1
EPOCH = datetime.date(1970, 1, 1)
REPO = Path(__file__).resolve().parent.parent
DEFAULT_DIR = Path.home() / ".newhorizon-licence"


def need_crypto():
    try:
        from cryptography.hazmat.primitives.asymmetric import ed25519  # noqa: F401
        from cryptography.hazmat.primitives import serialization  # noqa: F401
    except ImportError:
        sys.exit("This needs the 'cryptography' package. Install it with:  pip install cryptography")


def inside_a_repo(path: Path) -> bool:
    """True if the path is in this repository or in any git working folder."""
    p = path.resolve()
    try:
        p.relative_to(REPO)
        return True
    except ValueError:
        pass
    for parent in [p, *p.parents]:
        if (parent / ".git").exists():
            return True
    return False


def key_file(d: str) -> Path:
    return Path(d).expanduser() / "private.key"


def load_private(d: str):
    need_crypto()
    from cryptography.hazmat.primitives import serialization

    f = key_file(d)
    if not f.exists():
        sys.exit(f"No private key at {f}. Run:  python scripts/licence_keys.py make-keys")
    return serialization.load_pem_private_key(f.read_bytes(), password=None)


def public_hex(sk) -> str:
    from cryptography.hazmat.primitives import serialization

    raw = sk.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return raw.hex()


def group(letters: str) -> str:
    return "-".join(letters[i:i + 5] for i in range(0, len(letters), 5))


def normalize(key: str) -> str:
    key = key.upper().replace("0", "O")
    return re.sub(r"[^A-Z2-7]", "", key)


def b32decode(letters: str) -> bytes:
    return base64.b32decode(letters + "=" * (-len(letters) % 8))


def field(text: str, what: str, limit: int) -> bytes:
    b = text.encode("utf-8")
    if len(b) > limit:
        sys.exit(f"The {what} is too long ({len(b)} bytes, at most {limit}).")
    return bytes([len(b)]) + b


def make_payload(name: str, email: str, plan: str, day: int) -> bytes:
    if not 0 <= day < 65536:
        sys.exit("The date is out of range.")
    return (bytes([VERSION]) + day.to_bytes(2, "big") + field(plan, "plan", 40)
            + field(name, "name", 80) + field(email, "email", 100))


def parse_payload(p: bytes):
    if not p or p[0] != VERSION:
        raise ValueError("unknown key version")
    day = int.from_bytes(p[1:3], "big")
    i, out = 3, []
    for _ in range(3):
        n = p[i]
        out.append(p[i + 1:i + 1 + n].decode("utf-8"))
        i += 1 + n
    if i != len(p):
        raise ValueError("extra bytes")
    plan, name, email = out
    return name, email, plan, EPOCH + datetime.timedelta(days=day)


def cmd_make_keys(a):
    need_crypto()
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ed25519

    d = Path(a.dir).expanduser()
    if inside_a_repo(d):
        sys.exit(f"Refusing to save a private key inside a code repository ({d}). "
                 "Choose a folder outside it, for example the default ~/.newhorizon-licence")
    f = key_file(a.dir)
    if f.exists() and not a.force:
        sys.exit(f"A private key already exists at {f}.\n"
                 "Making a new one would stop every key you have already sold from working "
                 "in the next release. If you really mean it, add --force.")
    d.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(d, 0o700)
    except OSError:
        pass
    sk = ed25519.Ed25519PrivateKey.generate()
    pem = sk.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                           serialization.NoEncryption())
    fd = os.open(f, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, stat.S_IRUSR | stat.S_IWUSR)
    with os.fdopen(fd, "wb") as out:
        out.write(pem)
    pk = public_hex(sk)
    print(f"Private key saved to {f}")
    print("Keep it secret and back it up (for example on a USB stick in a drawer).\n")
    print("Public key (paste into src-tauri/src/licence.rs):")
    print(f'pub const PUBLIC_KEY_HEX: &str = "{pk}";')


def cmd_public(a):
    pk = public_hex(load_private(a.dir))
    print(f'pub const PUBLIC_KEY_HEX: &str = "{pk}";')


def cmd_issue(a):
    sk = load_private(a.dir)
    day = (datetime.date.fromisoformat(a.date) if a.date else datetime.date.today()) - EPOCH
    payload = make_payload(a.name.strip(), a.email.strip(), a.plan.strip(), day.days)
    sig = sk.sign(SIGN_CONTEXT + payload)
    letters = base64.b32encode(payload + sig).decode("ascii").rstrip("=")
    print(group(letters))


def cmd_check(a):
    need_crypto()
    from cryptography.exceptions import InvalidSignature

    try:
        raw = b32decode(normalize(a.key))
        payload, sig = raw[:-64], raw[-64:]
        name, email, plan, issued = parse_payload(payload)
    except Exception:
        sys.exit("That doesn't look like a New Horizon licence key.")
    print(f"Name:   {name}\nEmail:  {email}\nPlan:   {plan}\nIssued: {issued.isoformat()}")
    try:
        load_private(a.dir).public_key().verify(sig, SIGN_CONTEXT + payload)
        print("Signature: valid for your key pair.")
    except InvalidSignature:
        sys.exit("Signature: NOT valid for your key pair.")


def main():
    ap = argparse.ArgumentParser(description="Make New Horizon licence keys (offline).")
    ap.add_argument("--dir", default=str(DEFAULT_DIR),
                    help="folder holding private.key (default ~/.newhorizon-licence)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    mk = sub.add_parser("make-keys", help="make your key pair once")
    mk.add_argument("--force", action="store_true", help="replace an existing key pair")
    sub.add_parser("public", help="print your public key again")
    iss = sub.add_parser("issue", help="make a key for one customer")
    iss.add_argument("--name", required=True)
    iss.add_argument("--email", required=True)
    iss.add_argument("--plan", default="personal")
    iss.add_argument("--date", help="issue date YYYY-MM-DD (default today)")
    ck = sub.add_parser("check", help="show what a key contains and check its signature")
    ck.add_argument("key")
    a = ap.parse_args()
    {"make-keys": cmd_make_keys, "public": cmd_public, "issue": cmd_issue, "check": cmd_check}[a.cmd](a)


if __name__ == "__main__":
    main()
