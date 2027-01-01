"""Linux control-plane actions, allowlisted log tailing, and cached storage breakdown."""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import time
import uuid
from collections.abc import Callable
from pathlib import Path

import psutil

from app.adapters.psutil_host import _PROTECTED_PROCESS_NAMES
from app.domain.models import (
    ActionResult,
    LogsResponse,
    StorageBreakdownResponse,
    StorageEntry,
    utc_now,
)

_BYTES_PER_MIB = 1024 * 1024
_STORAGE_CACHE_TTL_S = 600.0
_MAX_LOG_LINES = 200
_ORCA_SUPERVISED_UNIT = "orca-serve.service"

_LOG_UNIT_ALLOWLIST: dict[str, str] = {
    "console": "orca-remote-console.service",
    "orca-serve": _ORCA_SUPERVISED_UNIT,
}


def _parse_human_size_to_bytes(raw: str) -> int:
    """Parse human-readable size strings like '1.5GB', '240MB', '512kB' into bytes."""
    text = raw.strip()
    if not text or text == "0B":
        return 0
    units = (
        ("TB", 1024**4),
        ("GB", 1024**3),
        ("MB", 1024**2),
        ("KB", 1024),
        ("kB", 1000),
        ("B", 1),
    )
    for suffix, mult in units:
        if text.endswith(suffix):
            num_part = text[: -len(suffix)].strip()
            try:
                return max(0, int(float(num_part) * mult))
            except ValueError:
                return 0
    return 0


def _dir_size_bytes_sync(path: Path) -> int:
    """Compute directory size recursively without following symlinks."""
    if not path.exists():
        return 0
    if path.is_file():
        try:
            return path.stat().st_size
        except OSError:
            return 0
    total = 0
    stack = [path]
    while stack:
        current = stack.pop()
        try:
            with os.scandir(current) as it:
                for entry in it:
                    try:
                        if entry.is_symlink():
                            continue
                        if entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_size
                        elif entry.is_dir(follow_symlinks=False):
                            stack.append(Path(entry.path))
                    except OSError:
                        continue
        except OSError:
            continue
    return total


class LinuxActionsExecutor:
    """Guarded `IActionExecutor` implementation for Linux hosts."""

    def __init__(
        self,
        *,
        orca_bin: str = "orca",
        command_timeout_s: float = 10.0,
        storage_cache_ttl_s: float = _STORAGE_CACHE_TTL_S,
        clock: Callable[[], float] = time.monotonic,
        home_dir: Path | None = None,
    ) -> None:
        self._orca_bin = orca_bin
        self._command_timeout_s = command_timeout_s
        self._storage_cache_ttl_s = storage_cache_ttl_s
        self._clock = clock
        self._home_dir = home_dir or Path.home()

        self._storage_lock = asyncio.Lock()
        self._storage_cache: StorageBreakdownResponse | None = None
        self._storage_cached_at: float | None = None

    async def _run_exec(
        self, *args: str, timeout_s: float | None = None
    ) -> tuple[int, str, str]:
        """Run a subprocess without shell interpolation and return `(rc, stdout, stderr)`."""
        proc = await asyncio.create_subprocess_exec(
            *args,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        timeout = self._command_timeout_s if timeout_s is None else timeout_s
        try:
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        except TimeoutError:
            proc.kill()
            await proc.wait()
            raise
        return (
            proc.returncode if proc.returncode is not None else -1,
            stdout.decode("utf-8", errors="replace"),
            stderr.decode("utf-8", errors="replace"),
        )

    async def run_automation(self, automation_id: str) -> ActionResult:
        """Trigger an Orca automation by UUID via `orca automations run <id> --json`."""
        cleaned = automation_id.strip()
        try:
            parsed_uuid = str(uuid.UUID(cleaned))
        except ValueError:
            return ActionResult(
                ok=False,
                message="Invalid automation ID: must be a valid UUID",
                detail={"automation_id": automation_id, "reason": "invalid_id"},
            )

        orca_path = shutil.which(self._orca_bin)
        if orca_path is None:
            return ActionResult(
                ok=False,
                message="Orca CLI binary not found on host",
                detail={"automation_id": parsed_uuid, "reason": "cli_missing"},
            )

        try:
            rc, stdout, stderr = await self._run_exec(
                orca_path, "automations", "run", parsed_uuid, "--json"
            )
        except TimeoutError:
            return ActionResult(
                ok=False,
                message="Automation trigger timed out",
                detail={"automation_id": parsed_uuid, "reason": "timeout"},
            )
        except OSError as exc:
            return ActionResult(
                ok=False,
                message=f"Failed to run automation: {exc}",
                detail={"automation_id": parsed_uuid, "reason": "exec_error"},
            )

        if rc != 0:
            err = stderr.strip() or stdout.strip() or f"exit code {rc}"
            return ActionResult(
                ok=False,
                message=f"Automation run failed: {err}",
                detail={"automation_id": parsed_uuid, "returncode": rc, "reason": "cli_error"},
            )

        run_id: str | None = None
        try:
            payload = json.loads(stdout)
            result = payload.get("result") if isinstance(payload, dict) else None
            if isinstance(result, dict) and result.get("runId"):
                run_id = str(result["runId"])
        except json.JSONDecodeError:
            pass

        return ActionResult(
            ok=True,
            message="Automation started",
            detail={"automation_id": parsed_uuid, "run_id": run_id},
        )

    async def terminate_process(self, pid: int) -> ActionResult:
        """Send SIGTERM to a user-owned process after UID and protected-PID checks."""
        if pid <= 1:
            return ActionResult(
                ok=False,
                message="Protected system process (PID <= 1)",
                detail={"pid": pid, "reason": "protected"},
            )
        if pid == os.getpid():
            return ActionResult(
                ok=False,
                message="Protected system process: cannot end console backend",
                detail={"pid": pid, "reason": "protected"},
            )

        current_uid = os.getuid() if hasattr(os, "getuid") else None

        def _check_and_terminate() -> ActionResult:
            try:
                proc = psutil.Process(pid)
                name = proc.name()
                ppid = proc.ppid()
                uids = proc.uids()
            except psutil.NoSuchProcess:
                return ActionResult(
                    ok=False,
                    message=f"Process {pid} not found",
                    detail={"pid": pid, "reason": "not_found"},
                )
            except psutil.AccessDenied:
                return ActionResult(
                    ok=False,
                    message=f"Access denied for process {pid}",
                    detail={"pid": pid, "reason": "uid_mismatch"},
                )

            if current_uid is not None and uids is not None and int(uids.real) != current_uid:
                return ActionResult(
                    ok=False,
                    message=f"Process {pid} belongs to another user (UID {uids.real})",
                    detail={"pid": pid, "name": name, "reason": "uid_mismatch"},
                )

            if pid == 2 or ppid == 2 or name in _PROTECTED_PROCESS_NAMES:
                return ActionResult(
                    ok=False,
                    message=f"Protected system process: {name} (PID {pid})",
                    detail={"pid": pid, "name": name, "reason": "protected"},
                )

            try:
                proc.terminate()
            except psutil.NoSuchProcess:
                return ActionResult(
                    ok=False,
                    message=f"Process {pid} exited before termination",
                    detail={"pid": pid, "name": name, "reason": "not_found"},
                )
            except psutil.AccessDenied:
                return ActionResult(
                    ok=False,
                    message=f"Permission denied ending process {pid}",
                    detail={"pid": pid, "name": name, "reason": "uid_mismatch"},
                )

            return ActionResult(
                ok=True,
                message="Process ended",
                detail={"pid": pid, "name": name, "signal": "SIGTERM"},
            )

        return await asyncio.to_thread(_check_and_terminate)

    async def restart_orca(self) -> ActionResult:
        """Restart `orca-serve.service` via `systemd --user` only when supervised."""
        systemctl_bin = shutil.which("systemctl")
        if systemctl_bin is None:
            return ActionResult(
                ok=False,
                message="systemctl is not available on this host",
                detail={"mode": "unsupervised", "reason": "systemctl_missing"},
            )

        try:
            rc, stdout, _ = await self._run_exec(
                systemctl_bin, "--user", "is-active", _ORCA_SUPERVISED_UNIT
            )
        except (TimeoutError, OSError) as exc:
            return ActionResult(
                ok=False,
                message=f"Unable to check systemd --user unit status: {exc}",
                detail={"mode": "unsupervised", "reason": "check_failed"},
            )

        if rc != 0 or stdout.strip().lower() != "active":
            return ActionResult(
                ok=False,
                message=(
                    "Orca is running under Orca Desktop or not supervised by systemd --user "
                    f"({_ORCA_SUPERVISED_UNIT}); restart it from Orca Desktop instead"
                ),
                detail={
                    "mode": "desktop_or_unsupervised",
                    "unit": _ORCA_SUPERVISED_UNIT,
                    "reason": "desktop_or_unsupervised",
                },
            )

        try:
            restart_rc, _, restart_err = await self._run_exec(
                systemctl_bin, "--user", "restart", _ORCA_SUPERVISED_UNIT
            )
        except (TimeoutError, OSError) as exc:
            return ActionResult(
                ok=False,
                message=f"Failed to restart {_ORCA_SUPERVISED_UNIT}: {exc}",
                detail={"mode": "systemd-user", "unit": _ORCA_SUPERVISED_UNIT, "reason": "failed"},
            )

        if restart_rc != 0:
            return ActionResult(
                ok=False,
                message=f"Restart failed: {restart_err.strip() or f'exit code {restart_rc}'}",
                detail={"mode": "systemd-user", "unit": _ORCA_SUPERVISED_UNIT, "reason": "failed"},
            )

        return ActionResult(
            ok=True,
            message="Orca restarted",
            detail={"mode": "systemd-user", "unit": _ORCA_SUPERVISED_UNIT},
        )

    async def read_logs(self, source: str, lines: int = 150) -> LogsResponse:
        """Tail allowlisted `journalctl --user` units or Orca log files on demand."""
        cleaned = source.strip()
        clamped_lines = max(1, min(int(lines), _MAX_LOG_LINES))

        if cleaned == "orca":
            log_file = self._find_latest_orca_log()
            if log_file is not None:
                return await asyncio.to_thread(
                    self._tail_file_sync, cleaned, log_file, clamped_lines
                )
            unit = _ORCA_SUPERVISED_UNIT
        elif cleaned in _LOG_UNIT_ALLOWLIST:
            unit = _LOG_UNIT_ALLOWLIST[cleaned]
        else:
            allowed = ", ".join(sorted([*_LOG_UNIT_ALLOWLIST.keys(), "orca"]))
            raise ValueError(f"Unsupported log source {cleaned!r}; allowed: {allowed}")

        journalctl_bin = shutil.which("journalctl")
        if journalctl_bin is None:
            return LogsResponse(
                source=cleaned,
                unit=unit,
                lines=[],
                line_count=0,
                truncated=False,
                collected_at=utc_now(),
            )

        try:
            rc, stdout, _ = await self._run_exec(
                journalctl_bin,
                "--user",
                "-u",
                unit,
                "-n",
                str(clamped_lines),
                "--no-pager",
                "-o",
                "short-iso",
            )
        except (TimeoutError, OSError):
            return LogsResponse(
                source=cleaned,
                unit=unit,
                lines=[],
                line_count=0,
                truncated=False,
                collected_at=utc_now(),
            )

        raw_lines = stdout.splitlines() if rc == 0 else []
        return LogsResponse(
            source=cleaned,
            unit=unit,
            lines=raw_lines,
            line_count=len(raw_lines),
            truncated=len(raw_lines) >= clamped_lines,
            collected_at=utc_now(),
        )

    def _find_latest_orca_log(self) -> Path | None:
        candidates = [
            self._home_dir / ".config" / "orca" / "logs",
            self._home_dir / ".local" / "share" / "orca" / "logs",
        ]
        newest: tuple[float, Path] | None = None
        for directory in candidates:
            if not directory.is_dir():
                continue
            for file_path in directory.glob("*.log"):
                try:
                    mtime = file_path.stat().st_mtime
                except OSError:
                    continue
                if newest is None or mtime > newest[0]:
                    newest = (mtime, file_path)
        return newest[1] if newest is not None else None

    def _tail_file_sync(self, source: str, file_path: Path, max_lines: int) -> LogsResponse:
        try:
            all_lines = file_path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return LogsResponse(
                source=source,
                unit=str(file_path.name),
                lines=[],
                line_count=0,
                truncated=False,
                collected_at=utc_now(),
            )
        tailed = all_lines[-max_lines:]
        return LogsResponse(
            source=source,
            unit=str(file_path.name),
            lines=tailed,
            line_count=len(tailed),
            truncated=len(all_lines) > max_lines,
            collected_at=utc_now(),
        )

    async def get_storage_breakdown(self) -> StorageBreakdownResponse:
        """Compute or return 10-minute cached disk usage for worktrees, Projects, and Docker."""
        now = self._clock()
        if (
            self._storage_cache is not None
            and self._storage_cached_at is not None
            and (now - self._storage_cached_at) < self._storage_cache_ttl_s
        ):
            return self._storage_cache.model_copy(update={"cached": True})

        async with self._storage_lock:
            now = self._clock()
            if (
                self._storage_cache is not None
                and self._storage_cached_at is not None
                and (now - self._storage_cached_at) < self._storage_cache_ttl_s
            ):
                return self._storage_cache.model_copy(update={"cached": True})

            worktrees_dir = self._home_dir / "orca" / "workspaces"
            if not worktrees_dir.exists():
                worktrees_dir = self._home_dir / "orca"
            projects_dir = self._home_dir / "Projects"

            wt_bytes, proj_bytes = await asyncio.gather(
                asyncio.to_thread(_dir_size_bytes_sync, worktrees_dir),
                asyncio.to_thread(_dir_size_bytes_sync, projects_dir),
            )
            docker_bytes = await self._read_docker_storage_bytes()

            entries = [
                StorageEntry(
                    label="Orca Worktrees",
                    path=str(worktrees_dir),
                    size_bytes=wt_bytes,
                    size_mb=round(wt_bytes / _BYTES_PER_MIB, 1),
                ),
                StorageEntry(
                    label="Projects",
                    path=str(projects_dir),
                    size_bytes=proj_bytes,
                    size_mb=round(proj_bytes / _BYTES_PER_MIB, 1),
                ),
                StorageEntry(
                    label="Docker",
                    path="docker system df",
                    size_bytes=docker_bytes,
                    size_mb=round(docker_bytes / _BYTES_PER_MIB, 1),
                ),
            ]
            total_bytes = sum(e.size_bytes for e in entries)
            fresh = StorageBreakdownResponse(
                entries=entries,
                total_bytes=total_bytes,
                cached=False,
                collected_at=utc_now(),
            )
            self._storage_cache = fresh
            self._storage_cached_at = self._clock()
            return fresh

    async def _read_docker_storage_bytes(self) -> int:
        docker_bin = shutil.which("docker")
        if docker_bin is None:
            return 0
        try:
            rc, stdout, _ = await self._run_exec(
                docker_bin, "system", "df", "--format", "{{.Size}}", timeout_s=5.0
            )
        except (TimeoutError, OSError):
            return 0
        if rc != 0:
            return 0
        return sum(_parse_human_size_to_bytes(line) for line in stdout.splitlines() if line.strip())
