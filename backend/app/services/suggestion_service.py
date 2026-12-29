"""Dynamic sustainability suggestions backed by static content + live counts.

The suggestion text is loaded once per process from ``app/data/suggestions.json``
(the cached raw file read). Open-issue counts are always queried fresh from
SQLite so admin changes are reflected immediately.
"""
from __future__ import annotations

import json
import sqlite3
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.constants import LOCATIONS, LOCATION_BY_ID
from app.schemas import (
    SDGS_BY_CATEGORY,
    Category,
    Suggestion,
    SuggestionsResponse,
)

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
SUGGESTIONS_PATH = DATA_DIR / "suggestions.json"

_LOCATION_ORDER: dict[str, int] = {
    location["id"]: index for index, location in enumerate(LOCATIONS)
}


@lru_cache(maxsize=1)
def load_suggestions(path: Path = SUGGESTIONS_PATH) -> tuple[dict[str, Any], ...]:
    """Cache the raw suggestion file read once per process."""
    with path.open("r", encoding="utf-8") as handle:
        raw = json.load(handle)
    items = raw.get("items") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        raise ValueError("suggestions.json must contain an 'items' list")
    return tuple(dict(item) for item in items)


def _open_issue_counts(
    conn: sqlite3.Connection,
) -> tuple[dict[str, int], dict[str, dict[str, int]]]:
    """Return open counts per category and per (category, location_id)."""
    rows = conn.execute(
        """
        SELECT category, location_id, COUNT(*) AS n
        FROM issues
        WHERE status != 'resolved' AND duplicate_of_id IS NULL
        GROUP BY category, location_id
        """
    ).fetchall()

    totals: dict[str, int] = {}
    by_location: dict[str, dict[str, int]] = {}
    for row in rows:
        category = row["category"]
        location_id = row["location_id"]
        count = int(row["n"])
        totals[category] = totals.get(category, 0) + count
        bucket = by_location.setdefault(category, {})
        bucket[location_id] = bucket.get(location_id, 0) + count
    return totals, by_location


def _reason_for(
    category: Category,
    totals: dict[str, int],
    by_location: dict[str, dict[str, int]],
) -> str | None:
    open_count = totals.get(category.value, 0)
    if open_count <= 0:
        return None

    reason = (
        f"{open_count} open {category.value} "
        f"{'issue' if open_count == 1 else 'issues'} campus-wide"
    )
    locations = by_location.get(category.value, {})
    if locations:
        top_location_id, top_count = min(
            locations.items(),
            key=lambda pair: (-pair[1], _LOCATION_ORDER.get(pair[0], len(LOCATIONS))),
        )
        location_name = LOCATION_BY_ID[top_location_id]["name"]
        reason += f" ({top_count} at {location_name})"
    return reason


def list_suggestions(
    conn: sqlite3.Connection,
    category: Category | None = None,
) -> SuggestionsResponse:
    """Return suggestions filtered by category with live, data-driven reasons."""
    raw_items = load_suggestions()
    totals, by_location = _open_issue_counts(conn)

    items: list[Suggestion] = []
    for raw in raw_items:
        item_category = Category(raw["category"])
        if category is not None and item_category is not category:
            continue
        items.append(
            Suggestion(
                id=raw["id"],
                category=item_category,
                title=raw["title"],
                text=raw["text"],
                sdgs=list(SDGS_BY_CATEGORY[item_category]),
                reason=_reason_for(item_category, totals, by_location),
            )
        )
    return SuggestionsResponse(items=items)
