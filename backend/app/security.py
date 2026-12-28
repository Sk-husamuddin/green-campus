"""Password hashing and bearer tokens using only the Python standard library.

Passwords: hashlib.scrypt with a random per-password salt; encoded as
``scrypt$n$r$p$salt_b64$dk_b64`` (base64url, no padding).

Tokens: ``v1.<payload_b64>.<sig_b64>`` where sig is HMAC-SHA256 over
``v1.<payload_b64>`` and payload is compact JSON with claims
``{"sub": user_id, "ver": password_fingerprint, "iat": unix, "exp": unix}``.
The ``ver`` claim binds a token to the user's current password hash, so a
reset (fresh salts) or password change invalidates old tokens.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import secrets
import time
from dataclasses import dataclass
from datetime import datetime

from app.config import Settings
from app.errors import AppError

TOKEN_VERSION = "v1"

# scrypt parameters (2**14 uses ~16 MiB, tens of milliseconds on typical laptops).
SCRYPT_N = 2**14
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_DKLEN = 64
SALT_BYTES = 16
_MAX_SCRYPT_N = 2**20
_MAX_SCRYPT_MEMORY = 2**26  # 128 * n * r upper bound (~64 MiB) for stored hashes

_UNAUTHORIZED_HEADERS = {"WWW-Authenticate": "Bearer"}


def _b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64u_decode(text: str) -> bytes:
    if not isinstance(text, str) or not text:
        raise ValueError("empty base64url value")
    padded = text + "=" * (-len(text) % 4)
    return base64.b64decode(padded.encode("ascii"), altchars=b"-_", validate=True)


# ------------------------------------------------------------------ passwords
def hash_password(password: str) -> str:
    if not isinstance(password, str):
        raise TypeError("password must be a string")
    salt = secrets.token_bytes(SALT_BYTES)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_DKLEN,
    )
    return (
        f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}"
        f"${_b64u_encode(salt)}${_b64u_encode(derived)}"
    )


def verify_password(password: str, encoded: str) -> bool:
    """Constant-time verification; any malformed hash returns False."""
    if not isinstance(password, str) or not isinstance(encoded, str):
        return False
    try:
        scheme, n_s, r_s, p_s, salt_s, dk_s = encoded.split("$")
        if scheme != "scrypt":
            return False
        n, r, p = int(n_s), int(r_s), int(p_s)
        if n < 2 or n > _MAX_SCRYPT_N or (n & (n - 1)) != 0:
            return False
        if r < 1 or p < 1 or 128 * n * r > _MAX_SCRYPT_MEMORY:
            return False
        salt = _b64u_decode(salt_s)
        expected = _b64u_decode(dk_s)
        if not salt or not expected:
            return False
        actual = hashlib.scrypt(
            password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=len(expected)
        )
    except (ValueError, TypeError, binascii.Error, UnicodeError):
        return False
    return hmac.compare_digest(actual, expected)


def password_fingerprint(password_hash: str) -> str:
    """Short, non-reversible fingerprint embedded in tokens as ``ver``."""
    return hashlib.sha256(password_hash.encode("utf-8")).hexdigest()[:16]


# --------------------------------------------------------------------- tokens
@dataclass(frozen=True)
class TokenClaims:
    sub: int
    ver: str
    iat: int
    exp: int


def _unauthorized(detail: str = "Invalid or expired token") -> AppError:
    return AppError(401, "unauthorized", detail, headers=dict(_UNAUTHORIZED_HEADERS))


def _now_ts(now: datetime | None) -> int:
    if now is None:
        return int(time.time())
    if now.tzinfo is None:
        raise ValueError("an aware datetime is required")
    return int(now.timestamp())


def _sign(signing_input: str, secret: str) -> str:
    digest = hmac.new(
        secret.encode("utf-8"), signing_input.encode("ascii"), hashlib.sha256
    ).digest()
    return _b64u_encode(digest)


def create_token(
    user_id: int,
    password_hash: str,
    settings: Settings,
    now: datetime | None = None,
) -> str:
    iat = _now_ts(now)
    payload = {
        "sub": int(user_id),
        "ver": password_fingerprint(password_hash),
        "iat": iat,
        "exp": iat + settings.token_ttl_minutes * 60,
    }
    payload_b64 = _b64u_encode(
        json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    signing_input = f"{TOKEN_VERSION}.{payload_b64}"
    return f"{signing_input}.{_sign(signing_input, settings.app_secret_key)}"


def decode_token(
    token: str,
    settings: Settings,
    *,
    expected_ver: str | None = None,
    now: datetime | None = None,
) -> TokenClaims:
    """Verify signature and expiry, returning claims or raising 401 AppError.

    Pass ``expected_ver=password_fingerprint(user.password_hash)`` after loading
    the user row to reject tokens invalidated by reset/password change.
    """
    try:
        if not isinstance(token, str):
            raise ValueError("token must be a string")
        parts = token.split(".")
        if len(parts) != 3:
            raise ValueError("malformed token")
        version, payload_b64, signature_b64 = parts
        if version != TOKEN_VERSION:
            raise ValueError("unsupported token version")
        signing_input = f"{version}.{payload_b64}"
        expected_sig = _sign(signing_input, settings.app_secret_key)
        if not hmac.compare_digest(signature_b64, expected_sig):
            raise ValueError("bad signature")
        payload = json.loads(_b64u_decode(payload_b64).decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("payload must be an object")
        sub = payload.get("sub")
        ver = payload.get("ver")
        iat = payload.get("iat")
        exp = payload.get("exp")
        if type(sub) is not int or sub < 1:
            raise ValueError("bad sub")
        if not isinstance(ver, str) or not ver:
            raise ValueError("bad ver")
        if type(iat) is not int or type(exp) is not int:
            raise ValueError("bad timestamps")
        if exp <= _now_ts(now):
            raise ValueError("token expired")
        claims = TokenClaims(sub=sub, ver=ver, iat=iat, exp=exp)
    except AppError:
        raise
    except (
        ValueError,
        TypeError,
        UnicodeError,
        binascii.Error,
        OverflowError,
    ):
        raise _unauthorized() from None

    if expected_ver is not None and not hmac.compare_digest(claims.ver, expected_ver):
        raise _unauthorized("Token is no longer valid for this account")
    return claims
