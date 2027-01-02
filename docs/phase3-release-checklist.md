# Phase 3 Release Checklist (`v0.3.0-phase3`)

Target tag: `v0.3.0-phase3`  
Scope: Phase 3 Deployment, Tailscale HTTPS, PWA & End-to-End Verification (`backend/`, `frontend/`, `deploy/`)

## Automated Verification Summary

| Check | Command | Result |
| :--- | :--- | :--- |
| Backend Lint (`ruff`) | `ruff check backend/` | Passed (`All checks passed!`) |
| Backend Tests (`pytest`) | `pytest -v backend/` | Passed (`32 passed` in `1.24s`) |
| Frontend Install | `cd frontend && npm ci` | Passed (`added 551 packages`) |
| Frontend Lint (`eslint`) | `cd frontend && npm run lint` | Passed (`eslint .`) |
| Frontend Typecheck (`tsc`) | `cd frontend && npx tsc --noEmit` | Passed |
| Frontend Tests (`vitest`) | `cd frontend && npm test` | Passed (`3` files, `10` tests in `967ms`) |
| Frontend Build (`vite` + PWA) | `cd frontend && npm run build` | Passed (`dist/` built, `PWA v1.3.0`, `precache 7 entries (838.43 KiB)`) |
| Deploy Script Syntax | `bash -n deploy/setup.sh deploy/update.sh` | Passed (exit `0`) |
| Systemd Unit Verification | `systemd-analyze --user verify deploy/orca-serve.service deploy/orca-remote-console.service` | Passed (exit `0`) |
| Steady-State RSS (`check_rss.py`) | `python3 backend/scripts/check_rss.py` | Passed (`min=53.95 MiB`, `avg=55.30 MiB`, `max=55.46 MiB`, `final=55.46 MiB`, `budget < 80.00 MiB`) |

## Steady-State Backend RSS Benchmark (Linux)

Measured against a live `uvicorn app.entrypoints.main:app` process bound to `127.0.0.1` over 11 samples (`10s` steady-state window after warming `/api/health`, `/api/snapshot`, `/api/metrics/history?range=1h`, and `/metrics`), reading `/proc/<pid>/status` (`VmRSS`):

- **Min RSS:** `53.95 MiB`
- **Avg RSS:** `55.30 MiB`
- **Max RSS:** `55.46 MiB`
- **Final RSS:** `55.46 MiB`
- **Budget:** `< 80.00 MiB` (headroom: `24.54 MiB`)

## Pending Owner Sign-Off

The following live-host and physical-device checks require owner execution on the target laptop and iPhone:

### 1. Live Host Setup (`deploy/setup.sh`)
- [ ] Run `./deploy/setup.sh` on the target host (and run `sudo tailscale set --operator=$USER` if Tailscale operator permissions are not yet configured).
- [ ] Confirm `CONSOLE_TOKEN` is stored in `~/.config/orca-remote-console/env` with `chmod 600` and QR onboarding URL renders cleanly.

### 2. Live Service RSS & Tailscale Serve Status
- [ ] Check live `systemd --user` status and steady-state memory for `orca-remote-console.service` (`systemctl --user status orca-remote-console.service` and RSS `< 80 MB`, within `MemoryHigh=90M`, `MemoryMax=256M`).
- [ ] Verify loopback-only bind via `ss -tlnp | grep 8420` (`127.0.0.1:8420`, never `0.0.0.0:8420`).
- [ ] Verify `tailscale serve status` shows HTTPS proxy to `http://127.0.0.1:8420`.

### 3. iPhone Safari -> Add to Home Screen QA Checklist
- [ ] **Install & Safe Area:** Opens full-screen from Home Screen with bottom 3-tab bar (`Overview`, `Fleet`, `System`) clear of the Home Indicator.
- [ ] **Live Telemetry & Charts:** Displays CPU, RAM, Temp, Battery/AC, Orca Runtime, Worktrees, and synchronized ECharts history (`1h / 6h / 24h / 7d / 30d`).
- [ ] **Lock/Unlock Resync:** Lock the iPhone screen for 5 minutes, unlock, and reopen the PWA—`visibilitychange` triggers `GET /api/snapshot` and resynchronizes state from the `In-Memory Snapshot Cache` in `< 1s`.
- [ ] **Protected Controls & Token:** Control-plane actions (`End process`, `Restart Orca`, `Run automation`) prompt with Bottom Action Sheets, return clear status/error messages (e.g., when Orca is running via Desktop vs `systemd --user`), and `CONSOLE_TOKEN` persists inside the Home Screen PWA.

### 4. Release Tagging
- [ ] Tag `v0.3.0-phase3` on `main` after PR merge and owner sign-off.
