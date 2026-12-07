import json
from types import SimpleNamespace


def good_json(**over):
    data = {"name": "Maria Santos", "title": "Sales Manager", "company": "Acme Trading Corp.",
            "address": "", "email": "maria.santos@acme-trading.com", "mobile": "+63 917 123 4567",
            "phone": "", "fax": "", "website": "www.example.com", "notes": ""}
    data.update(over)
    return json.dumps(data)


def reply(text, stop_reason="end_turn"):
    return SimpleNamespace(content=[SimpleNamespace(type="text", text=text)], stop_reason=stop_reason)


class FakeClient:
    """Plays back a script: each item is a response text, a response object, or an Exception to raise.
    A callable item is invoked with the request kwargs."""

    def __init__(self, script):
        self.script = list(script)
        self.calls = []
        self.messages = self

    def with_options(self, **kwargs):
        return self

    def create(self, **kwargs):
        self.calls.append(kwargs)
        item = self.script.pop(0) if len(self.script) > 1 else self.script[0]
        if callable(item):
            item = item(kwargs)
        if isinstance(item, Exception):
            raise item
        return reply(item) if isinstance(item, str) else item


try:                                    # the SDK uses httpx (older) or httpx2 (newer) for its responses
    import httpx2 as _httpx
except ImportError:                     # pragma: no cover
    import httpx as _httpx

CREDIT_MESSAGE = ("Your credit balance is too low to access the Anthropic API. "
                  "Please go to Plans & Billing to upgrade or purchase credits.")


def api_error(cls, status, message):
    """A real SDK exception, e.g. api_error(anthropic.BadRequestError, 400, CREDIT_MESSAGE)."""
    resp = _httpx.Response(status, request=_httpx.Request("POST", "https://api.anthropic.com/v1/messages"),
                           json={"type": "error", "error": {"type": "invalid_request_error", "message": message}})
    return cls(message, response=resp, body=resp.json())
