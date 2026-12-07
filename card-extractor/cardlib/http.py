"""Tiny helpers shared by the Vercel handlers and the local dev server.

They take the handler instance `h` explicitly (instead of being methods) so the very
same handler functions can run under Vercel and under dev.py.
"""
import json


def is_https(h) -> bool:
    return h.headers.get("X-Forwarded-Proto", "").split(",")[0].strip() == "https"


def send_json(h, status: int, obj, extra_headers: dict | None = None):
    body = json.dumps(obj).encode("utf-8")
    h.send_response(status)
    h.send_header("Content-Type", "application/json; charset=utf-8")
    h.send_header("Content-Length", str(len(body)))
    h.send_header("Cache-Control", "no-store")
    for key, value in (extra_headers or {}).items():
        h.send_header(key, value)
    h.end_headers()
    h.wfile.write(body)


def read_body(h, limit: int) -> bytes | None:
    """Read the request body; returns None (after replying) if missing or too large."""
    try:
        length = int(h.headers.get("Content-Length", ""))
    except ValueError:
        send_json(h, 411, {"error": "Content-Length is required"})
        return None
    if length <= 0:
        send_json(h, 400, {"error": "Empty request body"})
        return None
    if length > limit:
        send_json(h, 413, {"error": f"Upload is {length / 1e6:.1f} MB; the limit is {limit / 1e6:.1f} MB"})
        return None
    return h.rfile.read(length)
