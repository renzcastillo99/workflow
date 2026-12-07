"""Shared-password auth with a stateless, HMAC-signed session cookie.

No database and no accounts: the password lives in the APP_PASSWORD env var.
The cookie holds only an expiry timestamp and a signature, so nothing is stored
server-side. Changing APP_PASSWORD (or SESSION_SECRET) invalidates all sessions.
"""
import hashlib
import hmac
import os
import time
from http.cookies import SimpleCookie

COOKIE_NAME = "cardx_session"
SESSION_TTL_SECONDS = 8 * 3600


class AuthNotConfigured(RuntimeError):
    pass


def _password() -> str:
    pw = os.environ.get("APP_PASSWORD", "")
    if not pw:
        raise AuthNotConfigured("APP_PASSWORD environment variable is not set")
    return pw


def _signing_key() -> bytes:
    # Optional dedicated secret; otherwise derive a key from the password.
    secret = os.environ.get("SESSION_SECRET") or ("cardx-session|" + _password())
    return hashlib.sha256(secret.encode("utf-8")).digest()


def _sign(payload: str) -> str:
    return hmac.new(_signing_key(), payload.encode("utf-8"), hashlib.sha256).hexdigest()


def check_password(candidate: str) -> bool:
    expected = hashlib.sha256(_password().encode("utf-8")).digest()
    given = hashlib.sha256((candidate or "").encode("utf-8")).digest()
    return hmac.compare_digest(expected, given)


def make_token(now: float | None = None) -> str:
    expires = int((now if now is not None else time.time()) + SESSION_TTL_SECONDS)
    return f"{expires}.{_sign(str(expires))}"


def verify_token(token: str | None, now: float | None = None) -> bool:
    if not token or "." not in token:
        return False
    expires_s, _, sig = token.partition(".")
    try:
        expires = int(expires_s)
    except ValueError:
        return False
    if not hmac.compare_digest(sig, _sign(expires_s)):
        return False
    return expires > (now if now is not None else time.time())


def token_from_headers(headers) -> str | None:
    raw = headers.get("Cookie")
    if not raw:
        return None
    jar = SimpleCookie()
    try:
        jar.load(raw)
    except Exception:
        return None
    morsel = jar.get(COOKIE_NAME)
    return morsel.value if morsel else None


def is_authenticated(headers) -> bool:
    try:
        return verify_token(token_from_headers(headers))
    except AuthNotConfigured:
        return False


def session_cookie(token: str, secure: bool) -> str:
    parts = [f"{COOKIE_NAME}={token}", "Path=/", "HttpOnly", "SameSite=Strict",
             f"Max-Age={SESSION_TTL_SECONDS}"]
    if secure:
        parts.append("Secure")
    return "; ".join(parts)


def clear_cookie(secure: bool) -> str:
    parts = [f"{COOKIE_NAME}=", "Path=/", "HttpOnly", "SameSite=Strict", "Max-Age=0"]
    if secure:
        parts.append("Secure")
    return "; ".join(parts)
