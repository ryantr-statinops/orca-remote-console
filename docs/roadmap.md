# Implementation Roadmap

`orca-remote-console` is scoped as a lean, three-phase build (~2.5 to 4.5 days total) to keep backend memory under `80 MB` and deliver a responsive iPhone PWA without unnecessary infrastructure.

## 3-Phase Delivery Plan

```mermaid
flowchart LR
    P1["Phase 1: Backend Core & Collectors (~1-2 days)"] --> P2["Phase 2: Mobile PWA MVP (~1-2 days)"]
    P2 --> P3["Phase 3: Hardening & Service (~0.5 days)"]

    subgraph P1_Detail ["Phase 1 Deliverables"]
        P1A["FastAPI + SQLite WAL + Retention"]
        P1B["HostCollector (psutil) & OrcaCollector"]
        P1C["Unit Tests (Parser, DB, Auth)"]
    end

    subgraph P2_Detail ["Phase 2 Deliverables"]
        P2A["React + Vite + Tailwind + Manifest/SW"]
        P2B["3 Tabs (Overview, Fleet, System)"]
        P2C["visibilitychange + /api/snapshot Sync"]
    end

    subgraph P3_Detail ["Phase 3 Deliverables"]
        P3A["systemd --user Unit"]
        P3B["tailscale serve HTTPS"]
        P3C["iPhone Add to Home Screen QA"]
    end
```

---

## Phase Breakdown

### Phase 1 — Backend Core & Collectors (~1–2 days)
- Initialize `backend/` (Python 3.12, `FastAPI`, `psutil`, `uvicorn`).
- Set up `SQLite` in `WAL` mode (`data/telemetry.db`) with hourly retention pruning (7 days for `host_samples` and `orca_samples`, 30 days for `events`).
- Implement `HostCollector` (`5s` interval) and `OrcaCollector` (`status`, `diagnostics memory`, `worktree ps`, `bot item list`, `automations list` with `5.0s` timeout and `stale: true` fallback).
- Implement Alert Engine, `GET /api/health`, `GET /api/snapshot`, `GET /api/metrics/history`, `WS /ws/live`, and Bearer-protected `POST /api/actions/*`.
- Write unit tests for CLI JSON parsers, SQLite retention pruning, and Bearer/UID auth guardrails.

### Phase 2 — Mobile PWA MVP (~1–2 days)
- Initialize `frontend/` (`React`, `Vite`, `Tailwind`), `manifest.webmanifest`, app icons (`192x192`, `512x512`), and Service Worker.
- Build the 3 mobile-first tabs with iOS-style bottom navigation:
  1. **Overview (Mission Control):** Headroom gauges (CPU, RAM, Temp, Battery), Orca Runtime status, active worktree/item counts, and alert banners.
  2. **Fleet & Workloads:** Worktree/Agent list with per-session RAM, Bots & Items (`needs-you` highlighted), and recent Automations.
  3. **System & Actions:** `1h` / `6h` / `24h` history charts, Top Processes with safe Kill action, Quick Actions, and Event Timeline.
- Implement `visibilitychange` (`hidden` -> `visible`) handler calling `GET /api/snapshot` + WebSocket exponential-backoff reconnect.
- Serve compiled `dist/` directly from FastAPI on `127.0.0.1:8420`.

### Phase 3 — Hardening & Service-ification (~0.5 days)
- Install `deploy/orca-remote-console.service` as a `systemd --user` unit.
- Configure `tailscale serve --bg http://127.0.0.1:8420` for `.ts.net` HTTPS termination.
- Verify real-device iPhone workflow (Safari -> Add to Home Screen, 5-minute lock/unlock resync, and safe quick actions).

---

## Target Repository Layout

```text
orca-remote-console/
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI entry, static PWA serve, lifespan
│   │   ├── config.py        # Settings (env, token, intervals)
│   │   ├── db.py            # SQLite WAL setup & retention prune
│   │   ├── collectors/
│   │   │   ├── host.py      # psutil host & process metrics
│   │   │   └── orca.py      # async orca CLI --json collectors
│   │   ├── services/
│   │   │   └── alerts.py    # threshold rules & event emitter
│   │   └── routers/
│   │       ├── telemetry.py # snapshot, history, ws/live
│   │       └── actions.py   # safe control actions
│   ├── tests/
│   └── pyproject.toml
├── frontend/
│   ├── public/              # manifest.webmanifest, icons (192/512)
│   ├── src/
│   └── package.json
├── deploy/
│   └── orca-remote-console.service  # systemd --user unit
├── docs/
└── README.md
```

---

## Acceptance Criteria

- [ ] Accessible at `https://<laptop>.<tailnet>.ts.net` on iPhone and installable as a PWA via **Add to Home Screen**.
- [ ] Displays real-time CPU, RAM, Temperature, Battery/AC, Top Processes, and `1h` / `6h` / `24h` historical charts.
- [ ] Accurately displays Orca Runtime status, Worktrees with per-session RAM, open Items (`needs-you`, `in-progress`, `waiting`), and Automations.
- [ ] Reopening the PWA after locking the iPhone screen for 5 minutes automatically resynchronizes state in `< 1s`.
- [ ] Steady-state background RAM usage of the Python backend remains `< 80 MB`.
