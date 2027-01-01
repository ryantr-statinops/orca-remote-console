"""Dependency wiring, collector state, and Bearer authentication for FastAPI."""

from __future__ import annotations

import asyncio
import logging
import secrets
import time
from contextlib import suppress
from dataclasses import dataclass, field
from typing import Annotated

from fastapi import Depends, HTTPException, Request, WebSocket, status

from app.adapters.linux_actions import LinuxActionsExecutor
from app.adapters.orca_cli import OrcaCliClient
from app.adapters.psutil_host import HostCollector
from app.adapters.sqlite_repo import SqliteTelemetryRepository
from app.application.alert_engine import AlertEngine
from app.application.collect_orca import CollectOrca
from app.config import Settings, get_settings
from app.domain.models import (
    CollectorMeta,
    HostSample,
    HostSnapshot,
    OrcaFleetSnapshot,
    OrcaSample,
    ServicesSnapshot,
    SnapshotResponse,
    WsAlertFrame,
    WsDeltaFrame,
    WsHeartbeatFrame,
    utc_now,
)
from app.domain.ports import (
    IActionExecutor,
    IHostMetricsReader,
    IOrcaClient,
    ITelemetryRepository,
)

logger = logging.getLogger(__name__)


def _empty_host_snapshot() -> HostSnapshot:
    return HostSnapshot(
        cpu_pct=0.0,
        ram_pct=0.0,
        ram_used_mb=0,
        ram_total_mb=0,
        swap_pct=0.0,
        disk_pct=0.0,
        meta=CollectorMeta(collected_at=utc_now(), stale=True),
    )


@dataclass
class AppState:
    """Shared runtime state, collectors, and in-memory snapshot cache."""

    settings: Settings
    repo: ITelemetryRepository
    host_reader: IHostMetricsReader
    orca_client: IOrcaClient
    collect_orca: CollectOrca
    alert_engine: AlertEngine
    action_executor: IActionExecutor
    started_at_mono: float = field(default_factory=time.monotonic)

    latest_host: HostSnapshot | None = None
    latest_services: ServicesSnapshot | None = None
    latest_orca: OrcaFleetSnapshot | None = None

    ws_clients: set[WebSocket] = field(default_factory=set)
    _tasks: list[asyncio.Task[None]] = field(default_factory=list)
    _stopped: bool = False

    async def build_snapshot(self) -> SnapshotResponse:
        """Return the latest cached host, service, and Orca state plus recent events."""
        host = self.latest_host or _empty_host_snapshot()
        services = self.latest_services or ServicesSnapshot(
            meta=CollectorMeta(collected_at=utc_now(), stale=True)
        )
        orca = self.latest_orca or self.collect_orca.latest or OrcaFleetSnapshot(
            meta=CollectorMeta(collected_at=utc_now(), stale=True)
        )
        events = await self.repo.list_recent_events(limit=50)
        return SnapshotResponse(
            host=host,
            services=services,
            orca=orca,
            events=events,
            generated_at=utc_now(),
        )

    async def broadcast_frame(
        self, frame: WsDeltaFrame | WsAlertFrame | WsHeartbeatFrame
    ) -> None:
        """Broadcast a WebSocket frame to all connected `/ws/live` clients."""
        if not self.ws_clients:
            return
        payload = frame.model_dump(mode="json")
        dead: list[WebSocket] = []
        for ws in list(self.ws_clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.ws_clients.discard(ws)

    async def start_collectors(self) -> None:
        """Hydrate alert engine and start background host, service, Orca, and rollup loops."""
        self._stopped = False
        await self.alert_engine.hydrate()
        self._tasks = [
            asyncio.create_task(self._host_loop(), name="collector-host"),
            asyncio.create_task(self._service_loop(), name="collector-services"),
            asyncio.create_task(self._orca_loop(), name="collector-orca"),
            asyncio.create_task(self._rollup_loop(), name="collector-rollup"),
        ]

    async def stop_collectors(self) -> None:
        """Cancel background collector tasks and close repository."""
        self._stopped = True
        for task in self._tasks:
            task.cancel()
        for task in self._tasks:
            with suppress(asyncio.CancelledError):
                await task
        self._tasks.clear()
        close_fn = getattr(self.repo, "close", None)
        if callable(close_fn):
            close_fn()

    async def _host_loop(self) -> None:
        while not self._stopped:
            try:
                host = await self.host_reader.read_host_metrics()
                self.latest_host = host
                ts = int(host.meta.collected_at.timestamp())
                await self.repo.save_host_sample(
                    HostSample(
                        ts=ts,
                        cpu_pct=host.cpu_pct,
                        ram_pct=host.ram_pct,
                        ram_used_mb=host.ram_used_mb,
                        swap_pct=host.swap_pct,
                        temp_c=host.temp_c,
                        disk_pct=host.disk_pct,
                        battery_pct=host.battery_pct,
                        on_ac=host.on_ac,
                        gpu_pct=host.gpu.gpu_pct if host.gpu else None,
                        vram_used_mb=host.gpu.vram_used_mb if host.gpu else None,
                        gpu_temp_c=host.gpu.gpu_temp_c if host.gpu else None,
                    )
                )
                alerts = await self.alert_engine.evaluate(host=host, now_ts=ts)
                await self.broadcast_frame(
                    WsDeltaFrame(
                        host=host,
                        services=self.latest_services,
                        orca=self.latest_orca,
                    )
                )
                for ev in alerts:
                    await self.broadcast_frame(WsAlertFrame(event=ev))
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Host collector loop iteration failed")
            await asyncio.sleep(self.settings.host_poll_interval_s)

    async def _service_loop(self) -> None:
        while not self._stopped:
            try:
                services = await self.host_reader.read_watched_services(
                    self.settings.watched_services
                )
                self.latest_services = services
                ts = int(services.meta.collected_at.timestamp())
                alerts = await self.alert_engine.evaluate(services=services, now_ts=ts)
                for ev in alerts:
                    await self.broadcast_frame(WsAlertFrame(event=ev))
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Service collector loop iteration failed")
            await asyncio.sleep(self.settings.service_poll_interval_s)

    async def _orca_loop(self) -> None:
        while not self._stopped:
            try:
                orca = await self.collect_orca.collect()
                self.latest_orca = orca
                ts = int(orca.meta.collected_at.timestamp())
                await self.repo.save_orca_sample(
                    OrcaSample(
                        ts=ts,
                        app_mem_mb=orca.memory.app_mem_mb,
                        worktree_count=orca.memory.worktree_count,
                        total_session_mem_mb=orca.memory.total_session_mem_mb,
                    )
                )
                alerts = await self.alert_engine.evaluate(orca=orca, now_ts=ts)
                for ev in alerts:
                    await self.broadcast_frame(WsAlertFrame(event=ev))
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Orca collector loop iteration failed")
            await asyncio.sleep(self.settings.orca_poll_interval_s)

    async def _rollup_loop(self) -> None:
        while not self._stopped:
            await asyncio.sleep(3600.0)
            try:
                await self.repo.prune_and_rollup(int(time.time()))
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("SQLite rollup/pruning iteration failed")


def build_app_state(settings: Settings | None = None) -> AppState:
    """Construct default production `AppState` from `Settings`."""
    resolved = settings if settings is not None else get_settings()
    repo = SqliteTelemetryRepository(resolved.db_path)
    host_reader = HostCollector(settings=resolved)
    orca_client = OrcaCliClient(timeout_s=resolved.orca_command_timeout_s)
    collect_orca = CollectOrca(orca_client, ttl_s=resolved.orca_poll_interval_s)
    alert_engine = AlertEngine(repo=repo, cooldown_s=resolved.alert_cooldown_s)
    action_executor = LinuxActionsExecutor(command_timeout_s=resolved.orca_command_timeout_s)
    return AppState(
        settings=resolved,
        repo=repo,
        host_reader=host_reader,
        orca_client=orca_client,
        collect_orca=collect_orca,
        alert_engine=alert_engine,
        action_executor=action_executor,
    )


def get_app_state(request: Request) -> AppState:
    """FastAPI dependency returning the application's `AppState`."""
    return request.app.state.console


def get_app_state_ws(websocket: WebSocket) -> AppState:
    """FastAPI WebSocket dependency returning the application's `AppState`."""
    return websocket.app.state.console


def require_bearer_token(
    request: Request,
    state: Annotated[AppState, Depends(get_app_state)],
) -> None:
    """Enforce `Authorization: Bearer <CONSOLE_TOKEN>` on mutating endpoints."""
    expected = state.settings.console_token
    auth_header = request.headers.get("Authorization", "")
    scheme, _, token = auth_header.partition(" ")
    if (
        not expected
        or scheme.lower() != "bearer"
        or not token
        or not secrets.compare_digest(token.strip(), expected)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Console token required. Enter your token in Settings to run actions.",
            headers={"WWW-Authenticate": "Bearer"},
        )
