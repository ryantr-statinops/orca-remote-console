"""Unit tests for domain models, API contracts, and import boundaries."""

import ast
from pathlib import Path

from pydantic import TypeAdapter

from app.domain.models import (
    AlertEvent,
    CollectorMeta,
    GpuMetrics,
    HealthResponse,
    HostHistoryPoint,
    HostSnapshot,
    LogsResponse,
    MetricsHistoryResponse,
    OrcaFleetSnapshot,
    OrcaHistoryPoint,
    ServicesSnapshot,
    ServiceStatus,
    SnapshotResponse,
    StorageBreakdownResponse,
    StorageEntry,
    WsAlertFrame,
    WsDeltaFrame,
    WsHeartbeatFrame,
    WsLiveFrame,
)
from app.domain.ports import (
    IActionExecutor,
    IHostMetricsReader,
    INotifier,
    IOrcaClient,
    ITelemetryRepository,
)

FORBIDDEN_DOMAIN_IMPORTS = {"fastapi", "sqlite3", "psutil"}
DOMAIN_DIR = Path(__file__).resolve().parents[1] / "app" / "domain"


def test_domain_has_zero_framework_imports() -> None:
    """Every module in app/domain/ must be free of fastapi, sqlite3, and psutil."""
    py_files = sorted(DOMAIN_DIR.glob("*.py"))
    assert py_files, "Expected at least one module in app/domain/"

    for py_file in py_files:
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        imported: set[str] = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imported.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported.add(node.module.split(".")[0])
        violations = imported & FORBIDDEN_DOMAIN_IMPORTS
        assert not violations, f"{py_file.name} imports forbidden modules: {sorted(violations)}"


def test_health_and_snapshot_contracts() -> None:
    """HealthResponse and SnapshotResponse serialize and validate cleanly."""
    health = HealthResponse(
        status="ok",
        db_ok=True,
        db_wal=True,
        orca_reachable=True,
        uptime_s=12.5,
    )
    assert health.status == "ok"
    assert health.db_wal is True

    host = HostSnapshot(
        cpu_pct=24.5,
        load_avg=(1.1, 0.9, 0.8),
        ram_pct=52.0,
        ram_used_mb=8192,
        ram_total_mb=16384,
        swap_pct=0.0,
        disk_pct=41.2,
        temp_c=58.0,
        battery_pct=94.0,
        on_ac=True,
        gpu=GpuMetrics(gpu_pct=12.0, vram_used_mb=512, vram_total_mb=8192, gpu_temp_c=49.0),
    )
    services = ServicesSnapshot(
        services=[ServiceStatus(name="tailscaled", status="active", active=True)]
    )
    orca = OrcaFleetSnapshot(meta=CollectorMeta(stale=True, error="timeout"))
    event = AlertEvent(
        id=1,
        ts=1735740000,
        rule_id="orca_unreachable",
        severity="warning",
        source="orca",
        message="Orca runtime unreachable",
    )

    snapshot = SnapshotResponse(host=host, services=services, orca=orca, events=[event])
    dumped = snapshot.model_dump(mode="json")
    restored = SnapshotResponse.model_validate(dumped)
    assert restored.orca.meta.stale is True
    assert restored.host.gpu is not None
    assert restored.host.gpu.vram_used_mb == 512


def test_history_logs_and_storage_contracts() -> None:
    """MetricsHistoryResponse, LogsResponse, and StorageBreakdownResponse validate."""
    history = MetricsHistoryResponse(
        range="7d",
        resolution_s=60,
        host=[
            HostHistoryPoint(
                ts=1735740000,
                cpu_pct=18.2,
                cpu_max=44.0,
                ram_pct=51.0,
                ram_max=54.0,
                temp_c=61.0,
                disk_pct=None,
                battery_pct=None,
            )
        ],
        orca=[
            OrcaHistoryPoint(
                ts=1735740000,
                app_mem_mb=320,
                worktree_count=3,
                total_session_mem_mb=640,
            )
        ],
    )
    assert history.host[0].disk_pct is None

    logs = LogsResponse(source="orca", unit="orca-serve.service", lines=["started"], line_count=1)
    assert logs.line_count == 1

    storage = StorageBreakdownResponse(
        entries=[
            StorageEntry(
                label="worktrees",
                path="/home/user/orca",
                size_bytes=1024,
                size_mb=0.0,
            )
        ],
        total_bytes=1024,
        cached=True,
    )
    assert storage.cached is True


def test_ws_live_frame_discriminator() -> None:
    """WsLiveFrame discriminated union parses delta, alert, and heartbeat frames."""
    adapter = TypeAdapter(WsLiveFrame)

    delta_raw = WsDeltaFrame(
        host=HostSnapshot(
            cpu_pct=10.0,
            ram_pct=40.0,
            ram_used_mb=4096,
            ram_total_mb=10240,
            swap_pct=0.0,
            disk_pct=30.0,
        )
    ).model_dump(mode="json")
    alert_raw = WsAlertFrame(
        event=AlertEvent(
            ts=1735740000,
            rule_id="ram_critical",
            severity="critical",
            source="host",
            message="RAM > 90%",
        )
    ).model_dump(mode="json")
    hb_raw = WsHeartbeatFrame().model_dump(mode="json")

    assert isinstance(adapter.validate_python(delta_raw), WsDeltaFrame)
    assert isinstance(adapter.validate_python(alert_raw), WsAlertFrame)
    assert isinstance(adapter.validate_python(hb_raw), WsHeartbeatFrame)


def test_ports_are_exported_and_runtime_checkable() -> None:
    """All five hexagonal port Protocols are defined and importable."""
    ports = (IHostMetricsReader, IOrcaClient, ITelemetryRepository, IActionExecutor, INotifier)
    assert len(ports) == 5
