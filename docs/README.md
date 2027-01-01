# Documentation Index

Welcome to the `orca-remote-console` documentation. This folder contains the approved architecture, API and telemetry specifications, Phase 2 UI design system, implementation roadmap, and operations runbook for the iPhone-first Orca Mission Control & Host Observability PWA.

## Documents

| Document | Focus |
| :--- | :--- |
| [architecture.md](architecture.md) | System goals/non-goals, network & trust boundaries, collector pipeline, iOS PWA `visibilitychange` lifecycle, and SQLite `WAL` schema. |
| [api-and-telemetry.md](api-and-telemetry.md) | REST, Prometheus & WebSocket contract, `orca ... --json` CLI telemetry mappings, host/GPU/service metrics, alert thresholds, and action guardrails. |
| [ui-design.md](ui-design.md) | Phase 2 Dark Telemetry UI design system, OLED color tokens, iPhone safe-area 3-tab layout, Bottom Action Sheets, `#token=...` onboarding, and Apache ECharts interaction spec. |
| [roadmap.md](roadmap.md) | 3-phase implementation plan, hexagonal target repository layout, and acceptance criteria. |
| [runbook.md](runbook.md) | Pop!_OS lid-switch power policy, `orca serve --supervise`, `systemd --user` setup, `tailscale serve`, and iPhone Add to Home Screen. |

## Suggested Reading Order by Role

### Operator / Owner
1. [runbook.md](runbook.md) — Configure Pop!_OS (`HandleLidSwitchExternalPower=ignore`), start `orca serve --supervise`, enable `tailscale serve`, and install the PWA on iPhone.
2. [api-and-telemetry.md](api-and-telemetry.md) — Review alert thresholds and control-plane guardrails before using Quick Actions from your phone.

### Backend / Frontend Developer
1. [roadmap.md](roadmap.md) — Review the 3-phase deliverables, hexagonal directory layout, and acceptance criteria.
2. [architecture.md](architecture.md) — Understand the single-origin FastAPI + `dist/` design, async collector caching (`stale: true`), iOS `visibilitychange` resync, and SQLite schema.
3. [api-and-telemetry.md](api-and-telemetry.md) — Implement the exact REST/WS endpoints, `orca ... --json` parsers, and Bearer/UID action guards.
4. [ui-design.md](ui-design.md) — Build the OLED dark-first Tailwind UI, Bottom Action Sheets, `#token=...` onboarding, and synchronized Apache ECharts components.

### Architect / Reviewer
1. [architecture.md](architecture.md) — Audit trust boundaries, trade-offs, and data retention (`7d` / `30–90d`).
2. [api-and-telemetry.md](api-and-telemetry.md) — Verify CLI contract alignment and process-termination safety rules.
3. [ui-design.md](ui-design.md) — Review iPhone ergonomics, ECharts mobile interaction, and alignment with UX copy standards.
4. [roadmap.md](roadmap.md) — Check phase scoping and acceptance criteria.
