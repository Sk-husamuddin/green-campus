"""FastAPI application factory and ASGI entrypoint (uvicorn app.main:app)."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import db
from app.config import Settings, get_settings
from app.errors import register_error_handlers
from app.routes import analytics, auth, issues, suggestions, system
from app.services import seed_service

logger = logging.getLogger("greencampus")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings: Settings = app.state.settings
    db.init_db(settings.database_path)
    conn = db.connect(settings.database_path)
    try:
        if seed_service.seed_if_empty(conn):
            logger.info("Seeded demo data into %s", settings.database_path)
    finally:
        conn.close()
    yield


def create_app(settings: Settings | None = None) -> FastAPI:
    resolved = settings or get_settings()
    if resolved.using_dev_secret:
        logger.warning(
            "APP_SECRET_KEY is not set; using the development-only fallback secret."
        )

    app = FastAPI(title="Green Campus API", version="1.0.0", lifespan=lifespan)
    app.state.settings = resolved

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(resolved.cors_origins),
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    register_error_handlers(app)

    api = APIRouter(prefix="/api")
    api.include_router(system.router)
    api.include_router(auth.router)
    api.include_router(issues.router)
    api.include_router(analytics.router)
    api.include_router(suggestions.router)
    app.include_router(api)
    return app


app = create_app()
