# Implementation Roadmap

`orca-remote-console` is scoped as a lean, three-phase build (~2.5 to 4.5 days total) to keep backend memory under `80 MB` and deliver a responsive iPhone PWA without unnecessary infrastructure.

## 3-Phase Delivery Plan

```mermaid
flowchart LR
    P1["Phase 1: Backend Core & Collectors (~1-2 days)"] --> P2["Phase 2: Mobile PWA MVP (~1-2 days)"]
    P2 --> P3["Phase 3: Hardening & Service (~0.5 days)"]

    subgraph P1_Detail ["Phase 1 Deliverables"]
        P1A["FastAPI + SQLite WAL + 1m Rollup"]
        P1B["Host/GPU, Services & Orca Collectors"]
        P1C["AlertEngine (Cooldown/Ack/INotifier), /metrics, /logs, /storage"]
    end

    subgraph P2_Detail ["Phase 2 Deliverables"]
        P2A["React + Vite (vite-plugin-pwa) + Tailwind + ECharts"]
        P2B["3 Tabs (Overview, Fleet, System) + Bottom Action Sheets"]
        P2C["visibilitychange + /api/snapshot Sync"]
    end

    subgraph P3_Detail ["Phase 3 Deliverables"]
        P3A["deploy/orca-serve & console systemd units"]
        P3B["deploy/setup.sh + tailscale serve + QR"]
        P3C["iPhone Add to Home Screen QA"]
    end
```

---

## Phase Breakdown

### Phase 1 — Backend Core & Collectors (~1–2 days)
- Initialize `backend/` (Python 3.12, `FastAPI`, `psutil`, `uvicorn`) using a Hexagonal (Ports & Adapters) layout, including `INotifier` in `domain/ports.py`.
- Set up `SQLite` in `WAL` mode (`data/telemetry.db`) with raw `5s` `host_samples` + `1m` downsampled `host_samples_1m` rollups and hourly retention pruning per [System Architecture](architecture.md#4-sqlite-schema--retention).
- Implement `HostCollector` (`psutil` `5s` + optional `nvidia-smi` GPU/VRAM/Temp `30s`), `ServiceCollector` (`WATCHED_SERVICES`, `30s`), and `OrcaCollector` (`status`, `diagnostics memory`, `worktree ps`, `bot list` -> `bot item list --bot <name>`, `automations list`, `ports --all` with `5.0s` timeout and `stale: true` fallback).
- Implement `AlertEngine` with hysteresis, 5–10 min cooldown, `POST /api/events/{id}/ack`, and `INotifier` port (defaulting to `NoOpNotifier` for in-app PWA alerting, extensible to Webhook / `orca bot post`).
- Implement `GET /api/health`, `GET /api/snapshot`, `GET /api/metrics/history`, `GET /metrics` (Prometheus text exposition from cache), `GET /api/logs` (allowlisted tailing, 0 MB background RAM), `GET /api/storage/breakdown` (on-demand + 10-min cache), `WS /ws/live`, and Bearer-protected `POST /api/actions/*`.
- Write unit and integration tests for CLI JSON parsers, SQLite retention/1m rollups, alert cooldown/hysteresis/ack, `INotifier`, and Bearer/UID/log-allowlist guardrails.

### Phase 2 — Mobile PWA MVP (~1–2 days)
- Initialize `frontend/` (`React`, `Vite` with `vite-plugin-pwa`, `Tailwind CSS`, `Apache ECharts`), `manifest.webmanifest`, app icons (`192x192`, `512x512`), and Service Worker, following [Phase 2 UI Design System & ECharts Specification](ui-design.md).
- Build the 3 mobile-first tabs with iOS-style bottom navigation (`Overview`, `Fleet`, `System`), Bottom Action Sheet confirmations, and `#token=...` URL hash onboarding:
  1. **Overview:** Headroom gauges (CPU, RAM, Temp, Battery, auto-hidden GPU/VRAM when absent), watched services, Orca Runtime status, active worktree/item counts, and ackable alert banners.
  2. **Fleet & Workloads:** Worktree/Agent list with per-session RAM, active ports, Bots & Items (`needs-you` highlighted), and recent Automations.
  3. **System & Actions:** Synchronized `Apache ECharts` history charts (`1h` / `6h` / `24h` / `7d` / `30d` with touch-scrubbing readout bar, Pause-on-Inspect, and Spike-to-Context alert markers), Top Processes with safe **End process** action, on-demand Logs & Storage Breakdown views, Quick Actions, and Event Timeline.
- Implement `visibilitychange` (`hidden` -> `visible`) handler calling `GET /api/snapshot` + WebSocket exponential-backoff reconnect.
- Serve compiled `dist/` directly from FastAPI on `127.0.0.1:8420`.

### Phase 3 — Hardening & Service-ification (~0.5 days)
- Add `deploy/orca-serve.service` (auto-start `orca serve --supervise` with `loginctl enable-linger "$USER"`) and `deploy/orca-remote-console.service` (`Restart=always`, `RestartSec=3`, `MemoryHigh=90M`, `MemoryMax=256M` so child `orca` CLI processes are not OOM-killed while keeping Python RSS `< 80 MB`).
- Add `deploy/setup.sh` one-command setup (build/install, generate `CONSOLE_TOKEN` with `chmod 600`, enable systemd user services, configure `tailscale serve`, and print terminal QR `#token=`), and complete iPhone QA following [Operations Runbook](runbook.md).

---

## Target Repository Layout

```text
orca-remote-console/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                 # PR & main CI (backend-ci, frontend-ci, ci-gate)
│   │   └── release.yml            # Tag-driven GitHub Release workflow (v*)
│   └── PULL_REQUEST_TEMPLATE.md   # Standard PR summary, tests, and review checklist
├── backend/
│   ├── app/
│   │   ├── domain/
│   │   │   ├── models.py          # Telemetry, fleet, GPU, service, and alert entities
│   │   │   └── ports.py           # Collector, repository, action, and INotifier protocols
│   │   ├── application/           # Use-cases (snapshot, AlertEngine, 1m rollup/retention, actions)
│   │   ├── adapters/              # psutil/nvidia-smi, systemd services, orca CLI, SQLite WAL, INotifier, log/storage
│   │   └── entrypoints/
│   │       ├── main.py            # FastAPI entry, static PWA serve, lifespan
│   │       └── routers/           # telemetry.py, metrics.py, logs.py, storage.py, ack.py, actions.py
│   ├── tests/
│   │   ├── unit/
│   │   └── integration/
│   └── pyproject.toml
├── frontend/
│   ├── public/                    # manifest.webmanifest, icons (192/512)
│   ├── src/
│   │   ├── types/
│   │   ├── services/
│   │   ├── hooks/
│   │   ├── components/
│   │   │   └── charts/            # Apache ECharts components (sync, scrub readout, markers)
│   │   └── pages/
│   └── package.json
├── deploy/
│   ├── orca-remote-console.service  # systemd --user unit (Restart=always, MemoryMax=256M)
│   ├── orca-serve.service           # systemd --user unit (orca serve --supervise)
│   ├── setup.sh                     # one-command build, env, systemd, tailscale & QR
│   └── update.sh                    # release/tag update, rebuild, and service restart
├── docs/
└── README.md
```

---

## CI/CD & Release Workflow

- **PR Gating (`ci-gate`)**: Every pull request and push to `main` runs `.github/workflows/ci.yml` (`backend-ci` for Python 3.12 / `ruff` + `pytest` and `frontend-ci` for Node 24 / `lint` + `tsc --noEmit` + `npm run build`, gracefully skipping uninitialized directories during bootstrap). Both feed into the single `ci-gate` status check.
- **Branch Protection**: `main` requires pull requests with `ci-gate` passing before merge.
- **Tag-Driven Releases & Local Updates**: Pushing a version tag (`v*`, e.g. `v0.1.0-phase1`) triggers `.github/workflows/release.yml` to publish a GitHub Release with auto-generated notes and the QA checklist. On the host, Phase 3 adds `deploy/update.sh` to pull the release/tag, rebuild, and restart the systemd user service.

---

## Acceptance Criteria

- [ ] Accessible at `https://<laptop>.<tailnet>.ts.net` on iPhone, installable via **Add to Home Screen**, and persists `CONSOLE_TOKEN` inside the standalone Home Screen PWA (`display-mode: standalone` + Tab 3 Token Settings).
- [ ] Displays real-time CPU, RAM, Temperature, Battery/AC, optional NVIDIA GPU/VRAM, watched services, Top Processes, and `1h` / `6h` / `24h` / `7d` / `30d` historical charts (backed by `host_samples` + `host_samples_1m`).
- [ ] Accurately displays Orca Runtime status, Worktrees with per-session RAM, active ports, open Items (`needs-you`, `in-progress`, `waiting`), and Automations.
- [ ] Supports alert cooldown/hysteresis, `POST /api/events/{id}/ack`, `NoOpNotifier` default with unit tests for the `INotifier` port, `GET /metrics` Prometheus export, on-demand `GET /api/logs`, and cached `GET /api/storage/breakdown`.
- [ ] Reopening the PWA after locking the iPhone screen for 5 minutes automatically resynchronizes state from the `In-Memory Snapshot Cache` in `< 1s`.
- [ ] Steady-state background RSS of the Python backend remains `< 80 MB` (with `MemoryMax=256M` headroom for child `orca` CLI invocations).
