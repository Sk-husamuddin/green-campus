"""Application settings loaded from environment variables.

Relative DATABASE_PATH values resolve against the backend/ directory. If a
backend/.env file exists it is loaded at runtime (existing environment
variables win). Never commit backend/.env; see backend/.env.example.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Mapping

BACKEND_DIR = Path(__file__).resolve().parent.parent

DEV_SECRET_KEY = "dev-only-change-me-green-campus"

DEFAULT_DB_PATH = "var/app.db"
DEFAULT_TOKEN_TTL_MINUTES = 1440
DEFAULT_LLM_MODEL = "openai/gpt-oss-20b"
DEFAULT_LLM_TIMEOUT_SECONDS = 8.0
DEFAULT_CORS_ORIGINS: tuple[str, ...] = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
)


@dataclass(frozen=True)
class Settings:
    """Immutable runtime settings. Tests construct this directly."""

    database_path: Path
    app_secret_key: str = DEV_SECRET_KEY
    using_dev_secret: bool = True
    token_ttl_minutes: int = DEFAULT_TOKEN_TTL_MINUTES
    admin_code: str = ""
    groq_api_key: str = ""
    llm_model: str = DEFAULT_LLM_MODEL
    llm_timeout_seconds: float = DEFAULT_LLM_TIMEOUT_SECONDS
    cors_origins: tuple[str, ...] = DEFAULT_CORS_ORIGINS

    @classmethod
    def from_env(
        cls,
        env: Mapping[str, str] | None = None,
        backend_dir: Path = BACKEND_DIR,
    ) -> "Settings":
        if env is None:
            _load_dotenv(backend_dir)
            env = os.environ

        raw_db = (env.get("DATABASE_PATH") or DEFAULT_DB_PATH).strip() or DEFAULT_DB_PATH
        database_path = Path(raw_db)
        if not database_path.is_absolute():
            database_path = (backend_dir / database_path).resolve()

        secret = (env.get("APP_SECRET_KEY") or "").strip()
        token_ttl = _env_int(env, "TOKEN_TTL_MINUTES", DEFAULT_TOKEN_TTL_MINUTES)
        if token_ttl < 1:
            raise ValueError("TOKEN_TTL_MINUTES must be at least 1")
        llm_timeout = _env_float(env, "LLM_TIMEOUT_SECONDS", DEFAULT_LLM_TIMEOUT_SECONDS)
        if llm_timeout <= 0:
            raise ValueError("LLM_TIMEOUT_SECONDS must be greater than 0")

        return cls(
            database_path=database_path,
            app_secret_key=secret or DEV_SECRET_KEY,
            using_dev_secret=not bool(secret),
            token_ttl_minutes=token_ttl,
            admin_code=(env.get("ADMIN_CODE") or "").strip(),
            groq_api_key=(env.get("GROQ_API_KEY") or "").strip(),
            llm_model=(env.get("LLM_MODEL") or DEFAULT_LLM_MODEL).strip() or DEFAULT_LLM_MODEL,
            llm_timeout_seconds=llm_timeout,
            cors_origins=_parse_cors_origins(env.get("CORS_ORIGINS")),
        )


def _load_dotenv(backend_dir: Path) -> None:
    env_file = backend_dir / ".env"
    if not env_file.is_file():
        return
    try:
        from dotenv import load_dotenv
    except ImportError:  # pragma: no cover - python-dotenv is in requirements.txt
        return
    load_dotenv(env_file, override=False)


def _env_int(env: Mapping[str, str], name: str, default: int) -> int:
    raw = (env.get(name) or "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ValueError(f"{name} must be an integer") from exc


def _env_float(env: Mapping[str, str], name: str, default: float) -> float:
    raw = (env.get(name) or "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError as exc:
        raise ValueError(f"{name} must be a number") from exc


def _parse_cors_origins(raw: str | None) -> tuple[str, ...]:
    if raw is None or not raw.strip():
        return DEFAULT_CORS_ORIGINS
    origins = tuple(part.strip() for part in raw.split(",") if part.strip())
    return origins or DEFAULT_CORS_ORIGINS


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Process-wide settings for the ASGI app (uvicorn app.main:app)."""
    return Settings.from_env()
