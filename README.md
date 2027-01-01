# orca-remote-console

**Orca-centric Agent Platform Mission Control & Host Observability PWA for iPhone via Tailscale.**

`orca-remote-console` gives you a mobile-first iPhone dashboard to monitor your Orca agent fleet (runtime health, bots, `needs-you` items, automations, active ports, and worktrees) alongside the host laptop's headroom (CPU, RAM/Swap, Disk, CPU/NVMe temperature, optional NVIDIA GPU/VRAM, watched services, battery/AC state, and top processes) — delivered over HTTPS through `tailscale serve` with zero public port exposure.

## Tech Stack

- **Backend:** Python 3.12 (`FastAPI` + `psutil`) bound strictly to `127.0.0.1:8420`, exposing REST, WebSocket, and Prometheus `/metrics` plus on-demand log tailing and storage breakdown
- **Storage:** `SQLite` in `WAL` mode with `1m` downsampling (see [System Architecture](docs/architecture.md#4-sqlite-schema--retention) for schema and retention)
- **Alerting:** Cooldown/hysteresis `AlertEngine` with event acknowledgement and `INotifier` (`Webhook` / `orca bot post`) for `critical` alerts
- **Frontend:** Mobile-first PWA (`React` + `Vite` with `vite-plugin-pwa` + `Tailwind CSS` + `Apache ECharts`), served from FastAPI as a single-origin `dist/` bundle
- **Navigation & Sync:** 3 tabs (`Overview`, `Fleet & Workloads`, `System & Actions`) with automatic `visibilitychange` -> `GET /api/snapshot` resynchronization and `WS /ws/live` reconnect
- **Transport & Auth:** `tailscale serve` (`.ts.net` HTTPS) + Bearer token middleware on control-plane actions (`POST /api/actions/*`)

## System Overview

```mermaid
flowchart LR
    iPhone["iPhone PWA (Safari / Home Screen)"] -->|"HTTPS / WSS via Tailnet"| TS["tailscale serve (127.0.0.1:8420)"]
    TS --> API["FastAPI Backend (127.0.0.1:8420)"]
    subgraph Laptop ["Pop!_OS 24.04 Laptop"]
        API --> Coll["Background Collectors"]
        Coll -->|"psutil + /sys/class/thermal"| OS["Linux Host & Processes"]
        Coll -->|"subprocess --json"| Orca["Orca CLI / Runtime"]
        API --> DB[("SQLite (WAL mode)")]
        API -->|"Static build"| PWA["PWA Bundle (dist/)"]
    end
```

## Quick Start

> **Note:** This repository currently contains the approved architecture and operations documentation. Implementation follows the 3-phase plan in [docs/roadmap.md](docs/roadmap.md).

For host preparation (`HandleLidSwitchExternalPower=ignore`, `orca serve --supervise`), `systemd --user` service setup, `tailscale serve` HTTPS configuration, and iPhone **Add to Home Screen** instructions, see the [Operations Runbook](docs/runbook.md).

## Documentation

- [Documentation Index](docs/README.md) — Overview and role-based reading guide.
- [System Architecture](docs/architecture.md) — Goals, trust boundaries, collector pipeline, iOS PWA lifecycle, and SQLite ER schema.
- [API Contract & Orca Telemetry Mapping](docs/api-and-telemetry.md) — REST/WS endpoints, `orca ... --json` mappings, alert thresholds, action guardrails, and UI copy standards.
- [Phase 2 UI Design System & ECharts Spec](docs/ui-design.md) — Dark Telemetry OLED tokens, iPhone safe-area 3-tab ergonomics, Bottom Action Sheets, and synchronized Apache ECharts interactions.
- [Implementation Roadmap](docs/roadmap.md) — 3-phase delivery plan, hexagonal target layout, and acceptance criteria.
- [Operations Runbook](docs/runbook.md) — Pop!_OS power policy, `orca serve --supervise`, `tailscale serve`, and iPhone PWA installation.
