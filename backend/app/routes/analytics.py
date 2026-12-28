"""Public analytics routes."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends

from app.deps import get_db
from app.schemas import AnalyticsSummary
from app.services import analytics_service

router = APIRouter(tags=["analytics"])


@router.get("/analytics/summary", response_model=AnalyticsSummary)
def analytics_summary(
    conn: sqlite3.Connection = Depends(get_db),
) -> AnalyticsSummary:
    return analytics_service.summary(conn)
