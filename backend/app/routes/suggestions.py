"""Public sustainability suggestion routes."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends

from app.deps import get_db
from app.schemas import Category, SuggestionsResponse
from app.services import suggestion_service

router = APIRouter(tags=["suggestions"])


@router.get("/suggestions", response_model=SuggestionsResponse)
def get_suggestions(
    category: Category | None = None,
    conn: sqlite3.Connection = Depends(get_db),
) -> SuggestionsResponse:
    return suggestion_service.list_suggestions(conn, category)
