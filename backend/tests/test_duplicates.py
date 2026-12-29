"""Tests for duplicate issue detection, merging, and canonical counting."""
from __future__ import annotations

from fastapi.testclient import TestClient

from app import db
from app.config import Settings
from app.services import duplicate_service


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _login(
    client: TestClient,
    email: str = "student@greencampus.edu",
    password: str = "Student@123",
) -> str:
    resp = client.post(
        "/api/auth/login", json={"email": email, "password": password}
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["token"]


def _login_faculty(client: TestClient) -> str:
    return _login(client, "faculty@greencampus.edu", "Faculty@123")


def _login_admin(client: TestClient) -> str:
    return _login(client, "admin@greencampus.edu", "Admin@123")


def test_exact_normalized_title_duplicate_merges_and_preserves_counts(
    client: TestClient, settings: Settings
) -> None:
    student_token = _login(client)
    faculty_token = _login_faculty(client)

    before_summary = client.get("/api/analytics/summary").json()["totals"]
    before_list = client.get(
        "/api/issues", params={"page_size": 50}, headers=_bearer(student_token)
    ).json()

    first = client.post(
        "/api/issues",
        json={
            "title": "AC ISSUE",
            "description": "AC is not cooling inside the seminar hall at all.",
            "location_id": "main_block",
            "location_detail": "SSR",
        },
        headers=_bearer(student_token),
    )
    assert first.status_code == 201, first.text
    canon = first.json()
    canon_id = canon["id"]
    assert canon["merged_duplicate"] is False
    assert canon["report_count"] == 1
    assert canon["duplicate_reports_count"] == 0
    assert canon["duplicate_reports"] == []

    second = client.post(
        "/api/issues",
        json={
            "title": "ac issue!",
            "description": "The cooling stopped during the afternoon session.",
            "location_id": "main_block",
            "location_detail": "SRK Hall",
        },
        headers=_bearer(faculty_token),
    )
    assert second.status_code == 200, second.text
    merged = second.json()
    assert merged["id"] == canon_id
    assert merged["merged_duplicate"] is True
    assert merged["report_count"] == 2
    assert merged["duplicate_reports_count"] == 1
    assert len(merged["duplicate_reports"]) == 1
    child = merged["duplicate_reports"][0]
    child_id = child["id"]
    assert child_id != canon_id
    assert child["location_detail"] == "SRK Hall"
    assert child["reporter_name"] == "Dr. Meera Iyer"
    assert child["reporter_role"] == "faculty"
    assert "Additional report merged from Dr. Meera Iyer" in merged["history"][-1]["note"]

    # Both rows remain stored in SQLite.
    conn = db.connect(settings.database_path)
    try:
        row = conn.execute(
            "SELECT duplicate_of_id FROM issues WHERE id = ?", (child_id,)
        ).fetchone()
        assert row is not None and int(row["duplicate_of_id"]) == canon_id
    finally:
        conn.close()

    # Canonical list & analytics count ONLY the canonical issue.
    after_summary = client.get("/api/analytics/summary").json()["totals"]
    assert after_summary["total"] == before_summary["total"] + 1
    assert after_summary["duplicate_reports_merged"] == 1
    assert after_summary["total_submissions"] == before_summary["total_submissions"] + 2
    assert (
        after_summary["pending"]
        + after_summary["in_progress"]
        + after_summary["awaiting_verification"]
        + after_summary["resolved"]
        == after_summary["total"]
    )

    after_list = client.get(
        "/api/issues", params={"page_size": 50}, headers=_bearer(student_token)
    ).json()
    assert after_list["total"] == before_list["total"] + 1
    item = next(x for x in after_list["items"] if x["id"] == canon_id)
    assert item["report_count"] == 2
    assert item["duplicate_reports_count"] == 1
    assert all(x["id"] != child_id for x in after_list["items"])

    # GET /api/issues/{child_id} resolves to canonical issue.
    resolved_child = client.get(
        f"/api/issues/{child_id}", headers=_bearer(student_token)
    )
    assert resolved_child.status_code == 200
    assert resolved_child.json()["id"] == canon_id
    assert resolved_child.json()["report_count"] == 2

    # GET /api/issues?mine=true returns canonical issue for the duplicate reporter too.
    faculty_mine = client.get(
        "/api/issues",
        params={"mine": "true", "page_size": 50},
        headers=_bearer(faculty_token),
    ).json()
    assert any(x["id"] == canon_id for x in faculty_mine["items"])


def test_multilingual_telugu_duplicate_merges_offline(
    client: TestClient,
) -> None:
    student_token = _login(client)
    faculty_token = _login_faculty(client)

    first = client.post(
        "/api/issues",
        json={
            "title": "AC ISSUE",
            "description": "AC cooling is completely down in seminar hall.",
            "location_id": "main_block",
            "location_detail": "SSR",
        },
        headers=_bearer(student_token),
    )
    assert first.status_code == 201, first.text
    canon_id = first.json()["id"]

    # Telugu wording referring to the same AC problem in the same location.
    telugu = client.post(
        "/api/issues",
        json={
            "title": "ఎస్ ఆర్ కే హాల్ సమస్య",
            "description": "ఎస్ ఆర్ కే హాల్లో ఏసీ పని చేయడం లేదు",
            "location_id": "main_block",
            "location_detail": "SRK Hall",
        },
        headers=_bearer(faculty_token),
    )
    assert telugu.status_code == 200, telugu.text
    body = telugu.json()
    assert body["id"] == canon_id
    assert body["merged_duplicate"] is True
    assert body["report_count"] == 2
    assert "ఏసీ" in body["duplicate_reports"][0]["description"]


def test_distinct_problems_in_same_location_do_not_merge(
    client: TestClient,
) -> None:
    student_token = _login(client)

    first = client.post(
        "/api/issues",
        json={
            "title": "Projector HDMI cable missing",
            "description": "The HDMI cable for the projector in room 101 is missing.",
            "location_id": "cse_block",
            "location_detail": "Room 101",
        },
        headers=_bearer(student_token),
    )
    second = client.post(
        "/api/issues",
        json={
            "title": "Drinking water tap leaking",
            "description": "The drinking water tap outside room 102 is leaking constantly.",
            "location_id": "cse_block",
            "location_detail": "Room 102",
        },
        headers=_bearer(student_token),
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    assert first.json()["id"] != second.json()["id"]
    assert second.json()["merged_duplicate"] is False


def test_seeded_issues_produce_zero_false_merges(
    client: TestClient, settings: Settings
) -> None:
    del client
    conn = db.connect(settings.database_path)
    try:
        rows = conn.execute(
            """
            SELECT id, title, description, location_id, location_detail, category, status
            FROM issues
            WHERE status != 'resolved'
            ORDER BY id ASC
            """
        ).fetchall()
        false_merges = []
        for idx, row in enumerate(rows):
            others = [
                other
                for other in rows[:idx]
                if other["location_id"] == row["location_id"]
            ]
            if not others:
                continue
            match = duplicate_service.match_deterministic(
                row["title"],
                row["description"],
                row["location_detail"],
                row["category"],
                others,
            )
            if match is not None:
                false_merges.append((row["id"], match.canonical_id, match.reason))
        assert false_merges == []
    finally:
        conn.close()


def test_admin_manual_merge_endpoint(client: TestClient) -> None:
    student_token = _login(client)
    admin_token = _login_admin(client)

    a = client.post(
        "/api/issues",
        json={
            "title": "Loud buzzer near auditorium",
            "description": "A continuous buzzing sound comes from the side panel.",
            "location_id": "main_block",
        },
        headers=_bearer(student_token),
    ).json()
    b = client.post(
        "/api/issues",
        json={
            "title": "Strange alarm ringing indoors",
            "description": "An electrical panel keeps ringing near the main hall.",
            "location_id": "main_block",
        },
        headers=_bearer(student_token),
    ).json()
    assert a["id"] != b["id"]

    # Non-admin forbidden
    forbidden = client.post(
        f"/api/issues/{a['id']}/merge",
        json={"duplicate_id": b["id"]},
        headers=_bearer(student_token),
    )
    assert forbidden.status_code == 403

    # Self-merge rejected
    self_merge = client.post(
        f"/api/issues/{a['id']}/merge",
        json={"duplicate_id": a["id"]},
        headers=_bearer(admin_token),
    )
    assert self_merge.status_code == 422

    # Admin merge succeeds
    merged = client.post(
        f"/api/issues/{a['id']}/merge",
        json={"duplicate_id": b["id"], "note": "Same panel noise"},
        headers=_bearer(admin_token),
    )
    assert merged.status_code == 200, merged.text
    assert merged.json()["id"] == a["id"]
    assert merged.json()["report_count"] == 2
    assert len(merged.json()["duplicate_reports"]) == 1
    assert merged.json()["duplicate_reports"][0]["id"] == b["id"]

    # Already merged -> 409
    again = client.post(
        f"/api/issues/{a['id']}/merge",
        json={"duplicate_id": b["id"]},
        headers=_bearer(admin_token),
    )
    assert again.status_code == 409
