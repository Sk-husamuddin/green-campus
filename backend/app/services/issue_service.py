"""Issue CRUD, filtering/sorting, history, and support logic.

All timestamps are stored in canonical UTC ISO-8601 (``...Z``) so SQL string
comparisons match chronological order. List queries never select the raw
``photo`` column; they derive ``has_photo`` in SQL.
"""
from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta
from typing import Any

from app import db
from app.constants import LOCATION_BY_ID, OVERDUE_HOURS
from app.errors import AppError
from app.schemas import (
    SDGS_BY_CATEGORY,
    Category,
    HistoryEntry,
    Issue,
    IssueCreateRequest,
    IssueDetail,
    IssueListQuery,
    IssueListResponse,
    IssueUpdateRequest,
    Priority,
    Reporter,
    Role,
    Status,
    SupportResponse,
)
from app.services import triage_service
from app.timeutils import parse_iso, to_iso, utc_now


def _reference_now(now: datetime | None) -> datetime:
    if now is None:
        return utc_now()
    if now.tzinfo is None:
        raise ValueError("an aware datetime is required")
    return now.replace(microsecond=0)


def _issue_kwargs(row: sqlite3.Row, now: datetime) -> dict[str, Any]:
    category = Category(row["category"])
    return {
        "id": int(row["id"]),
        "title": row["title"],
        "description": row["description"],
        "category": category,
        "priority": Priority(row["priority"]),
        "status": Status(row["status"]),
        "location_id": row["location_id"],
        "location_name": LOCATION_BY_ID[row["location_id"]]["name"],
        "location_detail": row["location_detail"] or "",
        "sdgs": list(SDGS_BY_CATEGORY[category]),
        "reporter": Reporter(
            id=int(row["reporter_id"]),
            name=row["reporter_name"],
            role=Role(row["reporter_role"]),
        ),
        "support_count": int(row["support_count"]),
        "supported_by_me": bool(row["supported_by_me"]),
        "has_photo": bool(row["has_photo"]),
        "overdue": triage_service.is_overdue(
            row["status"], row["priority"], row["created_at"], now
        ),
        "created_at": parse_iso(row["created_at"]),
        "updated_at": parse_iso(row["updated_at"]),
        "resolved_at": (
            parse_iso(row["resolved_at"]) if row["resolved_at"] else None
        ),
    }


def _escape_like(value: str) -> str:
    return (
        value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    )


# ------------------------------------------------------------------- create
def create_issue(
    conn: sqlite3.Connection,
    user_id: int,
    payload: IssueCreateRequest,
    now: datetime | None = None,
) -> IssueDetail:
    """Classify with rules before opening the write transaction, then insert."""
    rule_category, rule_priority, _sdgs, _reason = triage_service.classify_rules(
        payload.title, payload.description, payload.location_id.value
    )
    category = (
        payload.category.value
        if payload.category is not None
        else rule_category.value
    )
    priority = (
        payload.priority.value
        if payload.priority is not None
        else rule_priority.value
    )

    reference = _reference_now(now)
    now_iso = to_iso(reference)
    with db.tx(conn):
        cursor = conn.execute(
            """
            INSERT INTO issues (
                title, description, category, priority, status,
                location_id, location_detail, reporter_id, photo,
                created_at, updated_at, resolved_at
            ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, NULL)
            """,
            (
                payload.title,
                payload.description,
                category,
                priority,
                payload.location_id.value,
                payload.location_detail,
                user_id,
                payload.photo,
                now_iso,
                now_iso,
            ),
        )
        issue_id = int(cursor.lastrowid)
        conn.execute(
            "INSERT INTO issue_history (issue_id, status, note, by_user_id, created_at)"
            " VALUES (?, 'pending', '', ?, ?)",
            (issue_id, user_id, now_iso),
        )

    return get_issue(conn, issue_id, user_id, now=reference)


# --------------------------------------------------------------------- list
def list_issues(
    conn: sqlite3.Connection,
    user_id: int,
    query: IssueListQuery,
    now: datetime | None = None,
) -> IssueListResponse:
    """Return one page of issues using one list query + one COUNT(*)."""
    reference = _reference_now(now)
    where: list[str] = []
    params: list[Any] = []

    if query.category is not None:
        where.append("i.category = ?")
        params.append(query.category.value)
    if query.location_id is not None:
        where.append("i.location_id = ?")
        params.append(query.location_id.value)
    if query.status is not None:
        where.append("i.status = ?")
        params.append(query.status.value)
    if query.q:
        pattern = f"%{_escape_like(query.q)}%"
        where.append(
            "("
            "LOWER(i.title) LIKE LOWER(?) ESCAPE '\\' OR "
            "LOWER(i.description) LIKE LOWER(?) ESCAPE '\\' OR "
            "LOWER(i.location_detail) LIKE LOWER(?) ESCAPE '\\'"
            ")"
        )
        params.extend([pattern, pattern, pattern])
    if query.mine:
        where.append("i.reporter_id = ?")
        params.append(user_id)

    where_sql = (" WHERE " + " AND ".join(where)) if where else ""

    total = int(
        conn.execute(
            "SELECT COUNT(*) AS n FROM issues i" + where_sql, params
        ).fetchone()["n"]
    )

    base_select = """
        SELECT i.id, i.title, i.description, i.category, i.priority, i.status,
               i.location_id, i.location_detail, i.reporter_id,
               u.name AS reporter_name, u.role AS reporter_role,
               COALESCE(sc.support_count, 0) AS support_count,
               CASE WHEN EXISTS (
                   SELECT 1 FROM issue_supports sm
                   WHERE sm.issue_id = i.id AND sm.user_id = ?
               ) THEN 1 ELSE 0 END AS supported_by_me,
               CASE WHEN i.photo IS NOT NULL THEN 1 ELSE 0 END AS has_photo,
               i.created_at, i.updated_at, i.resolved_at
        FROM issues i
        JOIN users u ON u.id = i.reporter_id
        LEFT JOIN (
            SELECT issue_id, COUNT(*) AS support_count
            FROM issue_supports
            GROUP BY issue_id
        ) sc ON sc.issue_id = i.id
    """ + where_sql

    order_params: list[Any] = []
    if query.sort == "priority":
        cut_high = to_iso(
            reference - timedelta(hours=OVERDUE_HOURS["high"])
        )
        cut_medium = to_iso(
            reference - timedelta(hours=OVERDUE_HOURS["medium"])
        )
        cut_low = to_iso(reference - timedelta(hours=OVERDUE_HOURS["low"]))
        overdue_expr = (
            "CASE "
            "WHEN i.status = 'resolved' THEN 0 "
            "WHEN i.priority = 'high' AND i.created_at < ? THEN 1 "
            "WHEN i.priority = 'medium' AND i.created_at < ? THEN 1 "
            "WHEN i.priority = 'low' AND i.created_at < ? THEN 1 "
            "ELSE 0 END"
        )
        priority_expr = (
            "CASE i.priority "
            "WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 "
            "ELSE 0 END"
        )
        order_sql = (
            " ORDER BY (" + overdue_expr + ") DESC, (" + priority_expr + ") DESC,"
            " i.created_at DESC, i.id DESC"
        )
        order_params = [cut_high, cut_medium, cut_low]
    else:
        order_sql = " ORDER BY i.created_at DESC, i.id DESC"

    offset = (query.page - 1) * query.page_size
    rows = conn.execute(
        base_select + order_sql + " LIMIT ? OFFSET ?",
        [user_id, *params, *order_params, query.page_size, offset],
    ).fetchall()
    items = [Issue(**_issue_kwargs(row, reference)) for row in rows]
    return IssueListResponse(
        items=items,
        total=total,
        page=query.page,
        page_size=query.page_size,
    )


# ------------------------------------------------------------------- detail
def get_issue(
    conn: sqlite3.Connection,
    issue_id: int,
    user_id: int,
    now: datetime | None = None,
) -> IssueDetail:
    reference = _reference_now(now)
    row = conn.execute(
        """
        SELECT i.id, i.title, i.description, i.category, i.priority, i.status,
               i.location_id, i.location_detail, i.reporter_id,
               u.name AS reporter_name, u.role AS reporter_role,
               COALESCE(sc.support_count, 0) AS support_count,
               CASE WHEN EXISTS (
                   SELECT 1 FROM issue_supports sm
                   WHERE sm.issue_id = i.id AND sm.user_id = ?
               ) THEN 1 ELSE 0 END AS supported_by_me,
               CASE WHEN i.photo IS NOT NULL THEN 1 ELSE 0 END AS has_photo,
               i.photo, i.created_at, i.updated_at, i.resolved_at
        FROM issues i
        JOIN users u ON u.id = i.reporter_id
        LEFT JOIN (
            SELECT issue_id, COUNT(*) AS support_count
            FROM issue_supports
            GROUP BY issue_id
        ) sc ON sc.issue_id = i.id
        WHERE i.id = ?
        """,
        (user_id, issue_id),
    ).fetchone()
    if row is None:
        raise AppError(404, "not_found", "Issue not found")

    history_rows = conn.execute(
        """
        SELECT h.status, h.note, h.created_at, u.name AS by_name
        FROM issue_history h
        JOIN users u ON u.id = h.by_user_id
        WHERE h.issue_id = ?
        ORDER BY h.created_at ASC, h.id ASC
        """,
        (issue_id,),
    ).fetchall()
    history = [
        HistoryEntry(
            status=Status(entry["status"]),
            note=entry["note"] or "",
            by_name=entry["by_name"],
            at=parse_iso(entry["created_at"]),
        )
        for entry in history_rows
    ]
    return IssueDetail(
        **_issue_kwargs(row, reference),
        photo=row["photo"],
        history=history,
    )


# ------------------------------------------------------------------- update
def update_issue(
    conn: sqlite3.Connection,
    issue_id: int,
    actor_id: int,
    payload: IssueUpdateRequest,
    now: datetime | None = None,
) -> IssueDetail:
    reference = _reference_now(now)
    now_iso = to_iso(reference)
    fields = payload.model_fields_set

    with db.tx(conn):
        row = conn.execute(
            """
            SELECT id, status, category, priority, updated_at, resolved_at
            FROM issues WHERE id = ?
            """,
            (issue_id,),
        ).fetchone()
        if row is None:
            raise AppError(404, "not_found", "Issue not found")

        old_status = row["status"]
        old_category = row["category"]
        old_priority = row["priority"]
        old_updated_at = row["updated_at"]
        old_resolved_at = row["resolved_at"]

        new_status = (
            payload.status.value if "status" in fields and payload.status else old_status
        )
        new_category = (
            payload.category.value
            if "category" in fields and payload.category
            else old_category
        )
        new_priority = (
            payload.priority.value
            if "priority" in fields and payload.priority
            else old_priority
        )

        status_changed = new_status != old_status
        category_changed = new_category != old_category
        priority_changed = new_priority != old_priority
        value_changed = status_changed or category_changed or priority_changed

        if new_status != "resolved":
            resolved_at = None
        elif old_status == "resolved":
            resolved_at = (
                old_resolved_at if old_resolved_at is not None else now_iso
            )
        else:
            resolved_at = now_iso

        updated_at = now_iso if value_changed else old_updated_at
        note = payload.note.strip() if payload.note is not None else ""
        has_note = bool(note)

        conn.execute(
            """
            UPDATE issues
            SET status = ?, category = ?, priority = ?,
                resolved_at = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                new_status,
                new_category,
                new_priority,
                resolved_at,
                updated_at,
                issue_id,
            ),
        )
        if status_changed or has_note:
            conn.execute(
                "INSERT INTO issue_history"
                " (issue_id, status, note, by_user_id, created_at)"
                " VALUES (?, ?, ?, ?, ?)",
                (issue_id, new_status, note, actor_id, now_iso),
            )

    return get_issue(conn, issue_id, actor_id, now=reference)


# ------------------------------------------------------------------ support
def support_issue(
    conn: sqlite3.Connection,
    issue_id: int,
    user_id: int,
    now: datetime | None = None,
) -> SupportResponse:
    reference = _reference_now(now)
    now_iso = to_iso(reference)
    with db.tx(conn):
        row = conn.execute(
            "SELECT id, status, reporter_id FROM issues WHERE id = ?",
            (issue_id,),
        ).fetchone()
        if row is None:
            raise AppError(404, "not_found", "Issue not found")
        if row["status"] == "resolved":
            raise AppError(409, "conflict", "Resolved issues cannot be supported")
        if int(row["reporter_id"]) == user_id:
            raise AppError(409, "conflict", "You cannot support your own issue")

        conn.execute(
            "INSERT OR IGNORE INTO issue_supports (issue_id, user_id, created_at)"
            " VALUES (?, ?, ?)",
            (issue_id, user_id, now_iso),
        )
        count = int(
            conn.execute(
                "SELECT COUNT(*) AS n FROM issue_supports WHERE issue_id = ?",
                (issue_id,),
            ).fetchone()["n"]
        )
    return SupportResponse(support_count=count, supported_by_me=True)
