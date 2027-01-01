# Phase 2 UI Design System & ECharts Specification

This document is the canonical specification for the `orca-remote-console` mobile PWA visual design, iPhone ergonomics, and Apache ECharts interaction model.

---

## 1. Frontend Stack

- **Framework & Bundler:** `React` + `Vite` (`vite-plugin-pwa` for `manifest.webmanifest` and Service Worker lifecycle)
- **Styling:** `Tailwind CSS`
- **Charts:** `Apache ECharts` under `frontend/src/components/charts/`

---

## 2. Visual Language: "Dark Telemetry / Tactical Ops"

### Color Tokens (OLED Dark-First)
| Role | Token / Value | Usage |
| :--- | :--- | :--- |
| **Background** | `#090D16` | App canvas and primary viewport |
| **Surface** | `#111827` | Metric cards, bottom nav, bottom action sheets |
| **Hairline Border** | `rgba(255,255,255,0.08)` | Card, row, and tab dividers |
| **Healthy** | `#10B981` | Nominal headroom, active services, reachable runtime |
| **Warning / Stale / Battery** | `#F59E0B` | Warning thresholds, `stale: true` banner, off-AC battery state |
| **Critical / OOM** | `#F43F5E` | Critical alerts, OOM/thermal spikes, failed services |
| **Orca Accent** | `#38BDF8` | Active Orca worktrees, `needs-you` highlights, interactive focus |

### Typography
- **Labels & Headings:** System sans-serif (`-apple-system`, `SF Pro Text`, `Inter`, sans-serif).
- **Live Telemetry & Logs:** Monospace with `font-variant-numeric: tabular-nums` for all `5s` live-updating metrics, PIDs, ports, and log lines so numbers never jitter on update.

---

## 3. iPhone Ergonomics & 3-Tab Layout

### Safe-Area Navigation
- **Bottom 3-Tab Bar:** `Overview`, `Fleet`, `System` with `padding-bottom: env(safe-area-inset-bottom)` for iPhone Home Indicator clearance.
- **Full Page Headers:** `Overview`, `Fleet & Workloads`, `System & Actions`.

### Bottom Action Sheets & UX Copy
- Destructive and supervised actions (**End process**, **Restart Orca**, **Run automation**) open a thumb-reachable **Bottom Action Sheet** for confirmation rather than a centered desktop dialog.
- All modal copy, empty states, error/stale banners, and toast messages follow the canonical definitions in [API Contract & Orca Telemetry Mapping](api-and-telemetry.md#5-ui-copy-empty-states--confirmation-modals).

### Token Onboarding (`#token=...`)
- Supports onboarding via QR code or Tailnet URL containing a hash fragment (`#token=<CONSOLE_TOKEN>`).
- On load, the client reads `#token=...`, stores `CONSOLE_TOKEN` in `localStorage`, and immediately strips the hash fragment from `window.location` (`history.replaceState`) so the token is not retained in browser history.

---

## 4. Apache ECharts Mobile Interaction & Streaming UX

All time-series charts (`1h`, `6h`, `24h`, `7d`, `30d`) are built with `Apache ECharts` in `frontend/src/components/charts/` and optimized for one-handed touch interaction:

1. **Touch-Scrubbing + Fixed Readout Bar:** Scrubbing across a chart updates a fixed readout bar pinned *above* the chart canvas so the user's finger never obscures the active timestamp or metric values.
2. **Synchronized Multi-Chart (`echarts.connect`):** Crosshair and zoom state are synchronized across Host metrics (CPU / Temperature) and Orca Worktree RAM charts so spikes can be correlated at a glance.
3. **Pause-on-Inspect ("Jump to Live"):** When the user pans or pinches to zoom into historical data, live `5s` auto-scrolling pauses automatically and displays a **"Jump to Live"** button to snap back to the streaming edge.
4. **Spike-to-Context (Alert Markers):** `alert_events` are rendered as markers directly on the timeline; tapping a marker opens the surrounding event and on-demand log context (`/api/logs`).
