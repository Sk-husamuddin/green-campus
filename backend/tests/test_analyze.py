"""Step 4 tests: POST /api/issues/analyze with Groq AI fallback and similar issues."""
from __future__ import annotations

import json
import logging
from dataclasses import replace
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.services.triage_service import classify_rules

ANALYZE_KEYS = {"category", "priority", "sdgs", "reason", "source", "similar"}
SIMILAR_KEYS = {"id", "title", "status", "support_count", "location_name"}

DEFAULT_BODY = {
    "title": "Water leak in library",
    "description": "A leaking tap is pooling water near the library washroom.",
}

AI_KEY = "test-secret-groq-key-9f3a7c"

EXPECTED_STRICT_RESPONSE_FORMAT: dict[str, Any] = {
    "type": "json_schema",
    "json_schema": {
        "name": "issue_triage",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "category": {
                    "type": "string",
                    "enum": [
                        "water",
                        "electricity",
                        "waste",
                        "green_space",
                        "other",
                    ],
                },
                "priority": {
                    "type": "string",
                    "enum": ["low", "medium", "high"],
                },
                "reason": {"type": "string"},
            },
            "required": ["category", "priority", "reason"],
            "additionalProperties": False,
        },
    },
}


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


def _enable_ai(
    client: TestClient,
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
    *,
    key: str = AI_KEY,
    model: str | None = None,
    timeout: float | None = None,
) -> Settings:
    new_settings = replace(
        settings,
        groq_api_key=key,
        llm_model=settings.llm_model if model is None else model,
        llm_timeout_seconds=(
            settings.llm_timeout_seconds if timeout is None else timeout
        ),
    )
    monkeypatch.setattr(client.app.state, "settings", new_settings)
    return new_settings


class _FakeResponse:
    def __init__(
        self,
        status_code: int = 200,
        payload: Any = None,
        *,
        json_error: bool = False,
    ) -> None:
        self.status_code = status_code
        self._payload = {} if payload is None else payload
        self._json_error = json_error

    def json(self) -> Any:
        if self._json_error:
            raise ValueError("response body is not JSON")
        return self._payload


def _groq_body(content: Any) -> dict[str, Any]:
    return {"choices": [{"message": {"content": content}}]}


def _analyze(client: TestClient, token: str, body: dict[str, Any] | None = None):
    return client.post(
        "/api/issues/analyze",
        json=DEFAULT_BODY if body is None else body,
        headers=_bearer(token),
    )


# ------------------------------------------------------------------ auth/schema
def test_analyze_requires_auth_and_returns_401_envelope(client: TestClient) -> None:
    response = client.post("/api/issues/analyze", json=DEFAULT_BODY)
    assert response.status_code == 401
    assert response.headers.get("www-authenticate") == "Bearer"
    body = response.json()
    assert set(body) == {"error", "detail"}
    assert body["error"] == "unauthorized"
    assert isinstance(body["detail"], str) and body["detail"]


def test_analyze_draft_length_limits(client: TestClient) -> None:
    token = _login(client)

    ok = client.post(
        "/api/issues/analyze",
        json={"title": "Tap", "description": "Leak!"},
        headers=_bearer(token),
    )
    assert ok.status_code == 200, ok.text
    ok_body = ok.json()
    assert set(ok_body) == ANALYZE_KEYS

    too_short_title = client.post(
        "/api/issues/analyze",
        json={"title": "Ta", "description": "Leak!"},
        headers=_bearer(token),
    )
    assert too_short_title.status_code == 422
    assert too_short_title.json()["error"] == "validation_error"

    too_short_description = client.post(
        "/api/issues/analyze",
        json={"title": "Tap", "description": "Leak"},
        headers=_bearer(token),
    )
    assert too_short_description.status_code == 422
    assert too_short_description.json()["error"] == "validation_error"


def test_analyze_without_api_key_uses_rules_and_skips_httpx(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    token = _login(client)
    called: list[bool] = []

    def fail_post(*args: Any, **kwargs: Any) -> None:
        called.append(True)
        raise AssertionError("httpx.post must not be called when the key is empty")

    monkeypatch.setattr(httpx, "post", fail_post)
    response = _analyze(client, token)
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == ANALYZE_KEYS
    assert body["source"] == "rules"
    assert body["category"] == "water"
    assert body["priority"] == "medium"
    assert body["sdgs"] == [6, 12]
    assert isinstance(body["reason"], str) and body["reason"].strip()
    assert body["similar"] == [] or len(body["similar"]) <= 3
    assert called == []


# -------------------------------------------------------------------- AI success
def test_analyze_ai_success_uses_ai_result_and_derives_sdgs(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    token = _login(client)
    ai_settings = _enable_ai(client, settings, monkeypatch)
    captured: dict[str, Any] = {}

    def fake_post(
        url: str,
        *,
        headers: dict[str, str] | None = None,
        timeout: float | None = None,
        **kwargs: Any,
    ) -> _FakeResponse:
        captured["url"] = url
        captured["headers"] = headers
        captured["json"] = kwargs.get("json")
        captured["timeout"] = timeout
        ai_text = json.dumps(
            {
                "category": "electricity",
                "priority": "high",
                "reason": "  Sparking socket needs urgent attention.  ",
                # Never trusted: server must derive SDGs from category.
                "sdgs": [1, 2, 3, 17],
            }
        )
        return _FakeResponse(200, _groq_body(ai_text))

    monkeypatch.setattr(httpx, "post", fake_post)
    response = _analyze(client, token)
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == ANALYZE_KEYS
    assert body["source"] == "ai"
    assert body["category"] == "electricity"
    assert body["priority"] == "high"
    assert body["sdgs"] == [7, 13]
    assert body["reason"] == "Sparking socket needs urgent attention."

    assert captured["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert "key=" not in captured["url"]
    assert AI_KEY not in captured["url"]
    assert captured["headers"]["Authorization"] == f"Bearer {AI_KEY}"
    assert "x-goog-api-key" not in captured["headers"]
    assert captured["timeout"] == ai_settings.llm_timeout_seconds

    payload = captured["json"]
    assert payload["model"] == "openai/gpt-oss-20b"
    assert payload["max_completion_tokens"] == 512
    assert payload["temperature"] == 0.1
    assert payload["reasoning_effort"] == "low"
    assert payload["include_reasoning"] is False
    assert "reasoning_format" not in payload
    assert payload["response_format"] == EXPECTED_STRICT_RESPONSE_FORMAT

    messages = payload["messages"]
    assert [message["role"] for message in messages] == ["system", "user"]
    assert "untrusted" in messages[0]["content"].lower()
    assert "json schema" in messages[0]["content"].lower()
    assert "untrusted data" in messages[1]["content"].lower()
    assert DEFAULT_BODY["title"] in messages[1]["content"]
    assert AI_KEY not in json.dumps(payload)
    assert AI_KEY not in response.text


def test_analyze_ai_uses_safe_default_model_when_unset(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    token = _login(client)
    _enable_ai(client, settings, monkeypatch, model="")
    captured: dict[str, Any] = {}

    def fake_post(url: str, **kwargs: Any) -> _FakeResponse:
        captured["url"] = url
        captured["timeout"] = kwargs.get("timeout")
        captured["json"] = kwargs.get("json")
        return _FakeResponse(
            200,
            _groq_body(
                '{"category":"waste","priority":"low","reason":"Litter bin issue."}'
            ),
        )

    monkeypatch.setattr(httpx, "post", fake_post)
    response = _analyze(client, token)
    assert response.status_code == 200, response.text
    assert captured["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert captured["json"]["model"] == "openai/gpt-oss-20b"
    assert captured["json"]["response_format"] == EXPECTED_STRICT_RESPONSE_FORMAT
    assert response.json()["source"] == "ai"
    assert response.json()["sdgs"] == [11, 12]


def test_analyze_ai_non_gpt_oss_model_uses_json_object_mode(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    token = _login(client)
    _enable_ai(client, settings, monkeypatch, model="qwen/qwen3.8-27b")
    captured: dict[str, Any] = {}

    def fake_post(url: str, **kwargs: Any) -> _FakeResponse:
        captured["url"] = url
        captured["json"] = kwargs.get("json")
        return _FakeResponse(
            200,
            _groq_body(
                '{"category":"waste","priority":"low","reason":"Litter needs pickup."}'
            ),
        )

    monkeypatch.setattr(httpx, "post", fake_post)
    response = _analyze(client, token)
    assert response.status_code == 200, response.text
    payload = captured["json"]
    assert payload["model"] == "qwen/qwen3.8-27b"
    assert payload["max_completion_tokens"] == 512
    assert payload["temperature"] == 0.1
    for field in ("reasoning_effort", "include_reasoning", "reasoning_format"):
        assert field not in payload
    assert payload["response_format"] == {"type": "json_object"}
    system_prompt = payload["messages"][0]["content"]
    assert "json schema" in system_prompt.lower()
    assert "additionalProperties" in system_prompt
    for field in ("category", "priority", "reason"):
        assert field in system_prompt
    body = response.json()
    assert body["source"] == "ai"
    assert body["sdgs"] == [11, 12]


def test_analyze_ai_blank_reason_keeps_rule_reason(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    token = _login(client)
    _enable_ai(client, settings, monkeypatch)

    def fake_post(url: str, **kwargs: Any) -> _FakeResponse:
        return _FakeResponse(
            200,
            _groq_body('{"category":"waste","priority":"low","reason":"   "}'),
        )

    monkeypatch.setattr(httpx, "post", fake_post)
    response = _analyze(client, token)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["source"] == "ai"
    assert body["category"] == "waste"
    assert body["priority"] == "low"
    assert body["sdgs"] == [11, 12]
    _rule_category, _rule_priority, _sdgs, rule_reason = classify_rules(
        DEFAULT_BODY["title"], DEFAULT_BODY["description"], None
    )
    assert body["reason"] == rule_reason


# -------------------------------------------------------------------- AI failures
@pytest.mark.parametrize(
    "failure",
    [
        "read_timeout",
        "connect_error",
        "http_400",
        "http_401",
        "http_404",
        "http_429",
        "http_500",
        "malformed_json",
        "empty_content",
        "null_content",
        "non_json_response",
        "invalid_category",
        "invalid_priority",
        "reason_too_long",
    ],
)
def test_analyze_ai_failures_fall_back_to_rules_without_leaking_key(
    client: TestClient,
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    failure: str,
) -> None:
    token = _login(client)
    _enable_ai(client, settings, monkeypatch, key=AI_KEY)

    def fake_post(url: str, **kwargs: Any) -> _FakeResponse:
        if failure == "read_timeout":
            raise httpx.ReadTimeout(f"timed out while using {AI_KEY}")
        if failure == "connect_error":
            raise httpx.ConnectError(f"connection refused for {AI_KEY}")
        if failure.startswith("http_"):
            status = int(failure.split("_", 1)[1])
            return _FakeResponse(status, {"error": {"message": f"failed {AI_KEY}"}})
        if failure == "malformed_json":
            return _FakeResponse(200, _groq_body("{not-valid-json"))
        if failure == "empty_content":
            return _FakeResponse(200, _groq_body("   "))
        if failure == "null_content":
            return _FakeResponse(200, _groq_body(None))
        if failure == "non_json_response":
            return _FakeResponse(200, json_error=True)
        if failure == "invalid_category":
            return _FakeResponse(
                200,
                _groq_body(
                    '{"category":"bogus","priority":"high","reason":"x"}'
                ),
            )
        if failure == "invalid_priority":
            return _FakeResponse(
                200,
                _groq_body(
                    '{"category":"water","priority":"urgent","reason":"x"}'
                ),
            )
        if failure == "reason_too_long":
            return _FakeResponse(
                200,
                _groq_body(
                    json.dumps(
                        {
                            "category": "water",
                            "priority": "high",
                            "reason": "x" * 301,
                        }
                    )
                ),
            )
        raise AssertionError(f"unknown failure mode {failure}")

    monkeypatch.setattr(httpx, "post", fake_post)
    caplog.set_level(logging.WARNING)
    response = _analyze(client, token)
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == ANALYZE_KEYS
    assert body["source"] == "rules"
    assert body["category"] == "water"
    assert body["priority"] == "medium"
    assert body["sdgs"] == [6, 12]
    assert isinstance(body["reason"], str) and body["reason"].strip()
    assert all(set(item) == SIMILAR_KEYS for item in body["similar"])
    assert AI_KEY not in response.text
    assert AI_KEY not in caplog.text


# ---------------------------------------------------------------- similar issues
def test_analyze_similar_issues_limit_overlap_and_unresolved(
    client: TestClient,
) -> None:
    token = _login(client)
    admin_token = _login(client, "admin@greencampus.edu", "Admin@123")

    def create(title: str, description: str) -> int:
        response = client.post(
            "/api/issues",
            json={
                "title": title,
                "description": description,
                "location_id": "library",
            },
            headers=_bearer(token),
        )
        assert response.status_code == 201, response.text
        return response.json()["id"]

    both_a = create(
        "zqxsimprobe zqxsecondary",
        "zqxsimprobe zqxsecondary zqxuniquea issue",
    )
    marker_only = create(
        "zqxsimprobe",
        "zqxsimprobe zqxonlyb issue",
    )
    secondary_only = create(
        "zqxsecondary",
        "zqxsecondary zqxonlyc issue",
    )
    both_d = create(
        "zqxsimprobe zqxsecondary",
        "zqxsimprobe zqxsecondary zqxuniqued issue",
    )
    resolved = create(
        "zqxsimprobe zqxsecondary",
        "zqxsimprobe zqxsecondary zqxresolved issue",
    )
    unrelated = create(
        "Completely separate notice",
        "nothing shared with those probes at all",
    )

    staff_list = client.get("/api/staff", headers=_bearer(admin_token))
    assert staff_list.status_code == 200, staff_list.text
    staff = staff_list.json()["items"][0]
    staff_token = _login(client, staff["email"], "Staff@123")
    assigned = client.patch(
        f"/api/issues/{resolved}",
        json={"assigned_to_id": staff["id"]},
        headers=_bearer(admin_token),
    )
    assert assigned.status_code == 200, assigned.text
    submitted = client.post(
        f"/api/issues/{resolved}/submit-resolution",
        json={"note": "Resolved the probe issue for the similarity test."},
        headers=_bearer(staff_token),
    )
    assert submitted.status_code == 200, submitted.text
    patched = client.post(
        f"/api/issues/{resolved}/verify",
        json={"approved": True, "note": "Verified probe resolution."},
        headers=_bearer(admin_token),
    )
    assert patched.status_code == 200, patched.text

    response = client.post(
        "/api/issues/analyze",
        json={"title": "zqxsimprobe", "description": "zqxsimprobe zqxsecondary"},
        headers=_bearer(token),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == ANALYZE_KEYS
    similar = body["similar"]
    assert len(similar) <= 3
    assert len(similar) == 3
    ids = [item["id"] for item in similar]
    assert resolved not in ids
    assert unrelated not in ids
    assert set(ids[:2]) == {both_a, both_d}
    assert ids[2] in {marker_only, secondary_only}
    assert all(set(item) == SIMILAR_KEYS for item in similar)
    assert all(item["status"] != "resolved" for item in similar)
    assert all(int(item["support_count"]) >= 0 for item in similar)
