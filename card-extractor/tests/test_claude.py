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


# ---- API account problems: stop the run, never silently change the request options ----
import anthropic  # noqa: E402
from types import SimpleNamespace  # noqa: E402

from fakes import CREDIT_MESSAGE, api_error  # noqa: E402


def test_credit_error_is_fatal_and_does_not_change_the_request_options(monkeypatch):
    monkeypatch.setattr(claude, "_params_mode", "full")
    stop = claude.StopSignal()
    res, client, sleeps = run([api_error(anthropic.BadRequestError, 400, CREDIT_MESSAGE)], stop=stop)
    assert res.fatal and res.fields is None and "credit balance" in res.error.lower()
    assert "console.anthropic.com" in res.error                       # tells the user where to fix it
    assert len(client.calls) == 1 and sleeps == [] and stop.is_set() and "credit balance" in stop.reason.lower()
    # the old code flipped the whole server to "minimal" here: no effort setting, no JSON schema, until restart
    assert claude._params_mode == "full"
    assert "output_config" in claude._request_kwargs(b"x", "image/png")


def test_http_402_is_also_a_billing_stop(monkeypatch):
    monkeypatch.setattr(claude, "_params_mode", "full")
    res, client, _ = run([api_error(anthropic.APIStatusError, 402, "payment required")])
    assert res.fatal and len(client.calls) == 1


def test_unsupported_option_400_falls_back_once_to_a_plain_request(monkeypatch):
    monkeypatch.setattr(claude, "_params_mode", "full")
    err = api_error(anthropic.BadRequestError, 400, "output_config.effort: not supported for this model")
    res, client, _ = run([err, good_json()])
    assert res.error is None and len(client.calls) == 2
    assert "output_config" in client.calls[0] and "output_config" not in client.calls[1]
    assert claude._params_mode == "minimal"


def test_other_400_is_not_retried_and_not_a_fallback(monkeypatch):
    monkeypatch.setattr(claude, "_params_mode", "full")
    res, client, _ = run([api_error(anthropic.BadRequestError, 400, "image exceeds 5 MB maximum")])
    assert res.fields is None and not res.fatal and "400" in res.error and len(client.calls) == 1
    assert claude._params_mode == "full"


@pytest.mark.parametrize("cls,status,text,hint", [
    (anthropic.AuthenticationError, 401, "invalid x-api-key", "ANTHROPIC_API_KEY"),
    (anthropic.PermissionDeniedError, 403, "not allowed", "ANTHROPIC_API_KEY"),
    (anthropic.NotFoundError, 404, "model: claude-nope", "CLAUDE_MODEL"),
])
def test_key_and_model_problems_are_fatal(cls, status, text, hint):
    res, client, _ = run([api_error(cls, status, text)])
    assert res.fatal and hint in res.error and len(client.calls) == 1


def test_rate_limit_is_retried_not_fatal():
    res, client, sleeps = run([api_error(anthropic.RateLimitError, 429, "slow down"), good_json()])
    assert res.error is None and not res.fatal and len(client.calls) == 2 and sleeps


def test_a_tripped_stop_signal_skips_the_api_call_entirely():
    stop = claude.StopSignal()
    stop.trip("earlier card hit a billing error")
    res, client, _ = run([good_json()], stop=stop)
    assert res.fatal and client.calls == []


def test_usage_counts_calls_and_tokens():
    usage = claude.Usage()
    r = reply(good_json())
    r.usage = SimpleNamespace(input_tokens=1200, output_tokens=85)
    res, client, _ = run([r], usage=usage)
    assert res.error is None and usage.as_dict() == {"calls": 1, "input_tokens": 1200, "output_tokens": 85}
    run([good_json()], usage=usage)                                   # a reply without usage info still counts the call
    assert usage.as_dict()["calls"] == 2 and usage.as_dict()["input_tokens"] == 1200


def test_a_bad_image_400_never_downgrades_the_server(monkeypatch):
    monkeypatch.setattr(claude, "_params_mode", "full")
    for text in ("messages.0.content.0.image: image format not supported", "Could not process image",
                 "prompt is too long: 250000 tokens"):
        res, client, _ = run([api_error(anthropic.BadRequestError, 400, text)])
        assert res.fields is None and len(client.calls) == 1, text
        assert claude._params_mode == "full", text
