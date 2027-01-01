"""Host telemetry and watched systemd service adapter using psutil and nvidia-smi."""

from __future__ import annotations

import asyncio
import os
import shutil
import time
from collections.abc import Sequence
from pathlib import Path

import psutil

from app.config import Settings
from app.domain.models import (
    CollectorMeta,
    GpuMetrics,
    HostSnapshot,
    ProcessInfo,
    ServicesSnapshot,
    ServiceState,
    ServiceStatus,
    utc_now,
)

_MIB = 1024 * 1024
_PREFERRED_TEMP_SENSORS = (
    "coretemp",
    "k10temp",
    "zenpower",
    "cpu_thermal",
    "nvme",
    "acpitz",
)
_PROTECTED_PROCESS_NAMES = frozenset(
    {
        "systemd",
        "init",
        "tailscaled",
        "gdm",
        "gdm3",
        "gdm-session-worker",
        "gnome-shell",
        "Xorg",
        "Xwayland",
        "lightdm",
        "sddm",
        "cosmic-comp",
        "cosmic-session",
    }
)
_PCI_DEVICES_DIR = Path("/sys/bus/pci/devices")
_THERMAL_DIR = Path("/sys/class/thermal")


def _clamp_pct(value: float) -> float:
    return round(min(max(float(value), 0.0), 100.0), 1)


def _parse_optional_float(raw: str) -> float | None:
    text = raw.strip()
    if not text or text.startswith("["):
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _read_temperature_c() -> float | None:
    temps: list[float] = []
    try:
        sensors = psutil.sensors_temperatures(fahrenheit=False) or {}
    except (AttributeError, OSError):
        sensors = {}

    for key in _PREFERRED_TEMP_SENSORS:
        for entry in sensors.get(key, ()):
            if entry.current is not None and 0.0 < entry.current < 150.0:
                temps.append(float(entry.current))
    if not temps:
        for entries in sensors.values():
            for entry in entries:
                if entry.current is not None and 0.0 < entry.current < 150.0:
                    temps.append(float(entry.current))

    if not temps and _THERMAL_DIR.is_dir():
        for temp_file in _THERMAL_DIR.glob("thermal_zone*/temp"):
            try:
                raw_milli = float(temp_file.read_text(encoding="utf-8").strip())
                celsius = raw_milli / 1000.0
                if 0.0 < celsius < 150.0:
                    temps.append(celsius)
            except (OSError, ValueError):
                continue

    return round(max(temps), 1) if temps else None


def _read_power() -> tuple[float | None, bool]:
    try:
        batt = psutil.sensors_battery()
    except (AttributeError, OSError):
        return None, True
    if batt is None:
        return None, True
    battery_pct = _clamp_pct(batt.percent)
    on_ac = True if batt.power_plugged is None else bool(batt.power_plugged)
    return battery_pct, on_ac


def _read_top_processes(limit: int = 10) -> list[ProcessInfo]:
    current_uid = os.getuid() if hasattr(os, "getuid") else None
    procs: list[ProcessInfo] = []
    attrs = ["pid", "ppid", "name", "username", "cpu_percent", "memory_info", "uids"]
    for proc in psutil.process_iter(attrs):
        try:
            info = proc.info
            pid = int(info["pid"])
            if pid < 1:
                continue
            name = str(info.get("name") or f"pid-{pid}")
            ppid = info.get("ppid")
            mem_info = info.get("memory_info")
            ram_mb = round(mem_info.rss / _MIB, 1) if mem_info is not None else 0.0
            cpu_pct = round(max(0.0, float(info.get("cpu_percent") or 0.0)), 1)
            uids = info.get("uids")
            uid_mismatch = (
                current_uid is not None and uids is not None and int(uids.real) != current_uid
            )
            is_kernel_thread = pid == 2 or ppid == 2
            protected = (
                pid == 1
                or is_kernel_thread
                or uid_mismatch
                or name in _PROTECTED_PROCESS_NAMES
            )
            procs.append(
                ProcessInfo(
                    pid=pid,
                    name=name,
                    username=info.get("username"),
                    cpu_pct=cpu_pct,
                    ram_mb=max(0.0, ram_mb),
                    protected=protected,
                )
            )
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            continue

    procs.sort(key=lambda item: (item.ram_mb, item.cpu_pct), reverse=True)
    return procs[:limit]


def _sample_psutil_sync() -> dict[str, object]:
    cpu_pct = _clamp_pct(psutil.cpu_percent(interval=None))
    try:
        raw_load = os.getloadavg()
        load_avg = (round(raw_load[0], 2), round(raw_load[1], 2), round(raw_load[2], 2))
    except (AttributeError, OSError):
        load_avg = (0.0, 0.0, 0.0)

    vm = psutil.virtual_memory()
    swap = psutil.swap_memory()
    disk = psutil.disk_usage("/")
    net = psutil.net_io_counters()
    temp_c = _read_temperature_c()
    battery_pct, on_ac = _read_power()
    top_processes = _read_top_processes(limit=10)

    return {
        "cpu_pct": cpu_pct,
        "load_avg": load_avg,
        "ram_pct": _clamp_pct(vm.percent),
        "ram_used_mb": max(0, int(vm.used // _MIB)),
        "ram_total_mb": max(0, int(vm.total // _MIB)),
        "swap_pct": _clamp_pct(swap.percent),
        "disk_pct": _clamp_pct(disk.percent),
        "net_rx_bytes": max(0, int(net.bytes_recv)) if net is not None else 0,
        "net_tx_bytes": max(0, int(net.bytes_sent)) if net is not None else 0,
        "temp_c": temp_c,
        "battery_pct": battery_pct,
        "on_ac": on_ac,
        "top_processes": top_processes,
    }


def _is_nvidia_dgpu_suspended(pci_dir: Path = _PCI_DEVICES_DIR) -> bool:
    """Return True if NVIDIA PCI device(s) exist and all are runtime-suspended."""
    if not pci_dir.is_dir():
        return False
    nvidia_statuses: list[str] = []
    for dev in pci_dir.iterdir():
        vendor_file = dev / "vendor"
        status_file = dev / "power" / "runtime_status"
        try:
            if vendor_file.read_text(encoding="utf-8").strip().lower() == "0x10de":
                status = status_file.read_text(encoding="utf-8").strip().lower()
                nvidia_statuses.append(status)
        except OSError:
            continue
    return bool(nvidia_statuses) and all(s == "suspended" for s in nvidia_statuses)


def _map_service_state(raw_state: str) -> ServiceState:
    normalized = raw_state.strip().lower()
    if normalized == "active":
        return "active"
    if normalized == "failed":
        return "failed"
    if normalized in {"inactive", "deactivating"}:
        return "inactive"
    return "unknown"


class HostCollector:
    """IHostMetricsReader implementation backed by psutil, nvidia-smi, and systemctl."""

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        gpu_poll_interval_s: float | None = None,
        service_poll_interval_s: float | None = None,
        command_timeout_s: float = 3.0,
    ) -> None:
        self._gpu_poll_interval_s = (
            gpu_poll_interval_s
            if gpu_poll_interval_s is not None
            else (settings.gpu_poll_interval_s if settings is not None else 30.0)
        )
        self._service_poll_interval_s = (
            service_poll_interval_s
            if service_poll_interval_s is not None
            else (settings.service_poll_interval_s if settings is not None else 30.0)
        )
        self._command_timeout_s = command_timeout_s

        self._last_gpu_poll_mono: float | None = None
        self._cached_gpu: GpuMetrics | None = None

        self._last_service_poll_mono: float | None = None
        self._cached_service_names: tuple[str, ...] = ()
        self._cached_services: ServicesSnapshot | None = None

        # Prime non-blocking CPU percent counter so subsequent samples return real deltas.
        psutil.cpu_percent(interval=None)

    async def read_host_metrics(self) -> HostSnapshot:
        """Sample host metrics via psutil and poll NVIDIA GPU every 30s when active."""
        sample, gpu = await asyncio.gather(
            asyncio.to_thread(_sample_psutil_sync),
            self._poll_gpu_if_due(),
        )
        return HostSnapshot(
            **sample,
            gpu=gpu,
            meta=CollectorMeta(collected_at=utc_now(), stale=False),
        )

    async def read_watched_services(self, services: Sequence[str]) -> ServicesSnapshot:
        """Check configured systemd units via `systemctl is-active` (cached per 30s)."""
        names = tuple(item.strip() for item in services if item.strip())
        if not names:
            return ServicesSnapshot(services=[], meta=CollectorMeta(collected_at=utc_now()))

        now_mono = time.monotonic()
        if (
            self._cached_services is not None
            and self._cached_service_names == names
            and self._last_service_poll_mono is not None
            and (now_mono - self._last_service_poll_mono) < self._service_poll_interval_s
        ):
            return self._cached_services

        systemctl_bin = shutil.which("systemctl")
        if systemctl_bin is None:
            snapshot = ServicesSnapshot(
                services=[ServiceStatus(name=n, status="unknown", active=False) for n in names],
                meta=CollectorMeta(collected_at=utc_now(), error="systemctl not found"),
            )
            self._update_service_cache(names, snapshot, now_mono)
            return snapshot

        try:
            proc = await asyncio.create_subprocess_exec(
                systemctl_bin,
                "is-active",
                *names,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=self._command_timeout_s)
            lines = stdout.decode("utf-8", errors="replace").splitlines()
            statuses: list[ServiceStatus] = []
            for idx, unit_name in enumerate(names):
                raw = lines[idx] if idx < len(lines) else "unknown"
                state = _map_service_state(raw)
                statuses.append(
                    ServiceStatus(name=unit_name, status=state, active=(state == "active"))
                )
            snapshot = ServicesSnapshot(
                services=statuses,
                meta=CollectorMeta(collected_at=utc_now(), stale=False),
            )
        except (TimeoutError, OSError) as exc:
            snapshot = ServicesSnapshot(
                services=[ServiceStatus(name=n, status="unknown", active=False) for n in names],
                meta=CollectorMeta(collected_at=utc_now(), stale=True, error=str(exc)),
            )

        self._update_service_cache(names, snapshot, now_mono)
        return snapshot

    def _update_service_cache(
        self, names: tuple[str, ...], snapshot: ServicesSnapshot, now_mono: float
    ) -> None:
        self._cached_service_names = names
        self._cached_services = snapshot
        self._last_service_poll_mono = now_mono

    async def _poll_gpu_if_due(self) -> GpuMetrics | None:
        now_mono = time.monotonic()
        if (
            self._last_gpu_poll_mono is not None
            and (now_mono - self._last_gpu_poll_mono) < self._gpu_poll_interval_s
        ):
            return self._cached_gpu

        self._last_gpu_poll_mono = now_mono
        if _is_nvidia_dgpu_suspended():
            self._cached_gpu = None
            return None

        nvidia_smi = shutil.which("nvidia-smi")
        if nvidia_smi is None:
            self._cached_gpu = None
            return None

        try:
            proc = await asyncio.create_subprocess_exec(
                nvidia_smi,
                "--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu",
                "--format=csv,noheader,nounits",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=self._command_timeout_s)
        except (TimeoutError, OSError):
            self._cached_gpu = None
            return None

        if proc.returncode != 0:
            self._cached_gpu = None
            return None

        self._cached_gpu = _parse_nvidia_smi_output(stdout.decode("utf-8", errors="replace"))
        return self._cached_gpu


def _parse_nvidia_smi_output(output: str) -> GpuMetrics | None:
    for line in output.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        parts = [part.strip() for part in stripped.split(",")]
        if len(parts) < 4:
            continue
        gpu_pct = _parse_optional_float(parts[0])
        vram_used = _parse_optional_float(parts[1])
        vram_total = _parse_optional_float(parts[2])
        gpu_temp = _parse_optional_float(parts[3])
        if gpu_pct is None or vram_used is None or vram_total is None:
            return None
        return GpuMetrics(
            gpu_pct=_clamp_pct(gpu_pct),
            vram_used_mb=max(0, int(round(vram_used))),
            vram_total_mb=max(0, int(round(vram_total))),
            gpu_temp_c=round(gpu_temp, 1) if gpu_temp is not None else None,
        )
    return None
