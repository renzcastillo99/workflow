"""Fallback card locator, used only when OpenCV cannot find the card borders.

Scans where ~10 white cards are packed edge to edge on white paper have no visible borders, so
image analysis cannot separate them. In that case Claude is shown a REDUCED copy of the page and
asked ONLY for the bounding box of each card. It reads no text here. Every card is then cropped
from the original 300 DPI render and read by its own one-card call, exactly as for OpenCV crops.

Disable with env CARD_LOCATOR=off, or with the checkbox in the page (header X-Locator: 0).
"""
from __future__ import annotations

import base64
import os
import random
import time
from dataclasses import dataclass

import anthropic
import cv2
import numpy as np

from .claude import ExtractionError, get_client

MAX_LONG_EDGE = 1568             # the API downsizes larger images anyway; coordinates stay exact
PAD_FRAC = 0.010                 # outward margin (of the long edge) for localisation error
MIN_AREA_FRAC = 0.008
MAX_AREA_FRAC = 0.5
DEDUPE_IOU = 0.6
MAX_OUTPUT_TOKENS = 12000
TIMEOUT_SECONDS = 100.0
MAX_RETRIES = 2

SYSTEM_PROMPT = (
    "You locate business cards in a scanned page. You do not read or transcribe any text. "
    "Your only output is the bounding box of every physical card."
)

USER_PROMPT = """This image ({width} x {height} pixels) is a scan of a page holding several business cards.
Cards may touch each other and may be white on white paper with only a faint shadow or a thin line
between them. Find EVERY distinct physical card, including pale, dark, tilted or partly cut-off ones.

For each card give its bounding box in the pixel coordinates of this image:
x0, y0 = top-left corner, x1, y1 = bottom-right corner, integers, 0 <= x <= {width}, 0 <= y <= {height}.

Rules:
- One box per card. Never merge two neighbouring cards into one box and never split one card in two.
- The box must contain the card's whole printed area and its edges, but nothing of the neighbouring cards.
- Typical cards are about 90 x 55 mm (landscape) or 55 x 90 mm (portrait); this page is about {page_mm}.
- Ignore anything that is not a business card (page border, scanner edge, stickers, notes).
- Do not estimate: if you can see a card, include it; if you cannot, leave it out.
Return JSON only."""

SCHEMA = {
    "type": "object",
    "properties": {"cards": {"type": "array", "items": {
        "type": "object",
        "properties": {k: {"type": "integer"} for k in ("x0", "y0", "x1", "y1")},
        "required": ["x0", "y0", "x1", "y1"], "additionalProperties": False}}},
    "required": ["cards"], "additionalProperties": False,
}


@dataclass
class LocateResult:
    boxes: list          # [(x0, y0, x1, y1)] in ORIGINAL page pixel coordinates, padded, in no particular order
    error: str | None = None
    note: str = ""


_params_mode = "full"


def enabled(flag=None) -> bool:
    """On by default (owner's decision: it shows Claude a reduced copy of a whole page, only on pages where
    OpenCV failed). The checkbox in the page sends X-Locator: 0 to opt out for a run, and env
    CARD_LOCATOR=off|0|false|no blocks it for everyone."""
    if (os.environ.get("CARD_LOCATOR") or "auto").strip().lower() in ("off", "0", "false", "no"):
        return False
    return flag is not False


def _prepare(page: np.ndarray):
    h, w = page.shape[:2]
    scale = min(1.0, MAX_LONG_EDGE / max(h, w))
    small = cv2.resize(page, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else page
    ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 90])
    if not ok:
        raise ExtractionError("could not encode the page for locating cards", retryable=False)
    return buf.tobytes(), small.shape[1], small.shape[0], scale


def _request(jpeg: bytes, width: int, height: int, page_mm: str) -> dict:
    kwargs = dict(
        # one small call per page: keep the stronger model, box accuracy decides the card count
        model=os.environ.get("CLAUDE_LOCATOR_MODEL") or "claude-opus-5-5",
        max_tokens=MAX_OUTPUT_TOKENS,
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": [
            {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                         "data": base64.standard_b64encode(jpeg).decode("ascii")}},
            {"type": "text", "text": USER_PROMPT.format(width=width, height=height, page_mm=page_mm)}]}],
    )
    if _params_mode == "full":
        cfg: dict = {"format": {"type": "json_schema", "schema": SCHEMA}}
        effort = (os.environ.get("CLAUDE_LOCATOR_EFFORT") or "medium").strip().lower()
        if effort not in ("", "none", "off"):
            cfg["effort"] = effort
        kwargs["output_config"] = cfg
    return kwargs


def parse_boxes(text: str, width: int, height: int) -> list[tuple[int, int, int, int]]:
    import json
    text = (text or "").strip()
    if not text:
        raise ExtractionError("locator returned an empty response")
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        s, e = text.find("{"), text.rfind("}")
        if s == -1 or e <= s:
            raise ExtractionError("locator response was not valid JSON")
        try:
            data = json.loads(text[s:e + 1])
        except json.JSONDecodeError as exc:
            raise ExtractionError(f"locator response was not valid JSON ({exc.msg})") from exc
    cards = data.get("cards") if isinstance(data, dict) else data
    if not isinstance(cards, list):
        raise ExtractionError("locator response had no 'cards' list")
    boxes = []
    for c in cards:
        try:
            x0, y0, x1, y1 = (int(round(float(c[k]))) for k in ("x0", "y0", "x1", "y1"))
        except (KeyError, TypeError, ValueError):
            continue
        x0, x1 = sorted((max(0, min(width, x0)), max(0, min(width, x1))))
        y0, y1 = sorted((max(0, min(height, y0)), max(0, min(height, y1))))
        if x1 - x0 >= 20 and y1 - y0 >= 20:
            boxes.append((x0, y0, x1, y1))
    return boxes


def _iou(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union else 0.0


def clean_boxes(boxes, width: int, height: int):
    """Drop boxes that cannot be cards and duplicates. Returns (boxes, dropped_count)."""
    page_area = float(width * height)
    kept, dropped = [], 0
    for b in sorted(boxes, key=lambda b: -((b[2] - b[0]) * (b[3] - b[1]))):
        area = (b[2] - b[0]) * (b[3] - b[1])
        aspect = max(b[2] - b[0], b[3] - b[1]) / max(1, min(b[2] - b[0], b[3] - b[1]))
        if area < MIN_AREA_FRAC * page_area or area > MAX_AREA_FRAC * page_area or aspect > 3.2:
            dropped += 1
        elif any(_iou(b, k) >= DEDUPE_IOU for k in kept):
            dropped += 1
        else:
            kept.append(b)
    return kept, dropped


def _call(client, jpeg, width, height, page_mm, timeout):
    global _params_mode
    while True:
        try:
            resp = client.with_options(timeout=timeout).messages.create(**_request(jpeg, width, height, page_mm))
            break
        except anthropic.BadRequestError as exc:
            if _params_mode == "full":
                _params_mode = "minimal"
                continue
            raise ExtractionError(f"API rejected the locate request (400): {exc.message}", retryable=False)
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as exc:
            raise ExtractionError(f"API key problem ({exc.status_code}): {exc.message}", retryable=False)
        except anthropic.NotFoundError as exc:
            raise ExtractionError(f"Model not found (404): {exc.message}", retryable=False)
        except anthropic.RateLimitError:
            raise ExtractionError("rate limited (429)")
        except anthropic.APITimeoutError:
            raise ExtractionError("locate request timed out")
        except anthropic.APIConnectionError as exc:
            raise ExtractionError(f"could not reach the Claude API: {exc}")
        except anthropic.APIStatusError as exc:
            raise ExtractionError(f"Claude API error ({exc.status_code})")
    stop = getattr(resp, "stop_reason", None)
    if stop == "refusal":
        raise ExtractionError("the model declined to process this page", retryable=False)
    text = "".join(b.text for b in resp.content if getattr(b, "type", None) == "text")
    if stop == "max_tokens":
        raise ExtractionError("locator response was cut off before the JSON was complete")
    return parse_boxes(text, width, height)


def locate_cards(page: np.ndarray, *, px_per_mm: float | None = None, client=None,
                 deadline: float | None = None, sleep=time.sleep) -> LocateResult:
    """Ask Claude for card bounding boxes on a reduced copy of `page`. Never raises."""
    h, w = page.shape[:2]
    try:
        jpeg, sw, sh, scale = _prepare(page)
    except ExtractionError as exc:
        return LocateResult([], str(exc))
    page_mm = f"{w / px_per_mm:.0f} x {h / px_per_mm:.0f} mm" if px_per_mm else "unknown in size"
    client = client or get_client()
    last = "unknown error"
    for attempt in range(MAX_RETRIES + 1):
        remaining = None if deadline is None else deadline - time.monotonic()
        if remaining is not None and remaining < 20:
            return LocateResult([], "time budget exhausted before the cards could be located"
                                    + (f" (last error: {last})" if attempt else ""))
        timeout = TIMEOUT_SECONDS if remaining is None else max(10.0, min(TIMEOUT_SECONDS, remaining - 10))
        try:
            raw = _call(client, jpeg, sw, sh, page_mm, timeout)
            boxes, dropped = clean_boxes(raw, sw, sh)
            pad = PAD_FRAC * max(sw, sh)
            out = []
            for x0, y0, x1, y1 in boxes:
                out.append((int(max(0, x0 - pad) / scale), int(max(0, y0 - pad) / scale),
                            int(min(sw, x1 + pad) / scale), int(min(sh, y1 + pad) / scale)))
            out = [(a, b, min(w, c), min(h, d)) for a, b, c, d in out]
            note = f"{dropped} implausible/duplicate box(es) ignored" if dropped else ""
            return LocateResult(out, None, note)
        except ExtractionError as exc:
            last = str(exc)
            if not exc.retryable:
                return LocateResult([], last)
        except Exception as exc:  # never take the page down
            last = f"{type(exc).__name__}: {exc}"
        if attempt < MAX_RETRIES:
            sleep(min(8.0, 1.5 * (2 ** attempt)) + random.uniform(0, 0.5) + (3.0 if "429" in last else 0.0))
    return LocateResult([], last)
