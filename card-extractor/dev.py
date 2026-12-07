"""Local development server: serves public/ and routes /api/* to the Vercel handlers.

    python dev.py            # http://localhost:3000

Reads KEY=value pairs from .env.local (APP_PASSWORD, ANTHROPIC_API_KEY, ...).
"""
import importlib
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)


def load_env(path):
    if not os.path.exists(path):
        return
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, _, value = line.partition("=")
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env(os.path.join(ROOT, ".env.local"))

ROUTES = {"/api/auth": "api.auth", "/api/extract": "api.extract"}


class Dev(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=os.path.join(ROOT, "public"), **kwargs)

    def _dispatch(self, verb):
        module = ROUTES.get(self.path.split("?")[0])
        if not module:
            return False
        fn = getattr(importlib.import_module(module).handler, f"do_{verb}", None)
        if fn is None:
            self.send_error(405)
        else:
            fn(self)
        return True

    def do_GET(self):
        if not self._dispatch("GET"):
            super().do_GET()

    def do_POST(self):
        if not self._dispatch("POST"):
            self.send_error(404)

    def do_DELETE(self):
        if not self._dispatch("DELETE"):
            self.send_error(404)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "3000"))
    print(f"Serving on http://localhost:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), Dev).serve_forever()
