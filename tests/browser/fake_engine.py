"""A stand-in AI engine for browser tests: answers /v1/chat/completions (streamed or not)
and saves each request to last_request.json beside this file's output folder (argv[2])."""
import json, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = int(sys.argv[1])
OUT = Path(sys.argv[2])


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        OUT.joinpath("last_request.json").write_text(json.dumps(body, indent=1))
        last = body["messages"][-1]["content"]
        has_page = "Here is the web page" in last or "notes from the web page" in last
        if "reply with exactly one action" in last:
            # Acting on the page (models without tools): one click, then a plain answer.
            answer = ("```json\n{\"action\": \"click\", \"number\": 1}\n```" if "Steps so far" not in last
                      else "Done. I opened the page about lava.")
            data = json.dumps({"choices": [{"message": {"role": "assistant", "content": answer}}]}).encode()
            self.send_response(200); self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
            return
        answer = (f"Got it. Page included: {'yes' if has_page else 'no'}. Prompt {len(last)} characters.\n\n"
                  "- first **point**\n- second point\n\n```js\nconsole.log(1)\n```\n")
        if not body.get("stream"):
            data = json.dumps({"choices": [{"message": {"role": "assistant", "content": answer}}]}).encode()
            self.send_response(200); self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for word in answer.split(" "):
            chunk = {"choices": [{"delta": {"content": word + " "}}]}
            self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode()); self.wfile.flush()
            time.sleep(0.02)
        self.wfile.write(b"data: [DONE]\n\n")


ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
