"""Step 4: decode QR codes deterministically from the cropped card image.

The vision model is never asked to read QR codes. A dedicated decoder (zxing-cpp)
is used instead of pyzbar because pyzbar needs the native libzbar system library,
which cannot be installed on Vercel's Python runtime. OpenCV's QR detector is used
as a second opinion. The decoded text is returned raw; no link is ever fetched.
"""
from __future__ import annotations

import cv2
import numpy as np
import zxingcpp


def _variants(img: np.ndarray):
    yield img
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    yield gray
    big = cv2.resize(gray, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
    yield big
    yield cv2.adaptiveThreshold(big, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                cv2.THRESH_BINARY, 31, 10)


def decode_qr(img: np.ndarray) -> list[str]:
    """Return the raw text of every QR code found in `img` (BGR), de-duplicated."""
    found: list[str] = []

    def add(text: str | None):
        if text and text not in found:
            found.append(text)

    for variant in _variants(img):
        try:
            for result in zxingcpp.read_barcodes(variant, formats=zxingcpp.BarcodeFormat.QRCode):
                add(result.text)
        except Exception:
            continue
        if found:
            return found

    try:
        detector = cv2.QRCodeDetector()
        ok, texts, _pts, _ = detector.detectAndDecodeMulti(img)
        if ok:
            for text in texts:
                add(text)
    except Exception:
        pass
    return found
