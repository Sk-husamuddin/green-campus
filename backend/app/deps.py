"""FastAPI dependencies: per-request DB connection and auth guards.

``get_current_user`` validates a case-insensitive ``Bearer`` token, loads the
user by ``sub``, and checks the token's ``ver`` against the current password
fingerprint in constant time. Every failure is a 401 with
``WWW-Authenticate: Bearer``. ``require_admin`` builds on it and returns 403
for non-admin roles.
"""
from __future__ import annotations

import hmac
import sqlite3
from collections.abc import Iterator
from dataclasses import dataclass

from fastapi import Depends, Request

from app import db
from app.config import Settings
from app.errors import AppError
from app.schemas import Role
from app.security import decode_token, password_fingerprint


@dataclass(frozen=True)
class CurrentUser:
    id: int
    name: str
    email: str
    role: Role
    department: str = ""
    campus_id: str = ""


def _unauthorized(detail: str = "Invalid or expired token") -> AppError:
    return AppError(
        401,
        "unauthorized",
        detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_db(request: Request) -> Iterator[sqlite3.Connection]:
    """Yield a per-request SQLite connection and always close it."""
    settings: Settings = request.app.state.settings
    conn = db.connect(settings.database_path)
    try:
        yield conn
    finally:
        conn.close()


def get_current_user(
    request: Request,
    conn: sqlite3.Connection = Depends(get_db),
) -> CurrentUser:
    """Resolve the authenticated user or raise 401 with a Bearer challenge."""
    settings: Settings = request.app.state.settings
    header = request.headers.get("authorization")
    if not header:
        raise _unauthorized()
    parts = header.strip().split()
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1]:
        raise _unauthorized()

    claims = decode_token(parts[1], settings)
    row = conn.execute(
        "SELECT id, name, email, role, department, campus_id, password_hash"
        " FROM users WHERE id = ?",
        (claims.sub,),
    ).fetchone()
    if row is None:
        raise _unauthorized()

    expected_ver = password_fingerprint(row["password_hash"])
    if not hmac.compare_digest(
        claims.ver.encode("utf-8"), expected_ver.encode("utf-8")
    ):
        raise _unauthorized("Token is no longer valid for this account")

    return CurrentUser(
        id=int(row["id"]),
        name=row["name"],
        email=row["email"],
        role=Role(row["role"]),
        department=row["department"] or "",
        campus_id=row["campus_id"] or "",
    )


def require_admin(
    current_user: CurrentUser = Depends(get_current_user),
) -> CurrentUser:
    """Allow only admins; authenticated non-admins receive 403."""
    if current_user.role != Role.admin:
        raise AppError(403, "forbidden", "Admin access required")
    return current_user


def require_staff(
    current_user: CurrentUser = Depends(get_current_user),
) -> CurrentUser:
    """Allow only department staff; authenticated non-staff receive 403."""
    if current_user.role != Role.staff:
        raise AppError(403, "forbidden", "Staff access required")
    return current_user
