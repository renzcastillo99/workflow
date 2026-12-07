"""Step 1: render input into high-resolution page images (PyMuPDF at 300 DPI)."""
from __future__ import annotations

from typing import Iterator

import cv2
import numpy as np
import pymupdf

RENDER_DPI = 300           # minimum quality the pipeline promises
MAX_LONG_EDGE_PX = 8000    # only bites on poster-sized pages; keeps memory bounded


class UnsupportedInput(ValueError):
    pass


def is_pdf(data: bytes) -> bool:
    return data[:1024].lstrip().startswith(b"%PDF")


def render_pdf_pages(data: bytes) -> Iterator[tuple[int, np.ndarray]]:
    """Yield (page_number, BGR image) one page at a time (keeps memory low)."""
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:  # corrupt / encrypted
        raise UnsupportedInput(f"Could not open PDF: {exc}") from exc
    with doc:
        if doc.needs_pass:
            raise UnsupportedInput("PDF is password protected")
        for index in range(doc.page_count):
            page = doc.load_page(index)
            long_pts = max(page.rect.width, page.rect.height)
            dpi = RENDER_DPI
            if long_pts / 72.0 * dpi > MAX_LONG_EDGE_PX:
                dpi = MAX_LONG_EDGE_PX / (long_pts / 72.0)
            pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csRGB, alpha=False)
            rgb = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
            yield index + 1, cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


def decode_image(data: bytes) -> np.ndarray:
    img = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise UnsupportedInput("Could not decode image (use PDF, JPG, PNG or WebP)")
    return img
