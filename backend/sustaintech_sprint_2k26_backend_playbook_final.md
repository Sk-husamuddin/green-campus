# SustainTech Sprint 2K26 — Backend Playbook (Final)

**Event Date:** December 28, 2026  
**Stack:** Python, FastAPI, Pydantic v2, Uvicorn, SQLite, pytest  
**Coding Agent:** OpenCode Desktop/CLI (direct provider keys — **no FreeLLMAPI router**)  
**Final Debugger:** Google Antigravity (`Gemini 4 Hydrogen`)  
**Global Curated Skills:** 39 skills active in `C:\Users\DELL'\.agents\skills` (~2.7k tokens idle; 1,800+ archived in `C:\Users\DELL'\.agents\skills-archive`)

---

## 1. Verified Model Selection & Phase Lineup

Third-party NVIDIA endpoints (`Kimi K3.1 Pro`, `MiniMax-M3.1-Flash`, `Inkling 2 Small`, `Step 5 Preview`, `Nemotron 3 Ultra 550B`) returned `403 Authorization failed` / `404` on personal org keys, and FreeLLMAPI is skipped for simplicity and security. Stick strictly to the **verified working** models below:

| Sprint Phase | Primary Model | Provider | Role & Notes |
| :--- | :--- | :--- | :--- |
| **0:00 – 0:45**<br>Contract, `AGENTS.md`, Architecture | `DeepSeek V4.1 Flash 1214 Free` | OpenCode API | Dec 14 update, strong at long agentic tasks, handles screenshots, zero retention. |
| **0:45 – 4:00**<br>Main FastAPI Build Loop | `Qwen4 35B-A3B` ↔ `DeepSeek V4.1 Flash 1214 Free` *(overflow: `Hy4.1 flash Free`)* | NVIDIA NIM / OpenCode API | Keep `Qwen4` thinking on **low/medium** for fast edits. Rotate to DeepSeek or Hy4.1 flash whenever NVIDIA throttles. |
| **Parallel / Overflow**<br>Long-Context & Terminal Tasks | `Nemotron 3.5 Super VL 120B A12B` & `Laguna XS 2.1` | NVIDIA NIM / OpenCode API | Verified working (`ok`). **Keep NVIDIA turns strictly text-only.** |
| **4:00 – 4:45**<br>Schemas, Seed JSON, Tests, README | `Nemotron 3.5 Lightning 30B A3B` | NVIDIA NIM | Clocked at `1s · 128.3 tok/s`. Use for fast boilerplate, deterministic fallback JSON, and pytest smoke tests. |
| **4:45 – 5:45**<br>Hard Bugs, CORS, Integration Fixes | **Google Antigravity** (`Gemini 4 Hydrogen`) | Google Antigravity (Free) | Weekly agent quota—save strictly for final-stretch surgical debugging. One bug per prompt. |

### Critical Watch-Outs
* **Keep NVIDIA turns text-only & secret-free:** NVIDIA NIM vision endpoints have had `503` safety-screening issues, and free-tier Nemotron traffic is logged. Send screenshots to **`DeepSeek V4.1 Flash 1214 Free`** (or **`Hy4.1 flash Free`**) on OpenCode instead. Never paste `.env` secrets into prompts.
* **No silent downgrades:** Switch models manually in the OpenCode dropdown when you hit a `429` or stall.
* **Fresh sessions (`+`):** Start a new OpenCode session every 1–2 vertical slices so context stays fast (<30k–40k tokens).

---

## 2. Repository Structure & Team Boundaries

```text
C:\sustain-tech-hackathon\
├── AGENTS.md                 # Persistent rules auto-loaded by OpenCode on every prompt
├── docs\
│   ├── API_CONTRACT.md       # Frozen JSON request/response contract shared with frontend
│   └── ARCHITECTURE.md       # Mermaid diagram for judges/pitch deck
├── backend\                  # Your territory only
│   ├── app\
│   │   ├── main.py           # FastAPI app, CORSMiddleware, router mounting, /api/health
│   │   ├── schemas.py        # Pydantic v2 models (single source of truth)
│   │   ├── config.py         # Settings from .env with safe local defaults
│   │   ├── db.py             # SQLite / in-memory store seeded from data/*.json
│   │   ├── routes\           # Thin HTTP handlers (validation + response only)
│   │   ├── services\         # Core logic, deterministic rules, optional LLM wrapper
│   │   └── data\             # Cached public datasets + deterministic mock fixtures
│   ├── tests\
│   │   └── test_api.py       # Fast TestClient smoke tests per endpoint
│   ├── .env.example          # Committed template (never commit real .env)
│   └── requirements.txt
└── frontend\                 # Teammate's territory only (never let OpenCode edit here)
```

### Starter `AGENTS.md` (Project Root)

```markdown
# Backend Agent Instructions

- Stack: Python, FastAPI, Pydantic v2, Uvicorn, SQLite, pytest.
- Scope: Only create or modify files inside `backend/` and `docs/`. Never edit `frontend/`.
- Architecture: Put request/response schemas in `backend/app/schemas.py`, HTTP handlers in `backend/app/routes/`, and business logic in `backend/app/services/`.
- Contract discipline: Match `docs/API_CONTRACT.md` exactly. Do not rename JSON keys without asking first.
- Offline & demo safety: Every external API or LLM call must live inside a service wrapper with an 8–10s timeout and a deterministic fallback response from `backend/app/data/`.
- Verification: After every endpoint or logic edit, run `pytest backend/tests -q` and report failures.
- Secrets: Never read, print, or commit `.env`. Put variable names in `backend/.env.example` only.
```

---

## 3. The 6-Hour Execution Timeline

**Golden rule:** Mock first, wire real logic second, harden third.

| Time Block | Phase | Deliverable | Gate |
| :--- | :--- | :--- | :--- |
| **0:00 – 0:25** | **Freeze Contract** | Agree with teammate on 5–8 endpoints, HTTP methods, casing, status codes, and error envelope (`{"error": "...", "detail": "..."}`). Commit `docs/API_CONTRACT.md`. | Both teammates sign off. |
| **0:25 – 0:50** | **Runnable Mock Server** | Scaffold FastAPI, `CORSMiddleware`, `/api/health`, `schemas.py`, and realistic mock JSON matching `API_CONTRACT.md`. | Teammate hits `/docs` or LAN URL with zero CORS errors. |
| **0:50 – 2:45** | **Core Data & Logic** | Replace mocks endpoint-by-endpoint (primary demo happy path first). Seed SQLite from `backend/app/data/*.json` on startup. | `pytest backend/tests -q` passes. |
| **2:45 – 3:45** | **AI / External Helper** | Add optional LLM or external feed features inside one service wrapper with strict timeout, JSON validation, and cached fallback. | Unplugging Wi-Fi still returns valid JSON (never `500`). |
| **3:45 – 4:45** | **Integration Crunch** | Connect teammate's live UI to real endpoints. Fix schema mismatches together. **Freeze features at 4:45.** | Full demo works end-to-end in browser. |
| **4:45 – 5:30** | **Hardening & Antigravity Debug** | Run `mock-hunter`, fix stubborn bugs with Google Antigravity (`Gemini 4 Hydrogen`), add `/api/reset`, and update `README.md`. | Fresh restart passes full demo twice. |
| **5:30 – 6:00** | **Freeze & Rehearse** | Stop editing code. Tag `git tag demo-ready`. Keep terminal tailing logs and verify offline fallback. | Clean Git tree. |

### Local Network Run Command (Avoids `httptools` 400 Bugs)

```cmd
cd backend
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000 --http h11
```

---

## 4. Curated 39-Skill Reference (`C:\Users\DELL'\.agents\skills`)

| Category | Exact Skill Folder Names |
| :--- | :--- |
| **Backend & Data (10)** | `python-fastapi-development`, `fastapi-templates`, `pydantic-models-py`, `async-python-patterns`, `nodejs-backend-patterns`, `api-patterns`, `frontend-data-contracts`, `database-design`, `supabase-postgres-best-practices`, `error-handling-patterns` |
| **Frontend & UI (9)** | `frontend-design`, `minimalist-ui`, `react-best-practices`, `tailwind-patterns`, `shadcn`, `frontend-api-integration-patterns`, `tanstack-query-expert`, `zustand-store-ts`, `zod-validation-expert` |
| **3D Visualization (3)** | `threejs-fundamentals`, `threejs-interaction`, `threejs-loaders` |
| **AI, Agents & RAG (6)** | `gemini-api-dev`, `llm-structured-output`, `pydantic-ai`, `langgraph`, `rag-engineer`, `hybrid-search-implementation` |
| **Testing, Security & Debug (6)** | `python-testing-patterns`, `api-security-testing`, `secrets-management`, `systematic-debugging`, `mock-hunter`, `verification-before-completion` |
| **Architecture, Data & Diagrams (5)** | `architecture-patterns`, `event-sourcing-architect`, `polars`, `networkx`, `mermaid-expert` |

---

## 5. Copy-Paste Prompts for OpenCode & Google Antigravity

Always name **2–4 exact skills** per OpenCode prompt:

### Prompt 1 — Contract & Architecture (`Plan` mode · `DeepSeek V4.1 Flash 1214 Free`)
> Use skills: `architecture-patterns`, `api-patterns`, `frontend-data-contracts`, `database-design`.
> Read `@docs/API_CONTRACT.md` (or my problem statement). Design the exact folder structure, Pydantic v2 models for `backend/app/schemas.py`, SQLite tables, and route list needed under `backend/`. Do not edit code yet. Flag any schema ambiguities.

### Prompt 2 — Scaffold Mock Server (`Build` mode · `Qwen4 35B-A3B` Low/Med)
> Use skills: `python-fastapi-development`, `fastapi-templates`, `pydantic-models-py`, `error-handling-patterns`.
> Scaffold `backend/app/main.py`, `schemas.py`, `routes/`, and `backend/app/data/seed.json` returning realistic mock JSON for every endpoint in `@docs/API_CONTRACT.md`. Add `CORSMiddleware` for local dev and `GET /api/health`. Run `pytest backend/tests -q` to verify `/api/health`.

### Prompt 3 — Replace One Mock With Real Logic (`Build` mode · `Qwen4` / `DeepSeek` / `Nemotron 3.5 Super VL`)
> Use skills: `async-python-patterns`, `pydantic-models-py`, `python-testing-patterns`.
> Replace the mock inside `POST /api/<route>` with real logic in `backend/app/services/<module>.py` and seed lookup in `db.py`. Keep the exact Pydantic response schema unchanged. Add a passing `TestClient` test covering success and invalid input, then run `pytest backend/tests -q`.

### Prompt 4 — AI / Gemini Structured Helper (`Build` mode · `DeepSeek V4.1 Flash 1214 Free`)
> Use skills: `gemini-api-dev`, `llm-structured-output`, `error-handling-patterns`, `secrets-management`.
> Implement `backend/app/services/ai_helper.py` using `GROQ_API_KEY` from `.env` with a strict 10-second timeout, Pydantic JSON validation, and deterministic cached fallback responses from `backend/app/data/fallback_ai.json`. Never raise a `500` if the API key is missing or rate-limited.

### Prompt 5 — Fast Boilerplate, Seed Data & Tests (`Build` mode · `Nemotron 3.5 Lightning 30B A3B`)
> Use skills: `python-testing-patterns`, `error-handling-patterns`.
> Generate realistic deterministic fallback fixtures in `backend/app/data/`, add `TestClient` smoke tests for all routes in `backend/tests/test_api.py`, and run `pytest backend/tests -q`.

### Prompt 6 — Google Antigravity Surgical Debug (Hour 4:45+ · `Gemini 4 Hydrogen`)
```text
Debug ONLY the issue below in C:\sustain-tech-hackathon\backend\.
Do NOT touch frontend/ or rewrite working routes.

Failing endpoint / command: <paste curl or pytest command>
Exact error / traceback: <paste traceback>
Relevant files: backend/app/<file1>.py, backend/app/<file2>.py
Contract reference: docs/API_CONTRACT.md

Find the root cause, apply the minimal fix, and verify by re-running the failing command.
Ensure deterministic fallback JSON in backend/app/data/ still returns 200 OK if external APIs fail.
```

### Prompt 7 — Pitch Deck Diagram (`Build` mode · `Nemotron 3.5 Lightning 30B A3B` or `DeepSeek`)
> Use skills: `mermaid-expert`, `architecture-patterns`.
> Generate a clean Mermaid system architecture diagram showing Frontend, FastAPI Backend, SQLite/Seed Data, and AI Service with Fallback. Save it to `docs/ARCHITECTURE.md`.