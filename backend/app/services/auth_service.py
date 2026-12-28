"""Registration, login, and user-row mapping for Green Campus API v1.

Passwords are hashed with scrypt before any write transaction is opened.
Tokens bind the user's password fingerprint (``ver``) so a reset or password
change invalidates previously issued tokens.
"""
from __future__ import annotations

import hmac
import sqlite3
from datetime import datetime

from app import db
from app.config import Settings
from app.errors import AppError
from app.schemas import AuthResponse, LoginRequest, RegisterRequest, Role, User
from app.security import create_token, hash_password, verify_password
from app.timeutils import to_iso, utc_now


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
    )


def register(
    conn: sqlite3.Connection,
    settings: Settings,
    payload: RegisterRequest,
    now: datetime | None = None,
) -> AuthResponse:
    """Create a user account and return a bearer token + User."""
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
    department = ""

    try:
        with db.tx(conn):
            cursor = conn.execute(
                "INSERT INTO users (name, email, password_hash, role, department, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (
                    payload.name,
                    payload.email,
                    password_hash,
                    payload.role.value,
                    department,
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
        "SELECT id, name, email, role, department, password_hash"
        " FROM users WHERE email = ?",
        (payload.email,),
    ).fetchone()
    if row is None or not verify_password(payload.password, row["password_hash"]):
        raise AppError(401, "unauthorized", "Invalid email or password")

    reference = _reference_now(now)
    token = create_token(int(row["id"]), row["password_hash"], settings, now=reference)
    return AuthResponse(token=token, user=_row_to_user(row))
