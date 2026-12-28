# Green Campus Architecture

Green Campus is a campus sustainability reporting app with a Vite + vanilla JS
frontend (Three.js 3D SDG Globe, Chart.js analytics) and a FastAPI + SQLite
backend exposing 14 `/api` endpoints in `docs/API_CONTRACT.md`.

## System Overview

```mermaid
flowchart LR
    Browser["Browser<br/>Vite + vanilla JS<br/>Three.js globe + Chart.js"]
    API["FastAPI backend<br/>/api (14 endpoints)"]
    DB[("SQLite<br/>4 tables")]
    Triage["Triage orchestration"]
    Rules["Deterministic rules<br/>app/data/triage_rules.json"]
    Groq["Groq chat completions<br/>openai/gpt-oss-20b<br/>strict JSON Schema<br/>8s timeout"]

    Browser -->|"JSON over /api<br/>Bearer token"| API
    API --> DB
    API --> Triage
    Triage --> Rules
    Triage -.->|"GROQ_API_KEY set"| Groq
    Groq -.->|"validated output<br/>or timeout / error / invalid"| Triage
```

- **Public endpoints** read SQLite (or static metadata) with no authentication.
- **Protected endpoints** require `Authorization: Bearer <token>`; admin routes
  additionally require the `admin` role.
- **Read-only analytics** (`GET /analytics/summary`) and **dynamic suggestions**
  (`GET /suggestions`) compute live figures from the `issues` table. Suggestion
  tips come from `app/data/suggestions.json`; their `reason` strings and SDGs are
  derived live from SQLite issue counts and categories.

## AI Triage Box (Groq)

`POST /issues/analyze` always runs deterministic keyword rules first. When
`GROQ_API_KEY` is configured, it also calls Groq's OpenAI-compatible endpoint:

| Setting | Value |
|---|---|
| Endpoint | `https://api.groq.com/openai/v1/chat/completions` |
| Model | `openai/gpt-oss-20b` |
| Output constraint | Strict JSON Schema (`response_format.type = json_schema`, `strict = true`) with `category`, `priority`, `reason` |
| Timeout | 8 seconds (`LLM_TIMEOUT_SECONDS`, default `8.0`) |
| Fallback | Any missing key, timeout, network error, non-200, malformed JSON or schema failure returns deterministic rules with `source: "rules"` |

Model output is treated as untrusted: Pydantic validates it, `reason` is
clamped to 300 characters, and SDGs are always derived from the chosen category
via `SDGS_BY_CATEGORY` (never from the model).

```mermaid
sequenceDiagram
    participant C as Client
    participant A as FastAPI (/issues/analyze)
    participant R as Rules
    participant DB as SQLite
    participant G as Groq API

    C->>A: POST /api/issues/analyze (Bearer)
    A->>A: Authenticate + validate request
    A->>R: classify_rules(title, description)
    A->>DB: Find up to 3 similar unresolved issues
    alt GROQ_API_KEY configured
        A->>G: Chat completion (openai/gpt-oss-20b, strict JSON Schema, 8s)
        alt Valid JSON matching schema
            G-->>A: category, priority, reason
            A->>A: Pydantic validate + derive SDGs from category
            A-->>C: 200 {..., source: "ai"}
        else Timeout, HTTP/network error or invalid output
            A-->>C: 200 {..., source: "rules"}
        end
    else No API key
        A-->>C: 200 {..., source: "rules"}
    end
```

## SQLite Data Model (4 Tables)

The database is created idempotently by `app/db.py` with foreign keys enabled
and WAL mode for file databases.

```mermaid
erDiagram
    users ||--o{ issues : reports
    users ||--o{ issue_history : records
    users ||--o{ issue_supports : supports
    issues ||--o{ issue_history : has
    issues ||--o{ issue_supports : receives

    users {
        INTEGER id PK
        TEXT name
        TEXT email UK
        TEXT password_hash
        TEXT role
        TEXT created_at
    }
    issues {
        INTEGER id PK
        TEXT title
        TEXT description
        TEXT category
        TEXT priority
        TEXT status
        TEXT location_id
        TEXT location_detail
        INTEGER reporter_id FK
        TEXT photo
        TEXT created_at
        TEXT updated_at
        TEXT resolved_at
    }
    issue_history {
        INTEGER id PK
        INTEGER issue_id FK
        TEXT status
        TEXT note
        INTEGER by_user_id FK
        TEXT created_at
    }
    issue_supports {
        INTEGER issue_id PK, FK
        INTEGER user_id PK, FK
        TEXT created_at
    }
```

| Table | Purpose | Key invariants |
|---|---|---|
| `users` | Accounts and roles (`student`, `faculty`, `admin`) | Case-insensitive unique email; scrypt password hash |
| `issues` | Reported sustainability issues | `resolved_at` set iff `status = 'resolved'`; category/priority/status/location constrained |
| `issue_history` | Status/note audit trail per issue | Chronological entries; cascades with issue deletion |
| `issue_supports` | Support votes per issue and user | Composite primary key makes support idempotent; cascades with issue/user deletion |

## Exact API Surface (14 Endpoints)

Base path `/api`. Errors always use `{"error": "<code>", "detail": "<message>"}`.

| # | Method | Path | Access | Success |
|---|---|---|---|---|
| 1 | GET | `/health` | Public | `200 {status:"ok"}` |
| 2 | GET | `/meta` | Public | `200` categories, statuses, priorities, locations |
| 3 | POST | `/auth/register` | Public | `201 {token, user}` (admin requires `admin_code`) |
| 4 | POST | `/auth/login` | Public | `200 {token, user}` |
| 5 | GET | `/auth/me` | Bearer | `200 User` |
| 6 | POST | `/issues/analyze` | Bearer | `200 AnalyzeResponse` (`source: "ai" \| "rules"`) |
| 7 | POST | `/issues` | Bearer | `201 IssueDetail` |
| 8 | GET | `/issues` | Bearer | `200 {items, total, page, page_size}` |
| 9 | GET | `/issues/{id}` | Bearer | `200 IssueDetail` |
| 10 | PATCH | `/issues/{id}` | Admin | `200 IssueDetail` |
| 11 | POST | `/issues/{id}/support` | Bearer | `200 {support_count, supported_by_me:true}` |
| 12 | GET | `/analytics/summary` | Public | `200 AnalyticsSummary` |
| 13 | GET | `/suggestions` | Public | `200 {items}` |
| 14 | POST | `/reset` | Admin | `200 {status:"reset"}` |

Error mapping: `401 unauthorized` (with `WWW-Authenticate: Bearer`),
`403 forbidden`, `404 not_found`, `409 conflict`, `422 validation_error`,
`405 method_not_allowed`, `500 internal_error`. Validation error details include
field locations and messages only, never submitted values such as passwords or
photos.

## Configuration and Runtime

- `app/config.py` loads `backend/.env` via python-dotenv resolved relative to
  `config.py`'s backend directory (`BACKEND_DIR`), with `override=False` so real
  process environment variables win.
- CORS allows the local Vite dev origins (`localhost`/`127.0.0.1` on ports
  `5173` and `4173`) plus any comma-separated `CORS_ORIGINS`, with
  `allow_credentials=False` and preflight support for `Authorization` and
  `Content-Type`.
- Seed data in `app/data/seed.json` is inserted only when the `users` table is
  empty; `POST /reset` wipes all four tables and re-seeds demo accounts.
