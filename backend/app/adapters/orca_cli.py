"""Subprocess adapter for Orca CLI JSON telemetry (`IOrcaClient`)."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Sequence
from contextlib import suppress
from datetime import UTC, datetime
from typing import Any

from app.domain.models import (
    CollectorMeta,
    OrcaAutomation,
    OrcaBotItem,
    OrcaBotSummary,
    OrcaFleetSnapshot,
    OrcaMemorySummary,
    OrcaPort,
    OrcaRuntimeStatus,
    OrcaWorktree,
    utc_now,
)

_BYTES_PER_MIB = 1024 * 1024


class OrcaCliError(RuntimeError):
    """Raised when an Orca CLI command times out, fails, or returns invalid JSON."""


def _bytes_to_mib(value: Any) -> int:
    """Convert a byte count to integer MiB."""
    if not isinstance(value, (int, float)) or value <= 0:
        return 0
    return int(value) // _BYTES_PER_MIB


def _parse_timestamp(value: Any) -> datetime | None:
    """Parse epoch milliseconds/seconds or ISO-8601 strings into UTC datetimes."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        seconds = value / 1000.0 if value > 1e12 else float(value)
        return datetime.fromtimestamp(seconds, tz=UTC)
    if isinstance(value, str) and value.strip():
        try:
            parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
            return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)
        except ValueError:
            return None
    return None


def parse_status(result: dict[str, Any]) -> OrcaRuntimeStatus:
    """Parse `orca status --json` result payload."""
    app = result.get("app") or {}
    runtime = result.get("runtime") or {}
    graph = result.get("graph") or {}
    pid = app.get("pid")
    return OrcaRuntimeStatus(
        app_running=bool(app.get("running", False)),
        app_pid=pid if isinstance(pid, int) else None,
        runtime_state=str(runtime.get("state") or "unknown"),
        reachable=bool(runtime.get("reachable", False)),
        connection_state=runtime.get("connectionState"),
        app_version=runtime.get("appVersion"),
        graph_state=graph.get("state"),
    )


def parse_diagnostics_memory(
    result: dict[str, Any],
) -> tuple[int, int, dict[str, dict[str, Any]]]:
    """Parse `orca diagnostics memory --json` into `(app_mem_mb, total_session_mem_mb, diag_map)`.

    All memory values reported by Orca CLI are in bytes and converted to MiB.
    """
    app = result.get("app") or {}
    raw_app_mem = app.get("memory")
    if isinstance(raw_app_mem, (int, float)):
        app_mem_bytes = int(raw_app_mem)
    elif isinstance(raw_app_mem, dict):
        app_mem_bytes = sum(
            int(v) for v in raw_app_mem.values() if isinstance(v, (int, float))
        )
    else:
        app_mem_bytes = sum(
            int((app.get(part) or {}).get("memory") or 0)
            for part in ("main", "renderer", "other")
        )

    worktrees = result.get("worktrees") or []
    total_session_bytes = 0
    diag_by_id: dict[str, dict[str, Any]] = {}
    for wt in worktrees:
        if not isinstance(wt, dict):
            continue
        wt_id = wt.get("worktreeId")
        mem_bytes = wt.get("memory") or 0
        if isinstance(mem_bytes, (int, float)) and mem_bytes > 0:
            total_session_bytes += int(mem_bytes)
        if wt_id:
            sessions = wt.get("sessions") or []
            diag_by_id[str(wt_id)] = {
                "cpu_pct": float(wt.get("cpu") or 0.0),
                "memory_mb": _bytes_to_mib(mem_bytes),
                "session_count": len(sessions) if isinstance(sessions, list) else 0,
            }

    return _bytes_to_mib(app_mem_bytes), _bytes_to_mib(total_session_bytes), diag_by_id


def parse_worktrees(
    result: dict[str, Any],
    diag_by_id: dict[str, dict[str, Any]] | None = None,
) -> list[OrcaWorktree]:
    """Parse `orca worktree ps --json`, excluding `folder-workspace` and archived entries."""
    diag_map = diag_by_id or {}
    parsed: list[OrcaWorktree] = []
    for wt in result.get("worktrees") or []:
        if not isinstance(wt, dict):
            continue
        if wt.get("workspaceKind") == "folder-workspace" or bool(wt.get("isArchived", False)):
            continue
        wt_id = str(wt.get("worktreeId") or "")
        if not wt_id:
            continue
        diag = diag_map.get(wt_id, {})
        parsed.append(
            OrcaWorktree(
                worktree_id=wt_id,
                repo=str(wt.get("repo") or ""),
                branch=wt.get("branch"),
                display_name=str(wt.get("displayName") or wt.get("repo") or wt_id),
                workspace_status=wt.get("workspaceStatus"),
                last_activity_at=_parse_timestamp(wt.get("lastActivityAt")),
                is_archived=False,
                cpu_pct=max(0.0, float(diag.get("cpu_pct", 0.0))),
                memory_mb=max(0, int(diag.get("memory_mb", 0))),
                session_count=max(0, int(diag.get("session_count", 0))),
            )
        )
    return parsed


def parse_bot_items(
    bot_id: str,
    bot_name: str,
    result: dict[str, Any],
) -> tuple[OrcaBotSummary, list[OrcaBotItem]]:
    """Parse `orca bot item list --bot <name> --json` safely handling empty `counts`."""
    resolved_id = str(result.get("botId") or bot_id)
    resolved_name = str(result.get("botName") or bot_name)
    raw_counts = result.get("counts") or {}
    counts: dict[str, int] = {}
    if isinstance(raw_counts, dict):
        for key, value in raw_counts.items():
            if isinstance(value, (int, float)):
                counts[str(key).replace("_", "-")] = int(value)

    summary = OrcaBotSummary(bot_id=resolved_id, bot_name=resolved_name, counts=counts)
    items: list[OrcaBotItem] = []
    for item in result.get("items") or []:
        if not isinstance(item, dict):
            continue
        item_id = str(item.get("uid") or item.get("id") or "")
        if not item_id:
            continue
        items.append(
            OrcaBotItem(
                id=item_id,
                bot_name=resolved_name,
                title=str(item.get("title") or ""),
                status=str(item.get("status") or "unknown").replace("_", "-"),
                created_at=_parse_timestamp(item.get("createdAt") or item.get("created_at")),
            )
        )
    return summary, items


def parse_automations(result: dict[str, Any]) -> list[OrcaAutomation]:
    """Parse `orca automations list --json` result payload."""
    automations: list[OrcaAutomation] = []
    for item in result.get("automations") or []:
        if not isinstance(item, dict):
            continue
        auto_id = str(item.get("id") or "")
        if not auto_id:
            continue
        automations.append(
            OrcaAutomation(
                id=auto_id,
                name=str(item.get("name") or item.get("title") or auto_id),
                enabled=bool(item.get("enabled", True)),
                schedule=item.get("schedule") or item.get("cron"),
                last_status=item.get("lastStatus") or item.get("last_status"),
                last_run_at=_parse_timestamp(item.get("lastRunAt") or item.get("last_run_at")),
            )
        )
    return automations


def parse_ports(result: dict[str, Any]) -> list[OrcaPort]:
    """Parse `orca ports --all --json` result payload."""
    ports: list[OrcaPort] = []
    for item in result.get("ports") or []:
        if not isinstance(item, dict):
            continue
        port_num = item.get("port")
        if not isinstance(port_num, int) or not (1 <= port_num <= 65535):
            continue
        owner = item.get("owner") or {}
        pid = item.get("pid")
        ports.append(
            OrcaPort(
                port=port_num,
                protocol=str(item.get("protocol") or "tcp"),
                process=item.get("processName") or item.get("process"),
                worktree_id=owner.get("worktreeId") if isinstance(owner, dict) else None,
                pid=pid if isinstance(pid, int) else None,
            )
        )
    return ports


class OrcaCliClient:
    """Async subprocess adapter implementing `IOrcaClient` via `orca ... --json`."""

    def __init__(
        self,
        orca_bin: str = "orca",
        timeout_s: float = 5.0,
        worktree_limit: int = 30,
        target_bots: Sequence[str] | None = None,
    ) -> None:
        self._orca_bin = orca_bin
        self._timeout_s = timeout_s
        self._worktree_limit = worktree_limit
        self._target_bots = tuple(target_bots) if target_bots is not None else None

    async def _run_json(self, *args: str) -> dict[str, Any]:
        """Execute an `orca` CLI command with timeout and parse its JSON `result`."""
        try:
            proc = await asyncio.create_subprocess_exec(
                self._orca_bin,
                *args,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        except OSError as exc:
            raise OrcaCliError(f"Failed to invoke {self._orca_bin}: {exc}") from exc

        try:
            stdout, stderr = await asyncio.wait_for(
                proc.communicate(), timeout=self._timeout_s
            )
        except TimeoutError as exc:
            with suppress(ProcessLookupError):
                proc.kill()
                await proc.wait()
            raise OrcaCliError(
                f"Command '{self._orca_bin} {' '.join(args)}' timed out after {self._timeout_s}s"
            ) from exc

        if proc.returncode != 0:
            err_text = stderr.decode("utf-8", errors="replace").strip()
            raise OrcaCliError(
                f"Command '{self._orca_bin} {' '.join(args)}' exited with {proc.returncode}: "
                f"{err_text or 'unknown error'}"
            )

        try:
            payload = json.loads(stdout.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise OrcaCliError(
                f"Invalid JSON from '{self._orca_bin} {' '.join(args)}': {exc}"
            ) from exc

        if not isinstance(payload, dict) or payload.get("ok") is False:
            raise OrcaCliError(
                f"Orca CLI returned error payload for '{self._orca_bin} {' '.join(args)}'"
            )

        result = payload.get("result")
        return result if isinstance(result, dict) else {}

    async def _fetch_bots_and_items(
        self,
    ) -> tuple[list[OrcaBotSummary], list[OrcaBotItem], dict[str, int]]:
        """Discover bots (or use configured target bots) and aggregate per-bot items."""
        if self._target_bots is not None:
            bot_entries = [{"id": name, "name": name} for name in self._target_bots]
        else:
            bots_res = await self._run_json("bot", "list", "--json")
            bot_entries = [
                b for b in (bots_res.get("bots") or []) if isinstance(b, dict) and b.get("name")
            ]

        if not bot_entries:
            return [], [], {"needs-you": 0, "in-progress": 0, "waiting": 0}

        results = await asyncio.gather(
            *(
                self._run_json("bot", "item", "list", "--bot", str(bot["name"]), "--json")
                for bot in bot_entries
            )
        )

        summaries: list[OrcaBotSummary] = []
        all_items: list[OrcaBotItem] = []
        fleet_counts: dict[str, int] = {"needs-you": 0, "in-progress": 0, "waiting": 0}

        for bot, res in zip(bot_entries, results, strict=True):
            summary, items = parse_bot_items(
                str(bot.get("id") or bot["name"]),
                str(bot["name"]),
                res,
            )
            summaries.append(summary)
            all_items.extend(items)
            for key, count in summary.counts.items():
                fleet_counts[key] = fleet_counts.get(key, 0) + count

        return summaries, all_items, fleet_counts

    async def fetch_fleet_snapshot(self) -> OrcaFleetSnapshot:
        """Collect Orca status, memory, worktrees, bots/items, automations, and ports."""
        (
            status_res,
            diag_res,
            worktree_res,
            bots_bundle,
            auto_res,
            ports_res,
        ) = await asyncio.gather(
            self._run_json("status", "--json"),
            self._run_json("diagnostics", "memory", "--json"),
            self._run_json("worktree", "ps", "--limit", str(self._worktree_limit), "--json"),
            self._fetch_bots_and_items(),
            self._run_json("automations", "list", "--json"),
            self._run_json("ports", "--all", "--json"),
        )

        status = parse_status(status_res)
        app_mem_mb, total_session_mem_mb, diag_by_id = parse_diagnostics_memory(diag_res)
        worktrees = parse_worktrees(worktree_res, diag_by_id=diag_by_id)
        bots, items, item_counts = bots_bundle
        automations = parse_automations(auto_res)
        ports = parse_ports(ports_res)

        return OrcaFleetSnapshot(
            status=status,
            memory=OrcaMemorySummary(
                app_mem_mb=app_mem_mb,
                total_session_mem_mb=total_session_mem_mb,
                worktree_count=len(worktrees),
            ),
            worktrees=worktrees,
            bots=bots,
            items=items,
            item_counts=item_counts,
            automations=automations,
            ports=ports,
            meta=CollectorMeta(collected_at=utc_now(), stale=False, error=None),
        )

    async def is_reachable(self) -> bool:
        """Check whether the Orca runtime is currently reachable."""
        try:
            res = await self._run_json("status", "--json")
        except OrcaCliError:
            return False
        return parse_status(res).reachable
