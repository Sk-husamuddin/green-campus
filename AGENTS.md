# Agent Instructions
Contract: docs/API_CONTRACT.md. Match it exactly. Change it only if both teammates agree.
Never read or commit .env.

## Backend work (Husamuddin)
- Edit only backend/ and docs/. FastAPI, Pydantic v2, SQLite, pytest.
- Schemas in app/schemas.py, handlers in app/routes/, logic in app/services/.
- External/LLM calls: 8s timeout and deterministic fallback.
- Run `pytest backend/tests -q` after every change.

## Frontend work (Mahesh)
- Edit only frontend/. Vite, vanilla JS, Three.js, Chart.js. No framework migration.
- Do not rewrite the existing globe or 3D scenes.
- All requests go through src/api/client.js using relative /api paths.
- Escape all user text (never put raw input into innerHTML).
- Every screen has loading, empty and error states, and works on a phone.