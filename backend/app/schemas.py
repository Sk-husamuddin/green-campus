"""Single source of truth for Green Campus API v1 (docs/API_CONTRACT.md).

Wire rules: JSON, snake_case, UTC ISO-8601 timestamps formatted
``YYYY-MM-DDTHH:MM:SSZ``. Approved overrides:
- IssueAnalyzeRequest: title 3-120, description 5-1000, location_id optional.
- IssueCreateRequest: optional priority alongside optional category.
- IssueListQuery: sort (newest|priority); q searches title, description, location_detail.
- location_detail and history[].note are always strings ("" when absent).
"""
from __future__ import annotations

import base64
import binascii
import re
from datetime import date as DateOnly
from datetime import datetime, timezone
from enum import Enum
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    EmailStr,
    Field,
    PlainSerializer,
    StringConstraints,
    field_validator,
    model_validator,
)

# --------------------------------------------------------------------- enums
class Role(str, Enum):
    student = "student"
    faculty = "faculty"
    admin = "admin"
    staff = "staff"


class Category(str, Enum):
    water = "water"
    electricity = "electricity"
    waste = "waste"
    green_space = "green_space"
    other = "other"


class Status(str, Enum):
    pending = "pending"
    in_progress = "in_progress"
    awaiting_verification = "awaiting_verification"
    resolved = "resolved"


class Priority(str, Enum):
    low = "low"
    medium = "medium"
    high = "high"


class LocationId(str, Enum):
    main_block = "main_block"
    cse_block = "cse_block"
    library = "library"
    labs = "labs"
    canteen = "canteen"
    boys_hostel = "boys_hostel"
    girls_hostel = "girls_hostel"
    sports_ground = "sports_ground"
    parking = "parking"
    garden = "garden"


SDGS_BY_CATEGORY: dict[Category, list[int]] = {
    Category.water: [6, 12],
    Category.electricity: [7, 13],
    Category.waste: [11, 12],
    Category.green_space: [11, 13],
    Category.other: [11],
}
ALL_SDGS: list[int] = sorted({s for sdgs in SDGS_BY_CATEGORY.values() for s in sdgs})


# ----------------------------------------------------------- reusable types
def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        raise ValueError("timestamp must include a timezone")
    return dt.astimezone(timezone.utc).replace(microsecond=0)


def _fmt_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


UtcDatetime = Annotated[
    datetime,
    AfterValidator(_ensure_utc),
    PlainSerializer(_fmt_utc, return_type=str, when_used="json"),
]


def _strip_if_str(value: object) -> object:
    return value.strip() if isinstance(value, str) else value


def _normalize_email(value: str) -> str:
    return value.strip().lower()


Email = Annotated[EmailStr, AfterValidator(_normalize_email)]
NormalizedEmail = Annotated[str, BeforeValidator(_strip_if_str), EmailStr, AfterValidator(_normalize_email)]
ResetCode = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^\d{6}$")]

# Create-issue limits (contract: title 5-120, description 10-1000).
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=120)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=1000)]

# Analyze limits (approved override: title 3-120, description 5-1000).
AnalyzeTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=120)]
AnalyzeDescription = Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=1000)]

LocationDetail = Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)]
NoteText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
PersonName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Password = Annotated[str, StringConstraints(min_length=8, max_length=128)]  # never stripped
AdminCode = Annotated[str, StringConstraints(strip_whitespace=True, max_length=128)]
ResolutionNoteText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=5, max_length=500)
]

CAMPUS_ID_RE = re.compile(r"^[A-Z0-9][A-Z0-9/-]{3,23}$")
PHOTO_MAX_CHARS = 2_000_000
_PHOTO_PREFIX = re.compile(r"^data:image/(jpeg|png|webp);base64,", re.IGNORECASE)


def _validate_photo(value: str | None) -> str | None:
    if value is None or value == "":
        return None  # absent / blank form field means "no photo"
    if len(value) > PHOTO_MAX_CHARS:
        raise ValueError("photo must be at most 2,000,000 characters")
    match = _PHOTO_PREFIX.match(value)
    if not match:
        raise ValueError("photo must be a jpeg, png or webp base64 data URL")
    payload = value[match.end():]
    if not payload:
        raise ValueError("photo data URL has no image data")
    try:
        base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("photo data URL is not valid base64") from None
    return value


PhotoDataUrl = Annotated[str | None, AfterValidator(_validate_photo)]


# ------------------------------------------------------------- base configs
class _Request(BaseModel):
    model_config = ConfigDict(extra="ignore")


class _Response(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ------------------------------------------------------------------ requests
class RegisterRequest(_Request):
    name: PersonName
    email: Email
    password: Password
    role: Role
    department: Category | None = None
    admin_code: AdminCode | None = None
    campus_id: str | None = None

    @field_validator("campus_id", mode="before")
    @classmethod
    def _normalize_campus_id(cls, value: object) -> object:
        if value is None:
            return None
        if not isinstance(value, str):
            return value
        text = value.strip().upper()
        if not text:
            return None
        if not CAMPUS_ID_RE.fullmatch(text):
            raise ValueError(
                "campus_id must be 4-24 characters using letters, numbers, / or -"
            )
        return text

    @model_validator(mode="after")
    def _require_admin_code(self) -> "RegisterRequest":
        if self.role in (Role.admin, Role.staff) and not self.admin_code:
            raise ValueError(
                f"admin_code is required when role is {self.role.value}"
            )
        if self.role == Role.staff and self.department is None:
            raise ValueError("department is required when role is staff")
        if self.role in (Role.student, Role.faculty) and not self.campus_id:
            raise ValueError(
                f"campus_id is required when role is {self.role.value}"
            )
        return self


class LoginRequest(_Request):
    email: Email
    password: Annotated[str, StringConstraints(min_length=1, max_length=128)]


class ForgotPasswordRequest(_Request):
    email: NormalizedEmail


class ResetPasswordRequest(_Request):
    email: NormalizedEmail
    code: ResetCode
    new_password: Password

    @field_validator("new_password")
    @classmethod
    def _reject_blank_only_password(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("password cannot be only spaces")
        return value


class IssueAnalyzeRequest(_Request):
    title: AnalyzeTitle
    description: AnalyzeDescription
    location_id: LocationId | None = None


class IssueCreateRequest(_Request):
    title: Title
    description: Description
    location_id: LocationId
    location_detail: LocationDetail = ""
    category: Category | None = None
    priority: Priority | None = None
    photo: PhotoDataUrl = None


class IssueUpdateRequest(_Request):
    status: Status | None = None
    category: Category | None = None
    priority: Priority | None = None
    note: NoteText | None = None
    assigned_to_id: Annotated[int, Field(ge=1)] | None = None

    @model_validator(mode="after")
    def _check_patch(self) -> "IssueUpdateRequest":
        provided = self.model_fields_set
        for name in ("status", "category", "priority", "note", "assigned_to_id"):
            if name in provided and getattr(self, name) is None:
                raise ValueError(f"{name} must not be null")
        if not provided:
            raise ValueError(
                "at least one of status, category, priority, note, assigned_to_id is required"
            )
        return self


class ResolutionSubmitRequest(_Request):
    note: ResolutionNoteText
    photo: PhotoDataUrl = None


class VerifyRequest(_Request):
    approved: bool
    note: NoteText | None = None


class IssueMergeRequest(_Request):
    duplicate_id: Annotated[int, Field(ge=1)]
    note: NoteText | None = None


class IssueListQuery(BaseModel):
    """Normalized filter object built by the route from validated Query params.

    ``q`` is matched by the issue service against title, description and
    location_detail (case-insensitive substring).
    """

    model_config = ConfigDict(extra="ignore")
    category: Category | None = None
    location_id: LocationId | None = None
    status: Status | None = None
    q: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = None
    mine: bool = False
    assigned_to_me: bool = False
    sort: Literal["newest", "priority"] = "newest"
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=20, ge=1, le=50)


# ----------------------------------------------------------------- responses
class ErrorResponse(_Response):
    error: str
    detail: str


class HealthResponse(_Response):
    status: Literal["ok"]


class User(_Response):
    id: int
    name: str
    email: EmailStr
    role: Role
    department: str
    campus_id: str


class AuthResponse(_Response):
    token: str
    user: User


class StaffListResponse(_Response):
    items: list[User]


class Reporter(_Response):
    id: int
    name: str
    role: Role


class AssignedStaff(_Response):
    id: int
    name: str
    department: str


class VerifiedBy(_Response):
    id: int
    name: str


class HistoryEntry(_Response):
    status: Status
    note: str
    by_name: str
    at: UtcDatetime


class DuplicateReportItem(_Response):
    id: int
    title: str
    description: str
    location_detail: str
    reporter_name: str
    reporter_role: Role
    has_photo: bool
    created_at: UtcDatetime


class Issue(_Response):
    id: int
    title: str
    description: str
    category: Category
    priority: Priority
    status: Status
    location_id: LocationId
    location_name: str
    location_detail: str
    sdgs: list[int]
    reporter: Reporter
    support_count: int = Field(ge=0)
    supported_by_me: bool
    has_photo: bool
    report_count: int = Field(default=1, ge=1)
    duplicate_reports_count: int = Field(default=0, ge=0)
    assigned_to: AssignedStaff | None
    resolution_note: str
    has_resolution_photo: bool
    submitted_at: UtcDatetime | None
    verified_by: VerifiedBy | None
    overdue: bool
    created_at: UtcDatetime
    updated_at: UtcDatetime
    resolved_at: UtcDatetime | None


class IssueDetail(Issue):
    photo: str | None
    resolution_photo: str | None
    history: list[HistoryEntry]
    duplicate_reports: list[DuplicateReportItem] = Field(default_factory=list)
    merged_duplicate: bool = False


class IssueListResponse(_Response):
    items: list[Issue]
    total: int = Field(ge=0)
    page: int = Field(ge=1)
    page_size: int = Field(ge=1, le=50)


class SimilarIssue(_Response):
    id: int
    title: str
    status: Status
    support_count: int = Field(ge=0)
    location_name: str


class AnalyzeResponse(_Response):
    category: Category
    priority: Priority
    sdgs: list[int]
    reason: str
    source: Literal["ai", "rules"]
    similar: list[SimilarIssue] = Field(max_length=3)


class CategoryMeta(_Response):
    id: Category
    label: str
    sdgs: list[int]


class StatusMeta(_Response):
    id: Status
    label: str


class PriorityMeta(_Response):
    id: Priority
    label: str


class LocationMeta(_Response):
    id: LocationId
    name: str
    row: int
    col: int


class MetaResponse(_Response):
    categories: list[CategoryMeta]
    statuses: list[StatusMeta]
    priorities: list[PriorityMeta]
    locations: list[LocationMeta]
    allowed_email_domains: list[str]


class Totals(_Response):
    total: int
    pending: int
    in_progress: int
    awaiting_verification: int
    resolved: int
    overdue: int
    duplicate_reports_merged: int = 0
    total_submissions: int = 0


class CategoryBreakdown(_Response):
    category: Category
    total: int
    pending: int
    in_progress: int
    awaiting_verification: int
    resolved: int


class LocationBreakdown(_Response):
    location_id: LocationId
    location_name: str
    total: int
    open: int


class SdgBreakdown(_Response):
    sdg: int
    total: int
    resolved: int


class TrendPoint(_Response):
    date: DateOnly
    reported: int
    resolved: int


class Impact(_Response):
    water_litres_per_day: float
    energy_kwh_per_day: float
    waste_resolved_count: int
    assumptions: list[str]


class AnalyticsSummary(_Response):
    totals: Totals
    resolution_rate: float = Field(ge=0, le=100)
    avg_resolution_hours: float | None
    by_category: list[CategoryBreakdown]
    by_location: list[LocationBreakdown]
    by_sdg: list[SdgBreakdown]
    trend: list[TrendPoint]
    impact: Impact
    insights: list[str]


class Suggestion(_Response):
    id: str
    category: Category
    title: str
    text: str
    sdgs: list[int]
    reason: str | None


class SuggestionsResponse(_Response):
    items: list[Suggestion]


class SupportResponse(_Response):
    support_count: int = Field(ge=0)
    supported_by_me: Literal[True]


class ResetResponse(_Response):
    status: Literal["reset"]


class ForgotPasswordResponse(_Response):
    message: str
    expires_in_minutes: int
    preview_code: str | None = None
    delivery: Literal["smtp", "demo_preview", "suppressed"]


class ResetPasswordResponse(_Response):
    message: str
