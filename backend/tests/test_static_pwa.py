"""Tests for FastAPI static PWA serving alongside API, metrics, and WebSocket routes."""

from __future__ import annotations

import json
from collections.abc import Sequence
from pathlib import Path

from fastapi.testclient import TestClient

from app.adapters.linux_actions import LinuxActionsExecutor
from app.adapters.sqlite_repo import SqliteTelemetryRepository
from app.application.alert_engine import AlertEngine
from app.application.collect_orca import CollectOrca
from app.config import Settings
from app.domain.models import (
    HostSnapshot,
    OrcaFleetSnapshot,
    OrcaMemorySummary,
    OrcaRuntimeStatus,
    ServicesSnapshot,
    ServiceStatus,
)
from app.entrypoints.deps import AppState
from app.entrypoints.main import _DEFAULT_STATIC_DIR, create_app


class _UnusedHostReader:
    async def read_host_metrics(self) -> HostSnapshot:
        raise AssertionError("Host reader should not be called")

    async def read_watched_services(self, services: Sequence[str]) -> ServicesSnapshot:
        raise AssertionError("Service reader should not be called")


class _UnusedOrcaClient:
    async def fetch_fleet_snapshot(self) -> OrcaFleetSnapshot:
        raise AssertionError("Orca client should not be called")

    async def is_reachable(self) -> bool:
        return True


def _build_state(tmp_path: Path) -> AppState:
    settings = Settings(console_token="pwa-test-token", db_path=str(tmp_path / "telemetry.db"))
    repo = SqliteTelemetryRepository(settings.db_path)
    host_reader = _UnusedHostReader()
    orca_client = _UnusedOrcaClient()
    collect_orca = CollectOrca(orca_client, ttl_s=20.0)
    alert_engine = AlertEngine(repo=repo, cooldown_s=300)
    action_executor = LinuxActionsExecutor(home_dir=tmp_path)

    return AppState(
        settings=settings,
        repo=repo,
        host_reader=host_reader,
        orca_client=orca_client,
        collect_orca=collect_orca,
        alert_engine=alert_engine,
        action_executor=action_executor,
        latest_host=HostSnapshot(
            cpu_pct=19.5,
            ram_pct=48.0,
            ram_used_mb=4096,
            ram_total_mb=8192,
            swap_pct=0.0,
            disk_pct=35.0,
            on_ac=True,
        ),
        latest_services=ServicesSnapshot(
            services=[ServiceStatus(name="tailscaled", status="active", active=True)]
        ),
        latest_orca=OrcaFleetSnapshot(
            status=OrcaRuntimeStatus(app_running=True, reachable=True, runtime_state="running"),
            memory=OrcaMemorySummary(app_mem_mb=120, total_session_mem_mb=240, worktree_count=1),
        ),
    )


def _assert_pwa_and_api_routes(app, *, expected_html_marker: str) -> None:
    with TestClient(app) as client:
        index_resp = client.get("/")
        assert index_resp.status_code == 200
        assert "text/html" in index_resp.headers["content-type"]
        assert expected_html_marker in index_resp.text

        manifest_resp = client.get("/manifest.webmanifest")
        assert manifest_resp.status_code == 200
        manifest = manifest_resp.json()
        assert manifest["name"] == "Orca Remote Console"
        assert manifest["display"] == "standalone"

        health_resp = client.get("/api/health")
        assert health_resp.status_code == 200
        assert health_resp.json()["status"] == "ok"

        metrics_resp = client.get("/metrics")
        assert metrics_resp.status_code == 200
        assert "orca_console_host_cpu_percent" in metrics_resp.text

        with client.websocket_connect("/ws/live") as ws:
            frame = ws.receive_json()
            assert frame["type"] == "delta"
            assert frame["host"]["cpu_pct"] == 19.5


def test_static_pwa_mount_does_not_shadow_api_or_ws(tmp_path: Path) -> None:
    """StaticFiles at / serves PWA assets without shadowing /api/*, /metrics, or /ws/live."""
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir()
    (dist_dir / "index.html").write_text(
        "<!doctype html><html><head><title>Orca Remote Console</title></head>"
        "<body><div id='root'></div></body></html>",
        encoding="utf-8",
    )
    (dist_dir / "manifest.webmanifest").write_text(
        json.dumps(
            {
                "name": "Orca Remote Console",
                "short_name": "Orca Console",
                "display": "standalone",
                "start_url": "/",
            }
        ),
        encoding="utf-8",
    )

    state = _build_state(tmp_path)
    app = create_app(state.settings, start_collectors=False, state=state, static_dir=dist_dir)
    _assert_pwa_and_api_routes(app, expected_html_marker="Orca Remote Console")


def test_built_frontend_dist_served_when_present(tmp_path: Path) -> None:
    """When frontend/dist/ exists on disk, default static mount serves it cleanly."""
    if not _DEFAULT_STATIC_DIR.is_dir():
        return

    state = _build_state(tmp_path)
    app = create_app(state.settings, start_collectors=False, state=state)
    _assert_pwa_and_api_routes(app, expected_html_marker="<div id=\"root\">")
