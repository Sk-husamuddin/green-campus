# Green Campus Backend

FastAPI + Pydantic v2 + SQLite backend implementing `docs/API_CONTRACT.md` v1.
Architecture notes and diagrams live in `docs/ARCHITECTURE.md`.

## Install

Run from `backend/`:

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

## Run (LAN-safe)

From `backend/`, bind all interfaces and force the pure-Python `h11` HTTP
implementation:

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --http h11
```

- API base: `http://<your-lan-ip>:8000/api`
- Health check: `GET /api/health` -> `{"status":"ok"}`
- The SQLite database is created and seeded automatically on first startup at
  `backend/var/app.db` (override with `DATABASE_PATH`).
- For a frontend on another origin/host, add it to `CORS_ORIGINS` (comma-separated).

## Test

From the repository root:

```bash
python -m pytest backend/tests -q
```

Or from `backend/`:

```bash
python -m pytest -q
```

## Environment Variables

Copy `.env.example` to `backend/.env` and fill in values. The backend loads
`backend/.env` relative to `backend/app/config.py`, and real environment
variables take precedence (`override=False`). Never commit `.env`.

| Variable | Purpose | Default |
|---|---|---|
| `DATABASE_PATH` | SQLite file path (relative paths resolve against `backend/`) | `var/app.db` |
| `APP_SECRET_KEY` | HMAC signing secret for bearer tokens; set for real deployments | dev-only fallback |
| `TOKEN_TTL_MINUTES` | Bearer token lifetime in minutes | `1440` |
| `ADMIN_CODE` | Server-side code required for admin registration; empty fails closed | empty |
| `GROQ_API_KEY` | Optional Groq API key for AI triage; empty uses rules only | empty |
| `LLM_MODEL` | Groq model name | `openai/gpt-oss-20b` |
| `LLM_TIMEOUT_SECONDS` | External LLM timeout in seconds | `8.0` |
| `CORS_ORIGINS` | Comma-separated allowed frontend origins | localhost/127.0.0.1 ports `5173` and `4173` |

## Demo Credentials

| Role | Email | Password |
|---|---|---|
| Admin | `admin@greencampus.edu` | `Admin@123` |
| Student | `student@greencampus.edu` | `Student@123` |
| Faculty | `faculty@greencampus.edu` | `Faculty@123` |

`POST /api/reset` (admin only) wipes and restores this demo seed.

## Notes

- The 3D SDG Globe was built beforehand as part of the frontend work; do not
  rewrite the existing globe or 3D scenes when integrating backend data.
- AI triage is optional: with an empty `GROQ_API_KEY`, `POST /api/issues/analyze`
  returns deterministic rule results with `"source": "rules"`.
