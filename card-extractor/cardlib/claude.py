"""Step 3 + 5: one Claude vision call per cropped card, with retry and strict-JSON parsing."""
from __future__ import annotations

import base64
import json
import os
import random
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
   - name: the person's full name as printed.
   - title: job title / position (include a department if it is part of the title line).
   - company: company or organisation name.
   - address: the postal address, one printed line per line, joined with a newline (\\n).
   - email: email address(es).
   - mobile: a number labelled mobile / cell / M / 手机 / 携帯 or similar.
   - phone: a number labelled tel / T / phone / office / direct / 电话 or similar. A number with
     no label at all goes here, and you add a note saying it was unlabelled.
   - fax: a number labelled fax / F / 传真 or similar.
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
"""


class ExtractionError(Exception):
    def __init__(self, message: str, retryable: bool = True):
        super().__init__(message)
        self.retryable = retryable


@dataclass
class ExtractResult:
    fields: dict | None
    error: str | None
    attempts: int


_client = None
_params_mode = "full"           # drops to "minimal" if the API rejects the request options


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


def _call_once(client, image_bytes: bytes, media_type: str, timeout: float) -> dict:
    global _params_mode
    while True:
        try:
            response = client.with_options(timeout=timeout).messages.create(
                **_request_kwargs(image_bytes, media_type))
            break
        except anthropic.BadRequestError as exc:
            if _params_mode == "full":
                # Options such as effort / structured output may not be supported by the
                # chosen model: fall back to a plain request (the prompt still demands JSON).
                _params_mode = "minimal"
                continue
            raise ExtractionError(f"API rejected the request (400): {exc.message}", retryable=False)
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as exc:
            raise ExtractionError(f"API key problem ({exc.status_code}): {exc.message}", retryable=False)
        except anthropic.NotFoundError as exc:
            raise ExtractionError(f"Model not found (404): {exc.message}", retryable=False)
        except anthropic.RateLimitError:
            raise ExtractionError("rate limited (429)")
        except anthropic.APITimeoutError:
            raise ExtractionError("request to the Claude API timed out")
        except anthropic.APIConnectionError as exc:
            raise ExtractionError(f"could not reach the Claude API: {exc}")
        except anthropic.APIStatusError as exc:
            raise ExtractionError(f"Claude API error ({exc.status_code})")

    stop = getattr(response, "stop_reason", None)
    if stop == "refusal":
        raise ExtractionError("the model declined to process this image", retryable=False)
    text = "".join(b.text for b in response.content if getattr(b, "type", None) == "text")
    if stop == "max_tokens":
        raise ExtractionError("response was cut off (max_tokens) before the JSON was complete")
    return parse_card_json(text)


def extract_card(image_bytes: bytes, media_type: str = "image/png", *, client=None,
                 deadline: float | None = None, max_retries: int = MAX_RETRIES,
                 sleep=time.sleep) -> ExtractResult:
    """Read one card image. Retries on API errors and invalid JSON; never raises."""
    client = client or get_client()
    last_error = "unknown error"
    attempts = 0
    for attempt in range(max_retries + 1):
        remaining = None if deadline is None else deadline - time.monotonic()
        if remaining is not None and remaining < 8:
            return ExtractResult(None, "time budget for this page was exhausted"
                                 + (f" (last error: {last_error})" if attempts else ""), attempts)
        attempts += 1
        timeout = REQUEST_TIMEOUT_SECONDS if remaining is None else max(5.0, min(REQUEST_TIMEOUT_SECONDS, remaining - 3))
        try:
            return ExtractResult(_call_once(client, image_bytes, media_type, timeout), None, attempts)
        except ExtractionError as exc:
            last_error = str(exc)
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
