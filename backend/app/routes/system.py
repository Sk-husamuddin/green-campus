"""System endpoints: health, metadata, and admin-only reset."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, Request

from app.config import Settings
from app.constants import CATEGORY_LABELS, LOCATIONS, PRIORITY_LABELS, STATUS_LABELS
from app.deps import CurrentUser, get_db, require_admin
from app.schemas import (
    SDGS_BY_CATEGORY,
    Category,
    CategoryMeta,
    HealthResponse,
    LocationId,
    LocationMeta,
    MetaResponse,
    Priority,
    PriorityMeta,
    ResetResponse,
    StaffListResponse,
    Status,
    StatusMeta,
)
from app.services import issue_service, seed_service

router = APIRouter(tags=["system"])


@router.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse(status="ok")


def build_meta(settings: Settings | None = None) -> MetaResponse:
    return MetaResponse(
        categories=[
            CategoryMeta(
                id=category,
                label=CATEGORY_LABELS[category.value],
                sdgs=list(SDGS_BY_CATEGORY[category]),
            )
            for category in Category
        ],
        statuses=[StatusMeta(id=status, label=STATUS_LABELS[status.value]) for status in Status],
        priorities=[
            PriorityMeta(id=priority, label=PRIORITY_LABELS[priority.value])
            for priority in Priority
        ],
        locations=[
            LocationMeta(
                id=LocationId(location["id"]),
                name=location["name"],
                row=location["row"],
                col=location["col"],
            )
            for location in LOCATIONS
        ],
        allowed_email_domains=(
            list(settings.allowed_email_domains) if settings is not None else []
        ),
    )


@router.get("/meta", response_model=MetaResponse)
def meta(request: Request) -> MetaResponse:
    return build_meta(request.app.state.settings)


@router.get("/staff", response_model=StaffListResponse)
def list_staff(
    _admin: CurrentUser = Depends(require_admin),
    conn: sqlite3.Connection = Depends(get_db),
) -> StaffListResponse:
    return issue_service.list_staff(conn)


@router.post("/reset", response_model=ResetResponse)
def reset(
    _admin: CurrentUser = Depends(require_admin),
    conn: sqlite3.Connection = Depends(get_db),
) -> ResetResponse:
    seed_service.reset(conn)
    return ResetResponse(status="reset")
