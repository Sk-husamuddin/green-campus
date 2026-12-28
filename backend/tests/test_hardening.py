"""Step 6 hardening tests: auth/role sweeps, CORS, validation safety, AI offline."""
from __future__ import annotations

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.schemas import SDGS_BY_CATEGORY, Category

ANALYZE_KEYS = {"category", "priority", "sdgs", "reason", "source", "similar"}
ERROR_KEYS = {"error", "detail"}

PROTECTED_ENDPOINTS: list[tuple[str, str, dict | None]] = [
    ("GET", "/api/auth/me", None),
    (
        "POST",
        "/api/issues/analyze",
        {
            "title": "Water leak in library",
            "description": "A leaking tap is pooling water near the library washroom.",
        },
    ),
    (
        "POST",
        "/api/issues",
        {
            "title": "Broken tap auth probe",
            "description": "A leaking tap is pooling water near the library washroom.",
            "location_id": "library",
        },
    ),
    ("GET", "/api/issues", None),
    ("GET", "/api/issues/1", None),
    ("GET", "/api/staff", None),
    ("PATCH", "/api/issues/1", {"status": "in_progress"}),
    ("POST", "/api/issues/1/submit-resolution", {"note": "Fixed the issue."}),
    ("POST", "/api/issues/1/verify", {"approved": True}),
    ("POST", "/api/issues/1/support", None),
    ("POST", "/api/reset", None),
]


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


def _assert_error_envelope(response, status: int, code: str) -> None:
    assert response.status_code == status, response.text
    body = response.json()
    assert set(body) == ERROR_KEYS
    assert body["error"] == code
    assert isinstance(body["detail"], str) and body["detail"]


# ---------------------------------------------------------------- auth sweep
def test_protected_endpoints_require_bearer_token(client: TestClient) -> None:
    for method, path, payload in PROTECTED_ENDPOINTS:
        response = client.request(method, path, json=payload)
        _assert_error_envelope(response, 401, "unauthorized")
        assert response.headers.get("www-authenticate") == "Bearer", (
            method,
            path,
            response.headers,
        )


# ---------------------------------------------------------------- role sweep
def test_student_and_faculty_forbidden_on_admin_endpoints(client: TestClient) -> None:
    tokens = {
        "student": _login(client),
        "faculty": _login(
            client, "faculty@greencampus.edu", "Faculty@123"
        ),
        "staff": _login(client, "water.staff@greencampus.edu", "Staff@123"),
    }
    for role, token in tokens.items():
        patched = client.patch(
            "/api/issues/1",
            json={"status": "in_progress"},
            headers=_bearer(token),
        )
        _assert_error_envelope(patched, 403, "forbidden")

        reset = client.post("/api/reset", headers=_bearer(token))
        _assert_error_envelope(reset, 403, "forbidden")

        staff_list = client.get("/api/staff", headers=_bearer(token))
        _assert_error_envelope(staff_list, 403, "forbidden")

        verified = client.post(
            "/api/issues/1/verify",
            json={"approved": True},
            headers=_bearer(token),
        )
        _assert_error_envelope(verified, 403, "forbidden")

    # Non-staff may not submit staff resolutions.
    for role in ("student", "faculty"):
        submitted = client.post(
            "/api/issues/1/submit-resolution",
            json={"note": "Attempted resolution by non-staff."},
            headers=_bearer(tokens[role]),
        )
        _assert_error_envelope(submitted, 403, "forbidden")
    # Admin is not staff either.
    admin_token = _login(client, "admin@greencampus.edu", "Admin@123")
    admin_submit = client.post(
        "/api/issues/1/submit-resolution",
        json={"note": "Attempted resolution by admin."},
        headers=_bearer(admin_token),
    )
    _assert_error_envelope(admin_submit, 403, "forbidden")


# ---------------------------------------------------------------------- CORS
def test_cors_preflight_allows_dev_origin_and_auth_headers(client: TestClient) -> None:
    origin = "http://localhost:5173"
    response = client.options(
        "/api/issues",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Authorization, Content-Type",
        },
    )
    assert response.status_code == 200, response.text
    assert response.headers.get("access-control-allow-origin") == origin
    allow_methods = response.headers.get("access-control-allow-methods", "")
    assert "POST" in allow_methods
    allow_headers = response.headers.get("access-control-allow-headers", "").lower()
    assert allow_headers == "*" or (
        "authorization" in allow_headers and "content-type" in allow_headers
    )
    assert response.headers.get("access-control-allow-credentials") in (None, "false")

    # Simple CORS response also echoes the allowed origin without credentials.
    health = client.get("/api/health", headers={"Origin": origin})
    assert health.status_code == 200
    assert health.headers.get("access-control-allow-origin") == origin
    assert health.headers.get("access-control-allow-credentials") in (None, "false")


# --------------------------------------------------------- validation safety
def test_validation_errors_use_envelope_and_never_echo_passwords(
    client: TestClient,
) -> None:
    short_secret = "Pw9!x"
    short_resp = client.post(
        "/api/auth/register",
        json={
            "name": "Validation Probe",
            "email": "validation.probe@example.com",
            "password": short_secret,
            "role": "student",
        },
    )
    _assert_error_envelope(short_resp, 422, "validation_error")
    assert short_secret not in short_resp.json()["detail"]
    assert short_secret not in short_resp.text

    long_secret = "LongSecret_" + ("z" * 130)
    long_resp = client.post(
        "/api/auth/register",
        json={
            "name": "Validation Probe",
            "email": "validation.probe@example.com",
            "password": long_secret,
            "role": "student",
        },
    )
    _assert_error_envelope(long_resp, 422, "validation_error")
    assert long_secret not in long_resp.json()["detail"]
    assert long_secret not in long_resp.text

    # Invalid enum payloads.
    bad_role = client.post(
        "/api/auth/register",
        json={
            "name": "Enum Probe",
            "email": "enum.probe@example.com",
            "password": "ValidPass@123",
            "role": "superadmin",
        },
    )
    _assert_error_envelope(bad_role, 422, "validation_error")

    bad_category = client.get("/api/suggestions", params={"category": "bogus"})
    _assert_error_envelope(bad_category, 422, "validation_error")

    token = _login(client)
    bad_status = client.get(
        "/api/issues", params={"status": "done"}, headers=_bearer(token)
    )
    _assert_error_envelope(bad_status, 422, "validation_error")

    # Invalid photo payloads on issue creation.
    bad_photo = client.post(
        "/api/issues",
        json={
            "title": "Invalid photo probe",
            "description": "This issue has an unsupported image mime type.",
            "location_id": "garden",
            "photo": "data:image/gif;base64,AAAA",
        },
        headers=_bearer(token),
    )
    _assert_error_envelope(bad_photo, 422, "validation_error")
    malformed_photo = client.post(
        "/api/issues",
        json={
            "title": "Invalid photo probe two",
            "description": "This issue has a malformed base64 photo payload.",
            "location_id": "garden",
            "photo": "data:image/png;base64,@@@not-base64@@@",
        },
        headers=_bearer(token),
    )
    _assert_error_envelope(malformed_photo, 422, "validation_error")


# ------------------------------------------------------------------ AI offline
def test_analyze_without_groq_key_uses_deterministic_rules(
    client: TestClient,
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert settings.groq_api_key == ""

    def _fail_post(*args, **kwargs):
        raise AssertionError("no external HTTP call should happen without a key")

    monkeypatch.setattr(httpx, "post", _fail_post)

    token = _login(client)
    response = client.post(
        "/api/issues/analyze",
        json={
            "title": "Water leak in library",
            "description": "A leaking tap is pooling water near the library washroom.",
            "location_id": "library",
        },
        headers=_bearer(token),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == ANALYZE_KEYS
    assert body["source"] == "rules"
    assert body["category"] == "water"
    assert body["priority"] == "medium"
    assert body["sdgs"] == SDGS_BY_CATEGORY[Category.water]
    assert isinstance(body["reason"], str) and body["reason"]


# --------------------------------------------------------------- static check
def test_no_gemini_references_remain_in_backend_app() -> None:
    from pathlib import Path

    app_dir = Path(__file__).resolve().parent.parent / "app"
    scanned = 0
    for path in app_dir.rglob("*"):
        if not path.is_file() or path.suffix not in {".py", ".json"}:
            continue
        scanned += 1
        text = path.read_text(encoding="utf-8").lower()
        assert "gemini" not in text, f"leftover Gemini reference in {path}"
    assert scanned > 0
