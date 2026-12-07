import pytest

from cardlib import auth


@pytest.fixture(autouse=True)
def env(monkeypatch):
    monkeypatch.setenv("APP_PASSWORD", "correct horse")
    monkeypatch.delenv("SESSION_SECRET", raising=False)


def test_password_check():
    assert auth.check_password("correct horse")
    assert not auth.check_password("correct horsE") and not auth.check_password("")


def test_token_roundtrip_expiry_and_tampering():
    t = auth.make_token(now=1000)
    assert auth.verify_token(t, now=1001)
    assert not auth.verify_token(t, now=1000 + auth.SESSION_TTL_SECONDS + 1)
    exp, sig = t.split(".")
    assert not auth.verify_token(f"{int(exp) + 99999}.{sig}", now=1001)
    assert not auth.verify_token(None) and not auth.verify_token("junk") and not auth.verify_token("a.b")


def test_changing_password_invalidates_sessions(monkeypatch):
    t = auth.make_token()
    monkeypatch.setenv("APP_PASSWORD", "something else")
    assert not auth.verify_token(t)


def test_unconfigured_fails_closed(monkeypatch):
    monkeypatch.delenv("APP_PASSWORD")
    assert auth.is_authenticated({"Cookie": f"{auth.COOKIE_NAME}=1.2"}) is False
    with pytest.raises(auth.AuthNotConfigured):
        auth.check_password("x")


def test_cookie_header_parsing_and_flags():
    t = auth.make_token()
    assert auth.token_from_headers({"Cookie": f"a=b; {auth.COOKIE_NAME}={t}"}) == t
    assert auth.is_authenticated({"Cookie": f"{auth.COOKIE_NAME}={t}"})
    c = auth.session_cookie(t, secure=True)
    assert "HttpOnly" in c and "Secure" in c and "SameSite=Strict" in c
    assert "Secure" not in auth.session_cookie(t, secure=False)
