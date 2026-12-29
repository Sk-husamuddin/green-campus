"""Issue routes: create, list, detail, update, support.

NOTE (Step 4): ``POST /issues/analyze`` MUST be declared ABOVE
``GET /issues/{issue_id}`` so the literal path is not captured by the
integer path parameter route.
"""
from __future__ import annotations

import sqlite3
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query, Request, Response

from app.config import Settings
from app.deps import (
    CurrentUser,
    get_current_user,
    get_db,
    require_admin,
    require_staff,
)
from app.schemas import (
    AnalyzeResponse,
    Category,
    IssueAnalyzeRequest,
    IssueCreateRequest,
    IssueDetail,
    IssueListQuery,
    IssueListResponse,
    IssueMergeRequest,
    IssueUpdateRequest,
    LocationId,
    ResolutionSubmitRequest,
    Status,
    SupportResponse,
    VerifyRequest,
)
from app.services import issue_service, triage_service

router = APIRouter(prefix="/issues", tags=["issues"])

IssueId = Annotated[int, Path(ge=1)]


@router.post("", response_model=IssueDetail, status_code=201)
def create_issue(
    payload: IssueCreateRequest,
    request: Request,
    response: Response,
    current_user: CurrentUser = Depends(get_current_user),
    conn: sqlite3.Connection = Depends(get_db),
) -> IssueDetail:
    settings: Settings = request.app.state.settings
    detail = issue_service.create_issue(
        conn, current_user.id, payload, settings=settings
    )
    if detail.merged_duplicate:
        response.status_code = 200
    return detail


@router.get("", response_model=IssueListResponse)
def list_issues(
    category: Category | None = None,
    location_id: LocationId | None = None,
    status: Status | None = None,
    q: str | None = Query(default=None, max_length=200),
    mine: bool = False,
    assigned_to_me: bool = False,
    sort: Literal["newest", "priority"] = "newest",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=50),
    current_user: CurrentUser = Depends(get_current_user),
    conn: sqlite3.Connection = Depends(get_db),
) -> IssueListResponse:
    query = IssueListQuery(
        category=category,
        location_id=location_id,
        status=status,
        q=q,
        mine=mine,
        assigned_to_me=assigned_to_me,
        sort=sort,
        page=page,
        page_size=page_size,
    )
    return issue_service.list_issues(conn, current_user.id, query)


@router.post("/analyze", response_model=AnalyzeResponse)
def analyze_issue(
    payload: IssueAnalyzeRequest,
    request: Request,
    _current_user: CurrentUser = Depends(get_current_user),
    conn: sqlite3.Connection = Depends(get_db),
) -> AnalyzeResponse:
    settings: Settings = request.app.state.settings
    return triage_service.analyze(conn, payload, settings)


@router.get("/{issue_id}", response_model=IssueDetail)
def get_issue(
    issue_id: IssueId,
    current_user: CurrentUser = Depends(get_current_user),
    conn: sqlite3.Connection = Depends(get_db),
) -> IssueDetail:
    return issue_service.get_issue(conn, issue_id, current_user.id)


@router.patch("/{issue_id}", response_model=IssueDetail)
def update_issue(
    issue_id: IssueId,
    payload: IssueUpdateRequest,
    current_user: CurrentUser = Depends(require_admin),
    conn: sqlite3.Connection = Depends(get_db),
) -> IssueDetail:
    return issue_service.update_issue(conn, issue_id, current_user.id, payload)


@router.post("/{issue_id}/submit-resolution", response_model=IssueDetail)
def submit_resolution(
    issue_id: IssueId,
    payload: ResolutionSubmitRequest,
    current_user: CurrentUser = Depends(require_staff),
    conn: sqlite3.Connection = Depends(get_db),
) -> IssueDetail:
    return issue_service.submit_resolution(
        conn, issue_id, current_user.id, payload
    )


@router.post("/{issue_id}/verify", response_model=IssueDetail)
def verify_issue(
    issue_id: IssueId,
    payload: VerifyRequest,
    current_user: CurrentUser = Depends(require_admin),
    conn: sqlite3.Connection = Depends(get_db),
) -> IssueDetail:
    return issue_service.verify_issue(
        conn, issue_id, current_user.id, payload
    )


@router.post("/{issue_id}/merge", response_model=IssueDetail)
def merge_issue(
    issue_id: IssueId,
    payload: IssueMergeRequest,
    current_user: CurrentUser = Depends(require_admin),
    conn: sqlite3.Connection = Depends(get_db),
) -> IssueDetail:
    return issue_service.merge_issue(
        conn, issue_id, current_user.id, payload
    )


@router.post("/{issue_id}/support", response_model=SupportResponse)
def support_issue(
    issue_id: IssueId,
    current_user: CurrentUser = Depends(get_current_user),
    conn: sqlite3.Connection = Depends(get_db),
) -> SupportResponse:
    return issue_service.support_issue(conn, issue_id, current_user.id)
