# Phase 4 iPhone Real-Device QA Checklist

Scope: Phase 4 Mobile UX Overhaul (`[P4-1]` through `[P4-5]`) — Safari & Home Screen PWA verification on physical iPhone.

## Automated Verification Summary

| Check | Command | Result |
| :--- | :--- | :--- |
| Backend Lint (`ruff`) | `ruff check backend/` | Passed (`All checks passed!`) |
| Backend Tests (`pytest`) | `pytest -v backend/` | Passed (`32 passed`) |
| Frontend Lint (`eslint`) | `cd frontend && npm run lint` | Passed (`eslint .`) |
| Frontend Typecheck (`tsc`) | `cd frontend && npx tsc --noEmit` | Passed |
| Frontend Tests (`vitest`) | `cd frontend && npm test` | Passed (`6` files, `31` tests) |
| Frontend Build (`vite` + PWA) | `cd frontend && npm run build` | Passed (`PWA v1.3.0`, `precache 7 entries (862.72 KiB)`) |
| PWA Manifest Output | `ls -la frontend/dist/manifest.webmanifest` | Present (`395` bytes) |
| Manifest Link Tag | `grep -n 'rel="manifest"' frontend/dist/index.html` | Present (`<link rel="manifest" href="/manifest.webmanifest">`) |

## Manual Real-Device QA (iPhone Safari & Home Screen PWA)

Verify each item on physical iPhone (both mobile Safari and standalone Add-to-Home-Screen PWA):

### 1. Header Legibility & Top Fade Elimination
- [ ] Scroll rapidly down and rubber-band overscroll at the top on **Overview**, **Fleet & Workloads**, and **System & Actions**: header stays solid opaque (`bg-canvas`) with zero blur, color bleed-through, or dimmed/faded `<h1>` title text.
- [ ] Verify safe-area top inset keeps header title, connection pill (`Live`), and Settings gear clear of the Dynamic Island / notch.
- [ ] Trigger a toast (e.g., save token or acknowledge an alert) and confirm it renders clearly above the bottom 3-tab navigation bar.

### 2. Scroll Depth & Long Listings
- [ ] **Overview:** Confirm `Orca Runtime` sits above Host KPIs, `Watched Services` starts collapsed (`X/Y active`), and `AlertBanner` caps active alerts at 2 with `"View all N alerts"`. Total page scroll height stays compact (`<= 1.5x` viewport).
- [ ] **Overview KPI Deep-Links:** Tap `Needs You`, `In Progress`, `Waiting`, and `Worktrees` tiles on Overview and verify each jumps directly to the matching `Fleet` sub-tab and status filter.
- [ ] **Fleet & System Sub-Tabs:** Switch between `Items` / `Worktrees & Ports` / `Automations` on **Fleet** and `Charts` / `Processes` / `Events & Logs` on **System**; confirm long lists cap at Top 5 with `"Show all (N)"` / `"Show less"`, and switching bottom tabs (`Overview` <-> `Fleet` <-> `System`) preserves your selected sub-tab and filters.

### 3. Touch, Gesture & Form Input Checks
- [ ] **Chart Vertical Scroll:** Swipe vertically directly over the Host CPU/Temp and Orca Worktree RAM ECharts canvases—normal page scrolling moves smoothly with zero scroll-lock or accidental scrub hijack.
- [ ] **Chart Scrubbing:** Move the `Timeline Scrub` slider and toggle the explicit `Scrub` button (`Scrub` -> `Scrubbing`); confirm the fixed readout bar updates timestamps/metrics cleanly and `Live` / `Jump to Live` returns to live mode.
- [ ] **BottomActionSheet Scroll Lock:** Open the header Settings gear sheet (`Token Settings`), `End process`, or `Restart Orca` sheet and drag on the dimmed backdrop—confirm background page content stays locked while long sheet content scrolls inside the sheet.
- [ ] **Token Input Anti-Zoom:** Tap the `Console token` input inside Settings (gear icon in header) and confirm iOS Safari does **not** auto-zoom the viewport (`16px` / `text-base` font size), and saving/clearing updates the header Settings badge immediately.
- [ ] **Event Ack & Logs Wrap:** On **System -> Events & Logs**, toggle `"Unacked only"`, tap `Acknowledge` (observe `"Acking..."` loading state), open `Logs`, and toggle `Wrap` to switch between wrapped and horizontal-scroll preformatted lines.
