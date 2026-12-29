"""Jury-requested accountability workflow tests."""
from __future__ import annotations

from fastapi.testclient import TestClient

from app import db
from app.config import Settings
from app.constants import OVERDUE_HOURS
from app.timeutils import age_hours, utc_now

PNG_DATA_URL = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _login(
    client: TestClient,
    email: str = "student@greencampus.edu",
    password: str = "Student@123",
) -> str:
    response = client.post(
        "/api/auth/login", json={"email": email, "password": password}
    )
    assert response.status_code == 200, response.text
    return response.json()["token"]


def _login_admin(client: TestClient) -> str:
    return _login(client, "admin@greencampus.edu", "Admin@123")


def _login_staff(client: TestClient, department: str) -> str:
    emails = {
        "water": "water.staff@greencampus.edu",
        "electricity": "electricity.staff@greencampus.edu",
        "waste": "waste.staff@greencampus.edu",
        "green_space": "green.staff@greencampus.edu",
        "other": "maintenance.staff@greencampus.edu",
    }
    return _login(client, emails[department], "Staff@123")


def _staff_by_department(client: TestClient, admin_token: str) -> dict[str, dict]:
    response = client.get("/api/staff", headers=_bearer(admin_token))
    assert response.status_code == 200, response.text
    return {item["department"]: item for item in response.json()["items"]}


def _create(
    client: TestClient,
    token: str,
    *,
    title: str = "Water leak in library washroom",
    description: str = "A leaking tap is pooling water near the library washroom.",
    location_id: str = "library",
    **extra,
):
    return client.post(
        "/api/issues",
        json={
            "title": title,
            "description": description,
            "location_id": location_id,
            **extra,
        },
        headers=_bearer(token),
    )


# ---------------------------------------------------------------- full flow
def test_full_accountability_workflow(client: TestClient) -> None:
    student_token = _login(client)
    faculty_token = _login(client, "faculty@greencampus.edu", "Faculty@123")
    admin_token = _login_admin(client)
    water_token = _login_staff(client, "water")
    electricity_token = _login_staff(client, "electricity")
    staff = _staff_by_department(client, admin_token)
    water_staff = staff["water"]
    electricity_staff = staff["electricity"]

    # 1. Student reports -> pending and unassigned.
    created = _create(client, student_token)
    assert created.status_code == 201, created.text
    issue = created.json()
    issue_id = issue["id"]
    assert issue["status"] == "pending"
    assert issue["assigned_to"] is None
    assert issue["resolution_note"] == ""
    assert issue["submitted_at"] is None
    assert issue["verified_by"] is None

    # Admin cannot directly resolve a pending issue -> 409.
    blocked = client.patch(
        f"/api/issues/{issue_id}",
        json={"status": "resolved"},
        headers=_bearer(admin_token),
    )
    assert blocked.status_code == 409
    assert blocked.json() == {
        "error": "conflict",
        "detail": (
            "Issue must be assigned to staff and submitted for verification "
            "before resolving"
        ),
    }

    # Verify also rejects an issue that is not awaiting verification.
    verify_pending = client.post(
        f"/api/issues/{issue_id}/verify",
        json={"approved": True},
        headers=_bearer(admin_token),
    )
    assert verify_pending.status_code == 409

    # 2. Admin assigns to water staff -> in_progress + history.
    assigned = client.patch(
        f"/api/issues/{issue_id}",
        json={"assigned_to_id": water_staff["id"]},
        headers=_bearer(admin_token),
    )
    assert assigned.status_code == 200, assigned.text
    assigned_body = assigned.json()
    assert assigned_body["status"] == "in_progress"
    assert assigned_body["assigned_to"] == {
        "id": water_staff["id"],
        "name": "Ravi Kumar",
        "department": "water",
    }
    assert assigned_body["history"][-1]["status"] == "in_progress"
    assert assigned_body["history"][-1]["note"] == "Assigned to Ravi Kumar"
    assert assigned_body["history"][-1]["by_name"] == "Aarav Sharma"

    # Reassigning while in_progress updates the assignee and logs history.
    reassigned = client.patch(
        f"/api/issues/{issue_id}",
        json={"assigned_to_id": electricity_staff["id"]},
        headers=_bearer(admin_token),
    )
    assert reassigned.status_code == 200, reassigned.text
    assert reassigned.json()["status"] == "in_progress"
    assert reassigned.json()["assigned_to"]["name"] == "Suresh Reddy"
    assert reassigned.json()["history"][-1]["note"] == "Reassigned to Suresh Reddy"
    reassign_back = client.patch(
        f"/api/issues/{issue_id}",
        json={"assigned_to_id": water_staff["id"]},
        headers=_bearer(admin_token),
    )
    assert reassign_back.status_code == 200, reassign_back.text
    assert reassign_back.json()["assigned_to"]["id"] == water_staff["id"]

    # 3. Wrong staff cannot submit -> 403; non-staff already covered in hardening.
    wrong_staff = client.post(
        f"/api/issues/{issue_id}/submit-resolution",
        json={"note": "Replaced the tap washer and stopped the leak."},
        headers=_bearer(electricity_token),
    )
    assert wrong_staff.status_code == 403
    assert wrong_staff.json()["error"] == "forbidden"

    # Validation: note must be 5-500 chars and photo must be a valid data URL.
    short_note = client.post(
        f"/api/issues/{issue_id}/submit-resolution",
        json={"note": "fix"},
        headers=_bearer(water_token),
    )
    assert short_note.status_code == 422
    assert short_note.json()["error"] == "validation_error"
    bad_photo = client.post(
        f"/api/issues/{issue_id}/submit-resolution",
        json={"note": "Replaced the tap washer.", "photo": "data:image/gif;base64,AAAA"},
        headers=_bearer(water_token),
    )
    assert bad_photo.status_code == 422

    # Assigned staff submits for verification.
    submitted = client.post(
        f"/api/issues/{issue_id}/submit-resolution",
        json={
            "note": "Replaced the tap washer and stopped the leak.",
            "photo": PNG_DATA_URL,
        },
        headers=_bearer(water_token),
    )
    assert submitted.status_code == 200, submitted.text
    submitted_body = submitted.json()
    assert submitted_body["status"] == "awaiting_verification"
    assert submitted_body["resolution_note"] == (
        "Replaced the tap washer and stopped the leak."
    )
    assert submitted_body["resolution_photo"] == PNG_DATA_URL
    assert submitted_body["has_resolution_photo"] is True
    assert submitted_body["submitted_at"] is not None
    assert submitted_body["verified_by"] is None
    assert submitted_body["resolved_at"] is None
    assert submitted_body["history"][-1]["status"] == "awaiting_verification"
    assert submitted_body["history"][-1]["note"] == (
        "Replaced the tap washer and stopped the leak."
    )
    assert submitted_body["history"][-1]["by_name"] == "Ravi Kumar"

    # Direct PATCH to resolved is still blocked while awaiting via old path?
    # No: PATCH is allowed only when already awaiting_verification. Here we
    # keep the dedicated test below; use verify for the main flow.

    # Resubmitting while not in_progress -> 409.
    resubmit_wrong_status = client.post(
        f"/api/issues/{issue_id}/submit-resolution",
        json={"note": "Trying to submit while awaiting verification."},
        headers=_bearer(water_token),
    )
    assert resubmit_wrong_status.status_code == 409

    # Supporting is allowed while awaiting verification.
    awaiting_support = client.post(
        f"/api/issues/{issue_id}/support", headers=_bearer(faculty_token)
    )
    assert awaiting_support.status_code == 200, awaiting_support.text
    assert awaiting_support.json()["supported_by_me"] is True

    # 4a. Admin sends back -> in_progress with default note, submitted_at cleared.
    sent_back = client.post(
        f"/api/issues/{issue_id}/verify",
        json={"approved": False},
        headers=_bearer(admin_token),
    )
    assert sent_back.status_code == 200, sent_back.text
    sent_back_body = sent_back.json()
    assert sent_back_body["status"] == "in_progress"
    assert sent_back_body["submitted_at"] is None
    assert sent_back_body["resolved_at"] is None
    assert sent_back_body["verified_by"] is None
    assert sent_back_body["history"][-1]["status"] == "in_progress"
    assert sent_back_body["history"][-1]["note"] == "Sent back for rework"

    # Staff resubmits without a photo; photo is cleared and note updated.
    resubmitted = client.post(
        f"/api/issues/{issue_id}/submit-resolution",
        json={"note": "Refitted the tap assembly and tested for leaks."},
        headers=_bearer(water_token),
    )
    assert resubmitted.status_code == 200, resubmitted.text
    assert resubmitted.json()["status"] == "awaiting_verification"
    assert resubmitted.json()["resolution_note"] == (
        "Refitted the tap assembly and tested for leaks."
    )
    assert resubmitted.json()["resolution_photo"] is None
    assert resubmitted.json()["has_resolution_photo"] is False

    # 4b. Admin approves -> resolved, resolved_at + verified_by set.
    approved = client.post(
        f"/api/issues/{issue_id}/verify",
        json={"approved": True, "note": "Verified on site; no leak remains."},
        headers=_bearer(admin_token),
    )
    assert approved.status_code == 200, approved.text
    approved_body = approved.json()
    assert approved_body["status"] == "resolved"
    assert approved_body["resolved_at"] is not None
    assert approved_body["verified_by"] == {
        "id": approved_body["verified_by"]["id"],
        "name": "Aarav Sharma",
    }
    assert approved_body["verified_by"]["id"] != water_staff["id"]
    assert approved_body["assigned_to"]["id"] == water_staff["id"]
    assert approved_body["history"][-1]["status"] == "resolved"
    assert approved_body["history"][-1]["note"] == (
        "Verified on site; no leak remains."
    )
    assert approved_body["history"][-1]["by_name"] == "Aarav Sharma"

    # Resolved issue can no longer be submitted or verified or supported.
    after_resolved_submit = client.post(
        f"/api/issues/{issue_id}/submit-resolution",
        json={"note": "Trying again after resolution."},
        headers=_bearer(water_token),
    )
    assert after_resolved_submit.status_code == 409
    after_resolved_verify = client.post(
        f"/api/issues/{issue_id}/verify",
        json={"approved": True},
        headers=_bearer(admin_token),
    )
    assert after_resolved_verify.status_code == 409
    after_resolved_support = client.post(
        f"/api/issues/{issue_id}/support", headers=_bearer(faculty_token)
    )
    assert after_resolved_support.status_code == 409


def test_patch_resolve_allowed_from_awaiting_and_rework_note(
    client: TestClient,
) -> None:
    student_token = _login(client)
    admin_token = _login_admin(client)
    water_token = _login_staff(client, "water")
    water_staff = _staff_by_department(client, admin_token)["water"]

    created = _create(client, student_token)
    issue_id = created.json()["id"]
    assert (
        client.patch(
            f"/api/issues/{issue_id}",
            json={"assigned_to_id": water_staff["id"]},
            headers=_bearer(admin_token),
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/issues/{issue_id}/submit-resolution",
            json={"note": "Cleaned and sealed the leaking joint."},
            headers=_bearer(water_token),
        ).status_code
        == 200
    )

    # Explicit admin verification note on send-back overrides default.
    rejected = client.post(
        f"/api/issues/{issue_id}/verify",
        json={"approved": False, "note": "Please add a photo of the sealed joint."},
        headers=_bearer(admin_token),
    )
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["status"] == "in_progress"
    assert rejected.json()["history"][-1]["note"] == (
        "Please add a photo of the sealed joint."
    )

    assert (
        client.post(
            f"/api/issues/{issue_id}/submit-resolution",
            json={
                "note": "Sealed the joint again and attached proof.",
                "photo": PNG_DATA_URL,
            },
            headers=_bearer(water_token),
        ).status_code
        == 200
    )

    # PATCH status=resolved IS allowed once the issue awaits verification.
    patched = client.patch(
        f"/api/issues/{issue_id}",
        json={"status": "resolved", "note": "Verified via PATCH"},
        headers=_bearer(admin_token),
    )
    assert patched.status_code == 200, patched.text
    body = patched.json()
    assert body["status"] == "resolved"
    assert body["resolved_at"] is not None
    assert body["verified_by"]["name"] == "Aarav Sharma"
    assert body["history"][-1]["status"] == "resolved"
    assert body["history"][-1]["note"] == "Verified via PATCH"


def test_submit_and_verify_edge_cases(client: TestClient) -> None:
    student_token = _login(client)
    admin_token = _login_admin(client)
    water_token = _login_staff(client, "water")

    missing_submit = client.post(
        "/api/issues/999999/submit-resolution",
        json={"note": "No such issue exists here."},
        headers=_bearer(water_token),
    )
    assert missing_submit.status_code == 404
    assert missing_submit.json()["error"] == "not_found"

    missing_verify = client.post(
        "/api/issues/999999/verify",
        json={"approved": True},
        headers=_bearer(admin_token),
    )
    assert missing_verify.status_code == 404
    assert missing_verify.json()["error"] == "not_found"

    # Unassigned issue cannot be submitted by any staff member.
    created = _create(client, student_token)
    issue_id = created.json()["id"]
    unassigned_submit = client.post(
        f"/api/issues/{issue_id}/submit-resolution",
        json={"note": "Attempting to submit an unassigned issue."},
        headers=_bearer(water_token),
    )
    assert unassigned_submit.status_code == 403
    assert unassigned_submit.json()["error"] == "forbidden"

    # Note over 500 chars -> 422.
    too_long = client.post(
        f"/api/issues/{issue_id}/submit-resolution",
        json={"note": "x" * 501},
        headers=_bearer(water_token),
    )
    assert too_long.status_code == 422


# -------------------------------------------------------------------- staff
def test_get_staff_admin_only_and_department_shapes(client: TestClient) -> None:
    admin_token = _login_admin(client)
    response = client.get("/api/staff", headers=_bearer(admin_token))
    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert len(items) == 5
    expected = {
        "water.staff@greencampus.edu": ("Ravi Kumar", "water"),
        "electricity.staff@greencampus.edu": ("Suresh Reddy", "electricity"),
        "waste.staff@greencampus.edu": ("Kavitha Devi", "waste"),
        "green.staff@greencampus.edu": ("Ramesh Naidu", "green_space"),
        "maintenance.staff@greencampus.edu": ("Kiran Rao", "other"),
    }
    assert {
        item["email"]: (item["name"], item["department"]) for item in items
    } == expected
    for item in items:
        assert set(item) == {"id", "name", "email", "role", "department", "campus_id"}
        assert item["role"] == "staff"

    non_admins = [
        _login(client),
        _login(client, "faculty@greencampus.edu", "Faculty@123"),
        _login_staff(client, "water"),
    ]
    for token in non_admins:
        forbidden = client.get("/api/staff", headers=_bearer(token))
        assert forbidden.status_code == 403
        assert forbidden.json()["error"] == "forbidden"
        assert forbidden.json()["detail"] == "Admin access required"


def test_list_issues_assigned_to_me_and_no_raw_resolution_photo(
    client: TestClient,
) -> None:
    admin_token = _login_admin(client)
    water_token = _login_staff(client, "water")
    waste_token = _login_staff(client, "waste")
    workers = _staff_by_department(client, admin_token)

    water_list = client.get(
        "/api/issues",
        params={"assigned_to_me": "true", "page_size": 50},
        headers=_bearer(water_token),
    )
    assert water_list.status_code == 200, water_list.text
    water_body = water_list.json()
    assert water_body["total"] == 4
    assert all(
        item["assigned_to"] is not None
        and item["assigned_to"]["id"] == workers["water"]["id"]
        for item in water_body["items"]
    )
    # Seeded awaiting-verification water issue has a proof photo; list exposes
    # only the boolean and never the raw data URL.
    awaiting_item = next(
        item for item in water_body["items"] if item["status"] == "awaiting_verification"
    )
    assert awaiting_item["has_resolution_photo"] is True
    assert "resolution_photo" not in awaiting_item
    assert "data:image" not in water_list.text
    assert "iVBORw0KGgo" not in water_list.text

    waste_list = client.get(
        "/api/issues",
        params={"assigned_to_me": "true", "page_size": 50},
        headers=_bearer(waste_token),
    )
    assert waste_list.status_code == 200, waste_list.text
    waste_body = waste_list.json()
    assert waste_body["total"] == 2
    assert all(
        item["assigned_to"]["id"] == workers["waste"]["id"]
        for item in waste_body["items"]
    )

    # assigned_to_me combined with a status filter.
    awaiting_only = client.get(
        "/api/issues",
        params={
            "assigned_to_me": "true",
            "status": "awaiting_verification",
            "page_size": 50,
        },
        headers=_bearer(water_token),
    )
    assert awaiting_only.status_code == 200
    assert awaiting_only.json()["total"] == 1
    assert awaiting_only.json()["items"][0]["status"] == "awaiting_verification"

    # Admin is not assigned any seeded issue.
    admin_assigned = client.get(
        "/api/issues",
        params={"assigned_to_me": "true"},
        headers=_bearer(admin_token),
    )
    assert admin_assigned.status_code == 200
    assert admin_assigned.json()["total"] == 0


# ---------------------------------------------------------------- analytics
def test_analytics_awaiting_verification_and_overdue_all_unresolved(
    client: TestClient, settings: Settings
) -> None:
    response = client.get("/api/analytics/summary")
    assert response.status_code == 200, response.text
    body = response.json()
    totals = body["totals"]

    assert totals["awaiting_verification"] == 3
    assert (
        totals["pending"]
        + totals["in_progress"]
        + totals["awaiting_verification"]
        + totals["resolved"]
        == totals["total"]
    )
    assert (
        sum(item["awaiting_verification"] for item in body["by_category"]) == 3
    )
    assert sum(item["open"] for item in body["by_location"]) == (
        totals["pending"] + totals["in_progress"] + totals["awaiting_verification"]
    )

    conn = db.connect(settings.database_path)
    try:
        rows = conn.execute(
            "SELECT status, priority, created_at FROM issues"
        ).fetchall()
    finally:
        conn.close()

    now = utc_now()
    overdue_by_status = {
        "pending": 0,
        "in_progress": 0,
        "awaiting_verification": 0,
    }
    for row in rows:
        status = row["status"]
        if status not in overdue_by_status:
            continue
        if age_hours(row["created_at"], now) > OVERDUE_HOURS[row["priority"]]:
            overdue_by_status[status] += 1

    assert overdue_by_status["awaiting_verification"] > 0
    assert sum(overdue_by_status.values()) > overdue_by_status["awaiting_verification"]
    assert totals["overdue"] == sum(overdue_by_status.values())


# -------------------------------------------------------------------- reset
def test_reset_restores_eight_users_and_multistage_issue_seed(
    client: TestClient, settings: Settings
) -> None:
    admin_token = _login_admin(client)
    student_token = _login(client)
    extra = _create(client, student_token, title="Issue added before demo reset")
    assert extra.status_code == 201
    before = client.get(
        "/api/issues", params={"page_size": 50}, headers=_bearer(student_token)
    )
    assert before.json()["total"] == 19

    reset = client.post("/api/reset", headers=_bearer(admin_token))
    assert reset.status_code == 200, reset.text
    assert reset.json() == {"status": "reset"}

    conn = db.connect(settings.database_path)
    try:
        users = conn.execute(
            "SELECT email, role, department FROM users ORDER BY id"
        ).fetchall()
        issues = conn.execute(
            "SELECT status, assigned_to_id, resolution_note, submitted_at,"
            " verified_by_id, resolved_at FROM issues"
        ).fetchall()
        admin_id = conn.execute(
            "SELECT id FROM users WHERE email = 'admin@greencampus.edu'"
        ).fetchone()["id"]
    finally:
        conn.close()

    assert len(users) == 8
    assert sum(1 for user in users if user["role"] == "staff") == 5
    assert {user["role"] for user in users} == {"admin", "student", "faculty", "staff"}
    assert {
        user["email"]: user["department"]
        for user in users
        if user["role"] == "staff"
    } == {
        "water.staff@greencampus.edu": "water",
        "electricity.staff@greencampus.edu": "electricity",
        "waste.staff@greencampus.edu": "waste",
        "green.staff@greencampus.edu": "green_space",
        "maintenance.staff@greencampus.edu": "other",
    }

    assert len(issues) == 18
    counts = {
        status: sum(1 for row in issues if row["status"] == status)
        for status in ("pending", "in_progress", "awaiting_verification", "resolved")
    }
    assert counts == {
        "pending": 5,
        "in_progress": 5,
        "awaiting_verification": 3,
        "resolved": 5,
    }
    for row in issues:
        if row["status"] == "pending":
            assert row["assigned_to_id"] is None
        else:
            assert row["assigned_to_id"] is not None
        if row["status"] in ("awaiting_verification", "resolved"):
            assert row["resolution_note"]
            assert row["submitted_at"] is not None
        if row["status"] == "resolved":
            assert row["verified_by_id"] == admin_id
            assert row["resolved_at"] is not None
        else:
            assert row["resolved_at"] is None

    # Fresh login after reset works and sees all 18 seeded issues.
    fresh_student = _login(client)
    listing = client.get(
        "/api/issues", params={"page_size": 50}, headers=_bearer(fresh_student)
    )
    assert listing.status_code == 200
    assert listing.json()["total"] == 18
