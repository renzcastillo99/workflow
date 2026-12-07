"""A tiny stand-in for the Anthropic Messages API so the whole app can be exercised end to end
(real SDK, real server code, real browser) without a live key.

    python fake_anthropic.py 8788 /path/to/requests.jsonl [/path/to/credit_flag]

Behaviour: replies with a different valid card per call; every 7th call first returns broken JSON
(to exercise the retry path); call #3 returns a card with a malformed email and a model note
(to exercise validation and note merging). Logs a summary of each request it receives.
While the optional flag file exists, every request is refused with Anthropic's real "credit balance is
too low" 400, to exercise the stop-the-run path.
"""
import base64
import itertools
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PEOPLE = [
    ("Maria Santos", "Sales Manager", "Acme Trading Corp.", "+63 917 123 4567", "maria.santos@acme-trading.com"),
    ("John Q. Public", "Director", "Northwind Labs", "(02) 8123-4567", "jpublic@northwind.example"),
    ("王小明", "市场总监", "星辰科技有限公司", "+86 138 0013 8000", "wang.xm@xingchen.example"),
    ("Aiko Tanaka", "Account Executive", "Sakura Systems KK", "+81 3-1234-5678", "a.tanaka@sakura-sys.example"),
]
counter = itertools.count(1)
LOG = sys.argv[2] if len(sys.argv) > 2 else None
CREDIT_FLAG = sys.argv[3] if len(sys.argv) > 3 else None
CREDIT_MESSAGE = ("Your credit balance is too low to access the Anthropic API. "
                  "Please go to Plans & Billing to upgrade or purchase credits.")


class H(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        n = next(counter)
        img = body["messages"][0]["content"][0]["source"]
        raw = base64.b64decode(img["data"])
        if LOG:
            with open(LOG, "a") as fh:
                fh.write(json.dumps({"n": n, "path": self.path, "model": body.get("model"),
                                     "media_type": img["media_type"], "image_bytes": len(raw),
                                     "png_magic": raw[:4].hex(), "has_output_config": "output_config" in body,
                                     "n_images": sum(1 for b in body["messages"][0]["content"] if b["type"] == "image"),
                                     "api_key": self.headers.get("x-api-key"),
                                     "refused": bool(CREDIT_FLAG and os.path.exists(CREDIT_FLAG))}) + "\n")
        if CREDIT_FLAG and os.path.exists(CREDIT_FLAG):
            out = json.dumps({"type": "error", "error": {"type": "invalid_request_error",
                                                          "message": CREDIT_MESSAGE}}).encode()
            self.send_response(400)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)
            return
        name, title, company, phone, email = PEOPLE[n % len(PEOPLE)]
        notes = ""
        if n == 3:
            email, notes = email.replace("@", ""), "mobile: last digit could be 3 or 8"
        card = {"name": name, "title": title, "company": company, "address": "", "email": email,
                "mobile": phone, "phone": "", "fax": "", "website": "www.example.com", "notes": notes}
        text = "this is not json" if n % 7 == 0 else json.dumps(card, ensure_ascii=False)
        out = json.dumps({"id": f"msg_{n}", "type": "message", "role": "assistant", "model": body.get("model"),
                          "content": [{"type": "text", "text": text}], "stop_reason": "end_turn",
                          "stop_sequence": None, "usage": {"input_tokens": 10, "output_tokens": 10}}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *a):
        pass


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
