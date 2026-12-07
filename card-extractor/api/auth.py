"""Session endpoint.  GET -> status, POST {"password"} -> log in, DELETE -> log out."""
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from cardlib import auth  # noqa: E402
from cardlib.http import is_https, read_body, send_json  # noqa: E402


def do_get(h):
    send_json(h, 200, {"authenticated": auth.is_authenticated(h.headers)})


def do_post(h):
    body = read_body(h, 4096)
    if body is None:
        return
    try:
        password = json.loads(body).get("password", "")
        if not isinstance(password, str):
            raise ValueError
    except (ValueError, AttributeError):
        return send_json(h, 400, {"error": "Expected JSON like {\"password\": \"...\"}"})
    try:
        ok = auth.check_password(password)
    except auth.AuthNotConfigured as exc:
        return send_json(h, 500, {"error": str(exc)})
    if not ok:
        time.sleep(1.0)  # slows down password guessing (there is no database to count attempts in)
        return send_json(h, 401, {"error": "Incorrect password"})
    cookie = auth.session_cookie(auth.make_token(), secure=is_https(h))
    send_json(h, 200, {"authenticated": True}, {"Set-Cookie": cookie})


def do_delete(h):
    send_json(h, 200, {"authenticated": False}, {"Set-Cookie": auth.clear_cookie(is_https(h))})


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        do_get(self)

    def do_POST(self):
        do_post(self)

    def do_DELETE(self):
        do_delete(self)

    def log_message(self, *args):  # Vercel captures stdout/stderr; keep access logs quiet
        pass
