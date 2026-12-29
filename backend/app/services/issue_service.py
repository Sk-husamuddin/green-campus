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
from app.config import Settings
from app.constants import LOCATION_BY_ID, OVERDUE_HOURS
from app.errors import AppError
from app.schemas import (
    SDGS_BY_CATEGORY,
    AssignedStaff,
    Category,
    DuplicateReportItem,
    HistoryEntry,
    Issue,
    IssueCreateRequest,
    IssueDetail,
    IssueListQuery,
    IssueListResponse,
    IssueMergeRequest,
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
from app.services import duplicate_service, triage_service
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
        "duplicate_reports_count": int(row["duplicate_reports_count"]),
        "report_count": 1 + int(row["duplicate_reports_count"]),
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
    COALESCE(dc.duplicate_count, 0) AS duplicate_reports_count,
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
    LEFT JOIN (
        SELECT duplicate_of_id, COUNT(*) AS duplicate_count
        FROM issues
        WHERE duplicate_of_id IS NOT NULL
        GROUP BY duplicate_of_id
    ) dc ON dc.duplicate_of_id = i.id
"""


def _merge_history_note(
    reporter_name: str,
    location_label: str,
    reason: str,
    total_reports: int,
) -> str:
    short_reason = (reason or "matched existing report").strip()
    if len(short_reason) > 200:
        short_reason = short_reason[:197].rstrip() + "..."
    note = (
        f"Additional report merged from {reporter_name} ({location_label}): "
        f"{short_reason} (total reports: {total_reports})"
    )
    return note[:500]


# ------------------------------------------------------------------- create
def create_issue(
    conn: sqlite3.Connection,
    user_id: int,
    payload: IssueCreateRequest,
    now: datetime | None = None,
    settings: Settings | None = None,
) -> IssueDetail:
    """Classify with rules, check for duplicates before tx, then insert."""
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

    # Duplicate detection runs BEFORE opening the write transaction so SQLite
    # is never locked across an optional Groq HTTP request.
    dup_match = duplicate_service.find_duplicate(
        conn,
        title=payload.title,
        description=payload.description,
        location_id=payload.location_id.value,
        location_detail=payload.location_detail,
        category=category,
        settings=settings,
    )

    reference = _reference_now(now)
    now_iso = to_iso(reference)
    merged_canonical_id: int | None = None

    with db.tx(conn):
        canonical_row = None
        if dup_match is not None:
            canonical_row = conn.execute(
                """
                SELECT id, status, location_id
                FROM issues
                WHERE id = ?
                  AND duplicate_of_id IS NULL
                  AND status != 'resolved'
                """,
                (dup_match.canonical_id,),
            ).fetchone()

        if canonical_row is not None:
            canonical_id = int(canonical_row["id"])
            canonical_status = canonical_row["status"]
            conn.execute(
                """
                INSERT INTO issues (
                    title, description, category, priority, status,
                    location_id, location_detail, reporter_id, photo,
                    duplicate_of_id, created_at, updated_at, resolved_at
                ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, NULL)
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
                    canonical_id,
                    now_iso,
                    now_iso,
                ),
            )
            child_count = int(
                conn.execute(
                    "SELECT COUNT(*) AS n FROM issues WHERE duplicate_of_id = ?",
                    (canonical_id,),
                ).fetchone()["n"]
            )
            total_reports = 1 + child_count
            reporter_row = conn.execute(
                "SELECT name FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
            reporter_name = reporter_row["name"] if reporter_row else "Campus user"
            location_label = (
                payload.location_detail.strip()
                or LOCATION_BY_ID[payload.location_id.value]["name"]
            )
            merge_note = _merge_history_note(
                reporter_name, location_label, dup_match.reason, total_reports
            )
            conn.execute(
                "UPDATE issues SET updated_at = ? WHERE id = ?",
                (now_iso, canonical_id),
            )
            conn.execute(
                "INSERT INTO issue_history (issue_id, status, note, by_user_id, created_at)"
                " VALUES (?, ?, ?, ?, ?)",
                (canonical_id, canonical_status, merge_note, user_id, now_iso),
            )
            merged_canonical_id = canonical_id
            target_issue_id = canonical_id
        else:
            cursor = conn.execute(
                """
                INSERT INTO issues (
                    title, description, category, priority, status,
                    location_id, location_detail, reporter_id, photo,
                    duplicate_of_id, created_at, updated_at, resolved_at
                ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, NULL, ?, ?, NULL)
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
            target_issue_id = int(cursor.lastrowid)
            conn.execute(
                "INSERT INTO issue_history (issue_id, status, note, by_user_id, created_at)"
                " VALUES (?, 'pending', '', ?, ?)",
                (target_issue_id, user_id, now_iso),
            )

    detail = get_issue(conn, target_issue_id, user_id, now=reference)
    if merged_canonical_id is not None:
        return detail.model_copy(update={"merged_duplicate": True})
    return detail


# --------------------------------------------------------------------- list
def list_issues(
    conn: sqlite3.Connection,
    user_id: int,
    query: IssueListQuery,
    now: datetime | None = None,
) -> IssueListResponse:
    """Return one page of issues using one list query + one COUNT(*)."""
    reference = _reference_now(now)
    where: list[str] = ["i.duplicate_of_id IS NULL"]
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
        where.append(
            "(i.reporter_id = ? OR EXISTS ("
            "SELECT 1 FROM issues d WHERE d.duplicate_of_id = i.id AND d.reporter_id = ?"
            "))"
        )
        params.extend([user_id, user_id])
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
    # If caller requests a merged duplicate child row, resolve to its canonical parent.
    parent_row = conn.execute(
        "SELECT duplicate_of_id FROM issues WHERE id = ?",
        (issue_id,),
    ).fetchone()
    if parent_row is None:
        raise AppError(404, "not_found", "Issue not found")
    canonical_id = (
        int(parent_row["duplicate_of_id"])
        if parent_row["duplicate_of_id"] is not None
        else issue_id
    )

    row = conn.execute(
        "SELECT "
        + _ISSUE_SELECT_COLUMNS
        + ", i.photo, i.resolution_photo"
        + _ISSUE_JOINS
        + " WHERE i.id = ?",
        (user_id, canonical_id),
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
        (canonical_id,),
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
    dup_rows = conn.execute(
        """
        SELECT d.id, d.title, d.description, d.location_detail,
               CASE WHEN d.photo IS NOT NULL THEN 1 ELSE 0 END AS has_photo,
               d.created_at, u.name AS reporter_name, u.role AS reporter_role
        FROM issues d
        JOIN users u ON u.id = d.reporter_id
        WHERE d.duplicate_of_id = ?
        ORDER BY d.created_at ASC, d.id ASC
        """,
        (canonical_id,),
    ).fetchall()
    duplicate_reports = [
        DuplicateReportItem(
            id=int(dup["id"]),
            title=dup["title"],
            description=dup["description"],
            location_detail=dup["location_detail"] or "",
            reporter_name=dup["reporter_name"],
            reporter_role=Role(dup["reporter_role"]),
            has_photo=bool(dup["has_photo"]),
            created_at=parse_iso(dup["created_at"]),
        )
        for dup in dup_rows
    ]
    return IssueDetail(
        **_issue_kwargs(row, reference),
        photo=row["photo"],
        resolution_photo=row["resolution_photo"],
        history=history,
        duplicate_reports=duplicate_reports,
    )


# -------------------------------------------------------------------- merge
def merge_issue(
    conn: sqlite3.Connection,
    canonical_id: int,
    admin_id: int,
    payload: IssueMergeRequest,
    now: datetime | None = None,
) -> IssueDetail:
    """Admin safety net: manually link duplicate_id into canonical_id."""
    duplicate_id = payload.duplicate_id
    if duplicate_id == canonical_id:
        raise AppError(
            422, "validation_error", "Cannot merge an issue into itself"
        )
    reference = _reference_now(now)
    now_iso = to_iso(reference)

    with db.tx(conn):
        canonical = conn.execute(
            "SELECT id, status, location_id, duplicate_of_id FROM issues WHERE id = ?",
            (canonical_id,),
        ).fetchone()
        if canonical is None:
            raise AppError(404, "not_found", "Canonical issue not found")
        if canonical["duplicate_of_id"] is not None:
            raise AppError(
                409,
                "conflict",
                "Target issue is already merged into another issue",
            )

        dup = conn.execute(
            """
            SELECT i.id, i.status, i.location_id, i.location_detail,
                   i.duplicate_of_id, u.name AS reporter_name
            FROM issues i
            JOIN users u ON u.id = i.reporter_id
            WHERE i.id = ?
            """,
            (duplicate_id,),
        ).fetchone()
        if dup is None:
            raise AppError(404, "not_found", "Duplicate issue not found")
        if dup["duplicate_of_id"] is not None:
            raise AppError(
                409,
                "conflict",
                "Duplicate issue is already linked to another canonical issue",
            )
        has_children = conn.execute(
            "SELECT 1 FROM issues WHERE duplicate_of_id = ? LIMIT 1",
            (duplicate_id,),
        ).fetchone()
        if has_children is not None:
            raise AppError(
                409,
                "conflict",
                "Duplicate issue already has linked reports and cannot be merged",
            )
        if (canonical["status"] == "resolved") != (dup["status"] == "resolved"):
            raise AppError(
                409,
                "conflict",
                "Cannot merge a resolved issue with an open issue",
            )

        conn.execute(
            "UPDATE issues SET duplicate_of_id = ? WHERE id = ?",
            (canonical_id, duplicate_id),
        )
        child_count = int(
            conn.execute(
                "SELECT COUNT(*) AS n FROM issues WHERE duplicate_of_id = ?",
                (canonical_id,),
            ).fetchone()["n"]
        )
        total_reports = 1 + child_count
        location_label = (
            (dup["location_detail"] or "").strip()
            or LOCATION_BY_ID[dup["location_id"]]["name"]
        )
        reason = (payload.note or "").strip() or f"manually merged issue #{duplicate_id}"
        merge_note = _merge_history_note(
            dup["reporter_name"], location_label, reason, total_reports
        )
        conn.execute(
            "UPDATE issues SET updated_at = ? WHERE id = ?",
            (now_iso, canonical_id),
        )
        conn.execute(
            "INSERT INTO issue_history (issue_id, status, note, by_user_id, created_at)"
            " VALUES (?, ?, ?, ?, ?)",
            (canonical_id, canonical["status"], merge_note, admin_id, now_iso),
        )

    return get_issue(conn, canonical_id, admin_id, now=reference)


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
        "SELECT id, name, email, role, department, campus_id FROM users"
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
                campus_id=row["campus_id"] or "",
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
