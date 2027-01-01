"""Domain models and Pydantic API response contracts.

Zero framework imports: no fastapi, sqlite3, or psutil.
"""

from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field

AlertSeverity = Literal["info", "warning", "critical"]
AlertSource = Literal["host", "service", "orca", "action"]
HistoryRange = Literal["1h", "6h", "24h", "7d", "30d"]
ServiceState = Literal["active", "failed", "inactive", "unknown"]


def utc_now() -> datetime:
    """Return current UTC timestamp."""
    return datetime.now(UTC)


class CollectorMeta(BaseModel):
    """Per-collector freshness metadata attached to snapshots and WS frames."""

    collected_at: datetime = Field(default_factory=utc_now)
    stale: bool = False
    error: str | None = None


class GpuMetrics(BaseModel):
    """Optional NVIDIA GPU metrics; omitted when no NVIDIA GPU is present."""

    gpu_pct: float = Field(ge=0.0, le=100.0)
    vram_used_mb: int = Field(ge=0)
    vram_total_mb: int = Field(ge=0)
    gpu_temp_c: float | None = None


class ProcessInfo(BaseModel):
    """Top process entry surfaced on System & Actions."""

    pid: int = Field(ge=1)
    name: str
    username: str | None = None
    cpu_pct: float = Field(ge=0.0)
    ram_mb: float = Field(ge=0.0)
    protected: bool = False


class HostSnapshot(BaseModel):
    """Current host compute, memory, thermal, power, GPU, and top processes."""

    cpu_pct: float = Field(ge=0.0, le=100.0)
    load_avg: tuple[float, float, float] = (0.0, 0.0, 0.0)
    ram_pct: float = Field(ge=0.0, le=100.0)
    ram_used_mb: int = Field(ge=0)
    ram_total_mb: int = Field(ge=0)
    swap_pct: float = Field(ge=0.0, le=100.0)
    disk_pct: float = Field(ge=0.0, le=100.0)
    net_rx_bytes: int = Field(default=0, ge=0)
    net_tx_bytes: int = Field(default=0, ge=0)
    temp_c: float | None = None
    battery_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    on_ac: bool = True
    gpu: GpuMetrics | None = None
    top_processes: list[ProcessInfo] = Field(default_factory=list)
    meta: CollectorMeta = Field(default_factory=CollectorMeta)


class ServiceStatus(BaseModel):
    """Status of a systemd unit in WATCHED_SERVICES."""

    name: str
    status: ServiceState = "unknown"
    active: bool = False


class ServicesSnapshot(BaseModel):
    """Watched services collection with freshness metadata."""

    services: list[ServiceStatus] = Field(default_factory=list)
    meta: CollectorMeta = Field(default_factory=CollectorMeta)


class OrcaRuntimeStatus(BaseModel):
    """Mapped from `orca status --json`."""

    app_running: bool = False
    app_pid: int | None = None
    runtime_state: str = "unknown"
    reachable: bool = False
    connection_state: str | None = None
    app_version: str | None = None
    graph_state: str | None = None


class OrcaMemorySummary(BaseModel):
    """Mapped from `orca diagnostics memory --json` (values in MiB)."""

    app_mem_mb: int = Field(default=0, ge=0)
    total_session_mem_mb: int = Field(default=0, ge=0)
    worktree_count: int = Field(default=0, ge=0)


class OrcaWorktree(BaseModel):
    """Active Orca git worktree and associated session resource usage."""

    worktree_id: str
    repo: str = ""
    branch: str | None = None
    display_name: str
    workspace_status: str | None = None
    last_activity_at: datetime | None = None
    is_archived: bool = False
    cpu_pct: float = Field(default=0.0, ge=0.0)
    memory_mb: int = Field(default=0, ge=0)
    session_count: int = Field(default=0, ge=0)


class OrcaBotSummary(BaseModel):
    """Orca bot summary and item counts."""

    bot_id: str
    bot_name: str
    counts: dict[str, int] = Field(default_factory=dict)


class OrcaBotItem(BaseModel):
    """Open bot item aggregated across configured/discovered bots."""

    id: str
    bot_name: str
    title: str
    status: str
    created_at: datetime | None = None


class OrcaAutomation(BaseModel):
    """Orca automation entry from `orca automations list --json`."""

    id: str
    name: str
    enabled: bool = True
    schedule: str | None = None
    last_status: str | None = None
    last_run_at: datetime | None = None


class OrcaPort(BaseModel):
    """Active listening port from `orca ports --all --json`."""

    port: int = Field(ge=1, le=65535)
    protocol: str = "tcp"
    process: str | None = None
    worktree_id: str | None = None
    pid: int | None = None


class OrcaFleetSnapshot(BaseModel):
    """Aggregated Orca fleet state with staleness metadata."""

    status: OrcaRuntimeStatus = Field(default_factory=OrcaRuntimeStatus)
    memory: OrcaMemorySummary = Field(default_factory=OrcaMemorySummary)
    worktrees: list[OrcaWorktree] = Field(default_factory=list)
    bots: list[OrcaBotSummary] = Field(default_factory=list)
    items: list[OrcaBotItem] = Field(default_factory=list)
    item_counts: dict[str, int] = Field(default_factory=dict)
    automations: list[OrcaAutomation] = Field(default_factory=list)
    ports: list[OrcaPort] = Field(default_factory=list)
    meta: CollectorMeta = Field(default_factory=CollectorMeta)


class AlertEvent(BaseModel):
    """Persisted alert or audit action event (`alert_events` table)."""

    id: int | None = None
    ts: int
    rule_id: str
    severity: AlertSeverity
    source: AlertSource
    message: str
    acked: bool = False
    acked_at: int | None = None
    resolved_at: int | None = None


class HostSample(BaseModel):
    """Raw 5-second host telemetry row (`host_samples` table)."""

    ts: int
    cpu_pct: float
    ram_pct: float
    ram_used_mb: int
    swap_pct: float
    temp_c: float | None = None
    disk_pct: float
    battery_pct: float | None = None
    on_ac: bool = True
    gpu_pct: float | None = None
    vram_used_mb: int | None = None
    gpu_temp_c: float | None = None


class HostSample1m(BaseModel):
    """1-minute downsampled host rollup (`host_samples_1m` table)."""

    ts_min: int
    cpu_avg: float
    cpu_max: float
    ram_avg: float
    ram_max: float
    temp_max: float | None = None
    gpu_max: float | None = None


class OrcaSample(BaseModel):
    """Orca memory & worktree count sample (`orca_samples` table)."""

    ts: int
    app_mem_mb: int
    worktree_count: int
    total_session_mem_mb: int


class HealthResponse(BaseModel):
    """Response contract for `GET /api/health`."""

    status: Literal["ok", "degraded"]
    db_ok: bool
    db_wal: bool
    orca_reachable: bool
    uptime_s: float = Field(ge=0.0)
    collected_at: datetime = Field(default_factory=utc_now)


class SnapshotResponse(BaseModel):
    """Response contract for `GET /api/snapshot`."""

    host: HostSnapshot
    services: ServicesSnapshot
    orca: OrcaFleetSnapshot
    events: list[AlertEvent] = Field(default_factory=list)
    generated_at: datetime = Field(default_factory=utc_now)


class HostHistoryPoint(BaseModel):
    """Single time-series point for host metrics history."""

    ts: int
    cpu_pct: float
    cpu_max: float | None = None
    ram_pct: float
    ram_max: float | None = None
    temp_c: float | None = None
    disk_pct: float | None = None
    battery_pct: float | None = None
    gpu_pct: float | None = None


class OrcaHistoryPoint(BaseModel):
    """Single time-series point for Orca metrics history."""

    ts: int
    app_mem_mb: int
    worktree_count: int
    total_session_mem_mb: int


class MetricsHistoryResponse(BaseModel):
    """Response contract for `GET /api/metrics/history`."""

    range: HistoryRange
    resolution_s: int = Field(ge=1)
    host: list[HostHistoryPoint] = Field(default_factory=list)
    orca: list[OrcaHistoryPoint] = Field(default_factory=list)


class LogsResponse(BaseModel):
    """Response contract for `GET /api/logs`."""

    source: str
    unit: str | None = None
    lines: list[str] = Field(default_factory=list)
    line_count: int = Field(ge=0)
    truncated: bool = False
    collected_at: datetime = Field(default_factory=utc_now)


class StorageEntry(BaseModel):
    """Disk usage entry for a worktree, project directory, or Docker."""

    label: str
    path: str
    size_bytes: int = Field(ge=0)
    size_mb: float = Field(ge=0.0)


class StorageBreakdownResponse(BaseModel):
    """Response contract for `GET /api/storage/breakdown`."""

    entries: list[StorageEntry] = Field(default_factory=list)
    total_bytes: int = Field(ge=0)
    cached: bool = False
    collected_at: datetime = Field(default_factory=utc_now)


class ActionResult(BaseModel):
    """Outcome of a control-plane action."""

    ok: bool
    message: str
    detail: dict[str, str | int | bool | None] = Field(default_factory=dict)


class WsDeltaFrame(BaseModel):
    """WebSocket `delta` frame pushed every 5s on `WS /ws/live`."""

    type: Literal["delta"] = "delta"
    ts: datetime = Field(default_factory=utc_now)
    host: HostSnapshot
    services: ServicesSnapshot | None = None
    orca: OrcaFleetSnapshot | None = None


class WsAlertFrame(BaseModel):
    """WebSocket `alert` frame pushed immediately when AlertEngine fires."""

    type: Literal["alert"] = "alert"
    event: AlertEvent


class WsHeartbeatFrame(BaseModel):
    """WebSocket `heartbeat` frame."""

    type: Literal["heartbeat"] = "heartbeat"
    ts: datetime = Field(default_factory=utc_now)


WsLiveFrame = Annotated[
    WsDeltaFrame | WsAlertFrame | WsHeartbeatFrame,
    Field(discriminator="type"),
]
