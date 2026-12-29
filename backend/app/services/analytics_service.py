"""Read-only public analytics summary for Green Campus API v1.

``summary`` performs SELECT-only queries against a single ``utc_now()``
snapshot so overdue counts, trend days and resolution metrics stay consistent
within one response. It never writes, never calls an LLM and never uses
randomness.
"""
from __future__ import annotations

import sqlite3
from datetime import date, datetime, timedelta
from typing import Any

from app.constants import (
    CATEGORY_LABELS,
    IMPACT_ASSUMPTIONS,
    IMPACT_ENERGY_KWH_PER_DAY,
    IMPACT_WATER_LITRES_PER_DAY,
    LOCATIONS,
    LOCATION_BY_ID,
)
from app.schemas import (
    ALL_SDGS,
    SDGS_BY_CATEGORY,
    AnalyticsSummary,
    Category,
    CategoryBreakdown,
    Impact,
    LocationBreakdown,
    LocationId,
    SdgBreakdown,
    Totals,
    TrendPoint,
)
from app.services import triage_service
from app.timeutils import parse_iso, utc_now

TREND_DAYS = 7


def _reference_now(now: datetime | None) -> datetime:
    if now is None:
        return utc_now()
    if now.tzinfo is None:
        raise ValueError("an aware datetime is required")
    return now.replace(microsecond=0)


def _plural(count: int, word: str) -> str:
    return word if count == 1 else f"{word}s"


def _build_insights(
    totals: Totals,
    resolution_rate: float,
    avg_resolution_hours: float | None,
    by_category: list[CategoryBreakdown],
    by_location: list[LocationBreakdown],
) -> list[str]:
    if totals.total == 0:
        return [
            "No issues have been reported yet. Report a sustainability issue "
            "to start tracking campus impact."
        ]

    insights: list[str] = []

    top_location = max(by_location, key=lambda item: item.open)
    if top_location.open > 0:
        insights.append(
            f"{top_location.location_name} is the top open hotspot with "
            f"{top_location.open} open {_plural(top_location.open, 'issue')}."
        )
    else:
        insights.append("There are no open issues across campus right now.")

    top_category = max(
        by_category,
        key=lambda item: (
            item.pending + item.in_progress + item.awaiting_verification
        ),
    )
    top_open = (
        top_category.pending
        + top_category.in_progress
        + top_category.awaiting_verification
    )
    if top_open > 0:
        label = CATEGORY_LABELS[top_category.category.value]
        insights.append(
            f"{label} is the top open category with "
            f"{top_open} open {_plural(top_open, 'issue')}."
        )
    else:
        insights.append("No category currently has open issues.")

    if totals.overdue > 0:
        verb = "is" if totals.overdue == 1 else "are"
        insights.append(
            f"{totals.overdue} open {_plural(totals.overdue, 'issue')} "
            f"{verb} overdue."
        )
    else:
        insights.append("No issues are overdue.")

    insights.append(
        f"{totals.resolved} of {totals.total} issues resolved "
        f"({resolution_rate}% resolution rate)."
    )

    if avg_resolution_hours is not None:
        insights.append(
            f"Average resolution time is {avg_resolution_hours} hours."
        )

    return insights


def summary(
    conn: sqlite3.Connection, now: datetime | None = None
) -> AnalyticsSummary:
    """Compute the contract analytics summary using one time snapshot."""
    reference = _reference_now(now)
    today = reference.date()

    rows = conn.execute(
        """
        SELECT status, category, priority, location_id, created_at, resolved_at
        FROM issues
        WHERE duplicate_of_id IS NULL
        """
    ).fetchall()
    duplicate_reports_merged = int(
        conn.execute(
            "SELECT COUNT(*) AS n FROM issues WHERE duplicate_of_id IS NOT NULL"
        ).fetchone()["n"]
    )

    # ---------------------------------------------------------------- totals
    pending = 0
    in_progress = 0
    awaiting_verification = 0
    resolved = 0
    overdue = 0

    # per-category / per-location / per-sdg accumulators
    category_counts: dict[str, dict[str, int]] = {
        category.value: {
            "total": 0,
            "pending": 0,
            "in_progress": 0,
            "awaiting_verification": 0,
            "resolved": 0,
        }
        for category in Category
    }
    location_counts: dict[str, dict[str, int]] = {
        location["id"]: {"total": 0, "open": 0} for location in LOCATIONS
    }
    sdg_counts: dict[int, dict[str, int]] = {
        sdg: {"total": 0, "resolved": 0} for sdg in ALL_SDGS
    }

    # 7-day trend window (today-6d .. today), zero-filled.
    trend_days: list[date] = [
        today - timedelta(days=offset) for offset in range(TREND_DAYS - 1, -1, -1)
    ]
    trend_reported: dict[date, int] = {day: 0 for day in trend_days}
    trend_resolved: dict[date, int] = {day: 0 for day in trend_days}

    resolution_hours: list[float] = []
    resolved_by_category: dict[str, int] = {
        category.value: 0 for category in Category
    }

    for row in rows:
        status = row["status"]
        category = row["category"]
        location_id = row["location_id"]

        if status == "pending":
            pending += 1
        elif status == "in_progress":
            in_progress += 1
        elif status == "awaiting_verification":
            awaiting_verification += 1
        elif status == "resolved":
            resolved += 1

        if triage_service.is_overdue(
            status, row["priority"], row["created_at"], reference
        ):
            overdue += 1

        cat_bucket = category_counts[category]
        cat_bucket["total"] += 1
        if status in (
            "pending",
            "in_progress",
            "awaiting_verification",
            "resolved",
        ):
            cat_bucket[status] += 1

        loc_bucket = location_counts[location_id]
        loc_bucket["total"] += 1
        if status != "resolved":
            loc_bucket["open"] += 1

        for sdg in SDGS_BY_CATEGORY[Category(category)]:
            sdg_counts[sdg]["total"] += 1
            if status == "resolved":
                sdg_counts[sdg]["resolved"] += 1

        created_day = parse_iso(row["created_at"]).date()
        if created_day in trend_reported:
            trend_reported[created_day] += 1

        if row["resolved_at"] is not None:
            resolved_at = parse_iso(row["resolved_at"])
            created_at = parse_iso(row["created_at"])
            resolution_hours.append(
                (resolved_at - created_at).total_seconds() / 3600.0
            )
            if resolved_at.date() in trend_resolved:
                trend_resolved[resolved_at.date()] += 1

        if status == "resolved":
            resolved_by_category[category] += 1

    total = len(rows)
    totals = Totals(
        total=total,
        pending=pending,
        in_progress=in_progress,
        awaiting_verification=awaiting_verification,
        resolved=resolved,
        overdue=overdue,
        duplicate_reports_merged=duplicate_reports_merged,
        total_submissions=total + duplicate_reports_merged,
    )

    resolution_rate = round(resolved / total * 100, 1) if total else 0.0
    avg_resolution_hours = (
        round(sum(resolution_hours) / len(resolution_hours), 1)
        if resolution_hours
        else None
    )

    by_category = [
        CategoryBreakdown(category=category, **category_counts[category.value])
        for category in Category
    ]
    by_location = [
        LocationBreakdown(
            location_id=LocationId(location["id"]),
            location_name=location["name"],
            total=location_counts[location["id"]]["total"],
            open=location_counts[location["id"]]["open"],
        )
        for location in LOCATIONS
    ]
    by_sdg = [
        SdgBreakdown(
            sdg=sdg,
            total=sdg_counts[sdg]["total"],
            resolved=sdg_counts[sdg]["resolved"],
        )
        for sdg in sorted(ALL_SDGS)
    ]
    trend = [
        TrendPoint(
            date=day,
            reported=trend_reported[day],
            resolved=trend_resolved[day],
        )
        for day in trend_days
    ]

    impact = Impact(
        water_litres_per_day=(
            resolved_by_category["water"] * IMPACT_WATER_LITRES_PER_DAY
        ),
        energy_kwh_per_day=(
            resolved_by_category["electricity"] * IMPACT_ENERGY_KWH_PER_DAY
        ),
        waste_resolved_count=resolved_by_category["waste"],
        assumptions=list(IMPACT_ASSUMPTIONS),
    )

    insights = _build_insights(
        totals, resolution_rate, avg_resolution_hours, by_category, by_location
    )

    return AnalyticsSummary(
        totals=totals,
        resolution_rate=resolution_rate,
        avg_resolution_hours=avg_resolution_hours,
        by_category=by_category,
        by_location=by_location,
        by_sdg=by_sdg,
        trend=trend,
        impact=impact,
        insights=insights,
    )
