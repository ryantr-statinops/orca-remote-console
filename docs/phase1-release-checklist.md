# Phase 1 Release Checklist (`v0.1.0-phase1`)

Target tag: `v0.1.0-phase1`  
Scope: Phase 1 Backend Core & Collectors (`backend/`)

## Verification Summary

| Check | Command | Result |
| :--- | :--- | :--- |
| Lint (`ruff`) | `.venv/bin/ruff check backend/` | Passed (`All checks passed!`) |
| Test suite (`pytest`) | `.venv/bin/pytest -v backend/` | Passed (`30 passed` in `0.94s`) |
| Steady-state RSS (`check_rss.py`) | `.venv/bin/python backend/scripts/check_rss.py` | Passed (`max=56.92 MiB`, `avg=56.70 MiB`, `min=55.80 MiB`, `budget < 80.00 MiB`) |

## Steady-State Backend RSS Benchmark (Linux)

Measured against a live `uvicorn app.entrypoints.main:app` process bound to `127.0.0.1` over 11 samples (`10s` steady-state window after warming `/api/health`, `/api/snapshot`, `/api/metrics/history?range=1h`, and `/metrics`), reading `/proc/<pid>/status` (`VmRSS`):

- **Min RSS:** `55.80 MiB`
- **Avg RSS:** `56.70 MiB`
- **Max RSS:** `56.92 MiB`
- **Final RSS:** `56.92 MiB`
- **Budget:** `< 80.00 MiB` (headroom: `23.08 MiB`)

## Phase 1 Acceptance Checklist

- [x] Hexagonal layout (`domain/`, `application/`, `adapters/`, `entrypoints/`) with zero framework imports in `backend/app/domain/`.
- [x] SQLite `WAL` mode (`data/telemetry.db`) with raw `5s` `host_samples`, `1m` `host_samples_1m` rollups, `orca_samples`, `events`, and retention pruning.
- [x] `HostCollector` (`psutil` + optional `nvidia-smi` + `systemctl is-active` watched services), `OrcaCliClient` (`5.0s` timeout + `stale: true` fallback), and `AlertEngine` (hysteresis, cooldown, ack, `INotifier` / `NoOpNotifier`).
- [x] Read/stream/export endpoints: `GET /api/health`, `GET /api/snapshot`, `GET /api/metrics/history`, `GET /metrics`, `GET /api/logs` (allowlisted), `GET /api/storage/breakdown` (10m cache), and `WS /ws/live`.
- [x] Control-plane guardrails: loopback-only bind (`127.0.0.1` / `::1` / `localhost`), Bearer auth on `POST /api/actions/*` and `POST /api/events/{id}/ack`, PID/UID protection, and SQLite audit logging.
- [x] End-to-end lifespan + collectors + SQLite WAL + `WS /ws/live` integration tests (`backend/tests/test_integration_e2e.py`).
- [x] Steady-state Python backend RSS `< 80 MB` verified on Linux (`backend/scripts/check_rss.py`).
- [ ] Tag `v0.1.0-phase1` pushed after PR merge to trigger `.github/workflows/release.yml`.
