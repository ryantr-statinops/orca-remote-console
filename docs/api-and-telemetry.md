# API Contract & Orca Telemetry Mapping

This document defines the HTTP/WebSocket API exposed by the FastAPI backend (`127.0.0.1:8420`), how host and Orca CLI telemetry are collected and mapped, and the guardrails enforced on control-plane actions.

---

## 1. REST & WebSocket Endpoints

| Method & Path | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /api/health` | Tailnet | Checks FastAPI liveness, SQLite `WAL` read/write status, and `orca` CLI reachability. |
| `GET /api/snapshot` | Tailnet | Returns the latest Host metrics, Orca Fleet state, and recent Events in a single round-trip (used on initial load and `visibilitychange` resume). |
| `GET /api/metrics/history?range=1h\|6h\|24h` | Tailnet | Queries `host_samples` and `orca_samples` from SQLite for the `1h`, `6h`, or `24h` history charts. |
| `WS /ws/live` | Tailnet | Pushes delta host/Orca metrics every `5s` plus real-time alert events from the Alert Engine. |
| `POST /api/actions/automations/{id}/run` | Tailnet + Bearer | Triggers an Orca automation by ID. |
| `POST /api/actions/processes/{pid}/terminate` | Tailnet + Bearer | Sends a termination signal to a hung user-owned process after safety validation. |
| `POST /api/actions/orca/restart` | Tailnet + Bearer | Restarts `orca serve` via `systemd --user` when supervised. |

### Snapshot & Staleness Semantics
- All `GET /api/snapshot` and `WS /ws/live` payloads include per-collector metadata (`collected_at`, `stale: bool`).
- If an `orca` CLI command exceeds the `5.0s` `asyncio.wait_for` timeout or returns a non-zero exit code, `OrcaCollector` preserves the last known good payload and sets `stale: true` rather than blocking the API or dropping the dashboard.

---

## 2. Orca CLI Telemetry Mapping

`OrcaCollector` executes official Orca CLI commands asynchronously using `asyncio.create_subprocess_exec` (no shell interpolation) with a `5.0s` timeout and a `15-30s` cache TTL (or on-demand refresh).

| Orca CLI Command | Poll Cadence | UI / Storage Mapping |
| :--- | :--- | :--- |
| `orca status --json` | `15s` / on-demand | **Overview & Fleet:** Orca app/runtime health, active runtime state, and graph connectivity. Feeds runtime-unreachable alerts. |
| `orca diagnostics memory --json` | `15-30s` | **Overview, Fleet & `orca_samples`:** Main Orca app memory (`app_mem_mb`) and per-worktree/session memory breakdown (`total_session_mem_mb`). |
| `orca worktree ps --limit 30 --json` | `15-30s` | **Fleet & Workloads + `orca_samples`:** Active worktree list, session activity state, and `worktree_count`. |
| `orca bot item list --json` | `15-30s` | **Overview & Fleet:** Bot items grouped by state (`needs-you`, `in-progress`, `waiting`). Highlights `needs-you` items requiring user attention. |
| `orca automations list --json` | `15-30s` | **Fleet & System Actions:** Registered automations, latest run status, and failure detection for alerts. |

---

## 3. Host Telemetry & Alert Thresholds

### Host Collector (`psutil`, `5s` interval)
`HostCollector` samples the Pop!_OS laptop every `5s` and stores rows in `host_samples`:
- **Compute & Memory:** Total CPU %, load average, RAM % / used MiB, Swap %.
- **Storage & I/O:** Root filesystem (`/`) disk %, network I/O counters.
- **Thermals & Power:** CPU/NVMe temperatures (`psutil.sensors_temperatures()` / `/sys/class/thermal`), battery percentage, and AC power state (`on_ac`).
- **Processes:** Top 10 processes sorted by RAM and CPU (not persisted per-sample; included in live snapshot/WS for the `System & Actions` tab).

### Alert & Event Engine
Evaluated on each collector cycle; matching conditions emit an event to SQLite (`events`) and broadcast immediately over `WS /ws/live`:
- **RAM Critical:** `ram_pct > 90%`
- **Thermal Warning:** `temp_c > 85°C`
- **Disk Warning:** `disk_pct > 85%`
- **Power / Battery Warning:** `on_ac == false` or `battery_pct < 30%`
- **Orca Runtime Unreachable:** `orca status --json` fails or times out
- **Automation Failure:** `orca automations list --json` reports a failed run

---

## 4. Action Guardrails & Security

Control-plane endpoints (`POST /api/actions/*`) enforce defense-in-depth beyond Tailnet membership:

1. **Loopback-Only Binding:** FastAPI binds exclusively to `127.0.0.1:8420`. Direct `0.0.0.0` exposure is forbidden.
2. **Bearer Token Authentication:** Every `POST /api/actions/*` request must include `Authorization: Bearer <CONSOLE_TOKEN>`. The token is generated randomly during setup and stored in iPhone `localStorage` on first login/link scan.
3. **Process Termination Allowlist & UID Guard (`POST /api/actions/processes/{pid}/terminate`):**
   - Verifies the target PID exists and belongs to the same UID as the `orca-remote-console` server user (e.g., `ryantran`).
   - Explicitly blocks PID `1`, kernel threads, Tailscale daemon processes, and core Desktop/display-manager processes.
   - Requires explicit user confirmation in the mobile UI before dispatching.
4. **Supervised Orca Restart (`POST /api/actions/orca/restart`):**
   - Executes only via `systemd --user` unit control when `orca serve` is supervised; never issues raw `kill -9` against the Orca supervisor.
5. **Audit Events:** Every accepted or rejected control-plane action writes an `action` record to the `events` table in SQLite.
