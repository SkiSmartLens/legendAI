#!/usr/bin/env python3
"""New Horizon web demo: lets visitors to your website chat with the AI running on
YOUR computer, through a Cloudflare Tunnel. Standard library only.

    python web-demo/server.py --engine-port 8080

It serves a chat page on http://127.0.0.1:8787 and forwards questions to a local
engine (llama-server / bitnet-server) with safety limits:
  - one answer at a time (others wait in line, up to --max-queue)
  - per-visitor limit (--per-hour requests per hour, keyed by Cloudflare's visitor IP)
  - short questions and answers (--max-chars, --max-tokens)
  - the engine itself is never exposed: only this page is.
See web-demo/README.md for the Cloudflare Tunnel steps.
"""
import argparse
import json
import threading
import time
import urllib.error
import urllib.request
from collections import defaultdict, deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PAGE = (Path(__file__).parent / "index.html").read_bytes()
SYSTEM = ("You are New Horizon, a helpful assistant. This is a public demo running on one person's "
          "computer. Keep answers short and friendly.")


def make_handler(args):
    gate = threading.Semaphore(1)
    waiting = [0]
    lock = threading.Lock()
    hits = defaultdict(deque)

    def allowed(ip: str) -> bool:
        now = time.time()
        with lock:
            q = hits[ip]
            while q and now - q[0] > 3600:
                q.popleft()
            if len(q) >= args.per_hour:
                return False
            q.append(now)
            return True

    class Handler(BaseHTTPRequestHandler):
        server_version = "LegendDemo/1.0"

        def log_message(self, fmt, *a):  # keep the console quiet; no visitor text is logged
            pass

        def send_json(self, code, obj):
            body = json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path in ("/", "/index.html"):
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(PAGE)))
                self.end_headers()
                self.wfile.write(PAGE)
            elif self.path == "/health":
                self.send_json(200, {"ok": True, "waiting": waiting[0]})
            else:
                self.send_json(404, {"error": "Not found"})

        def do_POST(self):
            if self.path != "/api/chat":
                return self.send_json(404, {"error": "Not found"})
            ip = self.headers.get("CF-Connecting-IP") or self.client_address[0]
            if not allowed(ip):
                return self.send_json(429, {"error": f"You've reached the demo limit of {args.per_hour} questions an hour. Download New Horizon to use it without limits."})
            try:
                length = min(int(self.headers.get("Content-Length", 0)), 200_000)
                data = json.loads(self.rfile.read(length) or b"{}")
                history = data.get("messages", [])[-6:]
                msgs = [{"role": "system", "content": SYSTEM}]
                for m in history:
                    if m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str):
                        msgs.append({"role": m["role"], "content": m["content"][: args.max_chars]})
                if len(msgs) < 2 or msgs[-1]["role"] != "user":
                    return self.send_json(400, {"error": "Ask a question first."})
            except (ValueError, TypeError):
                return self.send_json(400, {"error": "Bad request."})

            with lock:
                if waiting[0] >= args.max_queue:
                    return self.send_json(503, {"error": "The demo is busy right now. Please try again in a minute."})
                waiting[0] += 1
            try:
                with gate:
                    req = urllib.request.Request(
                        f"http://127.0.0.1:{args.engine_port}/v1/chat/completions",
                        data=json.dumps({"messages": msgs, "max_tokens": args.max_tokens, "temperature": 0.6}).encode(),
                        headers={"Content-Type": "application/json"},
                    )
                    with urllib.request.urlopen(req, timeout=300) as r:
                        out = json.load(r)
                answer = out["choices"][0]["message"].get("content", "").strip()
                self.send_json(200, {"answer": answer})
            except (urllib.error.URLError, TimeoutError, KeyError):
                self.send_json(502, {"error": "The AI is offline at the moment. Please try again later."})
            finally:
                with lock:
                    waiting[0] -= 1

    return Handler


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--engine-port", type=int, required=True, help="port of the local engine")
    p.add_argument("--port", type=int, default=8787, help="port for the demo page (default 8787)")
    p.add_argument("--per-hour", type=int, default=20, help="questions per visitor per hour")
    p.add_argument("--max-queue", type=int, default=8, help="visitors allowed to wait in line")
    p.add_argument("--max-chars", type=int, default=2000, help="longest question accepted")
    p.add_argument("--max-tokens", type=int, default=400, help="longest answer")
    args = p.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(args))
    print(f"New Horizon demo on http://127.0.0.1:{args.port}  (engine port {args.engine_port})")
    print(f"Share it: cloudflared tunnel --url http://localhost:{args.port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
