# System Architecture

`orca-remote-console` is an Orca-centric Agent Platform Mission Control and Host Observability Progressive Web App (PWA) designed for iPhone access over Tailscale.

## Design Goals & Non-Goals

### Goals
- **Agent Fleet Visibility:** Monitor Orca runtime status, bots, items (`needs-you`, `in-progress`, `waiting`), automations, active ports, and active worktrees/terminals.
- **Host Headroom Observability:** Track CPU, RAM/Swap, Disk, CPU/NVMe temperature, GPU/VRAM (when NVIDIA is present), watched services, battery/AC power state, and top processes tied to agent workloads.
- **Safe Quick Actions:** Trigger or cancel automations, end hung user-owned processes (allowlisted/confirmed), acknowledge alerts, inspect on-demand logs/storage, and restart `orca serve` (when managed by `systemd --user`).
- **Mobile-First iOS PWA:** Single-origin HTTPS delivery via `tailscale serve` with instant state resynchronization when iOS wakes the app from background, plus proactive `critical` alert notifications via `INotifier`.

### Non-Goals
- Rebuilding Orca's chat or vibecode UI (handled by Orca Mobile).
- Deploying separate Prometheus, Grafana, or Loki stacks (avoids RAM overhead and desktop-centric UI complexity on a portrait phone screen; Prometheus scraping is supported via a lightweight `/metrics` endpoint).
- Exposing unauthenticated ports on `0.0.0.0` or the public Internet.

---

## 1. Network & Trust Boundary

The backend binds strictly to `127.0.0.1:8420` and serves both the compiled React PWA (`dist/`) and the API/WebSocket endpoints from a single origin. `tailscale serve` terminates TLS with a valid `.ts.net` certificate and restricts access to devices on the same Tailnet. Mutating endpoints (`POST /api/actions/*`, `POST /api/events/{id}/ack`) require an additional `Authorization: Bearer <CONSOLE_TOKEN>` header.

```mermaid
flowchart LR
    iPhone["iPhone PWA (Safari / Home Screen)"] -->|"HTTPS / WSS via Tailnet"| TS["tailscale serve (TLS -> 127.0.0.1:8420)"]
    Public["Public Internet / 0.0.0.0"] -.->|"Blocked (loopback bind only)"| API
    subgraph Host ["Pop!_OS 24.04 Laptop (Single-Origin Host)"]
        TS --> API["FastAPI Backend (127.0.0.1:8420)"]
        API -->|"Static files"| PWA["PWA Bundle (dist/)"]
        API -->|"Read / Prometheus endpoints"| Telemetry["Telemetry, Logs, Storage & /metrics"]
        API -->|"Bearer Token Middleware"| Actions["Control Plane & Alert Ack (POST)"]
    end
```

---

## 2. Backend & Collector Pipeline

Background collectors decouple slow or blocking host/CLI calls from HTTP and WebSocket handlers. `HostCollector` samples system metrics every `5s` via `psutil` (and `nvidia-smi` when an NVIDIA GPU is present), while `ServiceCollector` checks `WATCHED_SERVICES` every `30s`. `OrcaCollector` runs `orca ... --json` subprocesses (including `orca ports --json`) asynchronously with a `5s` timeout (`asyncio.wait_for`) and a `15-30s` polling interval (or on-demand). If `orca` times out under load, the collector serves the last cached payload marked with `stale: true`.

`AlertEngine` evaluates collector samples against the canonical thresholds defined in [API Contract & Orca Telemetry Mapping](api-and-telemetry.md#3-host-telemetry-watched-services--alert-engine), applying hysteresis and a 5–10 minute cooldown to prevent alert spam, recording `alert_events` (with `POST /api/events/{id}/ack` support), and dispatching `critical` alerts through the `INotifier` port (Webhook or `orca bot post`).

```mermaid
flowchart TB
    subgraph Sources ["Host, GPU, Services & Orca Sources"]
        OS["Linux Host (/proc, /sys/class/thermal, nvidia-smi)"]
        Services["Watched Services (WATCHED_SERVICES via systemctl)"]
        OrcaCLI["Orca CLI (status, diagnostics, worktree, bot, automations, ports)"]
    end

    subgraph Collectors ["Async Background Collectors"]
        HostColl["HostCollector (psutil 5s + nvidia-smi 30s)"]
        SvcColl["ServiceCollector (WATCHED_SERVICES, 30s interval)"]
        OrcaColl["OrcaCollector (subprocess --json, 5s timeout, 15-30s TTL)"]
    end

    subgraph Core ["State, Anti-Spam Alerts & Persistence"]
        Cache["In-Memory Snapshot Cache (with stale flag)"]
        Alerts["AlertEngine (Cooldown, Hysteresis & Ack)"]
        Notifier["INotifier Port (Webhook / orca bot post)"]
        DB[("SQLite WAL (data/telemetry.db + 1m Rollup)")]
    end

    subgraph Delivery ["FastAPI Endpoints"]
        REST["REST API (/api/health, /snapshot, /history, /logs, /storage/breakdown)"]
        Prom["Prometheus (/metrics from Cache)"]
        WS["WebSocket (/ws/live, 5s delta + alerts)"]
        Control["Control Plane (/api/actions/* & /api/events/{id}/ack)"]
    end

    OS --> HostColl
    Services --> SvcColl
    OrcaCLI -->|"asyncio.create_subprocess_exec"| OrcaColl
    HostColl --> Cache
    SvcColl --> Cache
    OrcaColl --> Cache
    HostColl --> Alerts
    SvcColl --> Alerts
    OrcaColl --> Alerts
    Alerts -->|"Critical alerts"| Notifier
    HostColl -->|"5s samples + 1m downsampling"| DB
    OrcaColl -->|"15-30s samples"| DB
    Alerts -->|"alert_events"| DB
    Cache --> REST
    Cache --> Prom
    DB --> REST
    Cache --> WS
    Alerts --> WS
    Control -->|"Ack event"| DB
    Control -->|"Safe subprocess / signal"| OrcaCLI
    Control -->|"UID-checked SIGTERM"| OS
```

---

## 3. iOS PWA Lifecycle, Service Worker & Reconnect

iOS Safari suspends WebSocket connections when the iPhone screen locks or the PWA moves to the background. To prevent stale dashboards on resume, the frontend listens to `visibilitychange` (`hidden` -> `visible`), immediately fetches `GET /api/snapshot` for a single-round-trip full state sync (`< 1s`), and reconnects `WS /ws/live` with exponential backoff.

To ensure iOS Safari never serves stale cached telemetry or blocks WebSocket/SSE upgrades, `vite-plugin-pwa` configures `NetworkOnly` runtime caching and `navigateFallbackDenylist` for `/api/*`, `/ws/*`, and `/metrics`.

```mermaid
sequenceDiagram
    participant iOS as iOS Safari / PWA Runtime
    participant App as React PWA Client
    participant TS as tailscale serve
    participant API as FastAPI Backend

    iOS->>App: User opens Home Screen PWA
    App->>TS: GET / (static dist/ bundle)
    TS->>API: Forward request
    API-->>App: 200 OK (HTML/JS/CSS)
    App->>TS: GET /api/snapshot
    TS->>API: Forward request
    API-->>App: 200 OK (Host + Orca Fleet + Recent Events)
    App->>TS: WSS /ws/live
    TS->>API: Upgrade WebSocket
    API-->>App: Delta metrics every 5s + alert events

    Note over iOS,App: iPhone locks screen (PWA backgrounded)
    iOS--xAPI: Suspends WebSocket connection

    Note over iOS,App: User unlocks iPhone (5 minutes later)
    iOS->>App: visibilitychange (hidden -> visible)
    App->>TS: GET /api/snapshot
    TS->>API: Forward request
    API-->>App: 200 OK (Fresh full state in < 1s)
    App->>TS: WSS /ws/live (exponential backoff reconnect)
    TS->>API: Upgrade WebSocket
    API-->>App: Resume 5s delta stream
```

---

## 4. SQLite Schema & Retention

Telemetry is stored in `data/telemetry.db` using SQLite `WAL` mode so concurrent reads from FastAPI never block collector writes. An hourly pruning and rollup job enforces retention:
- **7 days** for raw `5s` `host_samples` (~120k rows/week, `< 15 MB`) and `orca_samples`.
- **30–90 days** for 1-minute downsampled `host_samples_1m` (avg/max rollups per minute).
- **30 days** for `alert_events` (including `rule_id`, `acked`, `acked_at`, and `resolved_at` so alert anti-spam state survives backend restarts).

```mermaid
erDiagram
    host_samples {
        integer ts PK "Unix timestamp (seconds)"
        real cpu_pct "Total CPU utilization %"
        real ram_pct "RAM utilization %"
        integer ram_used_mb "Used RAM in MiB"
        real swap_pct "Swap utilization %"
        real temp_c "CPU/NVMe temperature in Celsius"
        real disk_pct "Root filesystem utilization %"
        real battery_pct "Battery charge % (nullable)"
        integer on_ac "1 if on AC power, 0 if on battery"
        real gpu_pct "NVIDIA GPU % (nullable)"
        integer vram_used_mb "NVIDIA VRAM used MiB (nullable)"
        real gpu_temp_c "NVIDIA GPU temp Celsius (nullable)"
    }

    host_samples_1m {
        integer ts_min PK "Minute-aligned Unix timestamp (30-90d retention)"
        real cpu_avg "1-minute average CPU %"
        real cpu_max "1-minute peak CPU %"
        real ram_avg "1-minute average RAM %"
        real ram_max "1-minute peak RAM %"
        real temp_max "1-minute peak temperature Celsius"
        real gpu_max "1-minute peak GPU % (nullable)"
    }

    orca_samples {
        integer ts PK "Unix timestamp (seconds)"
        integer app_mem_mb "Orca main app memory in MiB"
        integer worktree_count "Active worktree count"
        integer total_session_mem_mb "Combined session/worktree memory in MiB"
    }

    alert_events {
        integer id PK "Auto-increment event ID"
        integer ts "Unix timestamp (seconds)"
        text rule_id "Alert rule identifier for cooldown persistence"
        text severity "info | warning | critical"
        text source "host | service | orca | action"
        text message "Human-readable alert or action summary"
        integer acked "0 if unacknowledged, 1 if acked"
        integer acked_at "Unix timestamp when acknowledged (nullable)"
        integer resolved_at "Unix timestamp when condition cleared (nullable)"
    }
```

---

## Architectural Trade-offs

| Decision | Choice | Rationale & Trade-off |
| :--- | :--- | :--- |
| **Backend** | Python 3.12 (`FastAPI` + `psutil`) | Uses ~45-65 MB RAM (slightly higher than Go, well under the 80 MB budget) with fast iteration and reliable Linux `/proc` + sensor support via `psutil`. |
| **Storage** | SQLite (`WAL` mode + `1m` rollup) | Zero external database daemons; raw `5s` (7d) + `1m` downsampling (30–90d) covers both live troubleshooting and multi-month trends. |
| **Orca Integration** | `orca ... --json` subprocesses | Tracks Orca's official CLI contract instead of unstable internal IPC sockets; ~100-200 ms poll latency is hidden by background caching. |
| **Networking** | `tailscale serve` | Provides valid `.ts.net` HTTPS certificates required for iOS Home Screen PWAs without managing domains or reverse proxies. |
