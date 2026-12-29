"""Deterministic triage rules, optional AI triage, overdue checks, and similar search.

Rules are loaded from ``app/data/triage_rules.json`` once per process.
``analyze`` may consult ``ai_helper`` for an optional suggestion, but always
computes the deterministic rule classification first as the fallback and
always derives SDGs from the chosen category.
"""
from __future__ import annotations

import json
import logging
import re
import sqlite3
from dataclasses import dataclass
from datetime import datetime
from enum import Enum
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.config import Settings
from app.constants import LOCATION_BY_ID, OVERDUE_HOURS
from app.schemas import (
    SDGS_BY_CATEGORY,
    AnalyzeResponse,
    Category,
    IssueAnalyzeRequest,
    Priority,
    SimilarIssue,
)
from app.services import ai_helper
from app.timeutils import age_hours, parse_iso, utc_now

logger = logging.getLogger("greencampus.triage")

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
TRIAGE_RULES_PATH = DATA_DIR / "triage_rules.json"


@dataclass(frozen=True)
class TriageRules:
    categories: dict[str, tuple[str, ...]]
    priorities: dict[str, tuple[str, ...]]
    default_category: str
    default_priority: str
    min_keyword_length: int
    max_reason_length: int
    stopwords: frozenset[str]


@lru_cache(maxsize=1)
def load_rules(path: Path = TRIAGE_RULES_PATH) -> TriageRules:
    with path.open("r", encoding="utf-8") as handle:
        raw: dict[str, Any] = json.load(handle)
    return TriageRules(
        categories={
            name: tuple(words) for name, words in raw.get("categories", {}).items()
        },
        priorities={
            name: tuple(words) for name, words in raw.get("priorities", {}).items()
        },
        default_category=str(raw.get("default_category", "other")),
        default_priority=str(raw.get("default_priority", "medium")),
        min_keyword_length=int(raw.get("min_keyword_length", 3)),
        max_reason_length=int(raw.get("max_reason_length", 300)),
        stopwords=frozenset(str(word).lower() for word in raw.get("stopwords", [])),
    )


def _as_value(value: Any) -> str:
    return value.value if isinstance(value, Enum) else str(value)


def _normalize_text(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").lower()).strip()


def _keyword_position(text: str, keyword: str) -> int:
    """Return the first whole-word/phrase match position, or -1."""
    pattern = r"(?<![a-z0-9])" + re.escape(keyword) + r"(?![a-z0-9])"
    match = re.search(pattern, text)
    return match.start() if match else -1


def _match_keywords(
    text: str, keywords: tuple[str, ...], min_length: int
) -> list[tuple[str, int]]:
    matches: list[tuple[str, int]] = []
    seen: set[str] = set()
    for keyword in keywords:
        normalized = keyword.lower()
        if len(normalized) < min_length or normalized in seen:
            continue
        seen.add(normalized)
        position = _keyword_position(text, normalized)
        if position >= 0:
            matches.append((normalized, position))
    return matches


def classify_rules(
    title: str,
    description: str,
    location_id: str | None = None,
) -> tuple[Category, Priority, list[int], str]:
    """Classify an issue deterministically from keyword rules.

    Category picks the highest distinct-keyword match; ties break by earliest
    match in the text, then declaration order. Priority picks the first
    matching tier in high > medium > low order, else the configured default.
    """
    del location_id  # reserved for future rule extensions; currently unused
    rules = load_rules()
    text = _normalize_text(f"{title} {description}")

    best_category: str | None = None
    best_matches: list[tuple[str, int]] = []
    best_key: tuple[int, int, int] | None = None
    for order, (category, keywords) in enumerate(rules.categories.items()):
        matches = _match_keywords(text, keywords, rules.min_keyword_length)
        if not matches:
            continue
        earliest = min(pos for _, pos in matches)
        key = (-len(matches), earliest, order)
        if best_key is None or key < best_key:
            best_key = key
            best_category = category
            best_matches = matches

    if best_category is None:
        category_name = rules.default_category
        category_kw_text = "no category keywords matched"
    else:
        category_name = best_category
        ordered = sorted(best_matches, key=lambda item: (item[1], item[0]))
        category_kw_text = "matched " + ", ".join(kw for kw, _ in ordered[:4])

    priority_name = rules.default_priority
    priority_matches: list[tuple[str, int]] = []
    for tier in ("high", "medium", "low"):
        matches = _match_keywords(
            text, rules.priorities.get(tier, ()), rules.min_keyword_length
        )
        if matches:
            priority_name = tier
            priority_matches = matches
            break
    if priority_matches:
        ordered_prio = sorted(priority_matches, key=lambda item: (item[1], item[0]))
        priority_kw_text = "matched " + ", ".join(
            kw for kw, _ in ordered_prio[:4]
        )
    else:
        priority_kw_text = "no priority keywords matched"
    if priority_name == rules.default_priority and not priority_matches:
        priority_kw_text += f"; defaulted to {priority_name}"

    category = Category(category_name)
    priority = Priority(priority_name)
    sdgs = list(SDGS_BY_CATEGORY[category])
    reason = (
        f"Category {category.value}: {category_kw_text}. "
        f"Priority {priority.value}: {priority_kw_text}."
    )
    if len(reason) > rules.max_reason_length:
        reason = reason[: rules.max_reason_length].rstrip()
    return category, priority, sdgs, reason


def is_overdue(
    status: str | Enum,
    priority: str | Enum,
    created_at: str | datetime,
    now: datetime | None = None,
) -> bool:
    """Unresolved and strictly older than the priority's overdue threshold."""
    if _as_value(status) == "resolved":
        return False
    threshold = OVERDUE_HOURS[_as_value(priority)]
    reference = now if now is not None else utc_now()
    return age_hours(created_at, reference) > threshold


def _tokens(text: str, stopwords: frozenset[str]) -> set[str]:
    raw = re.findall(r"[a-z0-9]+", (text or "").lower())
    return {token for token in raw if token not in stopwords and len(token) >= 2}


def find_similar(
    conn: sqlite3.Connection,
    title: str,
    description: str,
    limit: int = 3,
) -> list[dict[str, Any]]:
    """Rank unresolved issues by stopword-filtered token overlap.

    Ties break by support_count DESC, created_at DESC, id DESC. Returns at most
    ``limit`` issues with overlap > 0 in the SimilarIssue field shape.
    """
    if limit <= 0:
        return []
    rules = load_rules()
    query_tokens = _tokens(f"{title} {description}", rules.stopwords)
    if not query_tokens:
        return []

    rows = conn.execute(
        """
        SELECT i.id, i.title, i.description, i.status, i.location_id, i.created_at,
               (SELECT COUNT(*) FROM issue_supports s WHERE s.issue_id = i.id)
                   AS support_count
        FROM issues i
        WHERE i.status != 'resolved' AND i.duplicate_of_id IS NULL
        """
    ).fetchall()

    ranked: list[tuple[tuple[int, int, float, int], dict[str, Any]]] = []
    for row in rows:
        issue_tokens = _tokens(
            f"{row['title']} {row['description']}", rules.stopwords
        )
        overlap = len(query_tokens & issue_tokens)
        if overlap <= 0:
            continue
        support_count = int(row["support_count"])
        created_ts = parse_iso(row["created_at"]).timestamp()
        sort_key = (-overlap, -support_count, -created_ts, -int(row["id"]))
        location = LOCATION_BY_ID.get(row["location_id"], {})
        item = {
            "id": int(row["id"]),
            "title": row["title"],
            "status": row["status"],
            "support_count": support_count,
            "location_name": location.get("name", row["location_id"]),
        }
        ranked.append((sort_key, item))

    ranked.sort(key=lambda pair: pair[0])
    return [item for _, item in ranked[:limit]]


# ------------------------------------------------------------------- analyze
def analyze(
    conn: sqlite3.Connection,
    body: IssueAnalyzeRequest,
    settings: Settings,
) -> AnalyzeResponse:
    """Combine deterministic rules with an optional, validated AI suggestion.

    Rules always run first as the baseline. Similar issues are fetched with a
    read-only query before any network call, and no write transaction is held
    across the HTTP request. Any AI failure falls back to the rule result.
    """
    location_id = body.location_id.value if body.location_id is not None else None
    rule_category, rule_priority, _rule_sdgs, rule_reason = classify_rules(
        body.title, body.description, location_id
    )

    # Read-only lookup; the statement finishes before any external call, so
    # SQLite is never locked across the AI request.
    similar_rows = find_similar(
        conn, body.title, body.description, limit=3
    )[:3]
    similar = [
        SimilarIssue.model_validate(item) if isinstance(item, dict) else item
        for item in similar_rows
    ]

    ai_result = None
    try:
        ai_result = ai_helper.classify(
            body.title, body.description, location_id, settings
        )
    except Exception as exc:  # Defensive: AI must never fail analyze.
        logger.warning("AI triage unavailable; using rules (%s)", type(exc).__name__)
        ai_result = None

    if ai_result is not None:
        category = ai_result.category
        priority = ai_result.priority
        reason = (
            ai_result.reason.strip()
            if isinstance(ai_result.reason, str)
            else ""
        )
        if not reason:
            reason = rule_reason
        source = "ai"
    else:
        category = rule_category
        priority = rule_priority
        reason = rule_reason
        source = "rules"

    # Never trust model-provided SDGs: always derive them from the category.
    sdgs = list(SDGS_BY_CATEGORY[category])
    return AnalyzeResponse(
        category=category,
        priority=priority,
        sdgs=sdgs,
        reason=reason,
        source=source,
        similar=similar,
    )
