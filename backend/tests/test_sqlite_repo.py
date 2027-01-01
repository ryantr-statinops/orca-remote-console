"""Integration tests for `SqliteTelemetryRepository` (WAL, 1m rollup, pruning, downsampling)."""

import asyncio
import sqlite3
from pathlib import Path

import pytest

from app.adapters.sqlite_repo import SECONDS_PER_DAY, SqliteTelemetryRepository
from app.domain.models import AlertEvent, HostSample, OrcaSample
from app.domain.ports import ITelemetryRepository

BASE_TS = 1_735_689_600  # 2025-01-01T00:00:00Z (aligned to day & minute)


def _make_host_sample(
    ts: int,
    *,
    cpu_pct: float = 25.0,
    ram_pct: float = 50.0,
    temp_c: float | None = 60.0,
    disk_pct: float = 40.0,
    battery_pct: float | None = 90.0,
    gpu_pct: float | None = 15.0,
) -> HostSample:
    return HostSample(
        ts=ts,
        cpu_pct=cpu_pct,
        ram_pct=ram_pct,
        ram_used_mb=8192,
        swap_pct=1.0,
        temp_c=temp_c,
        disk_pct=disk_pct,
        battery_pct=battery_pct,
        on_ac=True,
        gpu_pct=gpu_pct,
        vram_used_mb=512,
        gpu_temp_c=48.0,
    )


def test_wal_mode_schema_and_protocol(tmp_path: Path) -> None:
    """Repository creates WAL-mode DB with expected tables and satisfies ITelemetryRepository."""
    db_file = tmp_path / "data" / "telemetry.db"
    repo = SqliteTelemetryRepository(db_file)
    try:
        assert isinstance(repo, ITelemetryRepository)
        db_ok, wal_enabled = asyncio.run(repo.check_health())
        assert db_ok is True
        assert wal_enabled is True

        with sqlite3.connect(db_file) as conn:
            tables = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            assert {"host_samples", "host_samples_1m", "orca_samples", "events"} <= tables

            event_cols = {
                row[1] for row in conn.execute("PRAGMA table_info(events)").fetchall()
            }
            assert {
                "id",
                "ts",
                "rule_id",
                "severity",
                "source",
                "message",
                "acked",
                "acked_at",
                "resolved_at",
            } <= event_cols
    finally:
        repo.close()


def test_events_crud_and_ack(tmp_path: Path) -> None:
    """Alert events persist rule_id and resolved_at, list newest-first, and support ack."""
    repo = SqliteTelemetryRepository(tmp_path / "telemetry.db")
    try:
        async def _run() -> None:
            e1 = await repo.save_alert_event(
                AlertEvent(
                    ts=BASE_TS,
                    rule_id="ram_critical",
                    severity="critical",
                    source="host",
                    message="RAM > 90%",
                )
            )
            e2 = await repo.save_alert_event(
                AlertEvent(
                    ts=BASE_TS + 60,
                    rule_id="thermal_warning",
                    severity="warning",
                    source="host",
                    message="CPU temp > 85C",
                    resolved_at=BASE_TS + 120,
                )
            )
            assert e1.id is not None
            assert e2.id is not None

            recent = await repo.list_recent_events(limit=10)
            assert [ev.id for ev in recent] == [e2.id, e1.id]
            assert recent[0].rule_id == "thermal_warning"
            assert recent[0].resolved_at == BASE_TS + 120

            acked = await repo.ack_event(e1.id, BASE_TS + 180)
            assert acked is not None
            assert acked.acked is True
            assert acked.acked_at == BASE_TS + 180

            # Re-acking preserves original acked_at
            acked_again = await repo.ack_event(e1.id, BASE_TS + 300)
            assert acked_again is not None
            assert acked_again.acked_at == BASE_TS + 180

            missing = await repo.ack_event(999_999, BASE_TS + 180)
            assert missing is None

        asyncio.run(_run())
    finally:
        repo.close()


def test_one_minute_rollup_accuracy(tmp_path: Path) -> None:
    """prune_and_rollup computes accurate 1-minute avg/max rollups from 5s host samples."""
    db_file = tmp_path / "telemetry.db"
    repo = SqliteTelemetryRepository(db_file)
    try:
        async def _run() -> None:
            # 3 samples in minute BASE_TS
            await repo.save_host_sample(
                _make_host_sample(
                    BASE_TS + 0, cpu_pct=10.0, ram_pct=40.0, temp_c=55.0, gpu_pct=10.0
                )
            )
            await repo.save_host_sample(
                _make_host_sample(
                    BASE_TS + 20, cpu_pct=20.0, ram_pct=50.0, temp_c=65.0, gpu_pct=30.0
                )
            )
            await repo.save_host_sample(
                _make_host_sample(
                    BASE_TS + 40, cpu_pct=30.0, ram_pct=60.0, temp_c=60.0, gpu_pct=20.0
                )
            )
            # 1 sample in minute BASE_TS + 60
            await repo.save_host_sample(
                _make_host_sample(
                    BASE_TS + 65, cpu_pct=80.0, ram_pct=70.0, temp_c=72.0, gpu_pct=50.0
                )
            )

            await repo.prune_and_rollup(BASE_TS + 70)

            # Add one more sample to the second minute and re-run rollup
            await repo.save_host_sample(
                _make_host_sample(
                    BASE_TS + 85, cpu_pct=40.0, ram_pct=50.0, temp_c=68.0, gpu_pct=10.0
                )
            )
            await repo.prune_and_rollup(BASE_TS + 90)

        asyncio.run(_run())

        with sqlite3.connect(db_file) as conn:
            rows = conn.execute(
                "SELECT ts_min, cpu_avg, cpu_max, ram_avg, ram_max, temp_max, gpu_max "
                "FROM host_samples_1m ORDER BY ts_min ASC"
            ).fetchall()

        assert len(rows) == 2
        assert rows[0] == pytest.approx((BASE_TS, 20.0, 30.0, 50.0, 60.0, 65.0, 30.0))
        assert rows[1] == pytest.approx((BASE_TS + 60, 60.0, 80.0, 60.0, 70.0, 72.0, 50.0))
    finally:
        repo.close()


def test_retention_pruning(tmp_path: Path) -> None:
    """prune_and_rollup enforces 7d raw/orca, 30d events, and 30-90d 1m rollup retention."""
    db_file = tmp_path / "telemetry.db"
    repo = SqliteTelemetryRepository(db_file, rollup_retention_days=30)
    try:
        now_ts = BASE_TS + 40 * SECONDS_PER_DAY

        async def _run() -> None:
            # Raw host & orca: 8d old (prune) vs 2d old (keep)
            await repo.save_host_sample(_make_host_sample(now_ts - 8 * SECONDS_PER_DAY))
            await repo.save_host_sample(_make_host_sample(now_ts - 2 * SECONDS_PER_DAY))
            await repo.save_orca_sample(
                OrcaSample(
                    ts=now_ts - 8 * SECONDS_PER_DAY,
                    app_mem_mb=200,
                    worktree_count=1,
                    total_session_mem_mb=100,
                )
            )
            await repo.save_orca_sample(
                OrcaSample(
                    ts=now_ts - 2 * SECONDS_PER_DAY,
                    app_mem_mb=300,
                    worktree_count=2,
                    total_session_mem_mb=250,
                )
            )

            # Events: 31d old (prune) vs 10d old (keep)
            await repo.save_alert_event(
                AlertEvent(
                    ts=now_ts - 31 * SECONDS_PER_DAY,
                    rule_id="old_rule",
                    severity="info",
                    source="host",
                    message="expired",
                )
            )
            await repo.save_alert_event(
                AlertEvent(
                    ts=now_ts - 10 * SECONDS_PER_DAY,
                    rule_id="recent_rule",
                    severity="warning",
                    source="host",
                    message="retained",
                )
            )

            await repo.prune_and_rollup(now_ts)

        asyncio.run(_run())

        # Also seed a 31d old 1m rollup row and verify 30d rollup pruning
        with sqlite3.connect(db_file) as conn:
            conn.execute(
                "INSERT INTO host_samples_1m "
                "(ts_min, cpu_avg, cpu_max, ram_avg, ram_max, temp_max, gpu_max) "
                "VALUES (?, 10.0, 20.0, 30.0, 40.0, 50.0, 10.0)",
                (now_ts - 31 * SECONDS_PER_DAY,),
            )
            conn.commit()

        asyncio.run(repo.prune_and_rollup(now_ts))

        with sqlite3.connect(db_file) as conn:
            host_raw_ts = [r[0] for r in conn.execute("SELECT ts FROM host_samples").fetchall()]
            orca_raw_ts = [r[0] for r in conn.execute("SELECT ts FROM orca_samples").fetchall()]
            rollup_ts = [
                r[0] for r in conn.execute("SELECT ts_min FROM host_samples_1m").fetchall()
            ]
            event_rules = [r[0] for r in conn.execute("SELECT rule_id FROM events").fetchall()]

        assert host_raw_ts == [now_ts - 2 * SECONDS_PER_DAY]
        assert orca_raw_ts == [now_ts - 2 * SECONDS_PER_DAY]
        # 8d-old raw sample was rolled up into host_samples_1m (retained for 30d),
        # while the 31d-old rollup was pruned.
        assert rollup_ts == [now_ts - 8 * SECONDS_PER_DAY, now_ts - 2 * SECONDS_PER_DAY]
        assert event_rules == ["recent_rule"]
    finally:
        repo.close()


def test_history_raw_and_downsampling_point_counts(tmp_path: Path) -> None:
    """1h/6h return raw 5s points; 24h/7d/30d return ~120-180 downsampled points."""
    db_file = tmp_path / "telemetry.db"
    repo = SqliteTelemetryRepository(db_file)
    try:
        now_ts = BASE_TS + 30 * SECONDS_PER_DAY

        # Seed dense 30d of 1m rollup points (every 10 minutes across 30 days)
        # and 24h of raw host/orca samples (every 2 minutes across 24 hours).
        with sqlite3.connect(db_file) as conn:
            host_rows = [
                (
                    ts,
                    20.0 + (idx % 10),
                    50.0,
                    8192,
                    0.0,
                    60.0,
                    42.0,
                    88.0,
                    1,
                    15.0,
                    512,
                    48.0,
                )
                for idx, ts in enumerate(range(now_ts - SECONDS_PER_DAY, now_ts + 1, 120))
            ]
            conn.executemany(
                "INSERT INTO host_samples VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                host_rows,
            )

            orca_rows = [
                (ts, 300 + (idx % 5), 2, 600)
                for idx, ts in enumerate(range(now_ts - 7 * SECONDS_PER_DAY, now_ts + 1, 600))
            ]
            conn.executemany(
                "INSERT INTO orca_samples VALUES (?, ?, ?, ?)",
                orca_rows,
            )

            rollup_rows = [
                (ts, 22.0, 45.0, 52.0, 61.0, 70.0, 25.0)
                for ts in range(now_ts - 30 * SECONDS_PER_DAY, now_ts + 1, 600)
            ]
            conn.executemany(
                "INSERT INTO host_samples_1m VALUES (?, ?, ?, ?, ?, ?, ?)",
                rollup_rows,
            )
            conn.commit()

        async def _run() -> None:
            h1 = await repo.get_history("1h", now_ts=now_ts)
            assert h1.resolution_s == 5
            assert len(h1.host) == 31
            assert h1.host[0].disk_pct == 42.0
            assert h1.host[0].battery_pct == 88.0

            h24 = await repo.get_history("24h", now_ts=now_ts)
            assert h24.resolution_s == 600
            assert 120 <= len(h24.host) <= 180
            assert 120 <= len(h24.orca) <= 180
            assert h24.host[0].disk_pct is not None
            assert h24.host[0].cpu_max is not None

            h7d = await repo.get_history("7d", now_ts=now_ts)
            assert h7d.resolution_s == 3_600
            assert 120 <= len(h7d.host) <= 180
            assert 120 <= len(h7d.orca) <= 180
            assert all(pt.disk_pct is None and pt.battery_pct is None for pt in h7d.host)

            h30d = await repo.get_history("30d", now_ts=now_ts)
            assert h30d.resolution_s == 18_000
            assert 120 <= len(h30d.host) <= 180
            assert all(pt.disk_pct is None and pt.battery_pct is None for pt in h30d.host)

        asyncio.run(_run())
    finally:
        repo.close()
