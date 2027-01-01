"""Alert evaluation engine with hysteresis, cooldown anti-spam, and INotifier."""

from __future__ import annotations

import time
from collections.abc import Sequence
from dataclasses import dataclass

from app.domain.models import (
    AlertEvent,
    AlertSeverity,
    AlertSource,
    HostSnapshot,
    OrcaFleetSnapshot,
    ServicesSnapshot,
)
from app.domain.ports import INotifier, ITelemetryRepository

RAM_TRIGGER_PCT = 90.0
RAM_RECOVER_PCT = 85.0
TEMP_TRIGGER_C = 85.0
TEMP_RECOVER_C = 80.0
DISK_TRIGGER_PCT = 85.0
DISK_RECOVER_PCT = 80.0
BATTERY_TRIGGER_PCT = 30.0
BATTERY_RECOVER_PCT = 35.0


class NoOpNotifier:
    """Default INotifier adapter: in-app PWA alerting only."""

    async def notify(self, event: AlertEvent) -> bool:
        """Perform no external delivery; always returns False."""
        return False


@dataclass
class _RuleState:
    active: bool = False
    last_fired_ts: int | None = None
    active_event: AlertEvent | None = None


class AlertEngine:
    """Evaluates host, service, and Orca snapshots with hysteresis and cooldown."""

    def __init__(
        self,
        repo: ITelemetryRepository | None = None,
        notifier: INotifier | None = None,
        cooldown_s: int = 300,
    ) -> None:
        self._repo = repo
        self._notifier: INotifier = notifier if notifier is not None else NoOpNotifier()
        self._cooldown_s = max(0, int(cooldown_s))
        self._states: dict[str, _RuleState] = {}
        self._resolved_events: list[AlertEvent] = []

    def hydrate_from_events(self, events: Sequence[AlertEvent]) -> None:
        """Restore rule cooldown and active/resolved state from persisted events."""
        ordered = sorted(events, key=lambda e: (e.ts, e.id or 0))
        for event in ordered:
            state = self._states.setdefault(event.rule_id, _RuleState())
            if state.last_fired_ts is None or event.ts > state.last_fired_ts:
                state.last_fired_ts = event.ts
            if event.resolved_at is None:
                state.active = True
                state.active_event = event
            else:
                state.active = False
                state.active_event = None

    async def hydrate(self, limit: int = 200) -> None:
        """Load recent persisted events from repository to restore anti-spam state."""
        if self._repo is None:
            return
        events = await self._repo.list_recent_events(limit=limit)
        self.hydrate_from_events(events)

    def is_rule_active(self, rule_id: str) -> bool:
        """Return True if the given rule is currently in an active (unresolved) state."""
        state = self._states.get(rule_id)
        return bool(state and state.active)

    def get_active_events(self) -> list[AlertEvent]:
        """Return currently active (unresolved) alert events."""
        return [
            state.active_event
            for state in self._states.values()
            if state.active and state.active_event is not None
        ]

    @property
    def resolved_events(self) -> list[AlertEvent]:
        """Return events resolved during this engine instance's lifetime."""
        return list(self._resolved_events)

    async def evaluate(
        self,
        *,
        host: HostSnapshot | None = None,
        services: ServicesSnapshot | None = None,
        orca: OrcaFleetSnapshot | None = None,
        now_ts: int | None = None,
    ) -> list[AlertEvent]:
        """Evaluate all rules against current snapshots and return newly fired events."""
        ts = int(time.time()) if now_ts is None else int(now_ts)
        emitted: list[AlertEvent] = []

        if host is not None:
            emitted.extend(await self._evaluate_host(host, ts))
        if services is not None:
            emitted.extend(await self._evaluate_services(services, ts))
        if orca is not None:
            emitted.extend(await self._evaluate_orca(orca, ts))

        return emitted

    async def _evaluate_host(self, host: HostSnapshot, ts: int) -> list[AlertEvent]:
        emitted: list[AlertEvent] = []

        ram_ev = await self._apply_rule(
            rule_id="ram_critical",
            triggered=host.ram_pct > RAM_TRIGGER_PCT,
            recovered=host.ram_pct <= RAM_RECOVER_PCT,
            severity="critical",
            source="host",
            message=(
                f"RAM usage critical: {host.ram_pct:.1f}% "
                f"({host.ram_used_mb}/{host.ram_total_mb} MiB)"
            ),
            now_ts=ts,
        )
        if ram_ev is not None:
            emitted.append(ram_ev)

        temp_msg = (
            f"Host temperature high: {host.temp_c:.1f}C" if host.temp_c is not None else ""
        )
        temp_ev = await self._apply_rule(
            rule_id="thermal_warning",
            triggered=host.temp_c is not None and host.temp_c > TEMP_TRIGGER_C,
            recovered=host.temp_c is None or host.temp_c <= TEMP_RECOVER_C,
            severity="warning",
            source="host",
            message=temp_msg,
            now_ts=ts,
        )
        if temp_ev is not None:
            emitted.append(temp_ev)

        disk_ev = await self._apply_rule(
            rule_id="disk_warning",
            triggered=host.disk_pct > DISK_TRIGGER_PCT,
            recovered=host.disk_pct <= DISK_RECOVER_PCT,
            severity="warning",
            source="host",
            message=f"Root disk usage high: {host.disk_pct:.1f}%",
            now_ts=ts,
        )
        if disk_ev is not None:
            emitted.append(disk_ev)

        low_battery = host.battery_pct is not None and host.battery_pct < BATTERY_TRIGGER_PCT
        power_triggered = (not host.on_ac) or low_battery
        power_recovered = host.on_ac and (
            host.battery_pct is None or host.battery_pct >= BATTERY_RECOVER_PCT
        )
        batt_label = f"{host.battery_pct:.0f}%" if host.battery_pct is not None else "unknown"
        power_ev = await self._apply_rule(
            rule_id="power_battery_warning",
            triggered=power_triggered,
            recovered=power_recovered,
            severity="warning",
            source="host",
            message=f"Host on battery or low charge (on_ac={host.on_ac}, battery={batt_label})",
            now_ts=ts,
        )
        if power_ev is not None:
            emitted.append(power_ev)

        return emitted

    async def _evaluate_services(self, services: ServicesSnapshot, ts: int) -> list[AlertEvent]:
        emitted: list[AlertEvent] = []
        for svc in services.services:
            ev = await self._apply_rule(
                rule_id=f"service_failed:{svc.name}",
                triggered=svc.status == "failed",
                recovered=svc.status == "active",
                severity="warning",
                source="service",
                message=f"Watched service '{svc.name}' failed",
                now_ts=ts,
            )
            if ev is not None:
                emitted.append(ev)
        return emitted

    async def _evaluate_orca(self, orca: OrcaFleetSnapshot, ts: int) -> list[AlertEvent]:
        emitted: list[AlertEvent] = []
        unreachable_ev = await self._apply_rule(
            rule_id="orca_unreachable",
            triggered=not orca.status.reachable,
            recovered=orca.status.reachable,
            severity="warning",
            source="orca",
            message="Orca runtime unreachable",
            now_ts=ts,
        )
        if unreachable_ev is not None:
            emitted.append(unreachable_ev)

        for auto in orca.automations:
            last_status = (auto.last_status or "").strip().lower()
            ev = await self._apply_rule(
                rule_id=f"automation_failed:{auto.id}",
                triggered=last_status == "failed",
                recovered=last_status != "failed",
                severity="warning",
                source="orca",
                message=f"Orca automation '{auto.name}' failed",
                now_ts=ts,
            )
            if ev is not None:
                emitted.append(ev)

        return emitted

    async def _apply_rule(
        self,
        *,
        rule_id: str,
        triggered: bool,
        recovered: bool,
        severity: AlertSeverity,
        source: AlertSource,
        message: str,
        now_ts: int,
    ) -> AlertEvent | None:
        state = self._states.setdefault(rule_id, _RuleState())

        if state.active:
            if recovered:
                state.active = False
                if state.active_event is not None:
                    resolved = state.active_event.model_copy(update={"resolved_at": now_ts})
                    self._resolved_events.append(resolved)
                    resolve_fn = getattr(self._repo, "resolve_event", None)
                    if callable(resolve_fn) and resolved.id is not None:
                        await resolve_fn(resolved.id, now_ts)
                    state.active_event = None
            return None

        if not triggered:
            return None

        if state.last_fired_ts is not None and (now_ts - state.last_fired_ts) < self._cooldown_s:
            return None

        event = AlertEvent(
            ts=now_ts,
            rule_id=rule_id,
            severity=severity,
            source=source,
            message=message,
        )
        if self._repo is not None:
            event = await self._repo.save_alert_event(event)

        state.active = True
        state.last_fired_ts = now_ts
        state.active_event = event

        if event.severity == "critical":
            await self._notifier.notify(event)

        return event
