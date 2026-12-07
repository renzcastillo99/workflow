"""Step 2: find every business card on a page and crop each into its own image.

Two independent strategies are run and the one that yields more plausible cards wins:

  A. background difference - good for cards on a scanner bed / contrasting background
  B. edge detection        - good for white cards on a white page (faint edges/shadows)

Candidates are filtered by area, aspect ratio and rectangularity, de-duplicated, then
straightened with a perspective warp so each card is upright and tightly cropped.
Nothing is ever sent to the model unless it was cropped here first.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import cv2
import numpy as np

WORK_LONG_EDGE = 1400          # contour search runs on a downscaled copy for speed
MIN_AREA_FRAC = 0.008          # smaller than ~0.8% of the page is not a card
MAX_AREA_FRAC = 0.45           # on a multi-card page a 'card' this big is a merged blob, not a card
MAX_AREA_FRAC_SINGLE = 0.92    # a standalone single-card image may legitimately fill the frame
ASPECT_RANGE = (1.2, 2.4)      # business cards are ~1.5-1.8:1 (and the inverse if upright)
MIN_RECTANGULARITY = 0.80      # contour area / min-area-rect area
PAD_FRAC = 0.025               # outward margin so text near the edge is never clipped
MAX_CROP_LONG_EDGE = 2400
LOW_RES_LONG_EDGE = 600
MERGED_AREA_RATIO = 1.8
EDGE_CLOSE_FRACS = (0.004, 0.008, 0.016)
SPLIT_CORE_FRAC = 0.6          # watershed seeds: pixels deeper than 60% of a blob's max depth
TOUCHING_AREA_RATIO = 1.6      # a rejected region this much bigger than a card is likely touching cards
UNCOVERED_WARN_FRAC = 0.025    # warn when >2.5% of the page is content that no detected card explains


@dataclass
class CardCrop:
    image: np.ndarray
    index: int
    notes: list[str] = field(default_factory=list)
    row: int = 1          # 1-based grid position on the page (reading order)
    col: int = 1


@dataclass
class Detection:
    cards: list[CardCrop]
    warnings: list[str]
    strategy: str


def _order_corners(pts: np.ndarray) -> np.ndarray:
    """Order 4 points as tl, tr, br, bl (keeps the card as placed on the page)."""
    pts = pts.astype(np.float32)
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).ravel()      # y - x
    return np.array([pts[np.argmin(s)], pts[np.argmin(d)],
                     pts[np.argmax(s)], pts[np.argmax(d)]], dtype=np.float32)


def _find_contours(mask: np.ndarray):
    found = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    return found[0] if len(found) == 2 else found[1]


def _mask_background_diff(small: np.ndarray) -> np.ndarray | None:
    h, w = small.shape[:2]
    strip = max(4, int(0.015 * max(h, w)))
    border = np.concatenate([
        small[:strip].reshape(-1, 3), small[-strip:].reshape(-1, 3),
        small[:, :strip].reshape(-1, 3), small[:, -strip:].reshape(-1, 3)])
    bg = np.median(border, axis=0).astype(np.uint8)
    diff = cv2.absdiff(small, np.full_like(small, bg)).max(axis=2)
    diff = cv2.GaussianBlur(diff, (5, 5), 0)
    if diff.max() < 25:
        return None
    otsu, _ = cv2.threshold(diff, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    _, mask = cv2.threshold(diff, max(otsu, 18), 255, cv2.THRESH_BINARY)
    k = max(3, int(0.006 * max(h, w))) | 1
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)))
    return mask


def _mask_edges(small: np.ndarray, close_frac: float) -> np.ndarray:
    gray = cv2.GaussianBlur(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), (5, 5), 0)
    edges = cv2.Canny(gray, 20, 60)
    h, w = small.shape[:2]
    k = max(5, int(close_frac * max(h, w))) | 1
    edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=2)
    edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    # fill closed outlines so each card becomes a solid blob
    filled = np.zeros_like(edges)
    for c in _find_contours(edges):
        cv2.drawContours(filled, [c], -1, 255, thickness=cv2.FILLED)
    return filled


def _split_touching(mask: np.ndarray) -> list[np.ndarray]:
    """Split blobs joined by thin necks (touching/near-touching cards) with a distance-transform
    seeded watershed. Returns one contour per resulting region."""
    mask = (mask > 0).astype(np.uint8) * 255
    dist = cv2.distanceTransform(mask, cv2.DIST_L2, 5)
    n, labels = cv2.connectedComponents(mask)
    cores = np.zeros(mask.shape, np.uint8)
    for lab in range(1, n):
        comp = labels == lab
        depth = float(dist[comp].max())
        if depth < 3:
            continue
        cores[comp & (dist > SPLIT_CORE_FRAC * depth)] = 255
    n_cores, seeds = cv2.connectedComponents(cores)
    markers = seeds.astype(np.int32) + 1          # 1 = background, 2.. = card seeds
    markers[mask == 0] = 1
    markers[(mask > 0) & (cores == 0)] = 0        # unknown: let the watershed decide
    cv2.watershed(cv2.cvtColor(mask, cv2.COLOR_GRAY2BGR), markers)
    contours = []
    for lab in range(2, n_cores + 1):
        region = (markers == lab).astype(np.uint8) * 255
        found = _find_contours(region)
        if found:
            contours.append(max(found, key=cv2.contourArea))
    return contours


def _candidates(mask: np.ndarray, page_area: float, max_frac: float):
    """Return ([(box_pts(4x2 float), area, rectangularity)], [areas of big rejected regions])."""
    out, rejected = [], []
    for c in _split_touching(mask):
        area = cv2.contourArea(c)
        if area < MIN_AREA_FRAC * page_area:
            continue
        if area > max_frac * page_area:
            rejected.append(area)          # oversize blob: never treated as one card
            continue
        (cx, cy), (rw, rh), _ = cv2.minAreaRect(c)
        if min(rw, rh) < 1:
            continue
        aspect = max(rw, rh) / min(rw, rh)
        rect_fill = area / (rw * rh)
        if not (ASPECT_RANGE[0] <= aspect <= ASPECT_RANGE[1]) or rect_fill < MIN_RECTANGULARITY:
            rejected.append(area)
            continue
        box = cv2.boxPoints(cv2.minAreaRect(c))
        out.append((box, area, rect_fill))
    return _suppress_nested(out), rejected


def _suppress_nested(cands):
    """Drop a candidate mostly contained inside a larger one (logos, inner frames)."""
    cands = sorted(cands, key=lambda c: -c[1])
    kept = []
    for cand in cands:
        mask_c = None
        nested = False
        for big in kept:
            x0, y0 = np.minimum(cand[0].min(axis=0), big[0].min(axis=0))
            x1, y1 = np.maximum(cand[0].max(axis=0), big[0].max(axis=0))
            w, h = int(x1 - x0) + 2, int(y1 - y0) + 2
            m1 = np.zeros((h, w), np.uint8)
            m2 = np.zeros((h, w), np.uint8)
            cv2.fillPoly(m1, [np.round(cand[0] - [x0, y0]).astype(np.int32)], 1)
            cv2.fillPoly(m2, [np.round(big[0] - [x0, y0]).astype(np.int32)], 1)
            inter = int(np.logical_and(m1, m2).sum())
            if inter / max(1, int(m1.sum())) > 0.7:
                nested = True
                break
        if not nested:
            kept.append(cand)
    return kept


def _uncovered_fraction(mask: np.ndarray, accepted) -> float:
    """Share of the page that is 'content' in `mask` but outside every accepted card."""
    covered = np.zeros(mask.shape, np.uint8)
    for box, _area, _fill in accepted:
        cv2.fillPoly(covered, [np.round(box).astype(np.int32)], 255)
    covered = cv2.dilate(covered, np.ones((9, 9), np.uint8))
    leftover = ((mask > 0) & (covered == 0)).astype(np.uint8) * 255
    # thin slivers (shadows, card borders) are not missed cards; a missed card is a fat blob
    leftover = cv2.morphologyEx(leftover, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (15, 15)))
    return float(np.count_nonzero(leftover)) / mask.size


def _warp(page: np.ndarray, box_small: np.ndarray, scale: float) -> np.ndarray:
    quad = _order_corners(box_small) / scale
    center = quad.mean(axis=0)
    w_est = max(np.linalg.norm(quad[1] - quad[0]), np.linalg.norm(quad[2] - quad[3]))
    h_est = max(np.linalg.norm(quad[3] - quad[0]), np.linalg.norm(quad[2] - quad[1]))
    pad = PAD_FRAC * max(w_est, h_est) + 4
    # push every corner outward from the centre by `pad` pixels
    vec = quad - center
    norm = np.linalg.norm(vec, axis=1, keepdims=True)
    quad = quad + vec / np.maximum(norm, 1e-6) * pad
    W = int(round(max(np.linalg.norm(quad[1] - quad[0]), np.linalg.norm(quad[2] - quad[3]))))
    H = int(round(max(np.linalg.norm(quad[3] - quad[0]), np.linalg.norm(quad[2] - quad[1]))))
    dst = np.array([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]], dtype=np.float32)
    M = cv2.getPerspectiveTransform(quad.astype(np.float32), dst)
    crop = cv2.warpPerspective(page, M, (W, H), flags=cv2.INTER_CUBIC,
                               borderMode=cv2.BORDER_REPLICATE)
    long_edge = max(crop.shape[:2])
    if long_edge > MAX_CROP_LONG_EDGE:
        f = MAX_CROP_LONG_EDGE / long_edge
        crop = cv2.resize(crop, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
    return crop


def _reading_order(items):
    """Sort items into rows (top to bottom) then left to right.
    Returns (sorted_items, [(row, col), ...]) with 1-based grid positions."""
    if not items:
        return items, []
    centers = [b[0].mean(axis=0) for b in items]
    heights = [np.ptp(b[0][:, 1]) for b in items]
    tol = 0.5 * float(np.median(heights))
    order = sorted(range(len(items)), key=lambda i: centers[i][1])
    rows, current = [], [order[0]]
    for i in order[1:]:
        if abs(centers[i][1] - np.mean([centers[j][1] for j in current])) <= tol:
            current.append(i)
        else:
            rows.append(current)
            current = [i]
    rows.append(current)
    result, positions = [], []
    for r, row in enumerate(rows, start=1):
        for c, i in enumerate(sorted(row, key=lambda i: centers[i][0]), start=1):
            result.append(items[i])
            positions.append((r, c))
    return result, positions


def detect_cards(page: np.ndarray, *, whole_image_fallback: bool = False) -> Detection:
    """Find and crop all cards on `page` (BGR). Never returns the page itself as a 'card'
    unless `whole_image_fallback` is set (used only for standalone single-card images)."""
    h, w = page.shape[:2]
    max_frac = MAX_AREA_FRAC_SINGLE if whole_image_fallback else MAX_AREA_FRAC
    scale = min(1.0, WORK_LONG_EDGE / max(h, w))
    small = cv2.resize(page, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else page
    page_area = float(small.shape[0] * small.shape[1])

    results, rejected_by, masks = {}, {}, {}
    mask_a = _mask_background_diff(small)
    if mask_a is not None:
        masks["background"] = mask_a
        results["background"], rejected_by["background"] = _candidates(mask_a, page_area, max_frac)
    # Edge strategy at several closing sizes: too small leaves open outlines (faint edges),
    # too large merges neighbouring cards. Merged blobs fail the aspect/area filters, so the
    # size that finds the most valid cards wins.
    for frac in EDGE_CLOSE_FRACS:
        name = f"edges-{frac}"
        masks[name] = _mask_edges(small, frac)
        results[name], rejected_by[name] = _candidates(masks[name], page_area, max_frac)

    def quality(name):
        c = results.get(name, [])
        return (len(c), float(np.mean([x[2] for x in c])) if c else 0.0)

    strategy = max(results, key=quality) if results else "none"
    chosen = results.get(strategy, [])
    warnings: list[str] = []

    if not chosen:
        if whole_image_fallback:
            crop = page
            crop_notes = ["Card boundaries not detected; the whole image was treated as one card"]
            cards = [CardCrop(image=crop, index=1, notes=crop_notes)]
            return Detection(cards, warnings, "whole-image")
        msg = "No cards detected on this page"
        if any(rejected_by.get(strategy, [])):
            msg += " (large regions were found but did not look like single cards; cards may be touching)"
        return Detection([], [msg], strategy)

    ordered, positions = _reading_order(chosen)
    areas = [c[1] for c in ordered]
    median_area = float(np.median(areas))
    touching = [a for a in rejected_by.get(strategy, []) if a >= TOUCHING_AREA_RATIO * median_area]
    if touching:
        warnings.append(f"{len(touching)} large region(s) look like touching cards that could not be "
                        "separated and were skipped; leave a small gap between cards when scanning")
    elif masks:
        # independent check: content that the background-difference mask sees but no card explains
        gap = _uncovered_fraction(masks.get("background", masks[strategy]), chosen)
        if gap > UNCOVERED_WARN_FRAC:
            warnings.append(f"About {gap * 100:.0f}% of the page looks like card content that was not matched "
                            "to a detected card; a card may have been missed or merged. Check the card count")
    cards = []
    for i, (box, area, _fill) in enumerate(ordered, start=1):
        crop = _warp(page, box, scale)
        notes = []
        if len(ordered) >= 3 and area > MERGED_AREA_RATIO * median_area:
            notes.append(f"Crop is {area / median_area:.1f}x the typical card size; "
                         "it may contain more than one card")
        if max(crop.shape[:2]) < LOW_RES_LONG_EDGE:
            notes.append(f"Low-resolution crop ({crop.shape[1]}x{crop.shape[0]} px); "
                         "small text may be misread")
        cards.append(CardCrop(image=crop, index=i, notes=notes, row=positions[i - 1][0], col=positions[i - 1][1]))
    return Detection(cards, warnings, strategy)


def crops_from_boxes(page: np.ndarray, boxes) -> list[CardCrop]:
    """Crop axis-aligned boxes (x0, y0, x1, y1 in page pixels), e.g. from the AI locator, into
    CardCrops in reading order. The crops come from the full-resolution page."""
    items = []
    for x0, y0, x1, y1 in boxes:
        pts = np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], dtype=np.float32)
        items.append((pts, float((x1 - x0) * (y1 - y0)), 1.0))
    ordered, positions = _reading_order(items)
    cards = []
    for i, (pts, _area, _fill) in enumerate(ordered, start=1):
        x0, y0 = int(pts[:, 0].min()), int(pts[:, 1].min())
        x1, y1 = int(pts[:, 0].max()), int(pts[:, 1].max())
        crop = page[y0:y1, x0:x1].copy()
        long_edge = max(crop.shape[:2])
        if long_edge > MAX_CROP_LONG_EDGE:
            f = MAX_CROP_LONG_EDGE / long_edge
            crop = cv2.resize(crop, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
        notes = []
        if long_edge < LOW_RES_LONG_EDGE:
            notes.append(f"Low-resolution crop ({crop.shape[1]}x{crop.shape[0]} px); small text may be misread")
        cards.append(CardCrop(image=crop, index=i, notes=notes, row=positions[i - 1][0], col=positions[i - 1][1]))
    return cards
