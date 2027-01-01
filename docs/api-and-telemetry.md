# API Contract & Orca Telemetry Mapping

This document defines the HTTP/WebSocket API exposed by the FastAPI backend (`127.0.0.1:8420`), how host and Orca CLI telemetry are collected and mapped, and the guardrails and UI copy standards enforced on control-plane actions.

---

## 1. REST, Prometheus & WebSocket Endpoints

| Method & Path | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /api/health` | Tailnet | Checks FastAPI liveness, SQLite `WAL` read/write status, and `orca` CLI reachability. |
| `GET /api/snapshot` | Tailnet | Returns the latest Host metrics, GPU/services (when present), Orca Fleet state, and recent Events in a single round-trip (used on initial load and `visibilitychange` resume). |
| `GET /api/metrics/history?range=1h\|6h\|24h\|7d\|30d` | Tailnet | Queries `host_samples` (raw `5s`, 7-day retention), `host_samples_1m` (`1m` avg/max downsampled, 30–90 day retention), and `orca_samples` from SQLite. Applies server-side bucketing (~120–180 points) for `24h`, `7d`, and `30d`; `disk_pct` and `battery_pct` return `null` on `7d`/`30d` ranges (only `cpu`/`ram`/`temp`/`gpu` rollups exist). |
| `GET /metrics` | Tailnet | Exports current telemetry from the In-Memory Snapshot Cache in standard Prometheus text exposition format. |
| `GET /api/logs` | Tailnet | On-demand log tailing: reads the latest 100–200 lines from an allowlist (`journalctl --user` / Orca logs) with 0 MB background RAM overhead. |
| `GET /api/storage/breakdown` | Tailnet | On-demand (10-min cache) disk usage breakdown of worktrees, `~/Projects`, and Docker when Disk usage is high. |
| `WS /ws/live` | Tailnet | Pushes delta host/Orca metrics every `5s` plus real-time alert events from the Alert Engine. |
| `POST /api/events/{id}/ack` | Tailnet + Bearer | Acknowledges an alert event, recording `acked = 1` and `acked_at` in SQLite. |
| `POST /api/actions/automations/{id}/run` | Tailnet + Bearer | Triggers an Orca automation by ID via `orca automations run <id> --json`. |
| `POST /api/actions/processes/{pid}/terminate` | Tailnet + Bearer | Sends a termination signal to a hung user-owned process after safety validation. |
| `POST /api/actions/orca/restart` | Tailnet + Bearer | Restarts `orca serve` via `systemd --user` when supervised. |

### Snapshot, Schemas & Staleness Semantics
- Prioritize defining Pydantic response schemas early in Phase 1 so `/api/snapshot`, `/api/metrics/history`, `/api/logs`, and `/api/storage/breakdown` contracts stay aligned with frontend TypeScript types.
- All `GET /api/snapshot` and `WS /ws/live` payloads include per-collector metadata (`collected_at`, `stale: bool`).
- If an `orca` CLI command exceeds the `5.0s` `asyncio.wait_for` timeout or returns a non-zero exit code, `OrcaCollector` preserves the last known good payload and sets `stale: true` rather than blocking the API or dropping the dashboard.

---

## 2. Orca CLI Telemetry Mapping

`OrcaCollector` executes official Orca CLI commands asynchronously using `asyncio.create_subprocess_exec` (no shell interpolation) with a `5.0s` timeout and a `15-30s` cache TTL (or on-demand refresh).

| Orca CLI Command | Poll Cadence | Exact JSON Paths & Mapping |
| :--- | :--- | :--- |
| `orca status --json` | `15s` / on-demand | **Overview & Fleet:** `result.app.{running,pid}`, `result.runtime.{state,reachable,connectionState,appVersion}`, and `result.graph.state`. Feeds runtime-unreachable alerts. |
| `orca diagnostics memory --json` | `15-30s` | **Overview, Fleet & `orca_samples`:** `result.app.memory` (`main`, `renderer`, `other`, `cpu`) and `result.worktrees[]` (`worktreeId`, `worktreeName`, `repoName`, `cpu`, `memory`, `sessions[]`). Memory values are reported **in bytes**; compute `app_mem_mb` from `result.app.memory` (`bytes // (1024 * 1024)`) and `total_session_mem_mb` from the sum of `result.worktrees[].memory` (`bytes // (1024 * 1024)`). |
| `orca worktree ps --limit 30 --json` | `15-30s` | **Fleet & Workloads + `orca_samples`:** `result.worktrees[]` (`worktreeId`, `repo`, `branch`, `displayName`, `workspaceStatus`, `lastActivityAt`, `isArchived`). `worktree_count` counts only active git worktrees (filter out `workspaceKind == "folder-workspace"` and `isArchived == true`). |
| `orca bot list --json` -> `orca bot item list --bot <name> --json` | `15-30s` | **Overview & Fleet:** Calling `orca bot item list --json` alone returns only the caller bot's items (`result: { botId, botName, items: [], counts: {...} }`). `OrcaCollector` must first call `orca bot list --json` (or use configured target bots) and poll `orca bot item list --bot <name> --json` per bot, using `.get(..., 0)` when `counts` is empty (`{}`), to aggregate fleet-wide `needs-you`, `in-progress`, and `waiting` items. |
| `orca automations list --json` | `15-30s` | **Fleet & System Actions:** Returns `result: { automations: [], items: [], orphanCount: 0 }`. `POST /api/actions/automations/{id}/run` requires the full automation UUID and invokes `orca automations run <id> --json`; run history is fetched on demand via `orca automations runs --id <id> --limit <n> --json`. |
| `orca ports --all --json` | `15-30s` | **Fleet & System:** Active listening ports associated with Orca worktrees and services (`--all` is required when running from `systemd --user` outside a git worktree). |

---

## 3. Host Telemetry, Watched Services & Alert Engine

### Host Collector (`psutil` `5s`, `nvidia-smi` `30s`)
`HostCollector` samples the Pop!_OS laptop every `5s` and stores rows in `host_samples` (plus 1-minute avg/max rollups in `host_samples_1m`):
- **Compute & Memory:** Total CPU %, load average, RAM % / used MiB, Swap %.
- **Storage & I/O:** Root filesystem (`/`) disk %, network I/O counters.
- **Thermals & Power:** CPU/NVMe temperatures (`psutil.sensors_temperatures()` / `/sys/class/thermal`), battery percentage, and AC power state (`on_ac`).
- **GPU / VRAM (`nvidia-smi`, `30s` interval):** `% GPU` (`gpu_pct`), `VRAM` (`vram_used_mb` / `vram_total_mb`), and `GPU Temp` (`gpu_temp_c`). Polled every `30s` (or skipped when hybrid dGPU is suspended) and auto-hidden in the payload and UI if no NVIDIA GPU is present.
- **Processes:** Top 10 processes sorted by RAM and CPU (not persisted per-sample; included in live snapshot/WS for the `System & Actions` tab).

### Watched Services (`30s` interval)
- Configured via `WATCHED_SERVICES` (e.g., `tailscaled,docker,postgresql`).
- Checked every `30s` via `systemctl is-active` for `active` / `failed` status and surfaced on `Overview` and `System & Actions`.

### Alert & Event Engine (Anti-Spam & `INotifier`)
Evaluated on each collector cycle; matching conditions emit an event to SQLite (`alert_events`) and broadcast immediately over `WS /ws/live`:
- **RAM Critical:** `ram_pct > 90%`
- **Thermal Warning:** `temp_c > 85°C`
- **Disk Warning:** `disk_pct > 85%`
- **Power / Battery Warning:** `on_ac == false` or `battery_pct < 30%`
- **Orca Runtime Unreachable:** `orca status --json` fails, times out, or reports `result.runtime.reachable == false`
- **Automation / Watched Service Failure:** `orca automations list --json` / `orca automations runs` reports a failed run, or a `WATCHED_SERVICES` unit transitions to `failed`
- **Anti-Spam (Cooldown & Hysteresis):** `AlertEngine` applies hysteresis (recovery margin below the trigger threshold) and a **5–10 minute cooldown** per alert rule to prevent repeated alert spam.
- **Proactive Notification (`INotifier`):** Disabled by default (`NoOpNotifier` adapter — in-app PWA alerting only). Keeps the `INotifier` port extensible for future **Webhook** or `orca bot post` delivery of `critical` alerts when the iPhone screen is locked.

---

## 4. Action Guardrails & Security

Control-plane endpoints (`POST /api/actions/*` and `POST /api/events/{id}/ack`) enforce defense-in-depth beyond Tailnet membership:

1. **Loopback-Only Binding:** FastAPI binds exclusively to `127.0.0.1:8420`. Direct `0.0.0.0` exposure is forbidden.
2. **Bearer Token Authentication:** Every `POST` action/ack request must include `Authorization: Bearer <CONSOLE_TOKEN>`. The token is generated randomly during setup and stored in iPhone `localStorage` on first login/link scan.
3. **Process Safety & UID Guard (`POST /api/actions/processes/{pid}/terminate`):**
   - Verifies the target PID exists and belongs to the same UID as the `orca-remote-console` server user (e.g., `ryantran`).
   - Explicitly blocks PID `1`, kernel threads, Tailscale daemon processes, and core Desktop/display-manager processes.
   - Requires explicit user confirmation in the mobile UI before dispatching.
4. **Log Tailing Allowlist (`GET /api/logs`):**
   - Restricts log reads strictly to allowlisted `journalctl --user` units and Orca log files; arbitrary filesystem paths are rejected.
5. **Supervised Orca Restart (`POST /api/actions/orca/restart`):**
   - Detects whether Orca is running via Orca Desktop or `systemd --user` (`orca-serve.service`), executes only via `systemd --user` unit control when supervised, and returns a clear status/error message if running under Orca Desktop instead of issuing raw `kill -9`.
6. **Audit Events:** Every accepted or rejected control-plane action writes an `action` record to the `alert_events` table in SQLite.

---

## 5. UI Copy, Empty States & Confirmation Modals

All mobile UI text follows concise, action-oriented copy rules: use **"End process"** (never "Kill" or "Terminate"), use **"tap"** (never "click"), and omit "successfully" from confirmation toasts (`"Process ended"`, `"Orca restarted"`, `"Automation started"`, `"Alert acknowledged"`).

### Navigation Labels vs. Page Headers
- **Bottom Navigation:** `Overview`, `Fleet`, `System`
- **Full Page Headers:** `Overview`, `Fleet & Workloads`, `System & Actions`

### Empty States
- **Overview (0 alerts):** `"All systems nominal — no active alerts."`
- **Fleet (0 worktrees):** `"No active worktrees. Start a worktree in Orca to monitor its session and memory here."`
- **Fleet (0 items):** `"No open bot items."`
- **Fleet (0 filtered results):** `"No items match this filter. Clear filters to view all workloads."`
- **System (0 events):** `"No recent events recorded."`
- **Logs (`/api/logs`):**
  - Loading: `"Loading logs..."`
  - Empty: `"No log lines available for this source."`
  - Error: `"Unable to read logs. Verify the unit or log source is available."`
- **Storage Breakdown (`/api/storage/breakdown`):**
  - Loading: `"Scanning disk usage..."`
  - Empty: `"No storage breakdown data available."`
  - Error: `"Unable to scan storage usage. Try again in a moment."`

### Error & Stale-Data Banners
- **Stale Collector Data (`stale: true`):** `"Showing cached Orca data — latest refresh timed out."`
- **Resume Sync (`visibilitychange` > 500 ms):** `"Syncing..."`
- **Connection Lost (WS disconnected):** `"Connection lost — reconnecting to host..."`
- **Auth Required (`401`):** `"Console token required. Enter your token in Settings to run actions."`
- **Orca Unreachable:** `"Orca runtime unreachable. Check that orca serve is running on the host."`

### Confirmation Modals & Disabled States
- **Action-Specific Modals:** State the verb, target object, and exact consequence; never ask `"Are you sure?"` or use `Yes` / `No` buttons:
  - **End process:** Title `"End <process_name> (PID <pid>)?"`, body `"This sends SIGTERM to the process. Unsaved work in this process may be lost."`, primary button `"End process"`, secondary `"Cancel"`.
  - **Restart Orca:** Title `"Restart Orca runtime?"`, body `"Active Orca agent sessions will briefly disconnect while the supervised service restarts."`, primary button `"Restart Orca"`, secondary `"Cancel"`.
  - **Run automation:** Title `"Run <automation_name>?"`, body `"This starts a new automation run on the host."`, primary button `"Run automation"`, secondary `"Cancel"`.
- **Disabled / Protected Controls:**
  - Disable or hide `"End process"` on protected processes with the label `"Protected system process"`.
  - Disable `"Restart Orca"` when `orca serve` is not managed by `systemd --user`.
