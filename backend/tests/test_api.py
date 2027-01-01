"""API and guardrail tests for FastAPI entrypoints, actions, WS, and /metrics."""

from __future__ import annotations

import asyncio
import os
import time
from collections.abc import Sequence
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.adapters.linux_actions import LinuxActionsExecutor
from app.adapters.sqlite_repo import SqliteTelemetryRepository
from app.application.alert_engine import AlertEngine
from app.application.collect_orca import CollectOrca
from app.config import Settings
from app.domain.models import (
    AlertEvent,
    GpuMetrics,
    HostSnapshot,
    OrcaFleetSnapshot,
    OrcaMemorySummary,
    OrcaRuntimeStatus,
    ServicesSnapshot,
    ServiceStatus,
)
from app.entrypoints.deps import AppState
from app.entrypoints.main import create_app


class _SlowOrUnusedHostReader:
    async def read_host_metrics(self) -> HostSnapshot:
        await asyncio.sleep(5.0)
        raise AssertionError("Snapshot should not block on host_reader")

    async def read_watched_services(self, services: Sequence[str]) -> ServicesSnapshot:
        await asyncio.sleep(5.0)
        raise AssertionError("Snapshot should not block on service reader")


class _SlowOrUnusedOrcaClient:
    async def fetch_fleet_snapshot(self) -> OrcaFleetSnapshot:
        await asyncio.sleep(5.0)
        raise AssertionError("Snapshot should not block on orca_client")

    async def is_reachable(self) -> bool:
        return True


def _build_test_state(tmp_path: Path, *, token: str = "secret-test-token") -> AppState:
    settings = Settings(console_token=token, db_path=str(tmp_path / "telemetry.db"))
    repo = SqliteTelemetryRepository(settings.db_path)
    host_reader = _SlowOrUnusedHostReader()
    orca_client = _SlowOrUnusedOrcaClient()
    collect_orca = CollectOrca(orca_client, ttl_s=20.0)
    alert_engine = AlertEngine(repo=repo, cooldown_s=300)
    action_executor = LinuxActionsExecutor(home_dir=tmp_path)

    cached_host = HostSnapshot(
        cpu_pct=24.5,
        ram_pct=51.2,
        ram_used_mb=8192,
        ram_total_mb=16384,
        swap_pct=2.0,
        disk_pct=42.0,
        temp_c=58.0,
        battery_pct=88.0,
        on_ac=True,
        gpu=GpuMetrics(gpu_pct=12.0, vram_used_mb=512, vram_total_mb=8192, gpu_temp_c=45.0),
    )
    cached_services = ServicesSnapshot(
        services=[ServiceStatus(name="tailscaled", status="active", active=True)]
    )
    cached_orca = OrcaFleetSnapshot(
        status=OrcaRuntimeStatus(app_running=True, reachable=True, runtime_state="running"),
        memory=OrcaMemorySummary(app_mem_mb=180, total_session_mem_mb=420, worktree_count=3),
    )

    return AppState(
        settings=settings,
        repo=repo,
        host_reader=host_reader,
        orca_client=orca_client,
        collect_orca=collect_orca,
        alert_engine=alert_engine,
        action_executor=action_executor,
        latest_host=cached_host,
        latest_services=cached_services,
        latest_orca=cached_orca,
    )


def test_auth_401_on_mutating_endpoints(tmp_path: Path) -> None:
    """All POST actions and event acks reject missing, invalid, or unconfigured tokens."""
    state = _build_test_state(tmp_path, token="top-secret")
    app = create_app(state.settings, start_collectors=False, state=state)

    with TestClient(app) as client:
        for path in (
            "/api/actions/processes/9999/terminate",
            "/api/actions/automations/00000000-0000-0000-0000-000000000001/run",
            "/api/actions/orca/restart",
            "/api/events/1/ack",
        ):
            assert client.post(path).status_code == 401
            resp = client.post(path, headers={"Authorization": "Bearer wrong-token"})
            assert resp.status_code == 401

    # Fail-closed when console_token is empty
    empty_state = _build_test_state(tmp_path / "empty", token="")
    empty_app = create_app(empty_state.settings, start_collectors=False, state=empty_state)
    with TestClient(empty_app) as client:
        assert client.post("/api/actions/orca/restart").status_code == 401


def test_pid_guardrails_and_audit_log(tmp_path: Path) -> None:
    """Protected PIDs (1, self) and UID mismatches are blocked with 403 and audited."""
    state = _build_test_state(tmp_path)
    app = create_app(state.settings, start_collectors=False, state=state)
    headers = {"Authorization": "Bearer secret-test-token"}

    with TestClient(app) as client:
        # PID 1 is always protected
        resp_pid1 = client.post("/api/actions/processes/1/terminate", headers=headers)
        assert resp_pid1.status_code == 403
        assert "Protected" in resp_pid1.json()["detail"]

        # Self PID is protected
        resp_self = client.post(
            f"/api/actions/processes/{os.getpid()}/terminate", headers=headers
        )
        assert resp_self.status_code == 403

        # Audit event persisted in SQLite
        snap = client.get("/api/snapshot").json()
        action_events = [e for e in snap["events"] if e["source"] == "action"]
        assert len(action_events) >= 2
        assert any("Protected" in e["message"] for e in action_events)


def test_uid_mismatch_and_desktop_restart_guardrails(tmp_path: Path) -> None:
    """UID mismatch blocks termination and unsupervised Orca Desktop blocks restart."""
    executor = LinuxActionsExecutor(home_dir=tmp_path)
    fake_proc = SimpleNamespace(
        name=lambda: "other-user-proc",
        ppid=lambda: 100,
        uids=lambda: SimpleNamespace(real=0),
        terminate=lambda: None,
    )
    with (
        patch("app.adapters.linux_actions.os.getuid", return_value=1000),
        patch("app.adapters.linux_actions.psutil.Process", return_value=fake_proc),
    ):
        result = asyncio.run(executor.terminate_process(4321))
    assert result.ok is False
    assert result.detail.get("reason") == "uid_mismatch"

    # Unsupervised / Orca Desktop check
    with (
        patch("app.adapters.linux_actions.shutil.which", return_value="/usr/bin/systemctl"),
        patch.object(
            executor,
            "_run_exec",
            new=AsyncMock(return_value=(3, "inactive\n", "")),
        ),
    ):
        restart_res = asyncio.run(executor.restart_orca())
    assert restart_res.ok is False
    assert restart_res.detail.get("reason") == "desktop_or_unsupervised"


def test_snapshot_under_1s_from_cache_and_health(tmp_path: Path) -> None:
    """GET /api/snapshot serves cached state in <1s without invoking slow collectors."""
    state = _build_test_state(tmp_path)
    app = create_app(state.settings, start_collectors=False, state=state)

    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        h_body = health.json()
        assert h_body["status"] == "ok"
        assert h_body["db_ok"] is True
        assert h_body["db_wal"] is True
        assert h_body["orca_reachable"] is True

        start = time.monotonic()
        resp = client.get("/api/snapshot")
        elapsed = time.monotonic() - start
        assert resp.status_code == 200
        assert elapsed < 1.0
        body = resp.json()
        assert body["host"]["cpu_pct"] == 24.5
        assert body["orca"]["memory"]["worktree_count"] == 3
        assert body["services"]["services"][0]["name"] == "tailscaled"


def test_prometheus_metrics_format(tmp_path: Path) -> None:
    """GET /metrics exports valid Prometheus text exposition from cached telemetry."""
    state = _build_test_state(tmp_path)
    app = create_app(state.settings, start_collectors=False, state=state)

    with TestClient(app) as client:
        resp = client.get("/metrics")
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/plain; version=0.0.4")
        text = resp.text
        assert "# HELP orca_console_host_cpu_percent" in text
        assert "# TYPE orca_console_host_cpu_percent gauge" in text
        assert "orca_console_host_cpu_percent 24.5" in text
        assert "orca_console_host_ram_percent 51.2" in text
        assert "orca_console_gpu_utilization_percent 12.0" in text
        assert 'orca_console_service_active{service="tailscaled"} 1' in text
        assert "orca_console_orca_reachable 1" in text
        assert "orca_console_orca_worktrees_active 3" in text


def test_logs_allowlist_storage_cache_ack_and_ws(tmp_path: Path) -> None:
    """Logs allowlist rejects bad sources, storage caches 10m, ack updates DB, and WS streams."""
    state = _build_test_state(tmp_path)
    saved_event = asyncio.run(
        state.repo.save_alert_event(
            AlertEvent(
                ts=1_735_689_600,
                rule_id="ram_critical",
                severity="critical",
                source="host",
                message="RAM > 90%",
            )
        )
    )
    app = create_app(state.settings, start_collectors=False, state=state)
    headers = {"Authorization": "Bearer secret-test-token"}

    with TestClient(app) as client:
        # Disallowed log source returns 400
        bad_logs = client.get("/api/logs", params={"source": "/etc/passwd"})
        assert bad_logs.status_code == 400

        # Storage breakdown caches on second call
        s1 = client.get("/api/storage/breakdown")
        assert s1.status_code == 200
        assert s1.json()["cached"] is False
        s2 = client.get("/api/storage/breakdown")
        assert s2.status_code == 200
        assert s2.json()["cached"] is True

        # History endpoint
        hist = client.get("/api/metrics/history", params={"range": "1h"})
        assert hist.status_code == 200
        assert hist.json()["range"] == "1h"

        # Ack event
        assert saved_event.id is not None
        ack_resp = client.post(f"/api/events/{saved_event.id}/ack", headers=headers)
        assert ack_resp.status_code == 200
        assert ack_resp.json()["acked"] is True

        # WebSocket initial delta frame
        with client.websocket_connect("/ws/live") as ws:
            frame = ws.receive_json()
            assert frame["type"] == "delta"
            assert frame["host"]["cpu_pct"] == 24.5
