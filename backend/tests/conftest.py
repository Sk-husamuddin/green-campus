"""Shared fixtures: a temp-file SQLite database and app/client per test."""
from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import security
from app.config import Settings
from app.main import create_app

# Test-only scrypt cost so seeded users / logins stay fast. Production defaults
# in app/security.py are untouched.
FAST_SCRYPT_N = 1024


@pytest.fixture()
def settings(tmp_path: Path) -> Settings:
    return Settings(
        database_path=tmp_path / "test.db",
        app_secret_key="test-secret-key-for-unit-tests",
        using_dev_secret=False,
        token_ttl_minutes=60,
        admin_code="test-admin-code",
        groq_api_key="",
    )


@pytest.fixture()
def app(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> FastAPI:
    monkeypatch.setattr(security, "SCRYPT_N", FAST_SCRYPT_N)
    return create_app(settings)


@pytest.fixture()
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client
