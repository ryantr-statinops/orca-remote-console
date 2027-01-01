"""Unit tests for HostCollector, FakeHostReader, AlertEngine, and NoOpNotifier."""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from pathlib import Path
from unittest.mock import patch

from app.adapters.psutil_host import (
    HostCollector,
    _is_nvidia_dgpu_suspended,
    _parse_nvidia_smi_output,
)
from app.application.alert_engine import AlertEngine, NoOpNotifier
from app.domain.models import (
    AlertEvent,
    HistoryRange,
    HostSample,
    HostSnapshot,
    MetricsHistoryResponse,
    OrcaAutomation,
    OrcaFleetSnapshot,
    OrcaRuntimeStatus,
    OrcaSample,
    ServicesSnapshot,
    ServiceStatus,
)
from app.domain.ports import IHostMetricsReader, INotifier, ITelemetryRepository


class FakeHostReader:
    """In-memory IHostMetricsReader for deterministic AlertEngine tests."""

    def __init__(
        self,
        host: HostSnapshot | None = None,
        services: ServicesSnapshot | None = None,
    ) -> None:
        self.host = host or _make_host()
        self.services = services or ServicesSnapshot()

    async def read_host_metrics(self) -> HostSnapshot:
        return self.host

    async def read_watched_services(self, services: Sequence[str]) -> ServicesSnapshot:
        wanted = set(services)
        return ServicesSnapshot(
            services=[svc for svc in self.services.services if svc.name in wanted]
        )


class FakeTelemetryRepo:
    """In-memory ITelemetryRepository stub supporting alert persistence and resolution."""

    def __init__(self) -> None:
        self.events: list[AlertEvent] = []
        self._next_id = 1

    async def check_health(self) -> tuple[bool, bool]:
        return True, True

    async def save_host_sample(self, sample: HostSample) -> None:
        return None

    async def save_orca_sample(self, sample: OrcaSample) -> None:
        return None

    async def get_history(self, range_key: HistoryRange) -> MetricsHistoryResponse:
        return MetricsHistoryResponse(range=range_key, resolution_s=5)

    async def save_alert_event(self, event: AlertEvent) -> AlertEvent:
        stored = event.model_copy(update={"id": self._next_id})
        self._next_id += 1
        self.events.append(stored)
        return stored

    async def list_recent_events(self, limit: int = 50) -> list[AlertEvent]:
        return list(reversed(self.events))[:limit]

    async def ack_event(self, event_id: int, acked_at: int) -> AlertEvent | None:
        for idx, ev in enumerate(self.events):
            if ev.id == event_id:
                updated = ev.model_copy(update={"acked": True, "acked_at": acked_at})
                self.events[idx] = updated
                return updated
        return None

    async def resolve_event(self, event_id: int, resolved_at: int) -> AlertEvent | None:
        for idx, ev in enumerate(self.events):
            if ev.id == event_id:
                updated = ev.model_copy(update={"resolved_at": resolved_at})
                self.events[idx] = updated
                return updated
        return None

    async def prune_and_rollup(self, now_ts: int) -> None:
        return None


class RecordingNotifier:
    """INotifier test double recording dispatched critical alerts."""

    def __init__(self) -> None:
        self.notified: list[AlertEvent] = []

    async def notify(self, event: AlertEvent) -> bool:
        self.notified.append(event)
        return True


def _make_host(
    *,
    ram_pct: float = 40.0,
    temp_c: float | None = 55.0,
    disk_pct: float = 45.0,
    battery_pct: float | None = 90.0,
    on_ac: bool = True,
) -> HostSnapshot:
    return HostSnapshot(
        cpu_pct=15.0,
        load_avg=(0.5, 0.4, 0.3),
        ram_pct=ram_pct,
        ram_used_mb=int(16384 * (ram_pct / 100.0)),
        ram_total_mb=16384,
        swap_pct=0.0,
        disk_pct=disk_pct,
        temp_c=temp_c,
        battery_pct=battery_pct,
        on_ac=on_ac,
    )


def test_ports_protocol_conformance() -> None:
    """HostCollector, FakeHostReader, FakeTelemetryRepo, and NoOpNotifier satisfy ports."""
    assert isinstance(HostCollector(), IHostMetricsReader)
    assert isinstance(FakeHostReader(), IHostMetricsReader)
    assert isinstance(FakeTelemetryRepo(), ITelemetryRepository)
    assert isinstance(NoOpNotifier(), INotifier)
    assert isinstance(RecordingNotifier(), INotifier)


def test_alert_engine_hysteresis_and_resolution() -> None:
    """RAM critical stays active across hysteresis band (85-90%) and resolves at <= 85%."""

    async def _run() -> None:
        repo = FakeTelemetryRepo()
        notifier = RecordingNotifier()
        reader = FakeHostReader(host=_make_host(ram_pct=92.0))
        engine = AlertEngine(repo=repo, notifier=notifier, cooldown_s=300)

        # Trigger at 92%
        fired = await engine.evaluate(host=await reader.read_host_metrics(), now_ts=1000)
        assert len(fired) == 1
        assert fired[0].rule_id == "ram_critical"
        assert fired[0].severity == "critical"
        assert len(notifier.notified) == 1
        assert engine.is_rule_active("ram_critical")

        # Drop into hysteresis band (88%): stays active, no new event, not resolved
        reader.host = _make_host(ram_pct=88.0)
        fired = await engine.evaluate(host=await reader.read_host_metrics(), now_ts=1010)
        assert fired == []
        assert engine.is_rule_active("ram_critical")
        assert repo.events[0].resolved_at is None

        # Drop to recovery threshold (84% <= 85%): resolves
        reader.host = _make_host(ram_pct=84.0)
        fired = await engine.evaluate(host=await reader.read_host_metrics(), now_ts=1020)
        assert fired == []
        assert not engine.is_rule_active("ram_critical")
        assert repo.events[0].resolved_at == 1020
        assert len(engine.resolved_events) == 1

    asyncio.run(_run())


def test_alert_engine_cooldown_anti_spam() -> None:
    """Resolved rule cannot re-fire within cooldown_s, but fires once cooldown expires."""

    async def _run() -> None:
        repo = FakeTelemetryRepo()
        reader = FakeHostReader(host=_make_host(temp_c=88.0))
        engine = AlertEngine(repo=repo, cooldown_s=300)

        # Initial fire at t=1000
        fired = await engine.evaluate(host=await reader.read_host_metrics(), now_ts=1000)
        assert [e.rule_id for e in fired] == ["thermal_warning"]

        # Recover at t=1030
        reader.host = _make_host(temp_c=78.0)
        await engine.evaluate(host=await reader.read_host_metrics(), now_ts=1030)
        assert not engine.is_rule_active("thermal_warning")

        # Spike again at t=1150 (within 300s cooldown from t=1000) -> suppressed
        reader.host = _make_host(temp_c=89.0)
        fired = await engine.evaluate(host=await reader.read_host_metrics(), now_ts=1150)
        assert fired == []
        assert not engine.is_rule_active("thermal_warning")

        # Still spiking at t=1300 (cooldown elapsed) -> fires again
        fired = await engine.evaluate(host=await reader.read_host_metrics(), now_ts=1300)
        assert len(fired) == 1
        assert fired[0].rule_id == "thermal_warning"
        assert len(repo.events) == 2

    asyncio.run(_run())


def test_alert_engine_services_orca_and_persistence_hydration() -> None:
    """Service/Orca rules fire & resolve, and hydration restores state across restarts."""

    async def _run() -> None:
        repo = FakeTelemetryRepo()
        notifier = RecordingNotifier()
        reader = FakeHostReader(
            host=_make_host(disk_pct=88.0, on_ac=False, battery_pct=25.0),
            services=ServicesSnapshot(
                services=[
                    ServiceStatus(name="docker", status="failed", active=False),
                    ServiceStatus(name="tailscaled", status="active", active=True),
                ]
            ),
        )
        orca = OrcaFleetSnapshot(
            status=OrcaRuntimeStatus(reachable=False),
            automations=[OrcaAutomation(id="auto-1", name="nightly", last_status="failed")],
        )

        engine = AlertEngine(repo=repo, notifier=notifier, cooldown_s=600)
        fired = await engine.evaluate(
            host=await reader.read_host_metrics(),
            services=await reader.read_watched_services(["docker", "tailscaled"]),
            orca=orca,
            now_ts=2000,
        )
        fired_rules = {e.rule_id for e in fired}
        assert fired_rules == {
            "disk_warning",
            "power_battery_warning",
            "service_failed:docker",
            "orca_unreachable",
            "automation_failed:auto-1",
        }
        # Warning-only alerts do not invoke critical INotifier
        assert notifier.notified == []
        assert await NoOpNotifier().notify(fired[0]) is False

        # Simulate backend restart: new AlertEngine hydrated from persisted repo events
        restarted_engine = AlertEngine(repo=repo, cooldown_s=600)
        await restarted_engine.hydrate()
        assert restarted_engine.is_rule_active("service_failed:docker")
        assert restarted_engine.is_rule_active("orca_unreachable")

        # Duplicate evaluation after restart does not spam
        re_fired = await restarted_engine.evaluate(
            host=await reader.read_host_metrics(),
            services=await reader.read_watched_services(["docker", "tailscaled"]),
            orca=orca,
            now_ts=2010,
        )
        assert re_fired == []

        # Recover service & Orca -> resolves persisted events
        reader.services = ServicesSnapshot(
            services=[ServiceStatus(name="docker", status="active", active=True)]
        )
        orca_ok = OrcaFleetSnapshot(
            status=OrcaRuntimeStatus(reachable=True),
            automations=[OrcaAutomation(id="auto-1", name="nightly", last_status="succeeded")],
        )
        await restarted_engine.evaluate(
            services=await reader.read_watched_services(["docker"]),
            orca=orca_ok,
            now_ts=2020,
        )
        assert not restarted_engine.is_rule_active("service_failed:docker")
        assert not restarted_engine.is_rule_active("orca_unreachable")
        assert not restarted_engine.is_rule_active("automation_failed:auto-1")

    asyncio.run(_run())


def test_nvidia_smi_parsing_and_suspended_dgpu_detection(tmp_path: Path) -> None:
    """nvidia-smi parser handles valid CSV and [N/A] temps; suspended dGPU is detected."""
    parsed = _parse_nvidia_smi_output("34, 1024, 8192, 58\n")
    assert parsed is not None
    assert parsed.gpu_pct == 34.0
    assert parsed.vram_used_mb == 1024
    assert parsed.vram_total_mb == 8192
    assert parsed.gpu_temp_c == 58.0

    parsed_na = _parse_nvidia_smi_output("12, 256, 4096, [N/A]\n")
    assert parsed_na is not None
    assert parsed_na.gpu_temp_c is None
    assert _parse_nvidia_smi_output("") is None

    dev_dir = tmp_path / "0000:01:00.0"
    (dev_dir / "power").mkdir(parents=True)
    (dev_dir / "vendor").write_text("0x10de\n", encoding="utf-8")
    (dev_dir / "power" / "runtime_status").write_text("suspended\n", encoding="utf-8")
    assert _is_nvidia_dgpu_suspended(tmp_path) is True

    (dev_dir / "power" / "runtime_status").write_text("active\n", encoding="utf-8")
    assert _is_nvidia_dgpu_suspended(tmp_path) is False


def test_host_collector_samples_host_and_skips_missing_gpu() -> None:
    """HostCollector returns valid HostSnapshot and auto-skips GPU when nvidia-smi is absent."""

    async def _run() -> None:
        collector = HostCollector(gpu_poll_interval_s=30.0, service_poll_interval_s=30.0)
        with patch("app.adapters.psutil_host.shutil.which", return_value=None):
            snap = await collector.read_host_metrics()
            svc_snap = await collector.read_watched_services(["tailscaled", "docker"])

        assert 0.0 <= snap.cpu_pct <= 100.0
        assert snap.ram_total_mb > 0
        assert len(snap.top_processes) <= 10
        assert snap.gpu is None
        assert snap.meta.stale is False

        assert len(svc_snap.services) == 2
        assert all(s.status == "unknown" for s in svc_snap.services)
        assert svc_snap.meta.error == "systemctl not found"

    asyncio.run(_run())
