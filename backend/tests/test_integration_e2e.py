"""End-to-end integration tests for FastAPI lifespan, collectors, SQLite WAL, and WS /ws/live."""

from __future__ import annotations

import sqlite3
import time
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.config import Settings
from app.domain.models import (
    CollectorMeta,
    HostSnapshot,
    OrcaFleetSnapshot,
    OrcaMemorySummary,
    OrcaRuntimeStatus,
    utc_now,
)
from app.entrypoints.main import create_app


def _sample_orca_fleet() -> OrcaFleetSnapshot:
    return OrcaFleetSnapshot(
        status=OrcaRuntimeStatus(app_running=True, reachable=True, runtime_state="running"),
        memory=OrcaMemorySummary(app_mem_mb=150, total_session_mem_mb=320, worktree_count=2),
        meta=CollectorMeta(collected_at=utc_now(), stale=False),
    )


def _wait_until(predicate, *, timeout_s: float = 3.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.02)
    raise AssertionError("Timed out waiting for background collector condition")


def test_lifespan_collectors_sqlite_wal_and_endpoints(tmp_path: Path) -> None:
    """Real lifespan starts collectors, persists to SQLite WAL, and serves all read endpoints."""
    db_path = tmp_path / "telemetry.db"
    settings = Settings(
        console_token="e2e-secret",
        db_path=str(db_path),
        watched_services=("tailscaled",),
        host_poll_interval_s=0.05,
        service_poll_interval_s=0.05,
        orca_poll_interval_s=0.05,
    )

    with (
        patch(
            "app.adapters.orca_cli.OrcaCliClient.fetch_fleet_snapshot",
            new=AsyncMock(return_value=_sample_orca_fleet()),
        ),
        patch(
            "app.adapters.orca_cli.OrcaCliClient.is_reachable",
            new=AsyncMock(return_value=True),
        ),
    ):
        app = create_app(settings, start_collectors=True)
        with TestClient(app) as client:
            state = app.state.console
            _wait_until(
                lambda: (
                    state.latest_host is not None
                    and state.latest_services is not None
                    and state.latest_orca is not None
                )
            )

            # Health confirms SQLite WAL and Orca reachability
            health = client.get("/api/health")
            assert health.status_code == 200
            h_json = health.json()
            assert h_json["status"] == "ok"
            assert h_json["db_ok"] is True
            assert h_json["db_wal"] is True
            assert h_json["orca_reachable"] is True

            # Verify SQLite journal_mode=wal on disk
            with sqlite3.connect(db_path) as conn:
                journal_mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
                assert str(journal_mode).lower() == "wal"

            # Snapshot returns live psutil host metrics and Orca fleet
            snap = client.get("/api/snapshot")
            assert snap.status_code == 200
            s_json = snap.json()
            assert s_json["host"]["ram_total_mb"] > 0
            assert s_json["host"]["cpu_pct"] >= 0.0
            assert s_json["orca"]["memory"]["worktree_count"] == 2

            # History has persisted host and Orca samples
            _wait_until(
                lambda: (
                    len(client.get("/api/metrics/history", params={"range": "1h"}).json()["host"])
                    >= 1
                    and len(
                        client.get("/api/metrics/history", params={"range": "1h"}).json()["orca"]
                    )
                    >= 1
                )
            )

            # Prometheus /metrics reflects live cached state
            prom = client.get("/metrics")
            assert prom.status_code == 200
            assert "orca_console_host_cpu_percent" in prom.text
            assert "orca_console_orca_worktrees_active 2" in prom.text
            assert "orca_console_uptime_seconds" in prom.text

        # Lifespan shutdown cancels all background collector tasks
        assert app.state.console._tasks == []


def test_ws_live_streams_deltas_and_alerts_with_ack(tmp_path: Path) -> None:
    """WS /ws/live streams live delta + alert frames and /api/events/{id}/ack updates SQLite."""
    db_path = tmp_path / "ws_telemetry.db"
    settings = Settings(
        console_token="ws-secret",
        db_path=str(db_path),
        watched_services=(),
        host_poll_interval_s=0.05,
        service_poll_interval_s=0.05,
        orca_poll_interval_s=0.05,
        alert_cooldown_s=300,
    )

    high_ram_host = HostSnapshot(
        cpu_pct=35.0,
        ram_pct=94.5,
        ram_used_mb=15500,
        ram_total_mb=16384,
        swap_pct=10.0,
        disk_pct=50.0,
        on_ac=True,
        meta=CollectorMeta(collected_at=utc_now(), stale=False),
    )

    with (
        patch(
            "app.adapters.psutil_host.HostCollector.read_host_metrics",
            new=AsyncMock(return_value=high_ram_host),
        ),
        patch(
            "app.adapters.orca_cli.OrcaCliClient.fetch_fleet_snapshot",
            new=AsyncMock(return_value=_sample_orca_fleet()),
        ),
    ):
        app = create_app(settings, start_collectors=True)
        with TestClient(app) as client:
            seen_delta = False
            alert_event_id: int | None = None

            with client.websocket_connect("/ws/live") as ws:
                for _ in range(25):
                    frame = ws.receive_json()
                    if frame["type"] == "delta":
                        seen_delta = True
                    elif (
                        frame["type"] == "alert"
                        and frame["event"]["rule_id"] == "ram_critical"
                    ):
                        alert_event_id = frame["event"]["id"]
                    if seen_delta and alert_event_id is not None:
                        break

            assert seen_delta is True
            assert alert_event_id is not None

            ack = client.post(
                f"/api/events/{alert_event_id}/ack",
                headers={"Authorization": "Bearer ws-secret"},
            )
            assert ack.status_code == 200
            assert ack.json()["acked"] is True

            snap_events = client.get("/api/snapshot").json()["events"]
            matched = [ev for ev in snap_events if ev["id"] == alert_event_id]
            assert len(matched) == 1
            assert matched[0]["acked"] is True
