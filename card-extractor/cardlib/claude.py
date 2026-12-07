"""Step 3 + 5: one Claude vision call per cropped card, with retry and strict-JSON parsing."""
from __future__ import annotations

import base64
import json
import os
import random
import re
import threading
import time
from dataclasses import dataclass

import anthropic

FIELDS = ["name", "title", "company", "address", "email", "mobile", "phone", "fax", "website", "notes"]

DEFAULT_MODEL = "claude-sonnet-5-5"     # cheaper, plenty for printed cards; set CLAUDE_MODEL to change
DEFAULT_EFFORT = "low"
MAX_RETRIES = 3                 # retries after the first attempt
MAX_OUTPUT_TOKENS = 16000       # generous: thinking tokens count against this too
REQUEST_TIMEOUT_SECONDS = 100.0

SCHEMA = {
    "type": "object",
    "properties": {k: {"type": "string"} for k in FIELDS},
    "required": FIELDS,
    "additionalProperties": False,
}

SYSTEM_PROMPT = (
    "You are a meticulous data-entry transcriber. You are shown ONE cropped image of ONE "
    "business card. Your only job is to transcribe the printed text into a fixed JSON schema, "
    "exactly as printed. Accuracy matters more than completeness: a wrong phone number or "
    "email address is far worse than an empty field plus a note."
)

USER_PROMPT = """Transcribe this business card into JSON.

Output ONLY one JSON object. No markdown fences, no commentary before or after it.
Every value is a string; use "" for anything not present on the card.

{
  "name": "", "title": "", "company": "", "address": "", "email": "",
  "mobile": "", "phone": "", "fax": "", "website": "", "notes": ""
}

RULES

1. EXACT TRANSCRIPTION. Copy every character as printed: same spelling, capitalisation,
   punctuation, spacing, symbols and accents. Do not paraphrase, correct, tidy, reformat or
   normalise. Never complete or repair anything partial: do not add a country code, area code,
   missing domain, "www.", "http://" or "@" that is not actually printed.

2. NO TRANSLATION, NO TRANSLITERATION. Keep every language in its original script (Chinese,
   Japanese, Korean, Thai, Arabic, ...). If the same field is printed in two languages or
   scripts, include both in print order separated by " | ".

3. FIELDS
   - name: the person's full name as printed. If it runs over several lines, write it on ONE line
     with single spaces (no line breaks).
   - title: job title / position (include a department if it is part of the title line). If it
     runs over several lines, join them with a single space.
   - company: the ONE organisation the person works for, on one line (join wrapped lines with a
     single space). If a short logo or brand name and a full legal name are both printed, give the
     full legal name only. Do not add slogans, taglines, group affiliations ("A Metro Pacific
     Tollway Company"), certification marks or partner logos. Never put a company name in the
     address.
   - address: the postal address WITHOUT its label word ("Add:", "Address:"), one printed line per
     line, joined with a newline (\\n). A department or division name is not part of the address:
     put it in title.
   - email: email address(es).
   - mobile: a number labelled mobile / cell / M / 手机 / 携帯 or similar.
   - phone: a number labelled tel / T / phone / office / direct / 电话 or similar. Direct lines
     (D.L. / DL) and trunk lines (T.L. / TL) are phone numbers too: include them. A number with
     no label at all goes here, and you add a note saying it was unlabelled.
   - fax: a number labelled fax / F / 传真 or similar.
   Many cards mark numbers only with small ICONS instead of words: a telephone icon means phone,
   a fax-machine or printer icon means fax, a mobile-handset icon means mobile. Put each such
   number in the field its icon says (never leave it out of its field or only in "notes") and add
   a short note such as "fax: assigned by printer icon, no text label".
   If the card prints numbers for several offices, put ALL numbers of each type in that field in
   print order separated by " | " (the address field holds only the first office's address).
   - website: web address(es) exactly as printed.
   If one field holds several values (two emails, two mobile numbers), include all of them in
   print order separated by " | ".

4. ABSENT MEANS EMPTY. If something is not printed on the card, return "". Never invent,
   guess, or infer a value from another field (for example, do not build an email address
   from a name and a domain).

5. NUMBERS AND EMAILS ARE HIGH-RISK. Before you answer, re-read every phone, mobile and fax
   number and every email address a second time, digit by digit and character by character,
   against the image, and make sure what you wrote matches exactly, including +, parentheses,
   hyphens, dots, spaces and extension markers. Count the digits. Watch for look-alikes:
   0/O/D, 1/l/I/7, 2/Z, 5/S, 6/G/b, 8/B, 9/g/q, rn/m, cl/d, vv/w.

6. UNCERTAINTY. If any part is blurry, ambiguous, cut off, hidden by glare, too small, or you
   are not confident, do NOT guess silently. Put your best-effort reading in the field AND add a
   short entry to "notes" naming the exact field and why, for example:
   "mobile: last digit partially obscured, could be 3 or 8". Write "?" in place of a single
   character you cannot read at all. Separate multiple notes with "; ".
   Also use "notes" for other contact details printed on the card that fit no field (WeChat,
   LINE, WhatsApp or Skype IDs, social handles, additional offices): prefix each with "EXTRA: "
   and copy it exactly. Use "" when there is nothing to report.

7. ORIENTATION AND CONTENT. The card may be rotated, upside down or vertical; read it in its
   correct orientation. If the image shows more than one business card, transcribe only the
   most complete one and add the note "MULTIPLE CARDS IN IMAGE". If it is not a business card or
   has no readable text, return every field as "" and say so in "notes".

8. HANDWRITING. Pen or pencil writing added to the card (numbers, names, initials) is not printed
   contact data and may belong to someone else: never put it in a field. Copy it exactly into
   "notes" as "EXTRA: handwritten ...". Likewise ignore numbers that are struck through, and say so.
"""


class ExtractionError(Exception):
    """One request failed. `fatal` means the account/key/model is unusable: retrying or carrying on with
    other cards and pages cannot help, so the whole run stops."""

    def __init__(self, message: str, retryable: bool = True, fatal: bool = False):
        super().__init__(message)
        self.fatal = fatal
        self.retryable = retryable and not fatal


class FatalApiError(Exception):
    """Raised by the pipeline to stop a run (no credit, bad key, unknown model)."""


class StopSignal(threading.Event):
    """Shared by every API call of one request: the first fatal error trips it and the rest skip their calls."""

    def __init__(self):
        super().__init__()
        self.reason = ""

    def trip(self, reason: str):
        if not self.is_set():
            self.reason = reason
            self.set()


class Usage:
    """Token counter for one request, so the page can show what a run used."""

    def __init__(self):
        self._lock = threading.Lock()
        self.calls = self.input_tokens = self.output_tokens = 0

    def add(self, response):
        u = getattr(response, "usage", None)
        with self._lock:
            self.calls += 1
            self.input_tokens += int(getattr(u, "input_tokens", 0) or 0)
            self.output_tokens += int(getattr(u, "output_tokens", 0) or 0)

    def as_dict(self) -> dict:
        return {"calls": self.calls, "input_tokens": self.input_tokens, "output_tokens": self.output_tokens}


@dataclass
class ExtractResult:
    fields: dict | None
    error: str | None
    attempts: int
    fatal: bool = False


_client = None
_params_mode = "full"           # drops to "minimal" ONLY if the API says an option is unsupported

BILLING_HELP = ("Anthropic credit balance is too low. Add credits (console.anthropic.com > Plans & Billing), "
                "then run the remaining pages again")
_BILLING = re.compile(r"credit balance|billing|payment required", re.I)
_OPTION = re.compile(r"output_config|output_format|effort|json_schema|structured[ _]output|thinking|"
                     r"extra inputs|unknown (?:field|parameter)|unrecognized (?:field|request argument)", re.I)


def _api_text(exc) -> str:
    return str(getattr(exc, "message", None) or exc)


def is_option_rejection(exc) -> bool:
    """True only when a 400 complains about a request OPTION (effort / structured output) the model does not
    support. Billing and every other 400 must NOT trigger the fallback: that silently drops the effort
    setting for the whole server process (more expensive) and the JSON schema (less reliable)."""
    text = _api_text(exc)
    return not _BILLING.search(text) and bool(_OPTION.search(text))


def translate_error(exc, what: str = "request") -> ExtractionError:
    """Turn an SDK exception into an ExtractionError (fatal ones stop the whole run)."""
    if isinstance(exc, anthropic.APIStatusError):
        status, text = exc.status_code, _api_text(exc)
        if status == 402 or _BILLING.search(text):
            return ExtractionError(f"{BILLING_HELP} (API said: {text})", fatal=True)
        if isinstance(exc, (anthropic.AuthenticationError, anthropic.PermissionDeniedError)):
            return ExtractionError(f"API key problem ({status}): {text}. Check ANTHROPIC_API_KEY", fatal=True)
        if isinstance(exc, anthropic.NotFoundError):
            return ExtractionError(f"Model not found (404): {text}. Check CLAUDE_MODEL / CLAUDE_LOCATOR_MODEL", fatal=True)
        if isinstance(exc, anthropic.BadRequestError):
            return ExtractionError(f"API rejected the {what} (400): {text}", retryable=False)
        if isinstance(exc, anthropic.RateLimitError):
            return ExtractionError("rate limited (429)")
        return ExtractionError(f"Claude API error ({status})")
    if isinstance(exc, anthropic.APITimeoutError):
        return ExtractionError(f"the {what} to the Claude API timed out")
    return ExtractionError(f"could not reach the Claude API: {exc}")


def get_client():
    global _client
    if _client is None:
        # The pipeline owns retries (spec: up to 3, then record the failure), so the SDK's
        # built-in retries are switched off to keep worst-case latency predictable.
        _client = anthropic.Anthropic(max_retries=0, timeout=REQUEST_TIMEOUT_SECONDS)
    return _client


def parse_card_json(text: str) -> dict:
    """Parse the model output into the fixed schema or raise ExtractionError."""
    text = (text or "").strip()
    if not text:
        raise ExtractionError("model returned an empty response")
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        start, end = text.find("{"), text.rfind("}")
        if start == -1 or end <= start:
            raise ExtractionError("response was not valid JSON")
        try:
            data = json.loads(text[start:end + 1])
        except json.JSONDecodeError as exc:
            raise ExtractionError(f"response was not valid JSON ({exc.msg})") from exc
    if not isinstance(data, dict):
        raise ExtractionError("response JSON was not an object")
    missing = [k for k in FIELDS if k not in data]
    if missing:
        raise ExtractionError(f"response JSON is missing fields: {', '.join(missing)}")
    out = {}
    for key in FIELDS:
        value = data[key]
        if value is None:
            value = ""
        if not isinstance(value, str):
            raise ExtractionError(f"field '{key}' was not a string")
        out[key] = value
    return out


def _request_kwargs(image_bytes: bytes, media_type: str) -> dict:
    kwargs = dict(
        model=os.environ.get("CLAUDE_MODEL") or DEFAULT_MODEL,
        max_tokens=MAX_OUTPUT_TOKENS,
        system=SYSTEM_PROMPT,
        messages=[{
            "role": "user",
            "content": [
                {"type": "image", "source": {
                    "type": "base64", "media_type": media_type,
                    "data": base64.standard_b64encode(image_bytes).decode("ascii")}},
                {"type": "text", "text": USER_PROMPT},
            ],
        }],
    )
    if _params_mode == "full":
        output_config: dict = {"format": {"type": "json_schema", "schema": SCHEMA}}
        effort = (os.environ.get("CLAUDE_EFFORT") or DEFAULT_EFFORT).strip().lower()
        if effort not in ("", "none", "off"):
            output_config["effort"] = effort
        kwargs["output_config"] = output_config
    return kwargs


def _call_once(client, image_bytes: bytes, media_type: str, timeout: float, usage: Usage | None = None) -> dict:
    global _params_mode
    while True:
        try:
            response = client.with_options(timeout=timeout).messages.create(
                **_request_kwargs(image_bytes, media_type))
            break
        except anthropic.BadRequestError as exc:
            if _params_mode == "full" and is_option_rejection(exc):
                # The model does not support effort / structured output: fall back to a plain request
                # (the prompt still demands JSON). Any other 400 (e.g. no credit) is NOT a reason to do this.
                _params_mode = "minimal"
                continue
            raise translate_error(exc)
        except anthropic.APIError as exc:
            raise translate_error(exc)

    if usage is not None:
        usage.add(response)
    stop = getattr(response, "stop_reason", None)
    if stop == "refusal":
        raise ExtractionError("the model declined to process this image", retryable=False)
    text = "".join(b.text for b in response.content if getattr(b, "type", None) == "text")
    if stop == "max_tokens":
        raise ExtractionError("response was cut off (max_tokens) before the JSON was complete")
    return parse_card_json(text)


def extract_card(image_bytes: bytes, media_type: str = "image/png", *, client=None,
                 deadline: float | None = None, max_retries: int = MAX_RETRIES,
                 sleep=time.sleep, stop: StopSignal | None = None, usage: Usage | None = None) -> ExtractResult:
    """Read one card image. Retries on API errors and invalid JSON; never raises.
    A fatal API error (no credit, bad key) trips `stop` so the other cards of the run skip their calls."""
    client = client or get_client()
    last_error = "unknown error"
    attempts = 0
    for attempt in range(max_retries + 1):
        if stop is not None and stop.is_set():
            return ExtractResult(None, "skipped: the run was stopped by an earlier fatal API error", attempts, True)
        remaining = None if deadline is None else deadline - time.monotonic()
        if remaining is not None and remaining < 8:
            return ExtractResult(None, "time budget for this page was exhausted"
                                 + (f" (last error: {last_error})" if attempts else ""), attempts)
        attempts += 1
        timeout = REQUEST_TIMEOUT_SECONDS if remaining is None else max(5.0, min(REQUEST_TIMEOUT_SECONDS, remaining - 3))
        try:
            return ExtractResult(_call_once(client, image_bytes, media_type, timeout, usage), None, attempts)
        except ExtractionError as exc:
            last_error = str(exc)
            if exc.fatal:
                if stop is not None:
                    stop.trip(last_error)
                return ExtractResult(None, last_error, attempts, True)
            if not exc.retryable:
                return ExtractResult(None, last_error, attempts)
        except Exception as exc:  # defensive: never let one card take the page down
            last_error = f"{type(exc).__name__}: {exc}"
        if attempt < max_retries:
            delay = min(8.0, 1.5 * (2 ** attempt)) + random.uniform(0, 0.5)
            if "429" in last_error:
                delay += 3.0
            sleep(delay)
    return ExtractResult(None, last_error, attempts)
