"""The AI card locator: a fallback for pages whose card borders OpenCV cannot see."""
import base64
import json
import re

import cv2
import numpy as np
import pytest

import anthropic

from cardlib import claude, detect, locate, pipeline
from fakes import CREDIT_MESSAGE, FakeClient, api_error, good_json
from make_sample import CARD_H, CARD_W, PAGE_W, make_page, page_to_pdf_bytes


def is_locate_request(kwargs):
    return "locate business cards" in kwargs.get("system", "")


def locator_reply(placed):
    """Fake model for the locate call: answers with the true card boxes, in the pixel space of
    whatever reduced image it was shown (the prompt states its width and height)."""
    def respond(kwargs):
        text = kwargs["messages"][0]["content"][1]["text"]
        w, h = map(int, re.search(r"\((\d+) x (\d+) pixels\)", text).groups())
        k = w / PAGE_W
        cards = [{"x0": int((cx - CARD_W / 2) * k), "y0": int((cy - CARD_H / 2) * k),
                  "x1": int((cx + CARD_W / 2) * k), "y1": int((cy + CARD_H / 2) * k)}
                 for cx, cy in (p["center"] for p in placed)]
        return json.dumps({"cards": cards})
    return respond


def router(placed):
    """Locate calls get boxes, per-card calls get a card."""
    loc = locator_reply(placed)
    return lambda kw: loc(kw) if is_locate_request(kw) else good_json()


@pytest.fixture
def locator_on(monkeypatch):
    monkeypatch.delenv("CARD_LOCATOR", raising=False)


@pytest.fixture
def opencv_blind(monkeypatch):
    """Simulate a packed white-on-white page: image analysis finds nothing."""
    monkeypatch.setattr(detect, "detect_cards", lambda page, **kw: detect.Detection(
        [], ["No cards detected on this page (large regions were found but did not look like single cards; "
             "cards may be touching)"], "background"))


def test_locator_finds_cards_that_opencv_cannot(locator_on, opencv_blind):
    page, placed = make_page(bg="white")
    client = FakeClient([router(placed)])
    out = pipeline.process_upload(page_to_pdf_bytes(page), "scan.pdf", page_offset=2, client=client, workers=4, use_locator=True)

    assert len(out["rows"]) == 8
    info = out["pages"][0]
    assert info["strategy"] == "ai-locator" and info["cards_detected"] == 8 and info["page"] == 3
    assert any("Claude located 8 card" in w for w in info["warnings"])      # visible, never silent
    assert [r["source_file"] for r in out["rows"]] == [
        f"scan.pdf::page3 [row{r}-col{c}]" for r in range(1, 5) for c in (1, 2)]

    locate_calls = [c for c in client.calls if is_locate_request(c)]
    card_calls = [c for c in client.calls if not is_locate_request(c)]
    assert len(locate_calls) == 1 and len(card_calls) == 8                  # 1 locate per page, 1 read per card
    # the page copy sent to the locator is reduced...
    src = locate_calls[0]["messages"][0]["content"][0]["source"]
    img = cv2.imdecode(np.frombuffer(base64.b64decode(src["data"]), np.uint8), cv2.IMREAD_COLOR)
    assert max(img.shape[:2]) <= locate.MAX_LONG_EDGE and src["media_type"] == "image/jpeg"
    # ...while each card read gets its own full-resolution crop, never the page
    for call in card_calls:
        data = base64.b64decode(call["messages"][0]["content"][0]["source"]["data"])
        crop = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        assert crop.shape[1] < 0.6 * PAGE_W * 1.5 and crop.shape[1] > 500    # a card, at ~300 DPI, not the page
    assert all(r["thumb"] for r in out["rows"])


def test_locator_is_not_called_when_opencv_is_confident(locator_on):
    page, _ = make_page(bg="gray")
    client = FakeClient([good_json()])
    out = pipeline.process_upload(page_to_pdf_bytes(page), "scan.pdf", client=client, workers=4, use_locator=True)
    assert len(out["rows"]) == 8 and not any(is_locate_request(c) for c in client.calls)
    assert out["pages"][0]["strategy"] != "ai-locator"


def test_locator_can_be_switched_off_per_request_and_globally(locator_on, opencv_blind, monkeypatch):
    page, placed = make_page(bg="white")
    pdf = page_to_pdf_bytes(page)
    client = FakeClient([router(placed)])
    out = pipeline.process_upload(pdf, "scan.pdf", client=client, use_locator=False)
    assert client.calls == [] and "NO CARDS DETECTED" in out["rows"][0]["notes"]   # page never sent
    monkeypatch.setenv("CARD_LOCATOR", "off")
    out = pipeline.process_upload(pdf, "scan.pdf", client=client, use_locator=True)
    assert client.calls == [] and "NO CARDS DETECTED" in out["rows"][0]["notes"]


def test_locator_is_on_by_default_as_a_fallback(locator_on, opencv_blind):
    page, placed = make_page(bg="white")
    client = FakeClient([router(placed)])
    out = pipeline.process_upload(page_to_pdf_bytes(page), "scan.pdf", client=client, workers=4)   # no flag given
    assert len(out["rows"]) == 8 and out["pages"][0]["strategy"] == "ai-locator"


def test_locator_failure_keeps_a_visible_row_and_a_warning(locator_on, opencv_blind):
    page, _ = make_page(bg="white")
    client = FakeClient(["this is not json"])
    out = pipeline.process_upload(page_to_pdf_bytes(page), "scan.pdf", client=client, use_locator=True)
    assert len(out["rows"]) == 1 and "NO CARDS DETECTED" in out["rows"][0]["notes"]
    assert any("AI card locator could not help" in w for w in out["pages"][0]["warnings"])


def test_locator_must_find_more_cards_than_opencv_to_replace_it(locator_on, monkeypatch):
    page, placed = make_page(bg="gray")
    real = detect.detect_cards
    # OpenCV "finds" cards but is unsure (warning): the locator only answers with 2 boxes, so OpenCV stays
    def unsure(p, **kw):
        d = real(p, **kw)
        return detect.Detection(d.cards, ["About 25% of the page looks like unmatched card content"], d.strategy)
    monkeypatch.setattr(detect, "detect_cards", unsure)
    two = lambda kw: (json.dumps({"cards": [{"x0": 50, "y0": 50, "x1": 500, "y1": 330},
                                            {"x0": 600, "y0": 50, "x1": 1050, "y1": 330}]})
                      if is_locate_request(kw) else good_json())
    out = pipeline.process_upload(page_to_pdf_bytes(page), "scan.pdf", client=FakeClient([two]), workers=4, use_locator=True)
    assert len(out["rows"]) == 8 and out["pages"][0]["strategy"] != "ai-locator"


def test_box_parsing_and_cleaning():
    text = json.dumps({"cards": [
        {"x0": 10, "y0": 10, "x1": 500, "y1": 330},
        {"x0": 12, "y0": 12, "x1": 498, "y1": 332},          # duplicate of the first
        {"x0": 520, "y0": 10, "x1": 1000, "y1": 330},
        {"x0": 0, "y0": 0, "x1": 1500, "y1": 2000},          # the whole page: not a card
        {"x0": 700, "y0": 700, "x1": 710, "y1": 705},        # speck
        {"x0": 1200, "y0": 500, "x1": 900, "y1": 100},       # reversed corners are repaired
    ]})
    boxes = locate.parse_boxes(text, 1568, 2200)
    assert len(boxes) == 5                                   # speck dropped at parse time
    cleaned, dropped = locate.clean_boxes(boxes, 1568, 2200)
    assert len(cleaned) == 3 and dropped == 2
    with pytest.raises(locate.ExtractionError):
        locate.parse_boxes("not json at all", 100, 100)
    with pytest.raises(locate.ExtractionError):
        locate.parse_boxes('{"cards": "none"}', 100, 100)
    assert locate.parse_boxes('{"cards": []}', 100, 100) == []


def test_credit_error_in_the_locator_stops_the_run_and_keeps_request_options(locator_on, opencv_blind):
    page, _ = make_page(bg="white")
    client = FakeClient([api_error(anthropic.BadRequestError, 400, CREDIT_MESSAGE)])
    with pytest.raises(claude.FatalApiError, match="credit balance"):
        pipeline.process_upload(page_to_pdf_bytes(page), "scan.pdf", client=client, use_locator=True)
    assert len(client.calls) == 1 and locate._params_mode == "full"      # no card was sent, options untouched
