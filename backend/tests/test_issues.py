"""Step 3 issue tests: create/list/detail/patch/support/reset."""
from __future__ import annotations

from datetime import timedelta

from fastapi.testclient import TestClient

from app import db
from app.config import Settings
from app.timeutils import to_iso, utc_now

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


def _login_faculty(client: TestClient) -> str:
    return _login(client, "faculty@greencampus.edu", "Faculty@123")


def _register(
    client: TestClient,
    *,
    name: str = "Extra User",
    email: str = "extra.user@example.com",
    role: str = "student",
    campus_id: str | None = None,
) -> dict:
    if campus_id is None and role in ("student", "faculty"):
        local = email.split("@")[0].replace(".", "").upper()
        campus_id = ("C" + local)[:24]
    payload = {
        "name": name,
        "email": email,
        "password": "Password@123",
        "role": role,
    }
    if campus_id is not None:
        payload["campus_id"] = campus_id
    response = client.post("/api/auth/register", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def _create(
    client: TestClient,
    token: str,
    *,
    title: str = "Broken water tap in library",
    description: str = "A leaking tap is pooling water near the library washroom.",
    location_id: str = "library",
    **extra,
):
    payload = {
        "title": title,
        "description": description,
        "location_id": location_id,
        **extra,
    }
    return client.post("/api/issues", json=payload, headers=_bearer(token))


def _db_execute(settings: Settings, sql: str, params: tuple = ()) -> None:
    conn = db.connect(settings.database_path)
    try:
        conn.execute(sql, params)
    finally:
        conn.close()


def _db_row(settings: Settings, sql: str, params: tuple = ()):
    conn = db.connect(settings.database_path)
    try:
        return conn.execute(sql, params).fetchone()
    finally:
        conn.close()


# ------------------------------------------------------------------- create
def test_create_issue_rules_explicit_fields_and_auth(client: TestClient) -> None:
    student_token = _login(client)

    unauth = client.post(
        "/api/issues",
        json={
            "title": "Broken water tap in library",
            "description": "A leaking tap is pooling water near the library.",
            "location_id": "library",
        },
    )
    assert unauth.status_code == 401
    assert unauth.headers.get("www-authenticate") == "Bearer"

    ruled = _create(
        client,
        student_token,
        title="Water leak in library washroom",
        description="A leaking tap is pooling water near the washroom basin.",
        location_id="library",
    )
    assert ruled.status_code == 201, ruled.text
    body = ruled.json()
    assert body["category"] == "water"
    assert body["priority"] == "medium"
    assert body["sdgs"] == [6, 12]
    assert body["status"] == "pending"
    assert body["location_id"] == "library"
    assert body["location_name"] == "Library"
    assert body["location_detail"] == ""
    assert body["reporter"] == {
        "id": body["reporter"]["id"],
        "name": "Priya Nair",
        "role": "student",
    }
    assert body["support_count"] == 0
    assert body["supported_by_me"] is False
    assert body["has_photo"] is False
    assert body["assigned_to"] is None
    assert body["resolution_note"] == ""
    assert body["has_resolution_photo"] is False
    assert body["submitted_at"] is None
    assert body["verified_by"] is None
    assert body["overdue"] is False
    assert body["photo"] is None
    assert body["resolution_photo"] is None
    assert body["resolved_at"] is None
    assert body["created_at"] == body["updated_at"]
    assert len(body["history"]) == 1
    assert body["history"][0] == {
        "status": "pending",
        "note": "",
        "by_name": "Priya Nair",
        "at": body["created_at"],
    }

    high = _create(
        client,
        student_token,
        title="Exposed electrical wire sparking",
        description="An exposed wire is sparking near the socket and is dangerous.",
        location_id="parking",
    )
    assert high.status_code == 201, high.text
    assert high.json()["category"] == "electricity"
    assert high.json()["priority"] == "high"
    assert high.json()["sdgs"] == [7, 13]

    explicit = _create(
        client,
        student_token,
        title="Water leak in library washroom",
        description="A leaking tap is pooling water near the washroom basin.",
        location_id="canteen",
        location_detail="Behind the canteen counter",
        category="waste",
        priority="low",
    )
    assert explicit.status_code == 201, explicit.text
    explicit_body = explicit.json()
    assert explicit_body["category"] == "waste"
    assert explicit_body["priority"] == "low"
    assert explicit_body["sdgs"] == [11, 12]
    assert explicit_body["location_id"] == "canteen"
    assert explicit_body["location_name"] == "Canteen"
    assert explicit_body["location_detail"] == "Behind the canteen counter"


def test_create_issue_photo_validation(client: TestClient) -> None:
    token = _login(client)
    valid = _create(
        client,
        token,
        title="Photo issue probe",
        description="This issue includes a valid base64 photo data URL.",
        location_id="garden",
        photo=PNG_DATA_URL,
    )
    assert valid.status_code == 201, valid.text
    body = valid.json()
    assert body["photo"] == PNG_DATA_URL
    assert body["has_photo"] is True

    detail = client.get(f"/api/issues/{body['id']}", headers=_bearer(token))
    assert detail.status_code == 200
    assert detail.json()["photo"] == PNG_DATA_URL

    oversized = _create(
        client,
        token,
        title="Oversized photo probe",
        description="This issue has an oversized photo payload.",
        location_id="garden",
        photo="data:image/png;base64," + "A" * 2_000_000,
    )
    assert oversized.status_code == 422
    assert oversized.json()["error"] == "validation_error"

    bad_mime = _create(
        client,
        token,
        title="Bad mime photo probe",
        description="This issue has an unsupported image mime type.",
        location_id="garden",
        photo="data:image/gif;base64,AAAA",
    )
    assert bad_mime.status_code == 422
    assert bad_mime.json()["error"] == "validation_error"

    bad_base64 = _create(
        client,
        token,
        title="Bad base64 photo probe",
        description="This issue has a malformed base64 photo payload.",
        location_id="garden",
        photo="data:image/png;base64,@@@not-base64@@@",
    )
    assert bad_base64.status_code == 422


# --------------------------------------------------------------------- list
def test_list_filters_location_detail_q_escaping(client: TestClient) -> None:
    student_token = _login(client)
    faculty_token = _login_faculty(client)

    a = _create(
        client,
        student_token,
        title="Noise complaint zqxlistprobe",
        description="Unusual humming from the ventilation unit near the study area.",
        location_id="main_block",
        location_detail="Behind the Solar Bench ZQX",
    )
    b = _create(
        client,
        faculty_token,
        title="Garbage overflow zqxlistprobe",
        description="Garbage bags are piled up beside the steps and need pickup.",
        location_id="canteen",
        location_detail="100% service lane",
    )
    c = _create(
        client,
        faculty_token,
        title="Paint damage zqxlistprobe",
        description="Paint is peeling from the wall beside the door frame.",
        location_id="canteen",
        location_detail="100X service lane",
    )
    d = _create(
        client,
        student_token,
        title="Faded sign zqxlistprobe",
        description="A sign near the entrance has faded letters and numbers.",
        location_id="library",
        location_detail="alpha_beta corner",
    )
    e = _create(
        client,
        student_token,
        title="Faded sign two zqxlistprobe",
        description="Another sign near the entrance has faded letters and numbers.",
        location_id="library",
        location_detail="alphaXbeta corner",
    )
    ids = {name: resp.json()["id"] for name, resp in [("a", a), ("b", b), ("c", c), ("d", d), ("e", e)]}
    for resp in (a, b, c, d, e):
        assert resp.status_code == 201, resp.text

    no_auth = client.get("/api/issues")
    assert no_auth.status_code == 401
    assert no_auth.headers.get("www-authenticate") == "Bearer"

    marker = client.get(
        "/api/issues",
        params={"q": "zqxlistprobe", "page_size": 50},
        headers=_bearer(student_token),
    )
    assert marker.status_code == 200, marker.text
    assert marker.json()["total"] == 5
    assert {item["id"] for item in marker.json()["items"]} == set(ids.values())

    by_location_detail = client.get(
        "/api/issues",
        params={"q": "SOLAR BENCH"},
        headers=_bearer(student_token),
    )
    assert by_location_detail.status_code == 200
    assert by_location_detail.json()["total"] == 1
    assert by_location_detail.json()["items"][0]["id"] == ids["a"]

    percent_literal = client.get(
        "/api/issues",
        params={"q": "100%"},
        headers=_bearer(student_token),
    )
    assert percent_literal.status_code == 200
    assert percent_literal.json()["total"] == 1
    assert percent_literal.json()["items"][0]["id"] == ids["b"]

    underscore_literal = client.get(
        "/api/issues",
        params={"q": "alpha_beta"},
        headers=_bearer(student_token),
    )
    assert underscore_literal.status_code == 200
    assert underscore_literal.json()["total"] == 1
    assert underscore_literal.json()["items"][0]["id"] == ids["d"]

    by_category = client.get(
        "/api/issues",
        params={"q": "zqxlistprobe", "category": "waste"},
        headers=_bearer(student_token),
    )
    assert by_category.status_code == 200
    assert by_category.json()["total"] == 1
    assert by_category.json()["items"][0]["id"] == ids["b"]

    by_location = client.get(
        "/api/issues",
        params={"q": "zqxlistprobe", "location_id": "canteen"},
        headers=_bearer(student_token),
    )
    assert by_location.status_code == 200
    assert {item["id"] for item in by_location.json()["items"]} == {ids["b"], ids["c"]}

    by_status = client.get(
        "/api/issues",
        params={"q": "zqxlistprobe", "status": "resolved"},
        headers=_bearer(student_token),
    )
    assert by_status.status_code == 200
    assert by_status.json()["total"] == 0
    assert by_status.json()["items"] == []

    seeded_resolved = client.get(
        "/api/issues",
        params={"status": "resolved", "page_size": 50},
        headers=_bearer(student_token),
    )
    assert seeded_resolved.status_code == 200
    assert seeded_resolved.json()["total"] == 5
    assert all(item["status"] == "resolved" for item in seeded_resolved.json()["items"])

    mine = client.get(
        "/api/issues",
        params={"mine": "true", "q": "zqxlistprobe", "page_size": 50},
        headers=_bearer(student_token),
    )
    assert mine.status_code == 200
    assert {item["id"] for item in mine.json()["items"]} == {
        ids["a"],
        ids["d"],
        ids["e"],
    }
    assert all(item["reporter"]["role"] == "student" for item in mine.json()["items"])

    for params in (
        {"category": "bogus"},
        {"location_id": "bogus"},
        {"status": "bogus"},
        {"sort": "oldest"},
        {"page": 0},
        {"page_size": 0},
        {"page_size": 51},
    ):
        invalid = client.get("/api/issues", params=params, headers=_bearer(student_token))
        assert invalid.status_code == 422, (params, invalid.status_code, invalid.text)
        assert invalid.json()["error"] == "validation_error"


def test_list_mine_pagination_and_no_raw_photo(client: TestClient) -> None:
    created_user = _register(
        client,
        name="Pagination User",
        email="pager@example.com",
        role="student",
    )
    token = created_user["token"]
    user_id = created_user["user"]["id"]

    first = _create(
        client,
        token,
        title="Photo list probe one",
        description="A valid photo should only expose has_photo in list responses.",
        location_id="main_block",
        photo=PNG_DATA_URL,
    )
    second = _create(
        client,
        token,
        title="Photo list probe two",
        description="A second issue has no photo attached.",
        location_id="labs",
    )
    third = _create(
        client,
        token,
        title="Photo list probe three",
        description="A third issue is used to check pagination.",
        location_id="parking",
    )
    assert first.status_code == 201 and second.status_code == 201 and third.status_code == 201
    first_id = first.json()["id"]

    mine = client.get(
        "/api/issues",
        params={"mine": "true", "page_size": 50},
        headers=_bearer(token),
    )
    assert mine.status_code == 200
    mine_body = mine.json()
    assert mine_body["total"] == 3
    assert len(mine_body["items"]) == 3
    assert all(item["reporter"]["id"] == user_id for item in mine_body["items"])
    assert "photo" not in mine_body["items"][0]
    assert "history" not in mine_body["items"][0]
    photo_item = next(item for item in mine_body["items"] if item["id"] == first_id)
    assert photo_item["has_photo"] is True
    assert "data:image" not in mine.text
    assert "iVBORw0KGgo" not in mine.text
    non_photo = next(
        item for item in mine_body["items"] if item["id"] == second.json()["id"]
    )
    assert non_photo["has_photo"] is False

    all_issues = client.get(
        "/api/issues",
        params={"page_size": 50},
        headers=_bearer(token),
    )
    assert all_issues.status_code == 200
    all_body = all_issues.json()
    assert all_body["total"] == 21
    assert len(all_body["items"]) == 21
    assert "data:image" not in all_issues.text
    full_ids = [item["id"] for item in all_body["items"]]

    paginated_ids: list[int] = []
    for page in range(1, 6):
        page_resp = client.get(
            "/api/issues",
            params={"page": page, "page_size": 5},
            headers=_bearer(token),
        )
        assert page_resp.status_code == 200
        page_body = page_resp.json()
        assert page_body["total"] == 21
        assert page_body["page"] == page
        assert page_body["page_size"] == 5
        expected_len = 5 if page <= 4 else 1
        assert len(page_body["items"]) == expected_len
        paginated_ids.extend(item["id"] for item in page_body["items"])
    assert paginated_ids == full_ids
    assert len(set(paginated_ids)) == 21

    beyond = client.get(
        "/api/issues",
        params={"page": 6, "page_size": 5},
        headers=_bearer(token),
    )
    assert beyond.status_code == 200
    assert beyond.json()["items"] == []
    assert beyond.json()["total"] == 21


def test_list_sort_priority_overdue_across_page_boundaries(
    client: TestClient, settings: Settings
) -> None:
    token = _login(client)
    specs = [
        ("low", 200),  # overdue low
        ("high", 10),  # not overdue high
        ("high", 30),  # overdue high
        ("medium", 80),  # overdue medium
    ]
    ids: dict[str, int] = {}
    now = utc_now()
    for index, (priority, age) in enumerate(specs):
        response = _create(
            client,
            token,
            title=f"Priority ordering probe {index}",
            description="Priority sorting probe zqxpriorityprobe needs attention.",
            location_id="garden",
            priority=priority,
        )
        assert response.status_code == 201, response.text
        issue_id = response.json()["id"]
        key = f"{priority}-{age}"
        ids[key] = issue_id
        created = to_iso(now - timedelta(hours=age))
        _db_execute(
            settings,
            "UPDATE issues SET created_at = ?, updated_at = ? WHERE id = ?",
            (created, created, issue_id),
        )

    page1 = client.get(
        "/api/issues",
        params={"q": "zqxpriorityprobe", "sort": "priority", "page": 1, "page_size": 2},
        headers=_bearer(token),
    )
    assert page1.status_code == 200, page1.text
    body1 = page1.json()
    assert body1["total"] == 4
    assert [item["id"] for item in body1["items"]] == [
        ids["high-30"],
        ids["medium-80"],
    ]
    assert [item["priority"] for item in body1["items"]] == ["high", "medium"]
    assert [item["overdue"] for item in body1["items"]] == [True, True]

    page2 = client.get(
        "/api/issues",
        params={"q": "zqxpriorityprobe", "sort": "priority", "page": 2, "page_size": 2},
        headers=_bearer(token),
    )
    assert page2.status_code == 200, page2.text
    body2 = page2.json()
    assert body2["total"] == 4
    # The overdue low-priority issue must stay ahead of the non-overdue high one
    # across the page boundary, proving overdue sorting happens before LIMIT.
    assert [item["id"] for item in body2["items"]] == [
        ids["low-200"],
        ids["high-10"],
    ]
    assert [item["priority"] for item in body2["items"]] == ["low", "high"]
    assert [item["overdue"] for item in body2["items"]] == [True, False]


# ------------------------------------------------------------------- detail
def test_detail_photo_history_404_and_422(client: TestClient) -> None:
    student_token = _login(client)
    admin_token = _login_admin(client)

    created = _create(
        client,
        student_token,
        title="Water leak detail probe",
        description="A leaking pipe is dripping near the library entrance.",
        location_id="library",
        location_detail="Near entrance",
        photo=PNG_DATA_URL,
    )
    assert created.status_code == 201, created.text
    issue_id = created.json()["id"]

    patched = client.patch(
        f"/api/issues/{issue_id}",
        json={"status": "in_progress", "note": "Plumber assigned"},
        headers=_bearer(admin_token),
    )
    assert patched.status_code == 200, patched.text

    detail = client.get(f"/api/issues/{issue_id}", headers=_bearer(student_token))
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["photo"] == PNG_DATA_URL
    assert body["has_photo"] is True
    assert body["resolution_photo"] is None
    assert body["has_resolution_photo"] is False
    assert body["assigned_to"] is None
    assert body["resolution_note"] == ""
    assert body["submitted_at"] is None
    assert body["verified_by"] is None
    assert len(body["history"]) == 2
    assert body["history"][0]["status"] == "pending"
    assert body["history"][0]["note"] == ""
    assert body["history"][0]["by_name"] == "Priya Nair"
    assert body["history"][1]["status"] == "in_progress"
    assert body["history"][1]["note"] == "Plumber assigned"
    assert body["history"][1]["by_name"] == "Aarav Sharma"
    assert body["history"][0]["at"] <= body["history"][1]["at"]

    missing = client.get("/api/issues/999999", headers=_bearer(student_token))
    assert missing.status_code == 404
    assert missing.json()["error"] == "not_found"

    for bad_id in ("0", "-1", "abc"):
        invalid = client.get(f"/api/issues/{bad_id}", headers=_bearer(student_token))
        assert invalid.status_code == 422, (bad_id, invalid.status_code)
        assert invalid.json()["error"] == "validation_error"

    no_auth = client.get(f"/api/issues/{issue_id}")
    assert no_auth.status_code == 401
    assert no_auth.headers.get("www-authenticate") == "Bearer"


# -------------------------------------------------------------------- patch
def test_patch_admin_only_and_validation(client: TestClient) -> None:
    student_token = _login(client)
    faculty_token = _login_faculty(client)
    admin_token = _login_admin(client)

    created = _create(client, student_token)
    assert created.status_code == 201
    issue_id = created.json()["id"]

    for token in (student_token, faculty_token):
        forbidden = client.patch(
            f"/api/issues/{issue_id}",
            json={"status": "in_progress"},
            headers=_bearer(token),
        )
        assert forbidden.status_code == 403
        assert forbidden.json()["error"] == "forbidden"

    no_auth = client.patch(f"/api/issues/{issue_id}", json={"status": "in_progress"})
    assert no_auth.status_code == 401
    assert no_auth.headers.get("www-authenticate") == "Bearer"

    missing = client.patch(
        "/api/issues/999999",
        json={"status": "in_progress"},
        headers=_bearer(admin_token),
    )
    assert missing.status_code == 404
    assert missing.json()["error"] == "not_found"

    bad_path = client.patch(
        "/api/issues/0",
        json={"status": "in_progress"},
        headers=_bearer(admin_token),
    )
    assert bad_path.status_code == 422

    invalid_bodies = [
        {},
        {"status": None},
        {"category": None},
        {"priority": None},
        {"note": None},
        {"assigned_to_id": None},
        {"assigned_to_id": 0},
        {"status": "done"},
        {"note": "x" * 501},
    ]
    for body in invalid_bodies:
        response = client.patch(
            f"/api/issues/{issue_id}",
            json=body,
            headers=_bearer(admin_token),
        )
        assert response.status_code == 422, (body, response.status_code, response.text)
        assert response.json()["error"] == "validation_error"

    # assigned_to_id must reference an existing staff user (422 non-staff, 404 missing).
    student = _register(client, name="Not Staff", email="not.staff@example.com")
    non_staff = client.patch(
        f"/api/issues/{issue_id}",
        json={"assigned_to_id": student["user"]["id"]},
        headers=_bearer(admin_token),
    )
    assert non_staff.status_code == 422
    assert non_staff.json()["error"] == "validation_error"

    missing_staff = client.patch(
        f"/api/issues/{issue_id}",
        json={"assigned_to_id": 999999},
        headers=_bearer(admin_token),
    )
    assert missing_staff.status_code == 404
    assert missing_staff.json()["error"] == "not_found"

    null_body = client.patch(
        f"/api/issues/{issue_id}",
        content="null",
        headers={**_bearer(admin_token), "Content-Type": "application/json"},
    )
    assert null_body.status_code == 422
    assert null_body.json()["error"] == "validation_error"


def test_patch_resolved_direct_block_and_edits_work(
    client: TestClient, settings: Settings
) -> None:
    student_token = _login(client)
    admin_token = _login_admin(client)

    created = _create(
        client,
        student_token,
        title="Water leak patch probe",
        description="A leaking tap is pooling water near the library washroom.",
    )
    assert created.status_code == 201
    issue_id = created.json()["id"]
    old_updated_at = "2020-01-01T00:00:00Z"
    _db_execute(
        settings,
        "UPDATE issues SET updated_at = ? WHERE id = ?",
        (old_updated_at, issue_id),
    )

    # Same category value is not a change.
    same_category = client.patch(
        f"/api/issues/{issue_id}",
        json={"category": "water"},
        headers=_bearer(admin_token),
    )
    assert same_category.status_code == 200, same_category.text
    same_body = same_category.json()
    assert same_body["updated_at"] == old_updated_at
    assert len(same_body["history"]) == 1

    # Empty/blank note is not a non-empty note.
    blank_note = client.patch(
        f"/api/issues/{issue_id}",
        json={"note": "   "},
        headers=_bearer(admin_token),
    )
    assert blank_note.status_code == 200, blank_note.text
    assert blank_note.json()["updated_at"] == old_updated_at
    assert len(blank_note.json()["history"]) == 1

    # Note-only patch appends history but does not bump updated_at.
    note_only = client.patch(
        f"/api/issues/{issue_id}",
        json={"note": "  Investigating the reported issue.  "},
        headers=_bearer(admin_token),
    )
    assert note_only.status_code == 200, note_only.text
    note_body = note_only.json()
    assert note_body["status"] == "pending"
    assert note_body["updated_at"] == old_updated_at
    assert len(note_body["history"]) == 2
    assert note_body["history"][-1]["status"] == "pending"
    assert note_body["history"][-1]["note"] == "Investigating the reported issue."
    assert note_body["history"][-1]["by_name"] == "Aarav Sharma"

    # Priority value change bumps updated_at without adding history.
    changed_priority = client.patch(
        f"/api/issues/{issue_id}",
        json={"priority": "high"},
        headers=_bearer(admin_token),
    )
    assert changed_priority.status_code == 200, changed_priority.text
    changed_body = changed_priority.json()
    assert changed_body["priority"] == "high"
    assert changed_body["updated_at"] != old_updated_at
    assert len(changed_body["history"]) == 2

    # Admin cannot jump directly to resolved from pending.
    blocked = client.patch(
        f"/api/issues/{issue_id}",
        json={"status": "resolved", "note": "Fixed the leak"},
        headers=_bearer(admin_token),
    )
    assert blocked.status_code == 409
    assert blocked.json()["error"] == "conflict"
    assert blocked.json()["detail"] == (
        "Issue must be assigned to staff and submitted for verification before resolving"
    )
    still_pending = client.get(
        f"/api/issues/{issue_id}", headers=_bearer(admin_token)
    ).json()
    assert still_pending["status"] == "pending"
    assert still_pending["resolved_at"] is None
    assert len(still_pending["history"]) == 2

    in_progress = client.patch(
        f"/api/issues/{issue_id}",
        json={"status": "in_progress"},
        headers=_bearer(admin_token),
    )
    assert in_progress.status_code == 200, in_progress.text
    assert in_progress.json()["status"] == "in_progress"
    assert in_progress.json()["resolved_at"] is None
    assert len(in_progress.json()["history"]) == 3
    assert in_progress.json()["history"][-1]["status"] == "in_progress"
    assert in_progress.json()["history"][-1]["note"] == ""

    # Still blocked while merely in_progress (no staff submission yet).
    blocked_again = client.patch(
        f"/api/issues/{issue_id}",
        json={"status": "resolved"},
        headers=_bearer(admin_token),
    )
    assert blocked_again.status_code == 409
    assert blocked_again.json()["error"] == "conflict"

    # Category edits remain allowed.
    recategorized = client.patch(
        f"/api/issues/{issue_id}",
        json={"category": "waste"},
        headers=_bearer(admin_token),
    )
    assert recategorized.status_code == 200, recategorized.text
    assert recategorized.json()["category"] == "waste"
    assert recategorized.json()["status"] == "in_progress"


# ------------------------------------------------------------------ support
def test_support_idempotent_own_resolved_and_missing(client: TestClient) -> None:
    student_token = _login(client)
    faculty_token = _login_faculty(client)
    admin_token = _login_admin(client)

    missing = client.post("/api/issues/999999/support", headers=_bearer(faculty_token))
    assert missing.status_code == 404
    assert missing.json()["error"] == "not_found"

    bad_path = client.post("/api/issues/0/support", headers=_bearer(faculty_token))
    assert bad_path.status_code == 422

    no_auth = client.post("/api/issues/1/support")
    assert no_auth.status_code == 401
    assert no_auth.headers.get("www-authenticate") == "Bearer"

    created = _create(client, student_token)
    assert created.status_code == 201
    issue_id = created.json()["id"]

    own = client.post(f"/api/issues/{issue_id}/support", headers=_bearer(student_token))
    assert own.status_code == 409
    assert own.json()["error"] == "conflict"

    first = client.post(f"/api/issues/{issue_id}/support", headers=_bearer(faculty_token))
    assert first.status_code == 200, first.text
    assert first.json() == {"support_count": 1, "supported_by_me": True}

    repeat = client.post(f"/api/issues/{issue_id}/support", headers=_bearer(faculty_token))
    assert repeat.status_code == 200, repeat.text
    assert repeat.json() == {"support_count": 1, "supported_by_me": True}

    detail_faculty = client.get(
        f"/api/issues/{issue_id}", headers=_bearer(faculty_token)
    )
    assert detail_faculty.json()["support_count"] == 1
    assert detail_faculty.json()["supported_by_me"] is True

    detail_reporter = client.get(
        f"/api/issues/{issue_id}", headers=_bearer(student_token)
    )
    assert detail_reporter.json()["support_count"] == 1
    assert detail_reporter.json()["supported_by_me"] is False

    listed = client.get(
        "/api/issues",
        params={"q": "Broken water tap"},
        headers=_bearer(faculty_token),
    )
    matched = next(item for item in listed.json()["items"] if item["id"] == issue_id)
    assert matched["support_count"] == 1
    assert matched["supported_by_me"] is True

    staff_items = client.get("/api/staff", headers=_bearer(admin_token)).json()["items"]
    staff = staff_items[0]
    staff_token = _login(client, staff["email"], "Staff@123")
    assigned = client.patch(
        f"/api/issues/{issue_id}",
        json={"assigned_to_id": staff["id"]},
        headers=_bearer(admin_token),
    )
    assert assigned.status_code == 200, assigned.text
    submitted = client.post(
        f"/api/issues/{issue_id}/submit-resolution",
        json={"note": "Fixed the reported issue completely."},
        headers=_bearer(staff_token),
    )
    assert submitted.status_code == 200, submitted.text
    resolved = client.post(
        f"/api/issues/{issue_id}/verify",
        json={"approved": True},
        headers=_bearer(admin_token),
    )
    assert resolved.status_code == 200, resolved.text

    support_resolved = client.post(
        f"/api/issues/{issue_id}/support", headers=_bearer(faculty_token)
    )
    assert support_resolved.status_code == 409
    assert support_resolved.json()["error"] == "conflict"

    other_user = _register(
        client,
        name="Other Supporter",
        email="other.supporter@example.com",
        role="student",
    )
    support_resolved_other = client.post(
        f"/api/issues/{issue_id}/support",
        headers=_bearer(other_user["token"]),
    )
    assert support_resolved_other.status_code == 409


# -------------------------------------------------------------------- reset
def test_reset_admin_only_restores_seed_and_invalidates_tokens(
    client: TestClient, settings: Settings
) -> None:
    admin_token = _login_admin(client)
    student_token = _login(client)

    _register(client, name="Temp Account", email="temp.account@example.com")
    extra = _create(client, student_token, title="Extra issue before reset")
    assert extra.status_code == 201
    before = client.get(
        "/api/issues", params={"page_size": 50}, headers=_bearer(student_token)
    )
    assert before.json()["total"] == 19

    no_auth = client.post("/api/reset")
    assert no_auth.status_code == 401
    assert no_auth.headers.get("www-authenticate") == "Bearer"

    student_reset = client.post("/api/reset", headers=_bearer(student_token))
    assert student_reset.status_code == 403
    assert student_reset.json()["error"] == "forbidden"

    still_there = client.get(
        "/api/issues", params={"page_size": 50}, headers=_bearer(student_token)
    )
    assert still_there.json()["total"] == 19

    reset_resp = client.post("/api/reset", headers=_bearer(admin_token))
    assert reset_resp.status_code == 200, reset_resp.text
    assert reset_resp.json() == {"status": "reset"}

    old_admin = client.get("/api/auth/me", headers=_bearer(admin_token))
    assert old_admin.status_code == 401
    assert old_admin.headers.get("www-authenticate") == "Bearer"
    old_student = client.get("/api/auth/me", headers=_bearer(student_token))
    assert old_student.status_code == 401
    assert old_student.headers.get("www-authenticate") == "Bearer"

    fresh_student = _login(client)
    after = client.get(
        "/api/issues", params={"page_size": 50}, headers=_bearer(fresh_student)
    )
    assert after.status_code == 200
    assert after.json()["total"] == 18
    assert len(after.json()["items"]) == 18

    fresh_admin = _login_admin(client)
    assert client.get("/api/auth/me", headers=_bearer(fresh_admin)).status_code == 200

    conn = db.connect(settings.database_path)
    try:
        assert conn.execute("SELECT COUNT(*) AS n FROM users").fetchone()["n"] == 8
        assert (
            conn.execute(
                "SELECT COUNT(*) AS n FROM users WHERE role = 'staff'"
            ).fetchone()["n"]
            == 5
        )
        assert conn.execute("SELECT COUNT(*) AS n FROM issues").fetchone()["n"] == 18
        statuses = {
            row["status"]
            for row in conn.execute("SELECT status FROM issues").fetchall()
        }
        assert statuses == {
            "pending",
            "in_progress",
            "awaiting_verification",
            "resolved",
        }
    finally:
        conn.close()
