# Phase 2 UI Design System & ECharts Specification

This document is the canonical specification for the `orca-remote-console` mobile PWA visual design, iPhone ergonomics, and Apache ECharts interaction model.

---

## 1. Frontend Stack

- **Framework & Bundler:** `React` + `Vite` (`vite-plugin-pwa` for `manifest.webmanifest` and Service Worker lifecycle)
- **Styling:** `Tailwind CSS`
- **Charts:** Tree-shaken `Apache ECharts` (`echarts/core`) under `frontend/src/components/charts/`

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

### Token Onboarding (`#token=...`) & Settings
- Supports onboarding via QR code or Tailnet URL containing a hash fragment (`#token=<CONSOLE_TOKEN>`).
- **iOS Standalone `localStorage` Isolation:** Because iOS Safari and an installed Home Screen PWA (`display-mode: standalone`) use separate `localStorage` partitions, only call `history.replaceState` to strip `#token=` when running in `display-mode: standalone` (preserve `#token=` in Safari so it carries over on **Add to Home Screen**).
- **Token Settings (Tab 3):** Include a **Token Settings** section in Tab 3 (`System & Actions`) so the user can paste or update `CONSOLE_TOKEN` directly inside the installed PWA.

---

## 4. Apache ECharts Mobile Interaction & Streaming UX

All time-series charts (`1h`, `6h`, `24h`, `7d`, `30d`) are built with tree-shaken `echarts/core` in `frontend/src/components/charts/` and rendered together in **Tab 3 (`System & Actions`)** so synchronized charts share the same viewport:

1. **Touch-Scrubbing vs. Vertical Scroll Gesture Rule:** Normal vertical/horizontal swipes scroll the page without trapping the user on a chart. Touch-scrubbing activates via a **Scrub** toggle or press-and-hold gesture.
2. **Fixed Readout Bar:** Scrubbing across a chart updates a fixed readout bar pinned *above* the chart canvas so the user's finger never obscures the active timestamp or metric values.
3. **Synchronized Multi-Chart (`echarts.connect`):** Host metrics (`Host CPU / Temp`) and `Orca Worktree RAM` are placed together in Tab 3 with `echarts.connect` syncing crosshair and zoom state across both charts.
4. **Pause-on-Inspect ("Jump to Live"):** When the user pans or pinches to zoom into historical data, live `5s` auto-scrolling pauses automatically and displays a **"Jump to Live"** button to snap back to the streaming edge.
5. **Spike-to-Context (Alert Markers):** `alert_events` are rendered as markers directly on the timeline; tapping a marker opens the surrounding event and on-demand log context (`/api/logs`).
