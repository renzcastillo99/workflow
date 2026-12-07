"""Orchestrates render -> detect -> (QR + Claude per card) -> validate for one uploaded file."""
from __future__ import annotations

import base64
import os
import time
from concurrent.futures import ThreadPoolExecutor

import cv2

from . import claude, detect, locate, qr, render, tidy, validate

THUMB_WIDTH = 480


def _encode_for_model(img) -> tuple[bytes, str]:
    ok, buf = cv2.imencode(".png", img)
    if ok and len(buf) <= 4_500_000:
        return buf.tobytes(), "image/png"
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 95])
    return buf.tobytes(), "image/jpeg"


def _thumbnail_b64(img) -> str:
    h, w = img.shape[:2]
    f = min(1.0, THUMB_WIDTH / max(w, 1))
    small = cv2.resize(img, None, fx=f, fy=f, interpolation=cv2.INTER_AREA) if f < 1 else img
    ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 78])
    return base64.b64encode(buf.tobytes()).decode("ascii") if ok else ""


def _join(parts):
    return " | ".join(p for p in parts if p)


def _process_card(crop, filename, page_no, deadline, client, stop=None, usage=None):
    """QR decode + Claude read for one cropped card. Returns one row dict.
    Raises FatalApiError when the API cannot be used at all (no credit, bad key): the run must stop."""
    image_bytes, media_type = _encode_for_model(crop.image)
    qr_texts = qr.decode_qr(crop.image)
    result = claude.extract_card(image_bytes, media_type, client=client, deadline=deadline, stop=stop, usage=usage)
    if result.fatal:
        raise claude.FatalApiError((stop.reason if stop is not None else "") or result.error)

    label = f"{filename}::page{page_no} [row{crop.row}-col{crop.col}]"
    row = {"page": page_no, "card": crop.index, "source_file": label,
           **{k: "" for k in claude.FIELDS}, "qr": " | ".join(qr_texts), "thumb": _thumbnail_b64(crop.image)}
    notes = list(crop.notes)

    if result.fields is None:
        notes.insert(0, f"EXTRACTION FAILED: {result.error}")
    else:
        row.update(tidy.tidy_fields(result.fields))
        model_notes = row.pop("notes", "")
        row["notes"] = ""
        if model_notes.strip():
            notes.append(model_notes.strip())
        issues = validate.validate_row(row)
        if issues:
            notes.append("CHECK: " + "; ".join(issues))
    row["notes"] = _join(notes)
    return row


def _locate_if_needed(page_img, det, px_per_mm, use_locator, client, deadline, stop=None, usage=None):
    """When OpenCV found nothing or was unsure (touching cards, content no card explains), ask the
    AI locator for card boxes. It wins only if it finds MORE cards. Returns (cards, warnings, strategy)."""
    cards, warnings, strategy = det.cards, list(det.warnings), det.strategy
    unsure = (not cards) or bool(warnings) or strategy == "whole-image"
    if not (unsure and locate.enabled(use_locator)):
        return cards, warnings, strategy
    found = locate.locate_cards(page_img, px_per_mm=px_per_mm, client=client, deadline=deadline,
                                stop=stop, usage=usage)
    if found.fatal:
        raise claude.FatalApiError(found.error)
    if found.error:
        warnings.append(f"AI card locator could not help on this page ({found.error})")
        return cards, warnings, strategy
    located = detect.crops_from_boxes(page_img, found.boxes) if found.boxes else []
    if len(located) > len(cards) or (strategy == "whole-image" and located):
        msg = (f"Card borders could not be found automatically here, so Claude located {len(located)} card(s) "
               "on a reduced copy of this page (the cards themselves are still read from their own crops). "
               "Check that the count matches your page")
        if found.note:
            msg += f"; {found.note}"
        return located, [msg], "ai-locator"
    return cards, warnings, strategy


def process_upload(data: bytes, filename: str, *, page_offset: int = 0, client=None,
                   workers: int | None = None, time_budget: float | None = None,
                   use_locator: bool | None = None) -> dict:
    """Process one uploaded file (normally a single PDF page or an image).

    Returns {"filename", "pages": [{"page", "cards_detected", "warnings"}], "rows": [...]}.
    `page_offset` lets the browser, which sends one page at a time, keep real page numbers.
    """
    started = time.monotonic()
    budget = time_budget if time_budget is not None else float(os.environ.get("FUNCTION_TIME_BUDGET", "270"))
    deadline = started + budget
    workers = workers or int(os.environ.get("CLAUDE_CONCURRENCY", "8"))
    stop, usage = claude.StopSignal(), claude.Usage()

    if render.is_pdf(data):
        pages = render.render_pdf_pages(data)
        standalone = False
    else:
        pages = iter([(1, render.decode_image(data))])
        standalone = True

    rows, page_info = [], []
    for local_no, page_img in pages:
        page_no = local_no + page_offset
        det = detect.detect_cards(page_img, whole_image_fallback=standalone)
        # PDF pages are rendered at a known DPI; the A4 long edge (297 mm) gives the page scale
        px_per_mm = None if standalone else max(page_img.shape[:2]) / 297.0
        cards, warnings, strategy = _locate_if_needed(page_img, det, px_per_mm, use_locator, client, deadline,
                                                      stop, usage)
        det = detect.Detection(cards, warnings, strategy)
        page_info.append({"page": page_no, "cards_detected": len(det.cards),
                          "warnings": warnings, "strategy": det.strategy})
        if not det.cards:
            rows.append({"page": page_no, "card": 0, "source_file": f"{filename}::page{page_no}",
                         **{k: "" for k in claude.FIELDS}, "qr": "", "thumb": "",
                         "notes": f"NO CARDS DETECTED on page {page_no}; check this page manually"})
            continue
        with ThreadPoolExecutor(max_workers=max(1, min(workers, len(det.cards)))) as pool:
            futures = [pool.submit(_process_card, c, filename, page_no, deadline, client, stop, usage)
                       for c in det.cards]
            rows.extend(f.result() for f in futures)
        del page_img

    return {"filename": filename, "pages": page_info, "rows": rows, "usage": usage.as_dict(),
            "elapsed_seconds": round(time.monotonic() - started, 1)}
