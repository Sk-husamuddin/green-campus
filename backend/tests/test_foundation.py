"""Step 2 foundation tests: DB/seed, public system endpoints, errors, security."""
from __future__ import annotations

import sqlite3
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.exceptions import RequestValidationError
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app import db, security
from app.config import Settings
from app.constants import OVERDUE_HOURS
from app.errors import AppError, format_validation_errors
from app.main import create_app
from app.schemas import (
    SDGS_BY_CATEGORY,
    Category,
    IssueAnalyzeRequest,
    IssueCreateRequest,
    IssueListQuery,
    Priority,
)
from app.security import (
    create_token,
    decode_token,
    hash_password,
    password_fingerprint,
    verify_password,
)
from app.services import seed_service
from app.timeutils import age_hours, utc_now

FIXED_NOW = datetime(2026, 12, 28, 12, 0, 0, tzinfo=timezone.utc)

DEMO_USERS = {
    "admin@greencampus.edu": ("admin", "Admin@123"),
    "student@greencampus.edu": ("student", "Student@123"),
    "faculty@greencampus.edu": ("faculty", "Faculty@123"),
    "water.staff@greencampus.edu": ("staff", "Staff@123"),
    "electricity.staff@greencampus.edu": ("staff", "Staff@123"),
    "waste.staff@greencampus.edu": ("staff", "Staff@123"),
    "green.staff@greencampus.edu": ("staff", "Staff@123"),
    "maintenance.staff@greencampus.edu": ("staff", "Staff@123"),
}

STAFF_DEPARTMENTS = {
    "water.staff@greencampus.edu": "water",
    "electricity.staff@greencampus.edu": "electricity",
    "waste.staff@greencampus.edu": "waste",
    "green.staff@greencampus.edu": "green_space",
    "maintenance.staff@greencampus.edu": "other",
}


def _counts(conn: sqlite3.Connection) -> dict[str, int]:
    return {
        table: conn.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"]
        for table in ("users", "issues", "issue_history", "issue_supports")
    }


# ------------------------------------------------------------ DB and seeding
def test_init_db_is_idempotent_and_seed_does_not_duplicate(tmp_path: Path) -> None:
    path = tmp_path / "seed.db"
    db.init_db(path)
    db.init_db(path)

    conn = db.connect(path)
    try:
        assert conn.execute("PRAGMA journal_mode").fetchone()[0].lower() == "wal"
        assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
        tables = {
            row["name"]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        }
        assert {"users", "issues", "issue_history", "issue_supports"} <= tables

        assert seed_service.seed_if_empty(conn) is True
        counts = _counts(conn)
        assert counts["users"] == 8
        assert counts["issues"] == 18
        assert counts["issue_history"] > 18
        assert counts["issue_supports"] > 0

        # Repeated seeding is a no-op.
        assert seed_service.seed_if_empty(conn) is False
        assert _counts(conn) == counts

        issues = conn.execute("SELECT * FROM issues").fetchall()
        assert len(issues) == 18
        assert {row["category"] for row in issues} == {category.value for category in Category}
        assert {row["status"] for row in issues} == {
            "pending",
            "in_progress",
            "awaiting_verification",
            "resolved",
        }
        status_counts = {
            status: sum(1 for row in issues if row["status"] == status)
            for status in ("pending", "in_progress", "awaiting_verification", "resolved")
        }
        assert status_counts == {
            "pending": 5,
            "in_progress": 5,
            "awaiting_verification": 3,
            "resolved": 5,
        }
        assert len({row["location_id"] for row in issues}) == 10
        assert all(
            row["assigned_to_id"] is not None
            for row in issues
            if row["status"] != "pending"
        )
        assert all(
            row["assigned_to_id"] is None
            for row in issues
            if row["status"] == "pending"
        )
        assert all(
            row["resolution_note"] and row["submitted_at"] is not None
            for row in issues
            if row["status"] in ("awaiting_verification", "resolved")
        )
        assert all(
            row["verified_by_id"] is not None
            for row in issues
            if row["status"] == "resolved"
        )

        now = utc_now()
        overdue = [
            row["id"]
            for row in issues
            if row["status"] != "resolved"
            and age_hours(row["created_at"], now) > OVERDUE_HOURS[row["priority"]]
        ]
        assert len(overdue) >= 3

        assert all(
            (row["resolved_at"] is not None) == (row["status"] == "resolved")
            for row in issues
        )
        assert all(row["location_detail"] is not None for row in issues)
        assert all(row["location_detail"] == "" or row["location_detail"] for row in issues)
        assert conn.execute(
            "SELECT COUNT(*) AS n FROM issue_history WHERE note IS NULL"
        ).fetchone()["n"] == 0
        assert conn.execute(
            "SELECT COUNT(*) AS n FROM issue_history WHERE note = ''"
        ).fetchone()["n"] == 18  # one creation entry per issue

        users = conn.execute(
            "SELECT email, role, department, password_hash FROM users"
        ).fetchall()
        assert {row["email"]: row["role"] for row in users} == {
            email: role for email, (role, _) in DEMO_USERS.items()
        }
        for row in users:
            role, password = DEMO_USERS[row["email"]]
            assert row["role"] == role
            assert row["department"] == STAFF_DEPARTMENTS.get(row["email"], "")
            assert row["password_hash"].startswith("scrypt$")
            assert row["password_hash"] != password
            assert verify_password(password, row["password_hash"]) is True
            assert verify_password(password + "x", row["password_hash"]) is False
    finally:
        conn.close()


def test_init_db_rejects_old_schema_with_clear_message(tmp_path: Path) -> None:
    path = tmp_path / "old.db"
    conn = sqlite3.connect(path)
    try:
        conn.executescript(
            """
            CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT);
            CREATE TABLE issues (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT);
            CREATE TABLE issue_history (id INTEGER PRIMARY KEY AUTOINCREMENT, status TEXT);
            """
        )
    finally:
        conn.close()
    with pytest.raises(RuntimeError) as excinfo:
        db.init_db(path)
    message = str(excinfo.value)
    assert "older schema" in message
    assert "users.department" in message
    assert "issues accountability columns" in message


def test_repeated_app_startup_does_not_duplicate_seed(settings: Settings) -> None:
    with TestClient(create_app(settings)) as first_client:
        assert first_client.get("/api/health").status_code == 200

    # A fresh app against the same database runs lifespan init_db + seed_if_empty again.
    with TestClient(create_app(settings)) as second_client:
        assert second_client.get("/api/health").json() == {"status": "ok"}

    conn = db.connect(settings.database_path)
    try:
        counts = _counts(conn)
    finally:
        conn.close()
    assert counts["users"] == 8
    assert counts["issues"] == 18


def test_reset_restores_initial_seed(settings: Settings) -> None:
    with TestClient(create_app(settings)) as client:
        assert client.get("/api/health").status_code == 200

    conn = db.connect(settings.database_path)
    try:
        conn.execute(
            "INSERT INTO users (name, email, password_hash, role, created_at)"
            " VALUES ('Temp User', 'temp@example.com', 'x', 'student', '2026-01-01T00:00:00Z')"
        )
        conn.execute("DELETE FROM issues WHERE id = 1")
        assert _counts(conn)["issues"] == 17

        seed_service.reset(conn)

        counts = _counts(conn)
        assert counts["users"] == 8
        assert counts["issues"] == 18
        users = conn.execute("SELECT id, email FROM users ORDER BY id").fetchall()
        assert [row["email"] for row in users] == [
            "admin@greencampus.edu",
            "student@greencampus.edu",
            "faculty@greencampus.edu",
            "water.staff@greencampus.edu",
            "electricity.staff@greencampus.edu",
            "waste.staff@greencampus.edu",
            "green.staff@greencampus.edu",
            "maintenance.staff@greencampus.edu",
        ]
        first_issue = conn.execute("SELECT id FROM issues ORDER BY id LIMIT 1").fetchone()
        assert first_issue["id"] == 1
    finally:
        conn.close()


# ------------------------------------------------------------ public system API
def test_health(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_meta_has_exact_enum_location_and_sdg_shapes(client: TestClient) -> None:
    response = client.get("/api/meta")
    assert response.status_code == 200
    body = response.json()

    assert body == {
        "categories": [
            {"id": "water", "label": "Water", "sdgs": [6, 12]},
            {"id": "electricity", "label": "Electricity", "sdgs": [7, 13]},
            {"id": "waste", "label": "Waste", "sdgs": [11, 12]},
            {"id": "green_space", "label": "Green Space", "sdgs": [11, 13]},
            {"id": "other", "label": "Other", "sdgs": [11]},
        ],
        "statuses": [
            {"id": "pending", "label": "Pending"},
            {"id": "in_progress", "label": "In Progress"},
            {"id": "awaiting_verification", "label": "Awaiting Verification"},
            {"id": "resolved", "label": "Resolved"},
        ],
        "priorities": [
            {"id": "low", "label": "Low"},
            {"id": "medium", "label": "Medium"},
            {"id": "high", "label": "High"},
        ],
        "locations": [
            {"id": "main_block", "name": "Main Block", "row": 0, "col": 0},
            {"id": "cse_block", "name": "CSE Block", "row": 0, "col": 1},
            {"id": "library", "name": "Library", "row": 0, "col": 2},
            {"id": "labs", "name": "Labs", "row": 0, "col": 3},
            {"id": "canteen", "name": "Canteen", "row": 1, "col": 0},
            {"id": "boys_hostel", "name": "Boys Hostel", "row": 1, "col": 1},
            {"id": "girls_hostel", "name": "Girls Hostel", "row": 1, "col": 2},
            {"id": "sports_ground", "name": "Sports Ground", "row": 1, "col": 3},
            {"id": "parking", "name": "Parking", "row": 2, "col": 0},
            {"id": "garden", "name": "Garden", "row": 2, "col": 1},
        ],
        "allowed_email_domains": [],
    }

    # Priorities are [{id, label}] objects, never bare strings.
    assert all(set(priority) == {"id", "label"} for priority in body["priorities"])
    for category in body["categories"]:
        assert category["sdgs"] == SDGS_BY_CATEGORY[Category(category["id"])]


def test_unknown_route_returns_error_envelope(client: TestClient) -> None:
    response = client.get("/api/nope")
    assert response.status_code == 404
    body = response.json()
    assert set(body) == {"error", "detail"}
    assert body["error"] == "not_found"
    assert isinstance(body["detail"], str) and body["detail"]


def test_method_not_allowed_returns_error_envelope(client: TestClient) -> None:
    response = client.post("/api/health")
    assert response.status_code == 405
    body = response.json()
    assert set(body) == {"error", "detail"}
    assert body["error"] == "method_not_allowed"
    assert isinstance(body["detail"], str)


def test_validation_errors_do_not_echo_input() -> None:
    exc = RequestValidationError(
        [
            {
                "type": "string_too_short",
                "loc": ("body", "password"),
                "msg": "String should have at least 8 characters",
                "input": "super-secret-value",
                "ctx": {"min_length": 8},
            }
        ]
    )
    detail = format_validation_errors(exc)
    assert "password" in detail
    assert "at least 8 characters" in detail
    assert "super-secret-value" not in detail


# -------------------------------------------------------------------- security
def test_production_scrypt_cost_constants_remain_strong() -> None:
    assert security.SCRYPT_N >= 2**14
    assert security.SCRYPT_R >= 8
    assert security.SCRYPT_P >= 1
    assert security.SCRYPT_DKLEN >= 64


def test_scrypt_hash_and_verify() -> None:
    first = hash_password("Student@123")
    second = hash_password("Student@123")
    assert first != second  # random salt per hash
    assert first.startswith("scrypt$16384$8$1$")
    assert len(first.split("$")) == 6

    assert verify_password("Student@123", first) is True
    assert verify_password("student@123", first) is False
    assert verify_password("", first) is False
    assert verify_password("anything", "not-a-valid-hash") is False
    assert verify_password("anything", "scrypt$notanumber$8$1$aaaa$bbbb") is False
    assert verify_password("anything", "bcrypt$16384$8$1$aaaa$bbbb") is False


def test_scrypt_handles_unicode_passwords() -> None:
    password = "pässwörd-\u2713-123"
    encoded = hash_password(password)
    assert verify_password(password, encoded) is True
    assert verify_password("password-\u2713-123", encoded) is False


def test_token_round_trip_and_wrong_ver_rejection(settings: Settings) -> None:
    password_hash = hash_password("Student@123")
    ver = password_fingerprint(password_hash)
    token = create_token(7, password_hash, settings, now=FIXED_NOW)
    assert token.startswith("v1.")
    assert token.count(".") == 2

    claims = decode_token(
        token, settings, expected_ver=ver, now=FIXED_NOW + timedelta(seconds=60)
    )
    assert claims.sub == 7
    assert claims.ver == ver
    assert claims.iat == int(FIXED_NOW.timestamp())
    assert claims.exp == claims.iat + settings.token_ttl_minutes * 60

    # Without expected_ver the signature and expiry are still enforced.
    assert decode_token(token, settings, now=FIXED_NOW).sub == 7

    # Wrong ver (different password hash or reset) is rejected with 401.
    other_hash = hash_password("Other@1234")
    for wrong_ver in (password_fingerprint(other_hash), "0000000000000000"):
        with pytest.raises(AppError) as excinfo:
            decode_token(token, settings, expected_ver=wrong_ver, now=FIXED_NOW)
        assert excinfo.value.status_code == 401
        assert excinfo.value.code == "unauthorized"
        assert excinfo.value.headers == {"WWW-Authenticate": "Bearer"}

    # Tampered signature or payload is rejected.
    version, payload, signature = token.split(".")
    bad_signature = signature[:-2] + ("AA" if signature[-2:] != "AA" else "BB")
    with pytest.raises(AppError):
        decode_token(f"{version}.{payload}.{bad_signature}", settings, now=FIXED_NOW)
    with pytest.raises(AppError):
        decode_token(f"{version}.{payload[:-2]}xx.{signature}", settings, now=FIXED_NOW)
    with pytest.raises(AppError):
        decode_token("garbage", settings, now=FIXED_NOW)

    # Expired token is rejected.
    with pytest.raises(AppError) as excinfo:
        decode_token(
            token,
            settings,
            now=FIXED_NOW + timedelta(minutes=settings.token_ttl_minutes + 1),
        )
    assert excinfo.value.status_code == 401

    # Token signed with another secret is rejected.
    with pytest.raises(AppError):
        decode_token(token, replace(settings, app_secret_key="another-secret"), now=FIXED_NOW)


# ------------------------------------------------------- approved schema overrides
def test_schema_overrides() -> None:
    # Analyze: title 3-120, description 5-1000, optional location_id.
    analyze = IssueAnalyzeRequest(title="Lea", description="water", location_id=None)
    assert analyze.location_id is None
    assert IssueAnalyzeRequest(title="Leak", description="water leak").location_id is None
    with pytest.raises(ValidationError):
        IssueAnalyzeRequest(title="Le", description="water leak")
    with pytest.raises(ValidationError):
        IssueAnalyzeRequest(title="Leak", description="wate")

    # Create: optional priority alongside optional category.
    created = IssueCreateRequest(
        title="Broken tap",
        description="The tap in the library is leaking badly.",
        location_id="library",
        priority="high",
    )
    assert created.priority is Priority.high
    assert created.category is None
    assert created.location_detail == ""

    # List query: sort default/literal, assigned_to_me default and q scope.
    assert IssueListQuery().sort == "newest"
    assert IssueListQuery().assigned_to_me is False
    assert IssueListQuery(assigned_to_me=True).assigned_to_me is True
    assert IssueListQuery(sort="priority").sort == "priority"
    with pytest.raises(ValidationError):
        IssueListQuery(sort="oldest")
    assert "location_detail" in (IssueListQuery.__doc__ or "")
