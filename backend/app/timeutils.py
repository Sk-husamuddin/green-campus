"""UTC timestamp helpers.

Canonical wire/DB format: YYYY-MM-DDTHH:MM:SSZ (second precision, lexicographically
sortable). All stored timestamps are UTC.
"""
from __future__ import annotations

from datetime import datetime, timezone

ISO_FORMAT = "%Y-%m-%dT%H:%M:%SZ"


def utc_now() -> datetime:
    """Current UTC time truncated to whole seconds."""
    return datetime.now(timezone.utc).replace(microsecond=0)


def to_iso(value: datetime) -> str:
    """Format an aware datetime as the canonical UTC ISO-8601 string."""
    if value.tzinfo is None:
        raise ValueError("an aware datetime is required")
    return value.astimezone(timezone.utc).strftime(ISO_FORMAT)


def parse_iso(value: str) -> datetime:
    """Parse a stored/wire timestamp into an aware UTC datetime."""
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def age_hours(created_at: str | datetime, now: datetime | None = None) -> float:
    """Age of a timestamp in hours relative to ``now`` (defaults to utc_now())."""
    created = parse_iso(created_at) if isinstance(created_at, str) else created_at
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    reference = now or utc_now()
    if reference.tzinfo is None:
        raise ValueError("an aware datetime is required")
    return (reference - created).total_seconds() / 3600.0
