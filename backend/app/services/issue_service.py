"""Issue CRUD, filtering/sorting, history, workflow, and support logic.

All timestamps are stored in canonical UTC ISO-8601 (``...Z``) so SQL string
comparisons match chronological order. List queries never select the raw
``photo`` or ``resolution_photo`` columns; they derive ``has_photo`` and
``has_resolution_photo`` in SQL.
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
    AssignedStaff,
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
    ResolutionSubmitRequest,
    Role,
    StaffListResponse,
    Status,
    SupportResponse,
    User,
    VerifiedBy,
    VerifyRequest,
)
from app.services import triage_service
from app.timeutils import parse_iso, to_iso, utc_now

DIRECT_RESOLVE_ERROR = (
    "Issue must be assigned to staff and submitted for verification before resolving"
)


def _reference_now(now: datetime | None) -> datetime:
    if now is None:
        return utc_now()
    if now.tzinfo is None:
        raise ValueError("an aware datetime is required")
    return now.replace(microsecond=0)


def _issue_kwargs(row: sqlite3.Row, now: datetime) -> dict[str, Any]:
    category = Category(row["category"])
    assigned_to = None
    if row["assigned_to_id"] is not None:
        assigned_to = AssignedStaff(
            id=int(row["assigned_to_id"]),
            name=row["assignee_name"],
            department=row["assignee_department"] or "",
        )
    verified_by = None
    if row["verified_by_id"] is not None:
        verified_by = VerifiedBy(
            id=int(row["verified_by_id"]),
            name=row["verifier_name"],
        )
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
        "assigned_to": assigned_to,
        "resolution_note": row["resolution_note"] or "",
        "has_resolution_photo": bool(row["has_resolution_photo"]),
        "submitted_at": (
            parse_iso(row["submitted_at"]) if row["submitted_at"] else None
        ),
        "verified_by": verified_by,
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


# Shared non-blob columns for list and detail queries.
_ISSUE_SELECT_COLUMNS = """
    i.id, i.title, i.description, i.category, i.priority, i.status,
    i.location_id, i.location_detail, i.reporter_id,
    u.name AS reporter_name, u.role AS reporter_role,
    i.assigned_to_id, au.name AS assignee_name,
    au.department AS assignee_department,
    i.resolution_note,
    CASE WHEN i.resolution_photo IS NOT NULL THEN 1 ELSE 0 END AS has_resolution_photo,
    i.submitted_at, i.verified_by_id, vu.name AS verifier_name,
    COALESCE(sc.support_count, 0) AS support_count,
    CASE WHEN EXISTS (
        SELECT 1 FROM issue_supports sm
        WHERE sm.issue_id = i.id AND sm.user_id = ?
    ) THEN 1 ELSE 0 END AS supported_by_me,
    CASE WHEN i.photo IS NOT NULL THEN 1 ELSE 0 END AS has_photo,
    i.created_at, i.updated_at, i.resolved_at
"""
_ISSUE_JOINS = """
    FROM issues i
    JOIN users u ON u.id = i.reporter_id
    LEFT JOIN users au ON au.id = i.assigned_to_id
    LEFT JOIN users vu ON vu.id = i.verified_by_id
    LEFT JOIN (
        SELECT issue_id, COUNT(*) AS support_count
        FROM issue_supports
        GROUP BY issue_id
    ) sc ON sc.issue_id = i.id
"""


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
    if query.assigned_to_me:
        where.append("i.assigned_to_id = ?")
        params.append(user_id)

    where_sql = (" WHERE " + " AND ".join(where)) if where else ""

    total = int(
        conn.execute(
            "SELECT COUNT(*) AS n FROM issues i" + where_sql, params
        ).fetchone()["n"]
    )

    base_select = (
        "SELECT "
        + _ISSUE_SELECT_COLUMNS
        + _ISSUE_JOINS
        + where_sql
    )

    order_params: list[Any] = []
    if query.sort == "priority":
        cut_high = to_iso(
            reference - timedelta(hours=OVERDUE_HOURS["high"])
        )
        cut_medium = to_iso(
            reference - timedelta(hours=OVERDUE_HOURS["medium"])
        )
        cut_low = to_iso(reference - timedelta(hours=OVERDUE_HOURS["low"]))
        # Overdue items sort first across every unresolved status
        # (pending, in_progress and awaiting_verification).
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
        "SELECT "
        + _ISSUE_SELECT_COLUMNS
        + ", i.photo, i.resolution_photo"
        + _ISSUE_JOINS
        + " WHERE i.id = ?",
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
        resolution_photo=row["resolution_photo"],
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
            SELECT id, status, category, priority, assigned_to_id, verified_by_id,
                   updated_at, resolved_at
            FROM issues WHERE id = ?
            """,
            (issue_id,),
        ).fetchone()
        if row is None:
            raise AppError(404, "not_found", "Issue not found")

        old_status = row["status"]
        old_category = row["category"]
        old_priority = row["priority"]
        old_assigned = row["assigned_to_id"]
        old_verified = row["verified_by_id"]
        old_updated_at = row["updated_at"]
        old_resolved_at = row["resolved_at"]

        requested_status = payload.status if "status" in fields else None
        if (
            requested_status is Status.resolved
            and old_status != "awaiting_verification"
        ):
            raise AppError(409, "conflict", DIRECT_RESOLVE_ERROR)

        old_assigned_id = int(old_assigned) if old_assigned is not None else None
        new_assigned = old_assigned_id
        assignee_name: str | None = None
        assignment_changed = False
        if "assigned_to_id" in fields and payload.assigned_to_id is not None:
            target = conn.execute(
                "SELECT id, name, role FROM users WHERE id = ?",
                (payload.assigned_to_id,),
            ).fetchone()
            if target is None:
                raise AppError(404, "not_found", "Staff member not found")
            if target["role"] != Role.staff.value:
                raise AppError(
                    422, "validation_error", "assigned_to_id must reference a staff user"
                )
            new_assigned = int(target["id"])
            assignee_name = target["name"]
            assignment_changed = new_assigned != old_assigned_id

        if requested_status is not None:
            new_status = requested_status.value
        elif assignment_changed and old_status == "pending":
            new_status = "in_progress"
        else:
            new_status = old_status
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
        value_changed = (
            status_changed
            or category_changed
            or priority_changed
            or assignment_changed
        )

        if new_status == "resolved":
            if old_status == "resolved":
                resolved_at = (
                    old_resolved_at if old_resolved_at is not None else now_iso
                )
                verified_by_id = (
                    old_verified if old_verified is not None else actor_id
                )
            else:
                resolved_at = now_iso
                verified_by_id = actor_id
        else:
            resolved_at = None
            verified_by_id = None

        updated_at = now_iso if value_changed else old_updated_at
        note = payload.note.strip() if payload.note is not None else ""
        has_note = bool(note)

        conn.execute(
            """
            UPDATE issues
            SET status = ?, category = ?, priority = ?, assigned_to_id = ?,
                resolved_at = ?, verified_by_id = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                new_status,
                new_category,
                new_priority,
                new_assigned,
                resolved_at,
                verified_by_id,
                updated_at,
                issue_id,
            ),
        )

        history_events: list[tuple[str, str]] = []
        if assignment_changed:
            if old_assigned_id is None:
                assignment_note = f"Assigned to {assignee_name}"
            else:
                assignment_note = f"Reassigned to {assignee_name}"
            history_events.append((new_status, assignment_note))
            if has_note:
                history_events.append((new_status, note))
        elif status_changed:
            history_events.append((new_status, note if has_note else ""))
        elif has_note:
            history_events.append((new_status, note))

        for entry_status, entry_note in history_events:
            conn.execute(
                "INSERT INTO issue_history"
                " (issue_id, status, note, by_user_id, created_at)"
                " VALUES (?, ?, ?, ?, ?)",
                (issue_id, entry_status, entry_note, actor_id, now_iso),
            )

    return get_issue(conn, issue_id, actor_id, now=reference)


# --------------------------------------------------------- resolution flow
def submit_resolution(
    conn: sqlite3.Connection,
    issue_id: int,
    staff_id: int,
    payload: ResolutionSubmitRequest,
    now: datetime | None = None,
) -> IssueDetail:
    """Assigned staff submits a resolution for admin verification."""
    reference = _reference_now(now)
    now_iso = to_iso(reference)
    note = payload.note.strip()

    with db.tx(conn):
        row = conn.execute(
            "SELECT id, status, assigned_to_id FROM issues WHERE id = ?",
            (issue_id,),
        ).fetchone()
        if row is None:
            raise AppError(404, "not_found", "Issue not found")
        if row["assigned_to_id"] is None or int(row["assigned_to_id"]) != staff_id:
            raise AppError(
                403,
                "forbidden",
                "Only the assigned staff member can submit a resolution",
            )
        if row["status"] != "in_progress":
            raise AppError(
                409, "conflict", "Issue must be in progress to submit a resolution"
            )

        conn.execute(
            """
            UPDATE issues
            SET status = 'awaiting_verification', resolution_note = ?,
                resolution_photo = ?, submitted_at = ?, updated_at = ?
            WHERE id = ?
            """,
            (note, payload.photo, now_iso, now_iso, issue_id),
        )
        conn.execute(
            "INSERT INTO issue_history (issue_id, status, note, by_user_id, created_at)"
            " VALUES (?, 'awaiting_verification', ?, ?, ?)",
            (issue_id, note, staff_id, now_iso),
        )

    return get_issue(conn, issue_id, staff_id, now=reference)


def verify_issue(
    conn: sqlite3.Connection,
    issue_id: int,
    admin_id: int,
    payload: VerifyRequest,
    now: datetime | None = None,
) -> IssueDetail:
    """Admin approves (resolves) or sends back an awaiting-verification issue."""
    reference = _reference_now(now)
    now_iso = to_iso(reference)
    note = (payload.note or "").strip()

    with db.tx(conn):
        row = conn.execute(
            "SELECT id, status FROM issues WHERE id = ?",
            (issue_id,),
        ).fetchone()
        if row is None:
            raise AppError(404, "not_found", "Issue not found")
        if row["status"] != "awaiting_verification":
            raise AppError(409, "conflict", "Issue is not awaiting verification")

        if payload.approved:
            conn.execute(
                """
                UPDATE issues
                SET status = 'resolved', resolved_at = ?, verified_by_id = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (now_iso, admin_id, now_iso, issue_id),
            )
            conn.execute(
                "INSERT INTO issue_history"
                " (issue_id, status, note, by_user_id, created_at)"
                " VALUES (?, 'resolved', ?, ?, ?)",
                (issue_id, note, admin_id, now_iso),
            )
        else:
            rework_note = note or "Sent back for rework"
            conn.execute(
                """
                UPDATE issues
                SET status = 'in_progress', submitted_at = NULL, updated_at = ?
                WHERE id = ?
                """,
                (now_iso, issue_id),
            )
            conn.execute(
                "INSERT INTO issue_history"
                " (issue_id, status, note, by_user_id, created_at)"
                " VALUES (?, 'in_progress', ?, ?, ?)",
                (issue_id, rework_note, admin_id, now_iso),
            )

    return get_issue(conn, issue_id, admin_id, now=reference)


# -------------------------------------------------------------------- staff
def list_staff(conn: sqlite3.Connection) -> StaffListResponse:
    rows = conn.execute(
        "SELECT id, name, email, role, department FROM users"
        " WHERE role = 'staff' ORDER BY id ASC"
    ).fetchall()
    return StaffListResponse(
        items=[
            User(
                id=int(row["id"]),
                name=row["name"],
                email=row["email"],
                role=Role(row["role"]),
                department=row["department"] or "",
            )
            for row in rows
        ]
    )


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
