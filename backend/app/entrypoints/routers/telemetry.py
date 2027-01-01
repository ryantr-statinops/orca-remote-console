"""Telemetry, history, WebSocket, logs, storage, Prometheus /metrics, and alert ack routes."""

from __future__ import annotations

import time
from typing import Annotated

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.responses import PlainTextResponse

from app.domain.models import (
    AlertEvent,
    HealthResponse,
    HistoryRange,
    LogsResponse,
    MetricsHistoryResponse,
    SnapshotResponse,
    StorageBreakdownResponse,
    WsDeltaFrame,
    WsHeartbeatFrame,
    utc_now,
)
from app.entrypoints.deps import (
    AppState,
    get_app_state,
    get_app_state_ws,
    require_bearer_token,
)

router = APIRouter()

_PROM_MEDIA_TYPE = "text/plain; version=0.0.4; charset=utf-8"


def _prom_escape_label(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


def _format_prometheus_metrics(state: AppState) -> str:
    """Render in-memory snapshot cache in Prometheus text exposition format."""
    lines: list[str] = []

    def add_gauge(name: str, help_text: str, value: float | int, labels: str = "") -> None:
        lines.append(f"# HELP {name} {help_text}")
        lines.append(f"# TYPE {name} gauge")
        suffix = f"{{{labels}}}" if labels else ""
        lines.append(f"{name}{suffix} {value}")

    host = state.latest_host
    if host is not None:
        add_gauge("orca_console_host_cpu_percent", "Host CPU utilization percent", host.cpu_pct)
        add_gauge("orca_console_host_ram_percent", "Host RAM utilization percent", host.ram_pct)
        add_gauge("orca_console_host_ram_used_mb", "Host RAM used in MiB", host.ram_used_mb)
        add_gauge("orca_console_host_swap_percent", "Host swap utilization percent", host.swap_pct)
        add_gauge("orca_console_host_disk_percent", "Root disk utilization percent", host.disk_pct)
        add_gauge(
            "orca_console_host_on_ac",
            "Whether host is on AC power (1=AC, 0=battery)",
            1 if host.on_ac else 0,
        )
        if host.temp_c is not None:
            add_gauge(
                "orca_console_host_temp_celsius",
                "Host CPU/NVMe temperature in Celsius",
                host.temp_c,
            )
        if host.battery_pct is not None:
            add_gauge(
                "orca_console_host_battery_percent",
                "Host battery charge percent",
                host.battery_pct,
            )
        if host.gpu is not None:
            add_gauge(
                "orca_console_gpu_utilization_percent",
                "NVIDIA GPU utilization percent",
                host.gpu.gpu_pct,
            )
            add_gauge(
                "orca_console_gpu_vram_used_mb",
                "NVIDIA GPU VRAM used in MiB",
                host.gpu.vram_used_mb,
            )
            if host.gpu.gpu_temp_c is not None:
                add_gauge(
                    "orca_console_gpu_temp_celsius",
                    "NVIDIA GPU temperature in Celsius",
                    host.gpu.gpu_temp_c,
                )

    services = state.latest_services
    if services is not None and services.services:
        lines.append("# HELP orca_console_service_active Watched systemd service active state")
        lines.append("# TYPE orca_console_service_active gauge")
        for svc in services.services:
            lbl = _prom_escape_label(svc.name)
            lines.append(f'orca_console_service_active{{service="{lbl}"}} {1 if svc.active else 0}')

    orca = state.latest_orca or state.collect_orca.latest
    if orca is not None:
        add_gauge(
            "orca_console_orca_reachable",
            "Whether Orca runtime is reachable (1=yes, 0=no)",
            1 if orca.status.reachable else 0,
        )
        add_gauge(
            "orca_console_orca_app_mem_mb",
            "Orca main application memory in MiB",
            orca.memory.app_mem_mb,
        )
        add_gauge(
            "orca_console_orca_worktrees_active",
            "Active Orca git worktree count",
            orca.memory.worktree_count,
        )
        add_gauge(
            "orca_console_orca_session_mem_mb",
            "Combined Orca worktree session memory in MiB",
            orca.memory.total_session_mem_mb,
        )
        add_gauge(
            "orca_console_orca_stale",
            "Whether Orca snapshot is stale (1=stale, 0=fresh)",
            1 if orca.meta.stale else 0,
        )

    add_gauge(
        "orca_console_uptime_seconds",
        "Console backend uptime in seconds",
        round(max(0.0, time.monotonic() - state.started_at_mono), 2),
    )
    return "\n".join(lines) + "\n"


@router.get("/api/health", response_model=HealthResponse)
async def get_health(state: Annotated[AppState, Depends(get_app_state)]) -> HealthResponse:
    """Return backend liveness, SQLite WAL status, and Orca reachability."""
    db_ok, db_wal = await state.repo.check_health()
    orca = state.latest_orca or state.collect_orca.latest
    if orca is not None:
        orca_reachable = orca.status.reachable
    else:
        orca_reachable = await state.collect_orca.is_reachable()

    return HealthResponse(
        status="ok" if (db_ok and db_wal) else "degraded",
        db_ok=db_ok,
        db_wal=db_wal,
        orca_reachable=orca_reachable,
        uptime_s=round(max(0.0, time.monotonic() - state.started_at_mono), 2),
        collected_at=utc_now(),
    )


@router.get("/api/snapshot", response_model=SnapshotResponse)
async def get_snapshot(state: Annotated[AppState, Depends(get_app_state)]) -> SnapshotResponse:
    """Return latest host, watched services, Orca fleet, and recent events from cache."""
    return await state.build_snapshot()


@router.get("/api/metrics/history", response_model=MetricsHistoryResponse)
async def get_metrics_history(
    state: Annotated[AppState, Depends(get_app_state)],
    range: Annotated[HistoryRange, Query()] = "1h",
) -> MetricsHistoryResponse:
    """Query SQLite host and Orca metrics history for the requested time range."""
    return await state.repo.get_history(range)


@router.get("/api/logs", response_model=LogsResponse)
async def get_logs(
    state: Annotated[AppState, Depends(get_app_state)],
    source: Annotated[str, Query()] = "console",
    lines: Annotated[int, Query(ge=1, le=200)] = 150,
) -> LogsResponse:
    """Tail allowlisted `journalctl --user` units or Orca logs on demand."""
    try:
        return await state.action_executor.read_logs(source, lines=lines)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/api/storage/breakdown", response_model=StorageBreakdownResponse)
async def get_storage_breakdown(
    state: Annotated[AppState, Depends(get_app_state)],
) -> StorageBreakdownResponse:
    """Return on-demand (10-minute cached) disk usage breakdown."""
    return await state.action_executor.get_storage_breakdown()


@router.get("/metrics", response_class=PlainTextResponse)
async def get_prometheus_metrics(
    state: Annotated[AppState, Depends(get_app_state)],
) -> PlainTextResponse:
    """Export current cached telemetry in Prometheus text exposition format."""
    body = _format_prometheus_metrics(state)
    return PlainTextResponse(content=body, media_type=_PROM_MEDIA_TYPE)


@router.post(
    "/api/events/{event_id}/ack",
    response_model=AlertEvent,
    dependencies=[Depends(require_bearer_token)],
)
async def ack_event(
    event_id: int,
    state: Annotated[AppState, Depends(get_app_state)],
) -> AlertEvent:
    """Acknowledge an alert event by ID (Bearer-protected)."""
    acked = await state.repo.ack_event(event_id, int(time.time()))
    if acked is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Event {event_id} not found",
        )
    return acked


@router.websocket("/ws/live")
async def ws_live(
    websocket: WebSocket,
    state: Annotated[AppState, Depends(get_app_state_ws)],
) -> None:
    """Stream 5-second delta metrics and real-time alert events."""
    await websocket.accept()
    state.ws_clients.add(websocket)
    try:
        if state.latest_host is not None:
            initial = WsDeltaFrame(
                host=state.latest_host,
                services=state.latest_services,
                orca=state.latest_orca or state.collect_orca.latest,
            )
            await websocket.send_json(initial.model_dump(mode="json"))
        else:
            await websocket.send_json(WsHeartbeatFrame().model_dump(mode="json"))

        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        state.ws_clients.discard(websocket)
