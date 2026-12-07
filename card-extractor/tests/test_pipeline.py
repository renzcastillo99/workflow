import json

import anthropic
import pytest

from cardlib import claude, pipeline
from fakes import CREDIT_MESSAGE, FakeClient, api_error, good_json
from make_sample import PEOPLE, make_page, page_to_pdf_bytes


def person_json(req):
    """Fake model: reads nothing from the image, but echoes a card per call in call order."""
    return good_json()


def test_end_to_end_page_with_fake_model():
    page, placed = make_page(bg="gray")
    pdf = page_to_pdf_bytes(page)
    client = FakeClient([good_json()])
    out = pipeline.process_upload(pdf, "scan.pdf", page_offset=4, client=client, workers=4)
    assert len(out["rows"]) == 8 and len(client.calls) == 8          # exactly one API call per card
    assert out["pages"][0]["page"] == 5 and out["pages"][0]["cards_detected"] == 8
    assert [r["card"] for r in out["rows"]] == list(range(1, 9))
    # same labelling as the earlier Excel export: file::pageN [rowR-colC]
    assert [r["source_file"] for r in out["rows"]] == [
        f"scan.pdf::page5 [row{r}-col{c}]" for r in range(1, 5) for c in (1, 2)]
    # every call carried exactly one small cropped image, never the full page
    for call in client.calls:
        import base64
        img = call["messages"][0]["content"][0]["source"]["data"]
        assert len(base64.b64decode(img)) < 1_500_000
    # QR decoded by the QR library, not by the model; only QR-bearing cards have it
    qr_rows = [r for r in out["rows"] if r["qr"]]
    assert len(qr_rows) == 4 and all(r["qr"].startswith("https://example.com/card/") for r in qr_rows)
    assert all(r["thumb"] for r in out["rows"])


def test_failed_card_keeps_a_row_with_failure_note():
    page, _ = make_page(bg="gray")
    seq = [good_json()] * 3 + ["junk"] * 4 + [good_json()] * 50     # one card burns all 4 attempts
    out = pipeline.process_upload(page_to_pdf_bytes(page), "scan.pdf", client=FakeClient(seq), workers=1)
    failed = [r for r in out["rows"] if "EXTRACTION FAILED" in r["notes"]]
    assert len(out["rows"]) == 8 and len(failed) == 1
    assert failed[0]["name"] == "" and failed[0]["email"] == ""
    assert "valid JSON" in failed[0]["notes"]


def test_validation_notes_are_added_and_model_notes_preserved():
    page, _ = make_page(bg="black", rows=1)
    bad = good_json(email="maria.acme.com", phone="O917 1234", notes="mobile: last digit could be 3 or 8")
    out = pipeline.process_upload(page_to_pdf_bytes(page), "x.pdf", client=FakeClient([bad]))
    for row in out["rows"]:
        assert "last digit could be 3 or 8" in row["notes"]
        assert "CHECK:" in row["notes"] and "no '@'" in row["notes"] and "letters" in row["notes"]
        assert row["email"] == "maria.acme.com"                       # value is never 'fixed'


def test_blank_page_returns_visible_row_not_nothing():
    import numpy as np, cv2
    blank = np.full((3508, 2480, 3), 255, np.uint8)
    pdf = page_to_pdf_bytes(__import__("PIL.Image", fromlist=["x"]).fromarray(blank))
    client = FakeClient([good_json()])
    out = pipeline.process_upload(pdf, "blank.pdf", client=client)
    assert client.calls == []
    assert len(out["rows"]) == 1 and "NO CARDS DETECTED" in out["rows"][0]["notes"]
    assert out["rows"][0]["source_file"] == "blank.pdf::page1"


def test_multi_page_pdf_numbers_pages_and_standalone_image_works():
    p1, _ = make_page(bg="gray", rows=2)
    p2, _ = make_page(bg="black", rows=3)
    out = pipeline.process_upload(page_to_pdf_bytes(p1, p2), "two.pdf", client=FakeClient([good_json()]))
    assert [p["cards_detected"] for p in out["pages"]] == [4, 6] and len(out["rows"]) == 10
    assert [r["page"] for r in out["rows"]][:5] == [1, 1, 1, 1, 2]

    import cv2, numpy as np
    from make_sample import make_card
    card = cv2.cvtColor(np.array(make_card(PEOPLE[0], True)), cv2.COLOR_RGB2BGR)
    ok, png = cv2.imencode(".png", card)
    out = pipeline.process_upload(png.tobytes(), "card.png", client=FakeClient([good_json()]))
    assert len(out["rows"]) == 1 and out["rows"][0]["qr"].startswith("https://example.com/card/")


def test_credit_error_stops_the_page_after_one_call_instead_of_failing_every_card():
    page, _ = make_page(bg="gray")
    client = FakeClient([api_error(anthropic.BadRequestError, 400, CREDIT_MESSAGE)])
    with pytest.raises(claude.FatalApiError, match="credit balance"):
        pipeline.process_upload(page_to_pdf_bytes(page), "scan.pdf", client=client, workers=1)
    assert len(client.calls) == 1               # the other 7 cards were never sent


def test_usage_and_tidy_are_reported_in_the_result():
    page, _ = make_page(bg="gray", rows=1)
    reply_json = good_json(company="Far Eastern\nElectronic Toll Collection Co., Ltd.", mobile="",
                           phone="+632 8866 7653 | +63 920 9238247", address="Add: 5 Rizal St\nMakati")
    out = pipeline.process_upload(page_to_pdf_bytes(page), "scan.pdf", client=FakeClient([reply_json]), workers=2)
    assert out["usage"]["calls"] == len(out["rows"]) == 2
    row = out["rows"][0]
    assert row["company"] == "Far Eastern Electronic Toll Collection Co., Ltd."
    assert row["phone"] == "+632 8866 7653" and row["mobile"] == "+63 920 9238247"
    assert row["address"] == "5 Rizal St\nMakati" and "CHECK" not in row["notes"]
