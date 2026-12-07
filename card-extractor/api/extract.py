"""Extraction endpoint.

POST raw bytes of ONE file (a single-page PDF, or an image) with headers:
  Content-Type: application/pdf | image/*
  X-Filename:   URL-encoded original file name
  X-Page:       (optional) real page number of this page in the original PDF

Returns JSON {filename, pages:[...], rows:[...]}. Nothing is stored anywhere.
"""
import os
import sys
import traceback
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from cardlib import auth  # noqa: E402
from cardlib.claude import FatalApiError  # noqa: E402
from cardlib.http import read_body, send_json  # noqa: E402
from cardlib.pipeline import process_upload  # noqa: E402
from cardlib.render import UnsupportedInput  # noqa: E402

# Vercel rejects request bodies over 4.5 MB before they reach us; stay safely under it.
MAX_BODY_BYTES = 4_400_000


def do_post(h):
    if not auth.is_authenticated(h.headers):
        return send_json(h, 401, {"error": "Not logged in"})
    if not os.environ.get("ANTHROPIC_API_KEY") and not os.environ.get("ANTHROPIC_AUTH_TOKEN"):
        return send_json(h, 500, {"error": "ANTHROPIC_API_KEY is not configured on the server", "stop": True})
    data = read_body(h, MAX_BODY_BYTES)
    if data is None:
        return
    filename = unquote(h.headers.get("X-Filename", "upload"))[:255] or "upload"
    try:
        page_offset = max(0, int(h.headers.get("X-Page", "1")) - 1)
    except ValueError:
        page_offset = 0
    try:
        use_locator = h.headers.get("X-Locator", "1").strip().lower() not in ("0", "false", "off")
        result = process_upload(data, filename, page_offset=page_offset, use_locator=use_locator)
    except UnsupportedInput as exc:
        return send_json(h, 422, {"error": str(exc)})
    except FatalApiError as exc:
        # no credit / bad key / unknown model: tell the browser to stop sending the remaining pages
        return send_json(h, 402, {"error": str(exc), "stop": True})
    except Exception:
        traceback.print_exc()
        return send_json(h, 500, {"error": "Unexpected server error while processing this page"})
    send_json(h, 200, result)


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        do_post(self)

    def do_GET(self):
        send_json(self, 405, {"error": "Use POST"})

    def log_message(self, *args):
        pass
