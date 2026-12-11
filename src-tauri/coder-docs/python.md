# Python standard library

## Script skeleton
```python
import sys

def main(argv):
    ...
    return 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
```
Code under `if __name__ == "__main__":` runs only when the file is started directly, not when imported (tests can import it).

## Files and folders (pathlib)
```python
from pathlib import Path
p = Path("data") / "notes.txt"
p.parent.mkdir(parents=True, exist_ok=True)
p.write_text("hello\n", encoding="utf-8")
text = p.read_text(encoding="utf-8")
for f in Path(".").glob("**/*.py"): print(f, f.stat().st_size)
with open(p, "a", encoding="utf-8") as fh: fh.write("more\n")
p.exists(); p.is_file(); p.suffix; p.stem; p.name; p.resolve()
here = Path(__file__).resolve().parent   # the script's own folder
```

## JSON and CSV
```python
import json, csv
data = json.loads(text); text = json.dumps(data, indent=2, ensure_ascii=False)
with open("data.json", encoding="utf-8") as f: data = json.load(f)
with open("out.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=["name", "age"]); w.writeheader(); w.writerow({"name": "Ada", "age": 36})
with open("in.csv", newline="", encoding="utf-8") as f:
    for row in csv.DictReader(f): print(row["name"])
```

## Command line arguments (argparse)
```python
import argparse
ap = argparse.ArgumentParser(description="Resize pictures")
ap.add_argument("files", nargs="+")
ap.add_argument("-w", "--width", type=int, default=800)
ap.add_argument("--dry-run", action="store_true")
args = ap.parse_args()
print(args.files, args.width, args.dry_run)
```

## Data classes and typing
```python
from dataclasses import dataclass, field, asdict
@dataclass
class Item:
    name: str
    price: float = 0.0
    tags: list[str] = field(default_factory=list)
item = Item("pen", 1.5); asdict(item)
def total(items: list[Item]) -> float: return sum(i.price for i in items)
from typing import Optional   # Optional[int] = int | None
```

## collections, itertools, functools
```python
from collections import Counter, defaultdict, deque, namedtuple
Counter("banana").most_common(2)          # [('a', 3), ('n', 2)]
groups = defaultdict(list); groups[key].append(x)
q = deque(maxlen=100); q.append(x); q.popleft()
import itertools, functools
itertools.chain(a, b); itertools.groupby(sorted(xs, key=k), key=k); itertools.combinations(xs, 2)
@functools.lru_cache(maxsize=None)
def fib(n): return n if n < 2 else fib(n - 1) + fib(n - 2)
sorted(people, key=lambda p: (p.age, p.name), reverse=True)
```

## Strings and regular expressions
```python
f"{name:>10} {price:.2f} {count:,}"     # align, 2 decimals, thousands
s.strip(); s.split(","); ", ".join(xs); s.replace("a", "b"); s.startswith("x"); s.lower()
import re
re.findall(r"\d+", "a1b22")              # ['1', '22']
m = re.search(r"(\w+)@(\w+)\.com", s); m.group(1) if m else None
re.sub(r"\s+", " ", s)
re.compile(r"^\d{3}-\d{4}$").fullmatch(s)
```

## Dates and times
```python
from datetime import datetime, date, timedelta, timezone
now = datetime.now(); today = date.today()
now.strftime("%Y-%m-%d %H:%M"); datetime.strptime("2026-01-31", "%Y-%m-%d")
tomorrow = today + timedelta(days=1)
datetime.now(timezone.utc).isoformat()
import time; start = time.perf_counter(); ...; print(time.perf_counter() - start)
```

## Random numbers
```python
import random
random.randint(1, 6); random.random(); random.uniform(0.5, 1.5)
random.choice(items); random.sample(items, 3); random.shuffle(items)
random.seed(42)   # the same numbers every run (tests)
import secrets; secrets.token_hex(16)   # for passwords and keys
```

## Running programs (subprocess)
```python
import subprocess
r = subprocess.run(["git", "status", "--short"], capture_output=True, text=True, timeout=30)
print(r.returncode, r.stdout, r.stderr)
subprocess.run(["python", "build.py"], check=True)   # raises CalledProcessError on failure
```
Pass a list of arguments, not one string with `shell=True`, to avoid quoting problems.

## HTTP server and requests (no installs)
```python
from http.server import HTTPServer, SimpleHTTPRequestHandler
HTTPServer(("127.0.0.1", 8000), SimpleHTTPRequestHandler).serve_forever()   # serves the folder
# or from the terminal: python -m http.server 8000
import urllib.request, json
with urllib.request.urlopen("https://example.com/data.json", timeout=10) as r:
    data = json.load(r)
req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}, method="POST")
```
The python-web starter has a full JSON API server built this way.

## SQLite database
```python
import sqlite3
db = sqlite3.connect("app.db")
db.execute("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)")
db.execute("INSERT INTO notes (text) VALUES (?)", (text,))   # always ? placeholders, never f-strings
db.commit()
for row in db.execute("SELECT id, text FROM notes ORDER BY id DESC LIMIT 10"): print(row)
db.row_factory = sqlite3.Row   # rows by column name: row["text"]
```

## Logging and errors
```python
import logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__); log.info("started"); log.exception("failed")  # inside except
try:
    value = int(text)
except ValueError as e:
    print(f"Not a number: {e}")
else:
    print("ok")
finally:
    cleanup()
class AppError(Exception): pass
raise AppError("clear message")
```

## Tests (unittest and pytest)
```python
# test_shop.py: run with  python -m unittest   (or  python -m pytest -q  if pytest is installed)
import unittest
from shop import total
class TestShop(unittest.TestCase):
    def test_total(self):
        self.assertEqual(total([1, 2]), 3)
        with self.assertRaises(ValueError): total(None)
if __name__ == "__main__":
    unittest.main()
# pytest style (needs pytest):  def test_total(): assert total([1, 2]) == 3
```

## Virtual environments and packages
`python -m venv .venv`, then `.venv/bin/activate` (Windows: `.venv\Scripts\activate`), then `pip install name`. Packages go in `requirements.txt`. Only install packages when the user asks; the standard library covers files, JSON, CSV, HTTP, SQLite, dates, regex and tests.

## Common Python errors
- `IndentationError` / `unexpected indent`: mixed tabs and spaces, or a block without indentation.
- `NameError: name 'x' is not defined`: misspelled, or used before it is assigned or imported.
- `TypeError: unsupported operand type(s) for +: 'int' and 'str'`: convert with `str(n)` or `int(s)`.
- `AttributeError: 'NoneType' object has no attribute`: a function returned None (often a missing `return`, or `list.sort()` which returns None).
- `ModuleNotFoundError`: the package isn't installed, or the file name shadows a module (don't name a file `random.py`).
- `KeyError`: use `d.get(key, default)`. `IndexError`: check the length first.
- `UnicodeDecodeError`: open text files with `encoding="utf-8"`.
