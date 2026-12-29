"""Seed and reset helpers for the demo dataset in app/data/seed.json.

Seed timestamps are generated relative to "now" from age_hours /
resolved_after_hours / submitted_after_hours / after_hours offsets so every
reset produces recent trend data and meaningful overdue cases. Demo passwords
are hashed with a fresh scrypt salt on every seed/reset.
"""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from app import db
from app.security import hash_password
from app.timeutils import to_iso, utc_now

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
SEED_PATH = DATA_DIR / "seed.json"

ISSUE_STATUSES = {"pending", "in_progress", "awaiting_verification", "resolved"}


def load_seed_data(path: Path = SEED_PATH) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def _reference_now(now: datetime | None) -> datetime:
    if now is None:
        return utc_now()
    if now.tzinfo is None:
        raise ValueError("an aware datetime is required")
    return now.replace(microsecond=0)


def _validate_seed_data(data: dict[str, Any]) -> None:
    users = data.get("users") or []
    issues = data.get("issues") or []
    user_keys = {user["key"] for user in users}
    if len(user_keys) != len(users):
        raise ValueError("seed.json has duplicate user keys")
    users_by_key = {user["key"]: user for user in users}

    for issue in issues:
        where = f"seed issue {issue.get('key', '?')}"
        reporter = issue.get("reporter")
        if reporter not in user_keys:
            raise ValueError(f"{where}: unknown reporter {reporter!r}")
        status = issue.get("status")
        if status not in ISSUE_STATUSES:
            raise ValueError(f"{where}: unknown status {status!r}")

        assigned_to = issue.get("assigned_to")
        if assigned_to is not None:
            if assigned_to not in user_keys:
                raise ValueError(f"{where}: unknown assignee {assigned_to!r}")
            assignee = users_by_key[assigned_to]
            if assignee.get("role") != "staff":
                raise ValueError(f"{where}: assigned_to must be a staff user")
            if (assignee.get("department") or "") != issue.get("category"):
                raise ValueError(
                    f"{where}: assignee department must match issue category"
                )
        if status in {"in_progress", "awaiting_verification", "resolved"} and not assigned_to:
            raise ValueError(f"{where}: {status} issues must be assigned to staff")

        history = issue.get("history") or []
        if not history:
            raise ValueError(f"{where}: history must not be empty")
        if history[0].get("status") != "pending" or history[0].get("after_hours") != 0:
            raise ValueError(f"{where}: first history entry must be pending at after_hours 0")
        if history[0].get("by") != reporter:
            raise ValueError(f"{where}: first history entry must be recorded by the reporter")
        prev_hours = -1.0
        for entry in history:
            if entry.get("status") not in ISSUE_STATUSES:
                raise ValueError(f"{where}: unknown history status {entry.get('status')!r}")
            if entry.get("by") not in user_keys:
                raise ValueError(f"{where}: unknown history actor {entry.get('by')!r}")
            hours = float(entry.get("after_hours", -1))
            if hours < prev_hours:
                raise ValueError(f"{where}: history entries must be chronological")
            if hours > float(issue["age_hours"]):
                raise ValueError(f"{where}: history timestamp is in the future")
            prev_hours = hours
        if history[-1].get("status") != status:
            raise ValueError(f"{where}: final history status must equal issue status")

        submitted_after = issue.get("submitted_after_hours")
        if status in {"awaiting_verification", "resolved"}:
            if submitted_after is None:
                raise ValueError(f"{where}: issues need submitted_after_hours")
            if float(submitted_after) > float(issue["age_hours"]):
                raise ValueError(f"{where}: submitted_after_hours exceeds age_hours")
            approval_entry = next(
                (
                    entry
                    for entry in history
                    if entry.get("status") == "awaiting_verification"
                ),
                None,
            )
            if approval_entry is None:
                raise ValueError(f"{where}: history needs an awaiting_verification entry")
            if approval_entry.get("after_hours") != submitted_after:
                raise ValueError(
                    f"{where}: awaiting_verification history must match submitted_after_hours"
                )
            if not (issue.get("resolution_note") or "").strip():
                raise ValueError(f"{where}: resolution_note is required")

        if status == "resolved":
            resolved_after = issue.get("resolved_after_hours")
            if resolved_after is None:
                raise ValueError(f"{where}: resolved issues need resolved_after_hours")
            if float(resolved_after) > float(issue["age_hours"]):
                raise ValueError(f"{where}: resolved_after_hours exceeds age_hours")
            if float(resolved_after) < float(submitted_after):
                raise ValueError(f"{where}: resolved_after_hours precedes submission")
            if history[-1].get("after_hours") != resolved_after:
                raise ValueError(f"{where}: final history entry must match resolved_after_hours")
            verified_by = issue.get("verified_by", "admin")
            if verified_by not in user_keys:
                raise ValueError(f"{where}: unknown verifier {verified_by!r}")
            if users_by_key[verified_by].get("role") != "admin":
                raise ValueError(f"{where}: verified_by must be an admin")

        supporters = issue.get("supported_by") or []
        if len(set(supporters)) != len(supporters):
            raise ValueError(f"{where}: duplicate supporters")
        for supporter in supporters:
            if supporter not in user_keys:
                raise ValueError(f"{where}: unknown supporter {supporter!r}")
            if supporter == reporter:
                raise ValueError(f"{where}: reporter cannot support their own issue")


def _insert_seed(conn: sqlite3.Connection, data: dict[str, Any], now: datetime) -> None:
    """Insert users, issues, history and supports. Caller owns the transaction."""
    user_ids: dict[str, int] = {}
    now_iso = to_iso(now)
    for user in data["users"]:
        department = (
            user.get("department") or "" if user["role"] == "staff" else ""
        )
        campus_id = (user.get("campus_id") or "").strip().upper()
        cursor = conn.execute(
            "INSERT INTO users"
            " (name, email, password_hash, role, department, campus_id, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                user["name"],
                user["email"].strip().lower(),
                hash_password(user["password"]),
                user["role"],
                department,
                campus_id,
                now_iso,
            ),
        )
        user_ids[user["key"]] = int(cursor.lastrowid)

    for issue in data["issues"]:
        created_at = now - timedelta(hours=float(issue["age_hours"]))
        resolved_at: datetime | None = None
        if issue["status"] == "resolved":
            resolved_at = created_at + timedelta(
                hours=float(issue["resolved_after_hours"])
            )
        submitted_at: datetime | None = None
        if issue.get("submitted_after_hours") is not None:
            submitted_at = created_at + timedelta(
                hours=float(issue["submitted_after_hours"])
            )
        assigned_to_id = (
            user_ids[issue["assigned_to"]] if issue.get("assigned_to") else None
        )
        verified_by_id = (
            user_ids[issue.get("verified_by", "admin")]
            if issue["status"] == "resolved"
            else None
        )

        cursor = conn.execute(
            """
            INSERT INTO issues (
                title, description, category, priority, status,
                location_id, location_detail, reporter_id, assigned_to_id,
                photo, resolution_note, resolution_photo, submitted_at,
                verified_by_id, created_at, updated_at, resolved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                issue["title"],
                issue["description"],
                issue["category"],
                issue["priority"],
                issue["status"],
                issue["location_id"],
                issue.get("location_detail") or "",
                user_ids[issue["reporter"]],
                assigned_to_id,
                issue.get("photo") or None,
                issue.get("resolution_note") or "",
                issue.get("resolution_photo") or None,
                to_iso(submitted_at) if submitted_at is not None else None,
                verified_by_id,
                to_iso(created_at),
                to_iso(resolved_at or submitted_at or created_at),
                to_iso(resolved_at) if resolved_at is not None else None,
            ),
        )
        issue_id = int(cursor.lastrowid)
        updated_at = resolved_at or submitted_at or created_at

        for entry in issue["history"]:
            at = created_at + timedelta(hours=float(entry["after_hours"]))
            conn.execute(
                "INSERT INTO issue_history (issue_id, status, note, by_user_id, created_at)"
                " VALUES (?, ?, ?, ?, ?)",
                (
                    issue_id,
                    entry["status"],
                    entry.get("note") or "",
                    user_ids[entry["by"]],
                    to_iso(at),
                ),
            )
            if at > updated_at:
                updated_at = at

        conn.execute(
            "UPDATE issues SET updated_at = ? WHERE id = ?",
            (to_iso(updated_at), issue_id),
        )

        for index, supporter_key in enumerate(issue.get("supported_by") or []):
            supported_at = min(now, created_at + timedelta(hours=0.5 * (index + 1)))
            conn.execute(
                "INSERT INTO issue_supports (issue_id, user_id, created_at) VALUES (?, ?, ?)",
                (issue_id, user_ids[supporter_key], to_iso(supported_at)),
            )


def seed_if_empty(conn: sqlite3.Connection, now: datetime | None = None) -> bool:
    """Seed the demo dataset only when the users table is empty.

    Returns True when seeding happened, False when data already existed.
    """
    existing = conn.execute("SELECT COUNT(*) AS count FROM users").fetchone()["count"]
    if existing:
        return False
    data = load_seed_data()
    _validate_seed_data(data)
    reference = _reference_now(now)
    with db.tx(conn):
        _insert_seed(conn, data, reference)
    return True


def reset(conn: sqlite3.Connection, now: datetime | None = None) -> None:
    """Wipe all tables, restart IDs, and restore the initial demo seed."""
    data = load_seed_data()
    _validate_seed_data(data)
    reference = _reference_now(now)
    with db.tx(conn):
        conn.execute("DELETE FROM issue_supports")
        conn.execute("DELETE FROM issue_history")
        conn.execute("DELETE FROM issues")
        conn.execute("DELETE FROM users")
        conn.execute(
            "DELETE FROM sqlite_sequence WHERE name IN ('users', 'issues', 'issue_history')"
        )
        _insert_seed(conn, data, reference)
