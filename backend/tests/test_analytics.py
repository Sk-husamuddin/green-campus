"""Step 5 tests: public analytics summary and dynamic suggestions."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from fastapi.testclient import TestClient

from app import db
from app.config import Settings
from app.constants import (
    CATEGORY_LABELS,
    IMPACT_ASSUMPTIONS,
    IMPACT_ENERGY_KWH_PER_DAY,
    IMPACT_WATER_LITRES_PER_DAY,
    LOCATIONS,
)
from app.schemas import SDGS_BY_CATEGORY, Category
from app.services import triage_service
from app.timeutils import parse_iso, utc_now

CATEGORY_ORDER = [category.value for category in Category]
LOCATION_ORDER = [location["id"] for location in LOCATIONS]
SDG_ORDER = [6, 7, 11, 12, 13]

SUMMARY_KEYS = {
    "totals",
    "resolution_rate",
    "avg_resolution_hours",
    "by_category",
    "by_location",
    "by_sdg",
    "trend",
    "impact",
    "insights",
}
TOTALS_KEYS = {
    "total",
    "pending",
    "in_progress",
    "awaiting_verification",
    "resolved",
    "overdue",
    "duplicate_reports_merged",
    "total_submissions",
}
CATEGORY_KEYS = {
    "category",
    "total",
    "pending",
    "in_progress",
    "awaiting_verification",
    "resolved",
}
LOCATION_KEYS = {"location_id", "location_name", "total", "open"}
SDG_KEYS = {"sdg", "total", "resolved"}
TREND_KEYS = {"date", "reported", "resolved"}
IMPACT_KEYS = {
    "water_litres_per_day",
    "energy_kwh_per_day",
    "waste_resolved_count",
    "assumptions",
}
SUGGESTION_KEYS = {"id", "category", "title", "text", "sdgs", "reason"}
SUGGESTIONS_RESPONSE_KEYS = {"items"}


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _login_admin(client: TestClient) -> str:
    response = client.post(
        "/api/auth/login",
        json={"email": "admin@greencampus.edu", "password": "Admin@123"},
    )
    assert response.status_code == 200, response.text
    return response.json()["token"]


def _db_execute(settings: Settings, sql: str, params: tuple = ()) -> None:
    conn = db.connect(settings.database_path)
    try:
        conn.execute(sql, params)
    finally:
        conn.close()


def _db_rows(settings: Settings, sql: str, params: tuple = ()) -> list[Any]:
    conn = db.connect(settings.database_path)
    try:
        return conn.execute(sql, params).fetchall()
    finally:
        conn.close()


# ------------------------------------------------------------- public access
def test_endpoints_are_public(client: TestClient) -> None:
    summary = client.get("/api/analytics/summary")
    assert summary.status_code == 200, summary.text
    assert set(summary.json()) == SUMMARY_KEYS

    suggestions = client.get("/api/suggestions")
    assert suggestions.status_code == 200, suggestions.text
    assert set(suggestions.json()) == SUGGESTIONS_RESPONSE_KEYS


# ------------------------------------------------------------------ empty DB
def test_empty_database_is_zero_filled_without_division_error(
    client: TestClient, settings: Settings
) -> None:
    _db_execute(settings, "DELETE FROM issues")

    response = client.get("/api/analytics/summary")
    assert response.status_code == 200, response.text
    body = response.json()

    assert set(body) == SUMMARY_KEYS
    assert body["totals"] == {
        "total": 0,
        "pending": 0,
        "in_progress": 0,
        "awaiting_verification": 0,
        "resolved": 0,
        "overdue": 0,
        "duplicate_reports_merged": 0,
        "total_submissions": 0,
    }
    assert body["resolution_rate"] == 0.0
    assert body["avg_resolution_hours"] is None

    assert len(body["by_category"]) == 5
    assert [item["category"] for item in body["by_category"]] == CATEGORY_ORDER
    for item in body["by_category"]:
        assert set(item) == CATEGORY_KEYS
        assert item["total"] == 0
        assert item["pending"] == 0
        assert item["in_progress"] == 0
        assert item["awaiting_verification"] == 0
        assert item["resolved"] == 0

    assert len(body["by_location"]) == 10
    assert [item["location_id"] for item in body["by_location"]] == LOCATION_ORDER
    for item, location in zip(body["by_location"], LOCATIONS):
        assert set(item) == LOCATION_KEYS
        assert item["location_name"] == location["name"]
        assert item["total"] == 0
        assert item["open"] == 0

    assert len(body["by_sdg"]) == 5
    assert [item["sdg"] for item in body["by_sdg"]] == SDG_ORDER
    for item in body["by_sdg"]:
        assert set(item) == SDG_KEYS
        assert item["total"] == 0
        assert item["resolved"] == 0

    assert len(body["trend"]) == 7
    trend_dates = [date.fromisoformat(point["date"]) for point in body["trend"]]
    assert trend_dates == sorted(trend_dates)
    assert trend_dates[-1] == utc_now().date()
    for point in body["trend"]:
        assert set(point) == TREND_KEYS
        assert point["reported"] == 0
        assert point["resolved"] == 0

    impact = body["impact"]
    assert set(impact) == IMPACT_KEYS
    assert impact["water_litres_per_day"] == 0
    assert impact["energy_kwh_per_day"] == 0
    assert impact["waste_resolved_count"] == 0
    assert impact["assumptions"] == list(IMPACT_ASSUMPTIONS)
    assert len(impact["assumptions"]) > 0

    assert isinstance(body["insights"], list)
    assert len(body["insights"]) == 1
    assert isinstance(body["insights"][0], str) and body["insights"][0]

    suggestions = client.get("/api/suggestions")
    assert suggestions.status_code == 200, suggestions.text
    items = suggestions.json()["items"]
    assert len(items) == 15
    for item in items:
        assert set(item) == SUGGESTION_KEYS
        assert item["reason"] is None
        assert item["sdgs"] == SDGS_BY_CATEGORY[Category(item["category"])]


# ---------------------------------------------------------------- seeded DB
def test_seeded_summary_invariants(client: TestClient, settings: Settings) -> None:
    response = client.get("/api/analytics/summary")
    assert response.status_code == 200, response.text
    body = response.json()

    # Exact response keys with no extras.
    assert set(body) == SUMMARY_KEYS
    assert set(body["totals"]) == TOTALS_KEYS
    for item in body["by_category"]:
        assert set(item) == CATEGORY_KEYS
    for item in body["by_location"]:
        assert set(item) == LOCATION_KEYS
    for item in body["by_sdg"]:
        assert set(item) == SDG_KEYS
    for point in body["trend"]:
        assert set(point) == TREND_KEYS
    assert set(body["impact"]) == IMPACT_KEYS

    rows = _db_rows(
        settings,
        "SELECT status, category, priority, location_id, created_at, resolved_at"
        " FROM issues",
    )
    total = len(rows)
    assert total > 0

    # Totals reconcile with the database and with overdue logic.
    now = utc_now()
    expected_status = {
        "pending": sum(1 for row in rows if row["status"] == "pending"),
        "in_progress": sum(1 for row in rows if row["status"] == "in_progress"),
        "awaiting_verification": sum(
            1 for row in rows if row["status"] == "awaiting_verification"
        ),
        "resolved": sum(1 for row in rows if row["status"] == "resolved"),
    }
    expected_overdue = sum(
        1
        for row in rows
        if triage_service.is_overdue(
            row["status"], row["priority"], row["created_at"], now
        )
    )
    totals = body["totals"]
    assert totals["total"] == total
    assert totals["pending"] == expected_status["pending"]
    assert totals["in_progress"] == expected_status["in_progress"]
    assert (
        totals["awaiting_verification"]
        == expected_status["awaiting_verification"]
    )
    assert totals["resolved"] == expected_status["resolved"]
    assert totals["overdue"] == expected_overdue
    assert (
        totals["pending"]
        + totals["in_progress"]
        + totals["awaiting_verification"]
        + totals["resolved"]
        == totals["total"]
    )
    # Seed showcases all four stages.
    assert totals["awaiting_verification"] == 3
    assert expected_status == {
        "pending": 5,
        "in_progress": 5,
        "awaiting_verification": 3,
        "resolved": 5,
    }
    # Overdue counts unresolved issues across every open status, including
    # awaiting_verification.
    overdue_awaiting = sum(
        1
        for row in rows
        if row["status"] == "awaiting_verification"
        and triage_service.is_overdue(
            row["status"], row["priority"], row["created_at"], now
        )
    )
    assert overdue_awaiting > 0
    assert totals["overdue"] > overdue_awaiting

    assert body["resolution_rate"] == round(
        totals["resolved"] / totals["total"] * 100, 1
    )

    resolved_hours = [
        (parse_iso(row["resolved_at"]) - parse_iso(row["created_at"])).total_seconds()
        / 3600.0
        for row in rows
        if row["resolved_at"] is not None
    ]
    assert resolved_hours, "seed must include resolved issues"
    assert body["avg_resolution_hours"] == round(
        sum(resolved_hours) / len(resolved_hours), 1
    )

    # by_category math invariants and order.
    assert [item["category"] for item in body["by_category"]] == CATEGORY_ORDER
    assert sum(item["total"] for item in body["by_category"]) == totals["total"]
    assert sum(item["pending"] for item in body["by_category"]) == totals["pending"]
    assert (
        sum(item["in_progress"] for item in body["by_category"])
        == totals["in_progress"]
    )
    assert (
        sum(item["awaiting_verification"] for item in body["by_category"])
        == totals["awaiting_verification"]
    )
    assert sum(item["resolved"] for item in body["by_category"]) == totals["resolved"]

    # by_location math invariants and order.
    assert [item["location_id"] for item in body["by_location"]] == LOCATION_ORDER
    assert sum(item["total"] for item in body["by_location"]) == totals["total"]
    assert sum(item["open"] for item in body["by_location"]) == (
        totals["pending"] + totals["in_progress"] + totals["awaiting_verification"]
    )

    # by_sdg exact counts derived live from issue categories.
    expected_sdg = {sdg: {"total": 0, "resolved": 0} for sdg in SDG_ORDER}
    for row in rows:
        for sdg in SDGS_BY_CATEGORY[Category(row["category"])]:
            expected_sdg[sdg]["total"] += 1
            if row["status"] == "resolved":
                expected_sdg[sdg]["resolved"] += 1
    assert [item["sdg"] for item in body["by_sdg"]] == SDG_ORDER
    for item in body["by_sdg"]:
        assert item["total"] == expected_sdg[item["sdg"]]["total"]
        assert item["resolved"] == expected_sdg[item["sdg"]]["resolved"]

    # Trend: exactly 7 ascending UTC day points ending today.
    assert len(body["trend"]) == 7
    trend_dates = [date.fromisoformat(point["date"]) for point in body["trend"]]
    today = now.date()
    assert trend_dates == [
        today - timedelta(days=offset) for offset in range(6, -1, -1)
    ]
    assert trend_dates == sorted(trend_dates)
    assert len(set(trend_dates)) == 7

    # Impact exact factors from constants.
    resolved_by_category = {
        category: sum(
            1
            for row in rows
            if row["category"] == category and row["status"] == "resolved"
        )
        for category in CATEGORY_ORDER
    }
    impact = body["impact"]
    assert impact["water_litres_per_day"] == (
        resolved_by_category["water"] * IMPACT_WATER_LITRES_PER_DAY
    )
    assert impact["energy_kwh_per_day"] == (
        resolved_by_category["electricity"] * IMPACT_ENERGY_KWH_PER_DAY
    )
    assert impact["waste_resolved_count"] == resolved_by_category["waste"]
    assert impact["assumptions"] == list(IMPACT_ASSUMPTIONS)

    # Spec sanity: 120 L/day water and 6 kWh/day electricity.
    assert IMPACT_WATER_LITRES_PER_DAY == 120.0
    assert IMPACT_ENERGY_KWH_PER_DAY == 6.0

    # Insights are 3-5 deterministic lines referencing real figures.
    insights = body["insights"]
    assert 3 <= len(insights) <= 5
    assert all(isinstance(line, str) and line for line in insights)

    top_location = max(body["by_location"], key=lambda item: item["open"])
    assert top_location["open"] > 0
    assert any(
        top_location["location_name"] in line
        and str(top_location["open"]) in line
        for line in insights
    )

    top_category = max(
        body["by_category"],
        key=lambda item: (
            item["pending"] + item["in_progress"] + item["awaiting_verification"]
        ),
    )
    top_open = (
        top_category["pending"]
        + top_category["in_progress"]
        + top_category["awaiting_verification"]
    )
    assert top_open > 0
    assert any(
        CATEGORY_LABELS[top_category["category"]] in line
        and str(top_open) in line
        for line in insights
    )

    assert totals["overdue"] > 0
    assert any(
        "overdue" in line and str(totals["overdue"]) in line for line in insights
    )
    assert any(f"{body['resolution_rate']}%" in line for line in insights)

    # Deterministic across repeated calls.
    second = client.get("/api/analytics/summary")
    assert second.status_code == 200
    assert second.json() == body


# -------------------------------------------------------- dynamic update
def test_admin_category_patch_updates_analytics_live(
    client: TestClient, settings: Settings
) -> None:
    admin_token = _login_admin(client)

    before = client.get("/api/analytics/summary").json()
    water_before = next(
        item for item in before["by_category"] if item["category"] == "water"
    )
    electricity_before = next(
        item for item in before["by_category"] if item["category"] == "electricity"
    )
    sdg_before = {item["sdg"]: item for item in before["by_sdg"]}

    row = _db_rows(
        settings,
        "SELECT id, status FROM issues WHERE category = 'water'"
        " AND status != 'resolved' ORDER BY id LIMIT 1",
    )[0]
    issue_id = int(row["id"])
    status = row["status"]

    patched = client.patch(
        f"/api/issues/{issue_id}",
        json={"category": "electricity"},
        headers=_bearer(admin_token),
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["category"] == "electricity"

    after = client.get("/api/analytics/summary").json()
    water_after = next(
        item for item in after["by_category"] if item["category"] == "water"
    )
    electricity_after = next(
        item for item in after["by_category"] if item["category"] == "electricity"
    )
    sdg_after = {item["sdg"]: item for item in after["by_sdg"]}

    assert water_after["total"] == water_before["total"] - 1
    assert water_after[status] == water_before[status] - 1
    assert electricity_after["total"] == electricity_before["total"] + 1
    assert electricity_after[status] == electricity_before[status] + 1
    assert after["totals"] == before["totals"]
    assert after["resolution_rate"] == before["resolution_rate"]

    # The issue was open, so SDG 6/12 totals drop and 7/13 totals rise;
    # resolved counts are unchanged everywhere.
    for sdg in SDG_ORDER:
        expected_total_delta = 0
        if sdg in SDGS_BY_CATEGORY[Category.water]:
            expected_total_delta -= 1
        if sdg in SDGS_BY_CATEGORY[Category.electricity]:
            expected_total_delta += 1
        assert (
            sdg_after[sdg]["total"]
            == sdg_before[sdg]["total"] + expected_total_delta
        )
        assert sdg_after[sdg]["resolved"] == sdg_before[sdg]["resolved"]


# ---------------------------------------------------------------- suggestions
def test_suggestions_filters_and_live_reasons(
    client: TestClient, settings: Settings
) -> None:
    all_response = client.get("/api/suggestions")
    assert all_response.status_code == 200, all_response.text
    all_body = all_response.json()
    assert set(all_body) == SUGGESTIONS_RESPONSE_KEYS
    assert len(all_body["items"]) == 15
    for item in all_body["items"]:
        assert set(item) == SUGGESTION_KEYS
        category = Category(item["category"])
        assert item["sdgs"] == SDGS_BY_CATEGORY[category]
        # Every seeded category currently has at least one open issue.
        assert isinstance(item["reason"], str) and item["reason"]

    water_response = client.get("/api/suggestions", params={"category": "water"})
    assert water_response.status_code == 200, water_response.text
    water_items = water_response.json()["items"]
    assert len(water_items) == 3
    assert all(item["category"] == "water" for item in water_items)
    assert all(item["sdgs"] == [6, 12] for item in water_items)
    # Seed open water issues: 3 across main_block, cse_block, library.
    assert all(
        item["reason"] == "3 open water issues campus-wide (1 at Main Block)"
        for item in water_items
    )

    invalid = client.get("/api/suggestions", params={"category": "invalid"})
    assert invalid.status_code == 422
    body = invalid.json()
    assert set(body) == {"error", "detail"}
    assert body["error"] == "validation_error"
    assert isinstance(body["detail"], str) and body["detail"]

    # DB counts are not cached: moving two open water issues out of water
    # updates the live reason immediately.
    admin_token = _login_admin(client)
    open_water = _db_rows(
        settings,
        "SELECT id FROM issues WHERE category = 'water'"
        " AND status != 'resolved' AND location_id IN ('cse_block', 'library')",
    )
    assert len(open_water) == 2
    for row in open_water:
        patched = client.patch(
            f"/api/issues/{int(row['id'])}",
            json={"category": "waste"},
            headers=_bearer(admin_token),
        )
        assert patched.status_code == 200, patched.text

    refreshed = client.get("/api/suggestions", params={"category": "water"})
    assert refreshed.status_code == 200
    refreshed_items = refreshed.json()["items"]
    assert len(refreshed_items) == 3
    assert all(
        item["reason"] == "1 open water issue campus-wide (1 at Main Block)"
        for item in refreshed_items
    )

    # A category with zero open issues gets reason=None.
    open_waste = _db_rows(
        settings,
        "SELECT id FROM issues WHERE category = 'waste' AND status != 'resolved'",
    )
    for row in open_waste:
        patched = client.patch(
            f"/api/issues/{int(row['id'])}",
            json={"category": "other"},
            headers=_bearer(admin_token),
        )
        assert patched.status_code == 200, patched.text
    waste_response = client.get("/api/suggestions", params={"category": "waste"})
    assert waste_response.status_code == 200
    waste_items = waste_response.json()["items"]
    assert len(waste_items) == 3
    assert all(item["reason"] is None for item in waste_items)
