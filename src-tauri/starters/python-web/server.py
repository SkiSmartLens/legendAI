"""{{TITLE}}: a small web app using only Python's standard library (no Flask or FastAPI needed).

Run it with:  python server.py      then open http://localhost:8000
It serves the files in static/ and a small JSON API at /api/items.
"""

import json
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8000"))
STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
ITEMS = []  # kept in memory while the server runs


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=STATIC, **kwargs)

    def send_json(self, data, status=200):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        try:
            return json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            return None

    def do_GET(self):
        if self.path == "/api/items":
            return self.send_json(ITEMS)
        return super().do_GET()

    def do_POST(self):
        if self.path != "/api/items":
            return self.send_json({"error": "not found"}, 404)
        data = self.read_json()
        if not data or not str(data.get("text", "")).strip():
            return self.send_json({"error": "text is needed"}, 400)
        item = {"id": len(ITEMS) + 1, "text": str(data["text"]).strip()}
        ITEMS.append(item)
        return self.send_json(item, 201)


def main():
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Serving on http://localhost:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
