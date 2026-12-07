import cv2
import numpy as np
import pytest

from cardlib import detect, qr, render
from make_sample import make_page, page_to_pdf_bytes


@pytest.mark.parametrize("bg", ["white", "gray", "black"])
def test_detects_all_eight_cards_on_each_background(bg):
    page, placed = make_page(bg=bg)
    pdf = page_to_pdf_bytes(page)
    (_, img), = list(render.render_pdf_pages(pdf))
    assert max(img.shape[:2]) >= 3400                      # rendered at >= 300 DPI (A4 ~3508 px)
    det = detect.detect_cards(img)
    assert len(det.cards) == 8, (bg, det.strategy, len(det.cards))
    for card in det.cards:
        h, w = card.image.shape[:2]
        assert 1.5 < w / h < 1.95                          # upright landscape card, small pad
        assert not card.notes, card.notes


def test_qr_is_decoded_exactly_per_card():
    page, placed = make_page(bg="gray")
    (_, img), = list(render.render_pdf_pages(page_to_pdf_bytes(page)))
    det = detect.detect_cards(img)
    decoded = [qr.decode_qr(c.image) for c in det.cards]
    expected = [f"https://example.com/card/{p['person'][4].split('@')[0]}" for p in placed]
    for got, p, exp, _c in zip(decoded, placed, expected, det.cards):
        if p["qr"]:
            assert got == [exp], (got, exp)
        else:
            assert got == []


def test_reading_order_is_top_to_bottom_left_to_right():
    page, placed = make_page(bg="white")
    (_, img), = list(render.render_pdf_pages(page_to_pdf_bytes(page)))
    det = detect.detect_cards(img)
    assert [c.index for c in det.cards] == list(range(1, 9))


def test_blank_page_yields_no_cards_not_a_whole_page_crop():
    blank = np.full((3508, 2480, 3), 255, np.uint8)
    det = detect.detect_cards(blank)
    assert det.cards == [] and det.warnings


def test_standalone_single_card_image_falls_back_to_whole_image():
    from make_sample import PEOPLE, make_card
    card = cv2.cvtColor(np.array(make_card(PEOPLE[0], True)), cv2.COLOR_RGB2BGR)
    det = detect.detect_cards(card, whole_image_fallback=True)
    assert len(det.cards) == 1
