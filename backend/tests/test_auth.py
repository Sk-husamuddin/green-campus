"""Step 3 auth tests: register, login, /auth/me, bearer parsing and token ver."""
from __future__ import annotations

from dataclasses import replace
from datetime import timedelta

from fastapi.testclient import TestClient

from app import db
from app.config import Settings, parse_allowed_domains
from app.main import create_app
from app.security import create_token
from app.timeutils import utc_now


def _register(
    client: TestClient,
    *,
    name: str = "Test Student",
    email: str = "new.student@example.com",
    password: str = "Password@123",
    role: str = "student",
    admin_code: str | None = None,
    department: str | None = None,
    campus_id: str | None = "22CS0001",
):
    payload = {
        "name": name,
        "email": email,
        "password": password,
        "role": role,
    }
    if admin_code is not None:
        payload["admin_code"] = admin_code
    if department is not None:
        payload["department"] = department
    if campus_id is not None:
        payload["campus_id"] = campus_id
    return client.post("/api/auth/register", json=payload)


def _login(client: TestClient, email: str, password: str):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_register_student_faculty_duplicate(client: TestClient) -> None:
    student = _register(
        client,
        name="New Student",
        email="New.Student@Example.COM",
        password="Password@123",
        role="student",
    )
    assert student.status_code == 201, student.text
    body = student.json()
    assert set(body) == {"token", "user"}
    assert body["user"] == {
        "id": body["user"]["id"],
        "name": "New Student",
        "email": "new.student@example.com",
        "role": "student",
        "department": "",
        "campus_id": "22CS0001",
    }
    assert isinstance(body["token"], str) and body["token"]

    me = client.get("/api/auth/me", headers=_bearer(body["token"]))
    assert me.status_code == 200, me.text
    assert me.json() == body["user"]

    faculty = _register(
        client,
        name="New Faculty",
        email="new.faculty@example.com",
        password="Password@123",
        role="faculty",
        campus_id="FAC-CSE-001",
    )
    assert faculty.status_code == 201, faculty.text
    assert faculty.json()["user"]["role"] == "faculty"

    duplicate = _register(
        client,
        name="Another Name",
        email="NEW.STUDENT@example.com",
        password="Another@123",
        role="student",
        campus_id="22CS0002",
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"] == "conflict"
    assert isinstance(duplicate.json()["detail"], str) and duplicate.json()["detail"]

    seeded_duplicate = _register(
        client,
        email="student@greencampus.edu",
        role="student",
        campus_id="22CS0003",
    )
    assert seeded_duplicate.status_code == 409
    assert seeded_duplicate.json()["error"] == "conflict"

    short_password = _register(
        client,
        email="short@example.com",
        password="short",
        role="student",
    )
    assert short_password.status_code == 422
    assert short_password.json()["error"] == "validation_error"


def test_register_admin_admin_code_rules(
    client: TestClient, settings: Settings
) -> None:
    missing = _register(
        client,
        name="New Admin",
        email="new.admin@example.com",
        role="admin",
    )
    assert missing.status_code == 422
    assert missing.json()["error"] == "validation_error"

    blank = _register(
        client,
        name="New Admin",
        email="new.admin@example.com",
        role="admin",
        admin_code="   ",
    )
    assert blank.status_code == 422
    assert blank.json()["error"] == "validation_error"

    wrong = _register(
        client,
        name="New Admin",
        email="new.admin@example.com",
        role="admin",
        admin_code="wrong-code",
    )
    assert wrong.status_code == 403
    assert wrong.json()["error"] == "forbidden"

    valid = _register(
        client,
        name="New Admin",
        email="new.admin@example.com",
        role="admin",
        admin_code=settings.admin_code,
    )
    assert valid.status_code == 201, valid.text
    assert valid.json()["user"]["role"] == "admin"
    assert valid.json()["user"]["department"] == ""
    me = client.get("/api/auth/me", headers=_bearer(valid.json()["token"]))
    assert me.status_code == 200
    assert me.json()["role"] == "admin"
    assert me.json()["department"] == ""


def test_register_staff_requires_admin_code_and_fails_closed(
    client: TestClient, settings: Settings
) -> None:
    missing = _register(
        client,
        name="New Staff",
        email="new.staff@example.com",
        role="staff",
    )
    assert missing.status_code == 422
    assert missing.json()["error"] == "validation_error"

    missing_department = _register(
        client,
        name="New Staff",
        email="new.staff@example.com",
        role="staff",
        admin_code=settings.admin_code,
    )
    assert missing_department.status_code == 422
    assert missing_department.json()["error"] == "validation_error"

    invalid_department = _register(
        client,
        name="New Staff",
        email="new.staff@example.com",
        role="staff",
        admin_code=settings.admin_code,
        department="not-a-category",
    )
    assert invalid_department.status_code == 422
    assert invalid_department.json()["error"] == "validation_error"

    wrong = _register(
        client,
        name="New Staff",
        email="new.staff@example.com",
        role="staff",
        admin_code="wrong-code",
        department="water",
    )
    assert wrong.status_code == 403
    assert wrong.json()["error"] == "forbidden"

    valid = _register(
        client,
        name="New Staff",
        email="new.staff@example.com",
        role="staff",
        admin_code=settings.admin_code,
        department="water",
    )
    assert valid.status_code == 201, valid.text
    assert valid.json()["user"]["role"] == "staff"
    assert valid.json()["user"]["department"] == "water"
    me = client.get("/api/auth/me", headers=_bearer(valid.json()["token"]))
    assert me.status_code == 200
    assert me.json()["role"] == "staff"
    assert me.json()["department"] == "water"


def test_register_admin_fails_closed_when_admin_code_unset(
    settings: Settings,
) -> None:
    unset_settings = replace(settings, admin_code="")
    with TestClient(create_app(unset_settings)) as client:
        response = _register(
            client,
            name="Unset Admin",
            email="unset.admin@example.com",
            role="admin",
            admin_code="anything",
        )
        assert response.status_code == 403
        assert response.json()["error"] == "forbidden"

        # Missing code is still a schema validation error, not a 403.
        missing = _register(
            client,
            name="Unset Admin",
            email="unset.admin@example.com",
            role="admin",
        )
        assert missing.status_code == 422

        staff = _register(
            client,
            name="Unset Staff",
            email="unset.staff@example.com",
            role="staff",
            admin_code="anything",
            department="waste",
        )
        assert staff.status_code == 403
        assert staff.json()["error"] == "forbidden"


def test_login_success_and_generic_401(client: TestClient) -> None:
    ok = _login(client, "student@greencampus.edu", "Student@123")
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert set(body) == {"token", "user"}
    assert body["user"] == {
        "id": body["user"]["id"],
        "name": "Priya Nair",
        "email": "student@greencampus.edu",
        "role": "student",
        "department": "",
        "campus_id": "22CS1042",
    }
    me = client.get("/api/auth/me", headers=_bearer(body["token"]))
    assert me.status_code == 200
    assert me.json() == body["user"]

    admin_ok = _login(client, "admin@greencampus.edu", "Admin@123")
    assert admin_ok.status_code == 200
    assert admin_ok.json()["user"]["role"] == "admin"
    assert admin_ok.json()["user"]["department"] == ""

    staff_ok = _login(client, "water.staff@greencampus.edu", "Staff@123")
    assert staff_ok.status_code == 200
    assert staff_ok.json()["user"] == {
        "id": staff_ok.json()["user"]["id"],
        "name": "Ravi Kumar",
        "email": "water.staff@greencampus.edu",
        "role": "staff",
        "department": "water",
        "campus_id": "",
    }
    staff_me = client.get(
        "/api/auth/me", headers=_bearer(staff_ok.json()["token"])
    )
    assert staff_me.status_code == 200
    assert staff_me.json() == staff_ok.json()["user"]

    unknown = _login(client, "nobody@example.com", "Student@123")
    wrong_password = _login(client, "student@greencampus.edu", "Wrong@123")
    assert unknown.status_code == 401
    assert wrong_password.status_code == 401
    assert unknown.json() == wrong_password.json()
    assert unknown.json()["error"] == "unauthorized"
    assert isinstance(unknown.json()["detail"], str) and unknown.json()["detail"]
    assert "token" not in unknown.json() and "user" not in unknown.json()


def test_me_ok_case_insensitive_bearer_and_error_cases(
    client: TestClient, settings: Settings
) -> None:
    registered = _register(client)
    assert registered.status_code == 201
    token = registered.json()["token"]
    user = registered.json()["user"]

    for scheme in ("Bearer", "bearer", "BEARER"):
        response = client.get(
            "/api/auth/me", headers={"Authorization": f"{scheme} {token}"}
        )
        assert response.status_code == 200, (scheme, response.text)
        assert response.json() == user

    bad_headers = [
        None,
        {"Authorization": "Basic abc"},
        {"Authorization": "Bearer"},
        {"Authorization": "Bearer garbage"},
        {"Authorization": "Bearer a b"},
        {"Authorization": f"Bearer {token[:-1]}{'A' if token[-1] != 'A' else 'B'}"},
    ]
    for headers in bad_headers:
        response = client.get("/api/auth/me", headers=headers)
        assert response.status_code == 401, (headers, response.status_code)
        assert response.headers.get("www-authenticate") == "Bearer"
        assert response.json()["error"] == "unauthorized"

    # Valid HMAC signature but wrong password fingerprint / unknown user.
    wrong_ver_token = create_token(user["id"], "not-the-current-hash", settings)
    wrong_ver = client.get("/api/auth/me", headers=_bearer(wrong_ver_token))
    assert wrong_ver.status_code == 401
    assert wrong_ver.headers.get("www-authenticate") == "Bearer"

    unknown_sub_token = create_token(999_999, "whatever-hash", settings)
    unknown_sub = client.get("/api/auth/me", headers=_bearer(unknown_sub_token))
    assert unknown_sub.status_code == 401
    assert unknown_sub.headers.get("www-authenticate") == "Bearer"

    conn = db.connect(settings.database_path)
    try:
        row = conn.execute(
            "SELECT password_hash FROM users WHERE id = ?", (user["id"],)
        ).fetchone()
    finally:
        conn.close()
    expired_at = utc_now() - timedelta(minutes=settings.token_ttl_minutes + 5)
    expired_token = create_token(
        user["id"], row["password_hash"], settings, now=expired_at
    )
    expired = client.get("/api/auth/me", headers=_bearer(expired_token))
    assert expired.status_code == 401
    assert expired.headers.get("www-authenticate") == "Bearer"
    assert expired.json()["error"] == "unauthorized"


def test_parse_allowed_domains_normalizes_and_deduplicates() -> None:
    assert parse_allowed_domains("") == ()
    assert parse_allowed_domains("  @GreenCampus.EDU , greencampus.edu,foo.edu ") == (
        "greencampus.edu",
        "foo.edu",
    )


def test_register_enforces_allowed_email_domains_without_spoof_bypass(
    settings: Settings,
) -> None:
    allowed_settings = replace(
        settings, allowed_email_domains=("greencampus.edu",)
    )
    with TestClient(create_app(allowed_settings)) as client:
        allowed = _register(
            client,
            name="Allowed Student",
            email="new.student@greencampus.edu",
            role="student",
            campus_id="22CS2001",
        )
        assert allowed.status_code == 201, allowed.text
        assert allowed.json()["user"]["campus_id"] == "22CS2001"

        outsider = _register(
            client,
            email="outsider@gmail.com",
            role="student",
            campus_id="22CS2002",
        )
        assert outsider.status_code == 422
        assert outsider.json()["error"] == "validation_error"
        assert outsider.json()["detail"] == (
            "Use an official college email address (greencampus.edu)"
        )

        for email, campus_id in (
            ("user@evil-greencampus.edu", "22CS2003"),
            ("user@greencampus.edu.evil.com", "22CS2004"),
        ):
            spoof = _register(
                client,
                email=email,
                role="student",
                campus_id=campus_id,
            )
            assert spoof.status_code == 422, (email, spoof.text)
            assert spoof.json()["error"] == "validation_error"
            assert "Use an official college email address" in spoof.json()["detail"]

        # Seeded accounts still log in even though login is not domain-gated.
        legacy = _login(client, "student@greencampus.edu", "Student@123")
        assert legacy.status_code == 200, legacy.text

        meta = client.get("/api/meta")
        assert meta.status_code == 200
        assert meta.json()["allowed_email_domains"] == ["greencampus.edu"]


def test_register_campus_id_required_normalized_and_unique(
    client: TestClient,
) -> None:
    created = _register(
        client,
        name="Campus Id Student",
        email="campus.id@example.com",
        role="student",
        campus_id="  22cs-1042  ",
    )
    assert created.status_code == 201, created.text
    assert created.json()["user"]["campus_id"] == "22CS-1042"

    duplicate = _register(
        client,
        name="Campus Id Duplicate",
        email="campus.duplicate@example.com",
        role="faculty",
        campus_id="22cs-1042",
    )
    assert duplicate.status_code == 409
    assert duplicate.json() == {
        "error": "conflict",
        "detail": "This Roll Number / College ID is already registered",
    }

    for role, campus_id in (
        ("student", "12"),
        ("faculty", "22CS 1042"),
        ("student", "BAD_ID_123"),
        ("student", "A" * 25),
    ):
        invalid = _register(
            client,
            email=f"invalid.{role}.{len(campus_id)}@example.com",
            role=role,
            campus_id=campus_id,
        )
        assert invalid.status_code == 422, (role, campus_id, invalid.text)
        assert invalid.json()["error"] == "validation_error"

    missing = _register(
        client,
        name="No Campus Id",
        email="no.campus@example.com",
        role="faculty",
        campus_id=None,
    )
    assert missing.status_code == 422
    assert missing.json()["error"] == "validation_error"


# ----------------------------------------------------------- password reset
def test_forgot_password_unknown_and_preview_flag_rules(
    settings: Settings,
) -> None:
    # Preview OFF (default fail-closed): neither unknown nor student gets preview_code.
    preview_off = replace(settings, demo_reset_preview=False, smtp_host="")
    with TestClient(create_app(preview_off)) as client:
        unknown = client.post(
            "/api/auth/forgot-password", json={"email": "nobody@example.com"}
        )
        assert unknown.status_code == 200, unknown.text
        unknown_body = unknown.json()
        assert unknown_body["preview_code"] is None
        assert unknown_body["delivery"] == "suppressed"
        assert unknown_body["expires_in_minutes"] == 10
        assert "If an account exists" in unknown_body["message"]

        student = client.post(
            "/api/auth/forgot-password",
            json={"email": "  STUDENT@GreenCampus.EDU  "},
        )
        assert student.status_code == 200, student.text
        student_body = student.json()
        assert student_body["preview_code"] is None
        assert student_body["delivery"] == "suppressed"
        assert student_body["message"] == unknown_body["message"]

    # Preview ON: student gets 6-digit code (stored hashed); admin stays suppressed.
    preview_on = replace(settings, demo_reset_preview=True, smtp_host="")
    with TestClient(create_app(preview_on)) as client:
        student = client.post(
            "/api/auth/forgot-password", json={"email": "student@greencampus.edu"}
        )
        assert student.status_code == 200, student.text
        s_body = student.json()
        code = s_body["preview_code"]
        assert isinstance(code, str) and len(code) == 6 and code.isdigit()
        assert s_body["delivery"] == "demo_preview"

        # Plaintext code must NEVER be stored in password_resets.
        conn = db.connect(settings.database_path)
        try:
            row = conn.execute(
                "SELECT code_hash FROM password_resets ORDER BY id DESC LIMIT 1"
            ).fetchone()
            assert row is not None
            assert row["code_hash"] != code
            assert code not in row["code_hash"]
            assert len(row["code_hash"]) == 64
        finally:
            conn.close()

        # Admin accounts are protected even when DEMO_RESET_PREVIEW=true.
        admin = client.post(
            "/api/auth/forgot-password", json={"email": "admin@greencampus.edu"}
        )
        assert admin.status_code == 200, admin.text
        a_body = admin.json()
        assert a_body["preview_code"] is None
        assert a_body["delivery"] == "suppressed"


def test_reset_password_attempt_lockout_and_full_rotation(
    settings: Settings,
) -> None:
    preview_on = replace(settings, demo_reset_preview=True, smtp_host="")
    with TestClient(create_app(preview_on)) as client:
        # Grab an existing valid Bearer token BEFORE resetting password.
        old_login = _login(client, "student@greencampus.edu", "Student@123")
        assert old_login.status_code == 200, old_login.text
        old_token = old_login.json()["token"]
        assert client.get("/api/auth/me", headers=_bearer(old_token)).status_code == 200

        # Validation: blank-only and <8 char passwords -> 422 without echoing secret.
        for bad_pw in ("        ", "short1", "   x   "):
            bad = client.post(
                "/api/auth/reset-password",
                json={
                    "email": "student@greencampus.edu",
                    "code": "123456",
                    "new_password": bad_pw,
                },
            )
            assert bad.status_code == 422, (bad_pw, bad.status_code, bad.text)
            assert bad.json()["error"] == "validation_error"
            if bad_pw.strip():
                assert bad_pw not in bad.json()["detail"]

        # Issue code and burn all 5 attempts with wrong codes.
        req1 = client.post(
            "/api/auth/forgot-password", json={"email": "student@greencampus.edu"}
        )
        code1 = req1.json()["preview_code"]
        wrong_code = "000000" if code1 != "000000" else "999999"
        for attempt in range(5):
            fail_resp = client.post(
                "/api/auth/reset-password",
                json={
                    "email": "student@greencampus.edu",
                    "code": wrong_code,
                    "new_password": "NewPassword@123",
                },
            )
            assert fail_resp.status_code == 400, (attempt, fail_resp.text)
            assert fail_resp.json()["detail"] == "Invalid or expired reset code"

        # Even the real code MUST fail on attempt 6 (row invalidated).
        after_lock = client.post(
            "/api/auth/reset-password",
            json={
                "email": "student@greencampus.edu",
                "code": code1,
                "new_password": "NewPassword@123",
            },
        )
        assert after_lock.status_code == 400
        assert after_lock.json()["detail"] == "Invalid or expired reset code"

        # Issue a fresh code and complete a valid reset.
        req2 = client.post(
            "/api/auth/forgot-password", json={"email": "student@greencampus.edu"}
        )
        code2 = req2.json()["preview_code"]
        assert code2 is not None
        ok = client.post(
            "/api/auth/reset-password",
            json={
                "email": "student@greencampus.edu",
                "code": code2,
                "new_password": "NewPassword@123",
            },
        )
        assert ok.status_code == 200, ok.text
        assert "Password updated" in ok.json()["message"]

        # Reusing the same code fails.
        reuse = client.post(
            "/api/auth/reset-password",
            json={
                "email": "student@greencampus.edu",
                "code": code2,
                "new_password": "AnotherPassword@123",
            },
        )
        assert reuse.status_code == 400

        # Old password rejected, new password accepted, old Bearer token invalidated (401).
        assert _login(client, "student@greencampus.edu", "Student@123").status_code == 401
        new_login = _login(client, "student@greencampus.edu", "NewPassword@123")
        assert new_login.status_code == 200, new_login.text
        assert client.get("/api/auth/me", headers=_bearer(old_token)).status_code == 401
        assert (
            client.get(
                "/api/auth/me", headers=_bearer(new_login.json()["token"])
            ).status_code
            == 200
        )
