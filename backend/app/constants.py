"""Static domain data and policy constants for Green Campus API v1.

Pure data only: this module must not import schemas, db, or FastAPI.
"""
from __future__ import annotations

from typing import Any

CATEGORY_LABELS: dict[str, str] = {
    "water": "Water",
    "electricity": "Electricity",
    "waste": "Waste",
    "green_space": "Green Space",
    "other": "Other",
}

STATUS_LABELS: dict[str, str] = {
    "pending": "Pending",
    "in_progress": "In Progress",
    "awaiting_verification": "Awaiting Verification",
    "resolved": "Resolved",
}

PRIORITY_LABELS: dict[str, str] = {
    "low": "Low",
    "medium": "Medium",
    "high": "High",
}

# Row-major order matching docs/API_CONTRACT.md.
LOCATIONS: tuple[dict[str, Any], ...] = (
    {"id": "main_block", "name": "Main Block", "row": 0, "col": 0},
    {"id": "cse_block", "name": "CSE Block", "row": 0, "col": 1},
    {"id": "library", "name": "Library", "row": 0, "col": 2},
    {"id": "labs", "name": "Labs", "row": 0, "col": 3},
    {"id": "canteen", "name": "Canteen", "row": 1, "col": 0},
    {"id": "boys_hostel", "name": "Boys Hostel", "row": 1, "col": 1},
    {"id": "girls_hostel", "name": "Girls Hostel", "row": 1, "col": 2},
    {"id": "sports_ground", "name": "Sports Ground", "row": 1, "col": 3},
    {"id": "parking", "name": "Parking", "row": 2, "col": 0},
    {"id": "garden", "name": "Garden", "row": 2, "col": 1},
)
LOCATION_BY_ID: dict[str, dict[str, Any]] = {loc["id"]: loc for loc in LOCATIONS}

# An unresolved issue is overdue when age in hours is strictly greater than this.
OVERDUE_HOURS: dict[str, int] = {
    "high": 24,
    "medium": 72,
    "low": 168,
}

# Illustrative per-resolved-issue impact factors (approved defaults).
IMPACT_WATER_LITRES_PER_DAY: float = 120.0
IMPACT_ENERGY_KWH_PER_DAY: float = 6.0
IMPACT_ASSUMPTIONS: tuple[str, ...] = (
    "Each resolved water issue is estimated to save 120 litres per day.",
    "Each resolved electricity issue is estimated to save 6 kWh per day.",
    "waste_resolved_count counts resolved issues in the waste category.",
    "Impact figures are illustrative demo estimates, not measured savings.",
)
