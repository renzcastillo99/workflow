"""Orchestrates render -> detect -> (QR + Claude per card) -> validate for one uploaded file."""
from __future__ import annotations

import base64
import os
import time
from concurrent.futures import ThreadPoolExecutor

import cv2

from . import claude, detect, qr, render, validate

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


def _process_card(crop, filename, page_no, deadline, client):
    """QR decode + Claude read for one cropped card. Returns one row dict."""
    image_bytes, media_type = _encode_for_model(crop.image)
    qr_texts = qr.decode_qr(crop.image)
    result = claude.extract_card(image_bytes, media_type, client=client, deadline=deadline)

    label = f"{filename}::page{page_no} [row{crop.row}-col{crop.col}]"
    row = {"page": page_no, "card": crop.index, "source_file": label,
           **{k: "" for k in claude.FIELDS}, "qr": " | ".join(qr_texts), "thumb": _thumbnail_b64(crop.image)}
    notes = list(crop.notes)

    if result.fields is None:
        notes.insert(0, f"EXTRACTION FAILED: {result.error}")
    else:
        row.update(result.fields)
        model_notes = row.pop("notes", "")
        row["notes"] = ""
        if model_notes.strip():
            notes.append(model_notes.strip())
        issues = validate.validate_row(row)
        if issues:
            notes.append("CHECK: " + "; ".join(issues))
    row["notes"] = _join(notes)
    return row


def process_upload(data: bytes, filename: str, *, page_offset: int = 0, client=None,
                   workers: int | None = None, time_budget: float | None = None) -> dict:
    """Process one uploaded file (normally a single PDF page or an image).

    Returns {"filename", "pages": [{"page", "cards_detected", "warnings"}], "rows": [...]}.
    `page_offset` lets the browser, which sends one page at a time, keep real page numbers.
    """
    started = time.monotonic()
    budget = time_budget if time_budget is not None else float(os.environ.get("FUNCTION_TIME_BUDGET", "270"))
    deadline = started + budget
    workers = workers or int(os.environ.get("CLAUDE_CONCURRENCY", "8"))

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
        warnings = list(det.warnings)
        page_info.append({"page": page_no, "cards_detected": len(det.cards),
                          "warnings": warnings, "strategy": det.strategy})
        if not det.cards:
            rows.append({"page": page_no, "card": 0, "source_file": f"{filename}::page{page_no}",
                         **{k: "" for k in claude.FIELDS}, "qr": "", "thumb": "",
                         "notes": f"NO CARDS DETECTED on page {page_no}; check this page manually"})
            continue
        with ThreadPoolExecutor(max_workers=max(1, min(workers, len(det.cards)))) as pool:
            futures = [pool.submit(_process_card, c, filename, page_no, deadline, client) for c in det.cards]
            rows.extend(f.result() for f in futures)
        del page_img

    return {"filename": filename, "pages": page_info, "rows": rows,
            "elapsed_seconds": round(time.monotonic() - started, 1)}
