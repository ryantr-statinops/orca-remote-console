"""Hexagonal port interfaces (Protocols) for the backend domain.

Zero framework imports: no fastapi, sqlite3, or psutil.
"""

from collections.abc import Sequence
from typing import Protocol, runtime_checkable

from app.domain.models import (
    ActionResult,
    AlertEvent,
    HistoryRange,
    HostSample,
    HostSnapshot,
    LogsResponse,
    MetricsHistoryResponse,
    OrcaFleetSnapshot,
    OrcaSample,
    ServicesSnapshot,
    StorageBreakdownResponse,
)


@runtime_checkable
class IHostMetricsReader(Protocol):
    """Port for reading host telemetry and watched systemd services."""

    async def read_host_metrics(self) -> HostSnapshot:
        """Sample CPU, RAM, disk, thermals, power, optional GPU, and top processes."""
        ...

    async def read_watched_services(self, services: Sequence[str]) -> ServicesSnapshot:
        """Check status of configured watched services."""
        ...


@runtime_checkable
class IOrcaClient(Protocol):
    """Port for querying Orca CLI telemetry."""

    async def fetch_fleet_snapshot(self) -> OrcaFleetSnapshot:
        """Collect Orca status, memory, worktrees, bots/items, automations, and ports."""
        ...

    async def is_reachable(self) -> bool:
        """Check whether the Orca runtime is currently reachable."""
        ...


@runtime_checkable
class ITelemetryRepository(Protocol):
    """Port for persisting and querying telemetry samples and alert events."""

    async def check_health(self) -> tuple[bool, bool]:
        """Return `(db_ok, wal_mode_enabled)`."""
        ...

    async def save_host_sample(self, sample: HostSample) -> None:
        """Persist a raw 5-second host sample."""
        ...

    async def save_orca_sample(self, sample: OrcaSample) -> None:
        """Persist an Orca memory/worktree sample."""
        ...

    async def get_history(self, range_key: HistoryRange) -> MetricsHistoryResponse:
        """Query host and Orca metrics history for the requested range."""
        ...

    async def save_alert_event(self, event: AlertEvent) -> AlertEvent:
        """Persist a new alert or audit action event and return it with assigned ID."""
        ...

    async def list_recent_events(self, limit: int = 50) -> list[AlertEvent]:
        """List recent alert and action events ordered newest-first."""
        ...

    async def ack_event(self, event_id: int, acked_at: int) -> AlertEvent | None:
        """Mark an alert event as acknowledged and return the updated event."""
        ...

    async def prune_and_rollup(self, now_ts: int) -> None:
        """Downsample 1-minute rollups and enforce retention policies."""
        ...


@runtime_checkable
class IActionExecutor(Protocol):
    """Port for guarded control-plane actions and on-demand inspection."""

    async def run_automation(self, automation_id: str) -> ActionResult:
        """Trigger an Orca automation by UUID."""
        ...

    async def terminate_process(self, pid: int) -> ActionResult:
        """Safely terminate an allowlisted, same-UID user process."""
        ...

    async def restart_orca(self) -> ActionResult:
        """Restart supervised `orca-serve.service` via `systemd --user`."""
        ...

    async def read_logs(self, source: str, lines: int = 150) -> LogsResponse:
        """Tail allowlisted logs on demand."""
        ...

    async def get_storage_breakdown(self) -> StorageBreakdownResponse:
        """Compute or return cached storage usage breakdown."""
        ...


@runtime_checkable
class INotifier(Protocol):
    """Port for proactive delivery of critical alerts (e.g., NoOp, Webhook, orca bot)."""

    async def notify(self, event: AlertEvent) -> bool:
        """Dispatch an alert notification; return True if delivered."""
        ...
