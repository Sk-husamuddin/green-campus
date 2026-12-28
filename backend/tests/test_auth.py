"""Step 3 auth tests: register, login, /auth/me, bearer parsing and token ver."""
from __future__ import annotations

from dataclasses import replace
from datetime import timedelta

from fastapi.testclient import TestClient

from app import db
from app.config import Settings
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
):
    payload = {
        "name": name,
        "email": email,
        "password": password,
        "role": role,
    }
    if admin_code is not None:
        payload["admin_code"] = admin_code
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
    )
    assert faculty.status_code == 201, faculty.text
    assert faculty.json()["user"]["role"] == "faculty"

    duplicate = _register(
        client,
        name="Another Name",
        email="NEW.STUDENT@example.com",
        password="Another@123",
        role="student",
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"] == "conflict"
    assert isinstance(duplicate.json()["detail"], str) and duplicate.json()["detail"]

    seeded_duplicate = _register(
        client,
        email="student@greencampus.edu",
        role="student",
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

    wrong = _register(
        client,
        name="New Staff",
        email="new.staff@example.com",
        role="staff",
        admin_code="wrong-code",
    )
    assert wrong.status_code == 403
    assert wrong.json()["error"] == "forbidden"

    valid = _register(
        client,
        name="New Staff",
        email="new.staff@example.com",
        role="staff",
        admin_code=settings.admin_code,
    )
    assert valid.status_code == 201, valid.text
    assert valid.json()["user"]["role"] == "staff"
    assert valid.json()["user"]["department"] == ""
    me = client.get("/api/auth/me", headers=_bearer(valid.json()["token"]))
    assert me.status_code == 200
    assert me.json()["role"] == "staff"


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
