"""Registration, login, and user-row mapping for Green Campus API v1.

Passwords are hashed with scrypt before any write transaction is opened.
Tokens bind the user's password fingerprint (``ver``) so a reset or password
change invalidates previously issued tokens.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import smtplib
import sqlite3
from datetime import datetime, timedelta
from email.message import EmailMessage

from app import db
from app.config import Settings
from app.errors import AppError
from app.schemas import (
    AuthResponse,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    LoginRequest,
    RegisterRequest,
    ResetPasswordRequest,
    ResetPasswordResponse,
    Role,
    User,
)
from app.security import create_token, hash_password, verify_password
from app.timeutils import parse_iso, to_iso, utc_now

logger = logging.getLogger("greencampus.auth")

RESET_CODE_TTL_MINUTES = 10
MAX_RESET_ATTEMPTS = 5
FORGOT_GENERIC_MESSAGE = (
    "If an account exists for that email, a 6-digit reset code has been issued."
)
INVALID_RESET_CODE_DETAIL = "Invalid or expired reset code"


def _reference_now(now: datetime | None) -> datetime:
    if now is None:
        return utc_now()
    if now.tzinfo is None:
        raise ValueError("an aware datetime is required")
    return now.replace(microsecond=0)


def _row_to_user(row: sqlite3.Row) -> User:
    return User(
        id=int(row["id"]),
        name=row["name"],
        email=row["email"],
        role=Role(row["role"]),
        department=row["department"] or "",
        campus_id=row["campus_id"] or "",
    )


def register(
    conn: sqlite3.Connection,
    settings: Settings,
    payload: RegisterRequest,
    now: datetime | None = None,
) -> AuthResponse:
    """Create a user account and return a bearer token + User."""
    allowed_domains = settings.allowed_email_domains
    if allowed_domains:
        domain = payload.email.rsplit("@", 1)[-1].lower()
        if domain not in allowed_domains:
            raise AppError(
                422,
                "validation_error",
                "Use an official college email address "
                f"({', '.join(allowed_domains)})",
            )

    if payload.role in (Role.admin, Role.staff):
        # Empty server-side ADMIN_CODE fails closed. Constant-time comparison.
        if not settings.admin_code or not hmac.compare_digest(
            (payload.admin_code or "").encode("utf-8"),
            settings.admin_code.encode("utf-8"),
        ):
            raise AppError(403, "forbidden", "Invalid admin code")

    reference = _reference_now(now)
    password_hash = hash_password(payload.password)  # expensive; outside tx()
    created_at = to_iso(reference)
    department = (
        payload.department.value
        if payload.role == Role.staff and payload.department is not None
        else ""
    )
    campus_id = payload.campus_id or ""

    try:
        with db.tx(conn):
            if campus_id:
                existing_campus = conn.execute(
                    "SELECT 1 FROM users WHERE campus_id = ?", (campus_id,)
                ).fetchone()
                if existing_campus is not None:
                    raise AppError(
                        409,
                        "conflict",
                        "This Roll Number / College ID is already registered",
                    )
            cursor = conn.execute(
                "INSERT INTO users"
                " (name, email, password_hash, role, department, campus_id, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    payload.name,
                    payload.email,
                    password_hash,
                    payload.role.value,
                    department,
                    campus_id,
                    created_at,
                ),
            )
            user_id = int(cursor.lastrowid)
    except sqlite3.IntegrityError:
        raise AppError(409, "conflict", "Email is already registered") from None

    token = create_token(user_id, password_hash, settings, now=reference)
    return AuthResponse(
        token=token,
        user=User(
            id=user_id,
            name=payload.name,
            email=payload.email,
            role=payload.role,
            department=department,
            campus_id=campus_id,
        ),
    )


def login(
    conn: sqlite3.Connection,
    settings: Settings,
    payload: LoginRequest,
    now: datetime | None = None,
) -> AuthResponse:
    """Verify credentials and return a bearer token + User.

    Unknown email and wrong password produce the same generic 401.
    """
    row = conn.execute(
        "SELECT id, name, email, role, department, campus_id, password_hash"
        " FROM users WHERE email = ?",
        (payload.email,),
    ).fetchone()
    if row is None or not verify_password(payload.password, row["password_hash"]):
        raise AppError(401, "unauthorized", "Invalid email or password")

    reference = _reference_now(now)
    token = create_token(int(row["id"]), row["password_hash"], settings, now=reference)
    return AuthResponse(token=token, user=_row_to_user(row))


# ----------------------------------------------------------- password reset
def _hash_reset_code(
    user_id: int, email: str, code: str, settings: Settings
) -> str:
    message = f"{user_id}:{email.strip().lower()}:{code}".encode("utf-8")
    key = settings.app_secret_key.encode("utf-8")
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def _send_reset_email(recipient: str, code: str, settings: Settings) -> bool:
    """Best-effort STARTTLS email send; returns False on any failure."""
    host = (settings.smtp_host or "").strip()
    if not host:
        return False
    sender = (settings.smtp_from or settings.smtp_user or "noreply@greencampus.local").strip()
    msg = EmailMessage()
    msg["Subject"] = "Green Campus — Your password reset code"
    msg["From"] = sender
    msg["To"] = recipient
    msg.set_content(
        f"Your 6-digit password reset code is: {code}\n\n"
        f"This code expires in {RESET_CODE_TTL_MINUTES} minutes. "
        "If you did not request a password reset, you can ignore this email."
    )
    try:
        with smtplib.SMTP(host, settings.smtp_port, timeout=5) as server:
            server.ehlo()
            if server.has_extn("starttls"):
                server.starttls()
                server.ehlo()
            if settings.smtp_user and settings.smtp_password:
                server.login(settings.smtp_user, settings.smtp_password)
            server.send_message(msg)
        return True
    except Exception as exc:
        logger.warning("SMTP password reset send failed: %s", type(exc).__name__)
        return False


def forgot_password(
    conn: sqlite3.Connection,
    settings: Settings,
    payload: ForgotPasswordRequest,
    now: datetime | None = None,
) -> ForgotPasswordResponse:
    """Issue a hashed 6-digit reset code without enumerating accounts."""
    reference = _reference_now(now)
    now_iso = to_iso(reference)
    expires_iso = to_iso(reference + timedelta(minutes=RESET_CODE_TTL_MINUTES))

    row = conn.execute(
        "SELECT id, email, role FROM users WHERE email = ?",
        (payload.email,),
    ).fetchone()
    if row is None:
        return ForgotPasswordResponse(
            message=FORGOT_GENERIC_MESSAGE,
            expires_in_minutes=RESET_CODE_TTL_MINUTES,
            preview_code=None,
            delivery="suppressed",
        )

    user_id = int(row["id"])
    user_email = str(row["email"]).strip().lower()
    user_role = row["role"]
    code = f"{secrets.randbelow(1_000_000):06d}"
    code_hash = _hash_reset_code(user_id, user_email, code, settings)

    with db.tx(conn):
        # Invalidate any prior unused reset codes for this user.
        conn.execute(
            "UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
            (now_iso, user_id),
        )
        conn.execute(
            "INSERT INTO password_resets"
            " (user_id, code_hash, expires_at, attempts, used_at, created_at)"
            " VALUES (?, ?, ?, 0, NULL, ?)",
            (user_id, code_hash, expires_iso, now_iso),
        )

    if (settings.smtp_host or "").strip():
        _send_reset_email(user_email, code, settings)
        return ForgotPasswordResponse(
            message=FORGOT_GENERIC_MESSAGE,
            expires_in_minutes=RESET_CODE_TTL_MINUTES,
            preview_code=None,
            delivery="smtp",
        )

    if settings.demo_reset_preview and user_role != Role.admin.value:
        return ForgotPasswordResponse(
            message=FORGOT_GENERIC_MESSAGE,
            expires_in_minutes=RESET_CODE_TTL_MINUTES,
            preview_code=code,
            delivery="demo_preview",
        )

    return ForgotPasswordResponse(
        message=FORGOT_GENERIC_MESSAGE,
        expires_in_minutes=RESET_CODE_TTL_MINUTES,
        preview_code=None,
        delivery="suppressed",
    )


def reset_password(
    conn: sqlite3.Connection,
    settings: Settings,
    payload: ResetPasswordRequest,
    now: datetime | None = None,
) -> ResetPasswordResponse:
    """Verify the 6-digit code and rotate the user's password hash & tokens."""
    reference = _reference_now(now)
    now_iso = to_iso(reference)

    # Hash before entering tx() so SQLite is never locked during scrypt.
    new_hash = hash_password(payload.new_password)
    invalid_error: AppError | None = None

    with db.tx(conn):
        user_row = conn.execute(
            "SELECT id, email FROM users WHERE email = ?",
            (payload.email,),
        ).fetchone()
        if user_row is None:
            invalid_error = AppError(400, "bad_request", INVALID_RESET_CODE_DETAIL)
        else:
            user_id = int(user_row["id"])
            user_email = str(user_row["email"]).strip().lower()
            reset_row = conn.execute(
                """
                SELECT id, code_hash, expires_at, attempts
                FROM password_resets
                WHERE user_id = ? AND used_at IS NULL
                ORDER BY id DESC
                LIMIT 1
                """,
                (user_id,),
            ).fetchone()
            if reset_row is None:
                invalid_error = AppError(400, "bad_request", INVALID_RESET_CODE_DETAIL)
            else:
                reset_id = int(reset_row["id"])
                attempts = int(reset_row["attempts"])
                expires_at = parse_iso(reset_row["expires_at"])
                if attempts >= MAX_RESET_ATTEMPTS or reference > expires_at:
                    conn.execute(
                        "UPDATE password_resets SET used_at = ? WHERE id = ?",
                        (now_iso, reset_id),
                    )
                    invalid_error = AppError(
                        400, "bad_request", INVALID_RESET_CODE_DETAIL
                    )
                else:
                    expected_hash = _hash_reset_code(
                        user_id, user_email, payload.code, settings
                    )
                    if not hmac.compare_digest(expected_hash, reset_row["code_hash"]):
                        next_attempts = attempts + 1
                        if next_attempts >= MAX_RESET_ATTEMPTS:
                            conn.execute(
                                "UPDATE password_resets SET attempts = ?, used_at = ? WHERE id = ?",
                                (next_attempts, now_iso, reset_id),
                            )
                        else:
                            conn.execute(
                                "UPDATE password_resets SET attempts = ? WHERE id = ?",
                                (next_attempts, reset_id),
                            )
                        invalid_error = AppError(
                            400, "bad_request", INVALID_RESET_CODE_DETAIL
                        )
                    else:
                        # Match: update password hash (rotates Bearer token `ver`) and consume all codes.
                        conn.execute(
                            "UPDATE users SET password_hash = ? WHERE id = ?",
                            (new_hash, user_id),
                        )
                        conn.execute(
                            "UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
                            (now_iso, user_id),
                        )

    if invalid_error is not None:
        raise invalid_error

    return ResetPasswordResponse(
        message="Password updated. Please sign in with your new password."
    )
