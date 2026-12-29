# Green Campus

Green Campus is a full-stack campus sustainability platform for reporting, triaging, assigning, verifying, and analyzing campus issues. It combines a Three.js SDG globe, an interactive issue-management workflow, live sustainability analytics, role-based access, multilingual UI, and optional AI-assisted triage.

## Highlights

- Interactive 3D orbital map of the UN Sustainable Development Goals
- Water and broader SDG 3D scenes with accessibility fallbacks
- Student and faculty issue reporting with campus ID validation
- Staff issue assignment and resolution submissions
- Admin verification, reassignment, duplicate merging, and demo reset
- Public analytics, location heatmap, category trends, impact estimates, and audit reports
- Deterministic issue triage with optional Groq AI classification
- English, Hindi, and Telugu interface support
- Desktop and phone layouts
- Browser mock mode for frontend-only development
- CSV exports and print-ready audit reports/issue receipts

## Tech Stack

| Area | Technology |
|---|---|
| Frontend | Vite, vanilla JavaScript, Three.js, CSS |
| Backend | Python, FastAPI, Pydantic v2, SQLite |
| Authentication | Bearer tokens with scrypt password hashes |
| Optional AI | Groq Chat Completions API |
| Testing | pytest, FastAPI TestClient |

## Repository Layout

```text
backend/
  app/
    routes/       API route handlers
    services/     Authentication, issues, analytics, triage, and seed logic
    data/         Seed, suggestion, and triage-rule data
    schemas.py    Pydantic API models
    db.py         SQLite schema and connection setup
    main.py       FastAPI app factory
  tests/          Backend pytest suite
frontend/
  src/
    api/          Live API client and browser mock
    globe/        Three.js SDG globe
    scenes/       Interactive SDG scenes
    views/        Dashboard, reporting, issues, tasks, management, and auth views
    i18n/         English, Hindi, and Telugu dictionaries
    utils/        Escaping and CSV/print export helpers
docs/
  API_CONTRACT.md       Exact REST API contract
  ARCHITECTURE.md       Architecture and data-model reference
  Green_Campus_SRS_and_Validations.pdf
designs/                Source design exports
```

## Prerequisites

- Python 3.10 or newer
- Node.js 18 or newer with npm
- A modern browser with WebGL support

## Quick Start

Open two terminals at the repository root.

### 1. Configure the backend

From PowerShell:

```powershell
cd backend
Copy-Item .env.example .env
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
```

You may leave `.env` values empty for local demo use. The backend uses a development-only secret and `backend/var/app.db` is created and seeded automatically.

### 2. Start the API

From the activated backend environment:

```powershell
cd C:\sustain-tech-hackathon\backend
uvicorn app.main:app --host 0.0.0.0 --port 8000 --http h11
```

The API is available at `http://127.0.0.1:8000/api`.

Useful public checks:

```text
GET http://127.0.0.1:8000/api/health
GET http://127.0.0.1:8000/api/meta
GET http://127.0.0.1:8000/api/analytics/summary
```

FastAPI also provides interactive documentation at `http://127.0.0.1:8000/docs`.

### 3. Configure and start the frontend

In a second terminal:

```powershell
cd C:\sustain-tech-hackathon\frontend
Copy-Item .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:5173`.

The Vite server proxies `/api` to `VITE_BACKEND_URL`, which defaults to `http://127.0.0.1:8000`.

### Frontend-only mock mode

Set this in `frontend/.env.local`:

```dotenv
VITE_USE_MOCK=true
```

Then restart Vite. The browser mock persists a separate demo database in `localStorage`; it does not modify the SQLite database.

## Demo Accounts

These accounts are seeded automatically unless the database has already been initialized with data.

| Role | Email | Password |
|---|---|---|
| Admin | `admin@greencampus.edu` | `Admin@123` |
| Student | `student@greencampus.edu` | `Student@123` |
| Faculty | `faculty@greencampus.edu` | `Faculty@123` |
| Water staff | `water.staff@greencampus.edu` | `Staff@123` |
| Electricity staff | `electricity.staff@greencampus.edu` | `Staff@123` |
| Waste staff | `waste.staff@greencampus.edu` | `Staff@123` |
| Green-space staff | `green.staff@greencampus.edu` | `Staff@123` |
| Maintenance staff | `maintenance.staff@greencampus.edu` | `Staff@123` |

The demo database contains 18 issues in pending, in-progress, awaiting-verification, and resolved states.

## Issue Accountability Workflow

1. A student or faculty user reports an issue.
2. The issue begins as `pending`.
3. An admin assigns it to a staff account, moving it to `in_progress`.
4. The assigned staff member submits a resolution note and optional photo.
5. The issue becomes `awaiting_verification`.
6. An admin approves it to `resolved` or sends it back to `in_progress`.

Admin verification is required before an issue can be resolved. Overdue status is calculated from unresolved age and issue priority.

## Main Application Areas

- **SDG Globe:** Explore orbital SDG goals and interactive water and world scenes.
- **Dashboard:** View public KPIs, category/status charts, location heatmap, impact estimates, and insights.
- **Suggestions:** Browse category-aware sustainability recommendations.
- **Report Issue:** Analyze and submit a campus sustainability issue.
- **Issues:** Search, filter, support, and inspect issues; export issue data or print receipts.
- **My Tasks:** Staff view for assigned issues and resolution submission.
- **Manage:** Admin view for assignment, reassignment, verification, duplicate merging, exports, and demo reset.
- **Account:** Registration, login, and forgot-password/reset flows.

## Configuration

Never commit `backend/.env` or `frontend/.env.local`.

### Backend environment variables

Copy `backend/.env.example` to `backend/.env`.

| Variable | Purpose | Default |
|---|---|---|
| `DATABASE_PATH` | SQLite path; relative paths resolve from `backend/` | `var/app.db` |
| `APP_SECRET_KEY` | HMAC signing secret for bearer tokens | Development fallback |
| `TOKEN_TTL_MINUTES` | Bearer token lifetime | `1440` |
| `ADMIN_CODE` | Required server-side code for admin registration | Empty/fail closed |
| `GROQ_API_KEY` | Optional Groq API key | Empty |
| `LLM_MODEL` | Groq model name | `openai/gpt-oss-20b` |
| `LLM_TIMEOUT_SECONDS` | AI request timeout | `8` |
| `CORS_ORIGINS` | Comma-separated allowed browser origins | Local Vite origins |
| `ALLOWED_EMAIL_DOMAINS` | Exact allowed registration domains | Empty/disabled |
| `DEMO_RESET_PREVIEW` | Show a reset code during offline demo reset | `false` |
| `SMTP_HOST` / `SMTP_PORT` | SMTP server settings | Empty / `587` |
| `SMTP_USER` / `SMTP_PASSWORD` | SMTP credentials | Empty |
| `SMTP_FROM` | Sender address | Empty |

Real process environment variables take precedence over values loaded from `backend/.env`.

### Frontend environment variables

Copy `frontend/.env.example` to `frontend/.env.local`.

| Variable | Purpose | Default |
|---|---|---|
| `VITE_BACKEND_URL` | Backend target used by the Vite proxy | `http://127.0.0.1:8000` |
| `VITE_USE_MOCK` | Use the in-browser mock API instead of FastAPI | `false` |

All frontend API requests use relative `/api` paths through `src/api/client.js`.

## AI Triage

Issue analysis always starts with deterministic keyword rules. When `GROQ_API_KEY` is configured, the backend can request a validated AI classification. Timeouts, network failures, HTTP errors, malformed output, schema failures, and missing configuration fall back to deterministic rule-based results.

The external request uses an eight-second default timeout, low reasoning effort where applicable, strict JSON output, and Pydantic validation. The model cannot supply SDG IDs; those are derived from the selected category.

## Testing

Run the complete backend test suite from the repository root:

```powershell
python -m pytest backend/tests -q
```

Or run it from `backend/`:

```powershell
cd backend
python -m pytest -q
```

Build the frontend:

```powershell
cd frontend
npm run build
npm run preview
```

The production preview is served on port `4173` and uses the same `/api` proxy configuration.

## LAN or Classroom Use

To serve the API to another device on the local network:

```powershell
uvicorn app.main:app --host 0.0.0.0 --port 8000 --http h11
```

Set `CORS_ORIGINS` in `backend/.env` to include the frontend origin if it is hosted on a device or port different from the local defaults. Configure `VITE_BACKEND_URL` in `frontend/.env.local` when Vite should proxy to a backend address other than `127.0.0.1`.

Example API base for another device:

```text
http://<server-lan-ip>:8000/api
```

## API Reference

The exact request and response contract is in [docs/API_CONTRACT.md](docs/API_CONTRACT.md).

Core endpoint groups include:

- Health and public metadata
- Registration, login, password reset, and current-user lookup
- Issue creation, filtering, support, analysis, assignment, resolution, verification, and merging
- Public analytics and category suggestions
- Admin demo reset and staff listing

Responses use the contract error envelope:

```json
{"error": "code", "detail": "message"}
```
