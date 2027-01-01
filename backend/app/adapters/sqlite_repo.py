"""SQLite WAL repository adapter implementing `ITelemetryRepository`."""

from __future__ import annotations

import asyncio
import sqlite3
import threading
import time
from pathlib import Path
from typing import Final

from app.domain.models import (
    AlertEvent,
    HistoryRange,
    HostHistoryPoint,
    HostSample,
    MetricsHistoryResponse,
    OrcaHistoryPoint,
    OrcaSample,
)

SECONDS_PER_DAY: Final[int] = 86_400
RAW_RETENTION_S: Final[int] = 7 * SECONDS_PER_DAY
EVENTS_RETENTION_S: Final[int] = 30 * SECONDS_PER_DAY
DEFAULT_ROLLUP_RETENTION_DAYS: Final[int] = 90

# (window_seconds, bucket_seconds_or_None, use_1m_rollup)
_RANGE_CONFIG: Final[dict[HistoryRange, tuple[int, int | None, bool]]] = {
    "1h": (3_600, None, False),
    "6h": (21_600, None, False),
    "24h": (86_400, 600, False),  # 10m buckets -> ~144 points
    "7d": (7 * 86_400, 3_600, True),  # 1h buckets -> ~168 points
    "30d": (30 * 86_400, 18_000, True),  # 5h buckets -> ~144 points
}

_SCHEMA_SQL: Final[str] = """
CREATE TABLE IF NOT EXISTS host_samples (
    ts INTEGER PRIMARY KEY,
    cpu_pct REAL NOT NULL,
    ram_pct REAL NOT NULL,
    ram_used_mb INTEGER NOT NULL,
    swap_pct REAL NOT NULL,
    temp_c REAL,
    disk_pct REAL NOT NULL,
    battery_pct REAL,
    on_ac INTEGER NOT NULL,
    gpu_pct REAL,
    vram_used_mb INTEGER,
    gpu_temp_c REAL
);

CREATE TABLE IF NOT EXISTS host_samples_1m (
    ts_min INTEGER PRIMARY KEY,
    cpu_avg REAL NOT NULL,
    cpu_max REAL NOT NULL,
    ram_avg REAL NOT NULL,
    ram_max REAL NOT NULL,
    temp_max REAL,
    gpu_max REAL
);

CREATE TABLE IF NOT EXISTS orca_samples (
    ts INTEGER PRIMARY KEY,
    app_mem_mb INTEGER NOT NULL,
    worktree_count INTEGER NOT NULL,
    total_session_mem_mb INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    rule_id TEXT NOT NULL,
    severity TEXT NOT NULL,
    source TEXT NOT NULL,
    message TEXT NOT NULL,
    acked INTEGER NOT NULL DEFAULT 0,
    acked_at INTEGER,
    resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_events_ts ON events (ts DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_events_rule_id ON events (rule_id);
"""


def _row_to_alert_event(row: sqlite3.Row) -> AlertEvent:
    return AlertEvent(
        id=row["id"],
        ts=row["ts"],
        rule_id=row["rule_id"],
        severity=row["severity"],
        source=row["source"],
        message=row["message"],
        acked=bool(row["acked"]),
        acked_at=row["acked_at"],
        resolved_at=row["resolved_at"],
    )


class SqliteTelemetryRepository:
    """SQLite WAL-backed implementation of `ITelemetryRepository`."""

    def __init__(
        self,
        db_path: str | Path = "data/telemetry.db",
        *,
        rollup_retention_days: int = DEFAULT_ROLLUP_RETENTION_DAYS,
    ) -> None:
        if not 30 <= rollup_retention_days <= 90:
            raise ValueError("rollup_retention_days must be between 30 and 90")
        self._db_path = str(db_path)
        self._rollup_retention_s = rollup_retention_days * SECONDS_PER_DAY
        self._lock = threading.Lock()

        if self._db_path != ":memory:":
            Path(self._db_path).parent.mkdir(parents=True, exist_ok=True)

        self._conn = sqlite3.connect(self._db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_db()

    def _init_db(self) -> None:
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL;")
            self._conn.execute("PRAGMA synchronous=NORMAL;")
            self._conn.execute("PRAGMA busy_timeout=5000;")
            self._conn.executescript(_SCHEMA_SQL)
            self._conn.commit()

    def close(self) -> None:
        """Close the underlying SQLite connection."""
        with self._lock:
            self._conn.close()

    async def check_health(self) -> tuple[bool, bool]:
        """Return `(db_ok, wal_mode_enabled)`."""
        return await asyncio.to_thread(self._check_health_sync)

    def _check_health_sync(self) -> tuple[bool, bool]:
        try:
            with self._lock:
                self._conn.execute("SELECT 1;").fetchone()
                mode_row = self._conn.execute("PRAGMA journal_mode;").fetchone()
                wal_enabled = bool(mode_row and str(mode_row[0]).lower() == "wal")
            return True, wal_enabled
        except sqlite3.Error:
            return False, False

    async def save_host_sample(self, sample: HostSample) -> None:
        """Persist a raw 5-second host sample."""
        await asyncio.to_thread(self._save_host_sample_sync, sample)

    def _save_host_sample_sync(self, sample: HostSample) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT OR REPLACE INTO host_samples (
                    ts, cpu_pct, ram_pct, ram_used_mb, swap_pct, temp_c,
                    disk_pct, battery_pct, on_ac, gpu_pct, vram_used_mb, gpu_temp_c
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sample.ts,
                    sample.cpu_pct,
                    sample.ram_pct,
                    sample.ram_used_mb,
                    sample.swap_pct,
                    sample.temp_c,
                    sample.disk_pct,
                    sample.battery_pct,
                    1 if sample.on_ac else 0,
                    sample.gpu_pct,
                    sample.vram_used_mb,
                    sample.gpu_temp_c,
                ),
            )
            self._conn.commit()

    async def save_orca_sample(self, sample: OrcaSample) -> None:
        """Persist an Orca memory/worktree sample."""
        await asyncio.to_thread(self._save_orca_sample_sync, sample)

    def _save_orca_sample_sync(self, sample: OrcaSample) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT OR REPLACE INTO orca_samples (
                    ts, app_mem_mb, worktree_count, total_session_mem_mb
                ) VALUES (?, ?, ?, ?)
                """,
                (
                    sample.ts,
                    sample.app_mem_mb,
                    sample.worktree_count,
                    sample.total_session_mem_mb,
                ),
            )
            self._conn.commit()

    async def get_history(
        self,
        range_key: HistoryRange,
        *,
        now_ts: int | None = None,
    ) -> MetricsHistoryResponse:
        """Query host and Orca metrics history for the requested range."""
        effective_now = int(time.time()) if now_ts is None else now_ts
        return await asyncio.to_thread(self._get_history_sync, range_key, effective_now)

    def _get_history_sync(
        self, range_key: HistoryRange, now_ts: int
    ) -> MetricsHistoryResponse:
        window_s, bucket_s, use_1m_rollup = _RANGE_CONFIG[range_key]
        since_ts = now_ts - window_s
        resolution_s = bucket_s if bucket_s is not None else 5

        with self._lock:
            host_points = self._query_host_history_locked(
                since_ts=since_ts,
                now_ts=now_ts,
                bucket_s=bucket_s,
                use_1m_rollup=use_1m_rollup,
            )
            orca_points = self._query_orca_history_locked(
                since_ts=since_ts,
                now_ts=now_ts,
                bucket_s=bucket_s,
            )

        return MetricsHistoryResponse(
            range=range_key,
            resolution_s=resolution_s,
            host=host_points,
            orca=orca_points,
        )

    def _query_host_history_locked(
        self,
        *,
        since_ts: int,
        now_ts: int,
        bucket_s: int | None,
        use_1m_rollup: bool,
    ) -> list[HostHistoryPoint]:
        if bucket_s is None:
            rows = self._conn.execute(
                """
                SELECT ts, cpu_pct, ram_pct, temp_c, disk_pct, battery_pct, gpu_pct
                FROM host_samples
                WHERE ts >= ? AND ts <= ?
                ORDER BY ts ASC
                """,
                (since_ts, now_ts),
            ).fetchall()
            return [
                HostHistoryPoint(
                    ts=row["ts"],
                    cpu_pct=row["cpu_pct"],
                    ram_pct=row["ram_pct"],
                    temp_c=row["temp_c"],
                    disk_pct=row["disk_pct"],
                    battery_pct=row["battery_pct"],
                    gpu_pct=row["gpu_pct"],
                )
                for row in rows
            ]

        if not use_1m_rollup:
            rows = self._conn.execute(
                """
                SELECT
                    (ts / ?) * ? AS bucket_ts,
                    AVG(cpu_pct) AS cpu_pct,
                    MAX(cpu_pct) AS cpu_max,
                    AVG(ram_pct) AS ram_pct,
                    MAX(ram_pct) AS ram_max,
                    MAX(temp_c) AS temp_c,
                    AVG(disk_pct) AS disk_pct,
                    AVG(battery_pct) AS battery_pct,
                    MAX(gpu_pct) AS gpu_pct
                FROM host_samples
                WHERE ts >= ? AND ts <= ?
                GROUP BY bucket_ts
                ORDER BY bucket_ts ASC
                """,
                (bucket_s, bucket_s, since_ts, now_ts),
            ).fetchall()
            return [
                HostHistoryPoint(
                    ts=row["bucket_ts"],
                    cpu_pct=row["cpu_pct"],
                    cpu_max=row["cpu_max"],
                    ram_pct=row["ram_pct"],
                    ram_max=row["ram_max"],
                    temp_c=row["temp_c"],
                    disk_pct=row["disk_pct"],
                    battery_pct=row["battery_pct"],
                    gpu_pct=row["gpu_pct"],
                )
                for row in rows
            ]

        rows = self._conn.execute(
            """
            SELECT
                (ts_min / ?) * ? AS bucket_ts,
                AVG(cpu_avg) AS cpu_pct,
                MAX(cpu_max) AS cpu_max,
                AVG(ram_avg) AS ram_pct,
                MAX(ram_max) AS ram_max,
                MAX(temp_max) AS temp_c,
                MAX(gpu_max) AS gpu_pct
            FROM host_samples_1m
            WHERE ts_min >= ? AND ts_min <= ?
            GROUP BY bucket_ts
            ORDER BY bucket_ts ASC
            """,
            (bucket_s, bucket_s, since_ts, now_ts),
        ).fetchall()
        return [
            HostHistoryPoint(
                ts=row["bucket_ts"],
                cpu_pct=row["cpu_pct"],
                cpu_max=row["cpu_max"],
                ram_pct=row["ram_pct"],
                ram_max=row["ram_max"],
                temp_c=row["temp_c"],
                disk_pct=None,
                battery_pct=None,
                gpu_pct=row["gpu_pct"],
            )
            for row in rows
        ]

    def _query_orca_history_locked(
        self,
        *,
        since_ts: int,
        now_ts: int,
        bucket_s: int | None,
    ) -> list[OrcaHistoryPoint]:
        if bucket_s is None:
            rows = self._conn.execute(
                """
                SELECT ts, app_mem_mb, worktree_count, total_session_mem_mb
                FROM orca_samples
                WHERE ts >= ? AND ts <= ?
                ORDER BY ts ASC
                """,
                (since_ts, now_ts),
            ).fetchall()
            return [
                OrcaHistoryPoint(
                    ts=row["ts"],
                    app_mem_mb=row["app_mem_mb"],
                    worktree_count=row["worktree_count"],
                    total_session_mem_mb=row["total_session_mem_mb"],
                )
                for row in rows
            ]

        rows = self._conn.execute(
            """
            SELECT
                (ts / ?) * ? AS bucket_ts,
                CAST(ROUND(AVG(app_mem_mb)) AS INTEGER) AS app_mem_mb,
                CAST(ROUND(AVG(worktree_count)) AS INTEGER) AS worktree_count,
                CAST(ROUND(AVG(total_session_mem_mb)) AS INTEGER) AS total_session_mem_mb
            FROM orca_samples
            WHERE ts >= ? AND ts <= ?
            GROUP BY bucket_ts
            ORDER BY bucket_ts ASC
            """,
            (bucket_s, bucket_s, since_ts, now_ts),
        ).fetchall()
        return [
            OrcaHistoryPoint(
                ts=row["bucket_ts"],
                app_mem_mb=row["app_mem_mb"],
                worktree_count=row["worktree_count"],
                total_session_mem_mb=row["total_session_mem_mb"],
            )
            for row in rows
        ]

    async def save_alert_event(self, event: AlertEvent) -> AlertEvent:
        """Persist a new alert or audit action event and return it with assigned ID."""
        return await asyncio.to_thread(self._save_alert_event_sync, event)

    def _save_alert_event_sync(self, event: AlertEvent) -> AlertEvent:
        with self._lock:
            cursor = self._conn.execute(
                """
                INSERT INTO events (
                    ts, rule_id, severity, source, message, acked, acked_at, resolved_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    event.ts,
                    event.rule_id,
                    event.severity,
                    event.source,
                    event.message,
                    1 if event.acked else 0,
                    event.acked_at,
                    event.resolved_at,
                ),
            )
            self._conn.commit()
            event_id = cursor.lastrowid
        return event.model_copy(update={"id": event_id})

    async def list_recent_events(self, limit: int = 50) -> list[AlertEvent]:
        """List recent alert and action events ordered newest-first."""
        return await asyncio.to_thread(self._list_recent_events_sync, limit)

    def _list_recent_events_sync(self, limit: int) -> list[AlertEvent]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT id, ts, rule_id, severity, source, message, acked, acked_at, resolved_at
                FROM events
                ORDER BY ts DESC, id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [_row_to_alert_event(row) for row in rows]

    async def ack_event(self, event_id: int, acked_at: int) -> AlertEvent | None:
        """Mark an alert event as acknowledged and return the updated event."""
        return await asyncio.to_thread(self._ack_event_sync, event_id, acked_at)

    def _ack_event_sync(self, event_id: int, acked_at: int) -> AlertEvent | None:
        with self._lock:
            self._conn.execute(
                """
                UPDATE events
                SET acked = 1, acked_at = COALESCE(acked_at, ?)
                WHERE id = ?
                """,
                (acked_at, event_id),
            )
            self._conn.commit()
            row = self._conn.execute(
                """
                SELECT id, ts, rule_id, severity, source, message, acked, acked_at, resolved_at
                FROM events
                WHERE id = ?
                """,
                (event_id,),
            ).fetchone()
        return _row_to_alert_event(row) if row is not None else None

    async def prune_and_rollup(self, now_ts: int) -> None:
        """Downsample 1-minute rollups and enforce retention policies."""
        await asyncio.to_thread(self._prune_and_rollup_sync, now_ts)

    def _prune_and_rollup_sync(self, now_ts: int) -> None:
        raw_cutoff = now_ts - RAW_RETENTION_S
        rollup_cutoff = now_ts - self._rollup_retention_s
        events_cutoff = now_ts - EVENTS_RETENTION_S

        with self._lock:
            last_min_row = self._conn.execute(
                "SELECT MAX(ts_min) AS max_ts_min FROM host_samples_1m;"
            ).fetchone()
            last_ts_min = last_min_row["max_ts_min"] if last_min_row else None

            if last_ts_min is None:
                self._conn.execute(
                    """
                    INSERT OR REPLACE INTO host_samples_1m (
                        ts_min, cpu_avg, cpu_max, ram_avg, ram_max, temp_max, gpu_max
                    )
                    SELECT
                        (ts / 60) * 60 AS ts_min,
                        AVG(cpu_pct),
                        MAX(cpu_pct),
                        AVG(ram_pct),
                        MAX(ram_pct),
                        MAX(temp_c),
                        MAX(gpu_pct)
                    FROM host_samples
                    WHERE ts <= ?
                    GROUP BY ts_min
                    """,
                    (now_ts,),
                )
            else:
                # Re-aggregate from the latest recorded minute so partial minutes stay accurate.
                self._conn.execute(
                    """
                    INSERT OR REPLACE INTO host_samples_1m (
                        ts_min, cpu_avg, cpu_max, ram_avg, ram_max, temp_max, gpu_max
                    )
                    SELECT
                        (ts / 60) * 60 AS ts_min,
                        AVG(cpu_pct),
                        MAX(cpu_pct),
                        AVG(ram_pct),
                        MAX(ram_pct),
                        MAX(temp_c),
                        MAX(gpu_pct)
                    FROM host_samples
                    WHERE ts >= ? AND ts <= ?
                    GROUP BY ts_min
                    """,
                    (last_ts_min, now_ts),
                )

            self._conn.execute("DELETE FROM host_samples WHERE ts < ?", (raw_cutoff,))
            self._conn.execute("DELETE FROM orca_samples WHERE ts < ?", (raw_cutoff,))
            self._conn.execute("DELETE FROM host_samples_1m WHERE ts_min < ?", (rollup_cutoff,))
            self._conn.execute("DELETE FROM events WHERE ts < ?", (events_cutoff,))
            self._conn.commit()
