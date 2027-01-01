# orca-remote-console

**Orca-centric Agent Platform Mission Control & Host Observability PWA for iPhone via Tailscale.**

`orca-remote-console` gives you a mobile-first iPhone dashboard to monitor your Orca agent fleet (runtime health, bots, `needs-you` items, automations, and active worktrees) alongside the host laptop's headroom (CPU, RAM/Swap, Disk, CPU/NVMe temperature, battery/AC state, and top processes) — delivered over HTTPS through `tailscale serve` with zero public port exposure.

## Tech Stack

- **Backend:** Python 3.12 (`FastAPI` + `psutil`) bound strictly to `127.0.0.1:8420`
- **Storage:** `SQLite` in `WAL` mode (7-day retention for host/Orca samples, 30-day retention for events)
- **Frontend:** Mobile-first PWA (`React` + `Vite` + `Tailwind`), served from FastAPI as a single-origin `dist/` bundle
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

Once `backend/` and `frontend/` are built:

1. **Start Orca runtime with supervision:**
   ```sh
   orca serve --supervise
   ```
2. **Start the backend (loopback only, serving API + `frontend/dist`):**
   ```sh
   systemctl --user enable --now orca-remote-console.service
   ```
3. **Expose over Tailnet HTTPS:**
   ```sh
   tailscale serve --bg http://127.0.0.1:8420
   ```
4. **Install on iPhone:**
   Open `https://<laptop>.<tailnet>.ts.net` in Safari (with Tailscale connected), enter your `CONSOLE_TOKEN`, and tap **Share -> Add to Home Screen**.

See [docs/runbook.md](docs/runbook.md) for full Pop!_OS lid-switch configuration, `systemd --user` setup, and verification steps.

## Documentation

- [System Architecture](docs/architecture.md) — Goals, trust boundaries, collector pipeline, iOS PWA lifecycle, and SQLite ER schema.
- [API Contract & Orca Telemetry Mapping](docs/api-and-telemetry.md) — REST/WS endpoints, `orca ... --json` mappings, alert thresholds, and action guardrails.
- [Implementation Roadmap](docs/roadmap.md) — 3-phase delivery plan, target directory layout, and acceptance criteria.
- [Operations Runbook](docs/runbook.md) — Pop!_OS power policy, `orca serve --supervise`, `tailscale serve`, and iPhone PWA installation.
