import pytest

from cardlib import claude
from fakes import FakeClient, good_json, reply


def run(script, **kw):
    sleeps = []
    client = FakeClient(script)
    res = claude.extract_card(b"png", client=client, sleep=sleeps.append, **kw)
    return res, client, sleeps


def test_success_first_try_sends_one_image_and_prompt():
    res, client, _ = run([good_json()])
    assert res.error is None and res.attempts == 1 and len(client.calls) == 1
    content = client.calls[0]["messages"][0]["content"]
    assert content[0]["type"] == "image" and content[0]["source"]["media_type"] == "image/png"
    assert "character" in content[1]["text"] and "digit by digit" in content[1]["text"]
    assert res.fields["mobile"] == "+63 917 123 4567"


def test_invalid_json_is_retried_then_succeeds():
    res, client, sleeps = run(["not json at all", '{"name": "x"', good_json()])
    assert res.error is None and res.attempts == 3 and len(sleeps) == 2


def test_gives_up_after_three_retries_and_reports_reason():
    res, client, sleeps = run(["garbage"])
    assert res.fields is None and "valid JSON" in res.error
    assert res.attempts == 4 and len(client.calls) == 4 and len(sleeps) == 3   # 1 try + 3 retries


def test_api_errors_are_retried():
    res, _, _ = run([RuntimeError("boom"), good_json()])
    assert res.error is None and res.attempts == 2


def test_truncated_response_is_retried_not_accepted():
    res, _, _ = run([reply('{"name": "Ma', stop_reason="max_tokens"), good_json()])
    assert res.error is None and res.attempts == 2


def test_refusal_is_not_retried():
    res, client, _ = run([reply("", stop_reason="refusal")])
    assert res.fields is None and "declined" in res.error and len(client.calls) == 1


def test_missing_or_wrong_typed_fields_are_rejected():
    res, _, _ = run(['{"name": "x"}'])
    assert "missing fields" in res.error
    res, _, _ = run(['{"name":1,"title":"","company":"","address":"","email":"","mobile":"","phone":"","fax":"","website":"","notes":""}'])
    assert "not a string" in res.error


def test_null_becomes_empty_string_and_fences_are_tolerated():
    fenced = "```json\n" + good_json(fax=None) + "\n```"
    res, _, _ = run([fenced])
    assert res.error is None and res.fields["fax"] == ""


def test_expired_deadline_fails_loudly_without_calling_api():
    import time
    res, client, _ = run([good_json()], deadline=time.monotonic() - 1)
    assert res.fields is None and "time budget" in res.error and client.calls == []


def test_unicode_is_preserved_exactly():
    res, _, _ = run([good_json(name="王小明", company="星辰科技有限公司", address="北京市朝阳区\n建国路88号")])
    assert res.fields["name"] == "王小明" and "\n" in res.fields["address"]
