"""Unit tests for OrcaCliClient JSON parsers, subprocess handling, and CollectOrca cache."""

from __future__ import annotations

import asyncio
import json
from typing import Any

import pytest

from app.adapters.orca_cli import OrcaCliClient, OrcaCliError
from app.application.collect_orca import CollectOrca
from app.domain.models import OrcaFleetSnapshot
from app.domain.ports import IOrcaClient

STATUS_FIXTURE: dict[str, Any] = {
    "id": "local-status",
    "ok": True,
    "result": {
        "app": {"running": True, "pid": 4797},
        "runtime": {
            "state": "ready",
            "reachable": True,
            "connectionState": "connected",
            "appVersion": "1.4.329",
        },
        "graph": {"state": "ready"},
    },
}

DIAGNOSTICS_MEMORY_FIXTURE: dict[str, Any] = {
    "id": "diag-1",
    "ok": True,
    "result": {
        "app": {
            "main": {"cpu": 0.74, "memory": 640438272},
            "renderer": {"cpu": 0.89, "memory": 609792000},
            "other": {"cpu": 0.25, "memory": 462139392},
            "cpu": 1.90,
            "memory": 1712369664,  # 1633 MiB
        },
        "worktrees": [
            {
                "worktreeId": "repo1::/home/user/wt-active",
                "worktreeName": "wt-active",
                "repoName": "orca-remote-console",
                "cpu": 12.5,
                "memory": 536870912,  # 512 MiB
                "sessions": [{"sessionId": "s1"}, {"sessionId": "s2"}],
            },
            {
                "worktreeId": "folder:bots",
                "worktreeName": "HELIO",
                "repoName": "Bots",
                "cpu": 0.0,
                "memory": 268435456,  # 256 MiB
                "sessions": [],
            },
        ],
    },
}

WORKTREE_PS_FIXTURE: dict[str, Any] = {
    "id": "wt-ps-1",
    "ok": True,
    "result": {
        "worktrees": [
            {
                "workspaceKind": "git",
                "worktreeId": "repo1::/home/user/wt-active",
                "repo": "orca-remote-console",
                "branch": "refs/heads/feat/p1-4-orca-collector",
                "displayName": "Feat p1 4 orca",
                "workspaceStatus": "in-progress",
                "lastActivityAt": 1798817022499,
                "isArchived": False,
            },
            {
                "workspaceKind": "git",
                "worktreeId": "repo1::/home/user/wt-archived",
                "repo": "orca-remote-console",
                "branch": "refs/heads/old",
                "displayName": "Old archived",
                "workspaceStatus": "done",
                "lastActivityAt": 1798800000000,
                "isArchived": True,
            },
            {
                "workspaceKind": "folder-workspace",
                "worktreeId": "folder:bots",
                "repo": "Bots",
                "branch": None,
                "displayName": "Bots",
                "workspaceStatus": "active",
                "lastActivityAt": 1798817000000,
                "isArchived": False,
            },
        ],
    },
}

BOT_LIST_FIXTURE: dict[str, Any] = {
    "id": "bot-list-1",
    "ok": True,
    "result": {
        "bots": [
            {"id": "bot-1", "name": "HELIO"},
            {"id": "bot-2", "name": "CLARK"},
        ]
    },
}

BOT_ITEMS_HELIO_FIXTURE: dict[str, Any] = {
    "id": "bot-item-1",
    "ok": True,
    "result": {
        "botId": "bot-1",
        "botName": "HELIO",
        "items": [
            {
                "uid": "item-101",
                "title": "Implement OrcaCollector",
                "status": "in_progress",
                "createdAt": 1798818233897,
            },
            {
                "uid": "item-102",
                "title": "Approve PR",
                "status": "needs-you",
                "createdAt": 1798818240000,
            },
        ],
        "counts": {"in_progress": 1, "needs-you": 1, "waiting": 2},
    },
}

BOT_ITEMS_CLARK_EMPTY_COUNTS_FIXTURE: dict[str, Any] = {
    "id": "bot-item-2",
    "ok": True,
    "result": {
        "botId": "bot-2",
        "botName": "CLARK",
        "items": [],
        "counts": {},
    },
}

AUTOMATIONS_LIST_FIXTURE: dict[str, Any] = {
    "id": "auto-1",
    "ok": True,
    "result": {
        "automations": [
            {
                "id": "11111111-2222-3333-4444-555555555555",
                "name": "Nightly Sync",
                "enabled": True,
                "schedule": "0 2 * * *",
                "lastStatus": "succeeded",
                "lastRunAt": 1798810000000,
            }
        ],
        "items": [],
        "orphanCount": 0,
    },
}

PORTS_ALL_FIXTURE: dict[str, Any] = {
    "id": "ports-1",
    "ok": True,
    "result": {
        "ports": [
            {
                "port": 8420,
                "protocol": "tcp",
                "processName": "uvicorn",
                "pid": 12345,
                "owner": {"worktreeId": "repo1::/home/user/wt-active"},
            },
            {
                "port": 53,
                "protocol": "unknown",
                "kind": "external",
            },
        ]
    },
}


class _FakeProcess:
    def __init__(self, stdout: bytes, stderr: bytes = b"", returncode: int = 0) -> None:
        self._stdout = stdout
        self._stderr = stderr
        self.returncode = returncode
        self.killed = False

    async def communicate(self) -> tuple[bytes, bytes]:
        return self._stdout, self._stderr

    def kill(self) -> None:
        self.killed = True

    async def wait(self) -> int:
        return self.returncode


def _fixture_for_args(args: tuple[str, ...]) -> dict[str, Any]:
    if args == ("status", "--json"):
        return STATUS_FIXTURE
    if args == ("diagnostics", "memory", "--json"):
        return DIAGNOSTICS_MEMORY_FIXTURE
    if args[:2] == ("worktree", "ps"):
        return WORKTREE_PS_FIXTURE
    if args == ("bot", "list", "--json"):
        return BOT_LIST_FIXTURE
    if args == ("bot", "item", "list", "--bot", "HELIO", "--json"):
        return BOT_ITEMS_HELIO_FIXTURE
    if args == ("bot", "item", "list", "--bot", "CLARK", "--json"):
        return BOT_ITEMS_CLARK_EMPTY_COUNTS_FIXTURE
    if args == ("automations", "list", "--json"):
        return AUTOMATIONS_LIST_FIXTURE
    if args == ("ports", "--all", "--json"):
        return PORTS_ALL_FIXTURE
    raise AssertionError(f"Unexpected orca CLI args: {args}")


def test_orca_cli_client_parses_recorded_fixtures(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """OrcaCliClient parses all 6 CLI JSON endpoints, converts bytes->MiB, and filters worktrees."""
    recorded_calls: list[tuple[str, ...]] = []

    async def fake_exec(program: str, *args: str, **kwargs: Any) -> _FakeProcess:
        assert program == "orca"
        recorded_calls.append(args)
        payload = json.dumps(_fixture_for_args(args)).encode("utf-8")
        return _FakeProcess(stdout=payload)

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec)

    client = OrcaCliClient(timeout_s=5.0)
    assert isinstance(client, IOrcaClient)

    snapshot = asyncio.run(client.fetch_fleet_snapshot())

    assert snapshot.meta.stale is False
    assert snapshot.status.app_running is True
    assert snapshot.status.app_pid == 4797
    assert snapshot.status.reachable is True
    assert snapshot.status.app_version == "1.4.329"
    assert snapshot.status.graph_state == "ready"

    # Byte-to-MiB conversions: 1712369664 // 1048576 == 1633, (512 + 256) == 768 MiB
    assert snapshot.memory.app_mem_mb == 1633
    assert snapshot.memory.total_session_mem_mb == 768
    # Excludes folder-workspace and isArchived == True -> only 1 active git worktree
    assert snapshot.memory.worktree_count == 1
    assert len(snapshot.worktrees) == 1
    wt = snapshot.worktrees[0]
    assert wt.worktree_id == "repo1::/home/user/wt-active"
    assert wt.cpu_pct == 12.5
    assert wt.memory_mb == 512
    assert wt.session_count == 2

    # Bot aggregation with empty counts ({}) handled safely
    assert len(snapshot.bots) == 2
    assert snapshot.item_counts.get("needs-you", 0) == 1
    assert snapshot.item_counts.get("in-progress", 0) == 1
    assert snapshot.item_counts.get("waiting", 0) == 2
    assert len(snapshot.items) == 2

    assert len(snapshot.automations) == 1
    assert snapshot.automations[0].name == "Nightly Sync"

    assert len(snapshot.ports) == 2
    assert snapshot.ports[0].port == 8420
    assert snapshot.ports[0].worktree_id == "repo1::/home/user/wt-active"

    assert ("worktree", "ps", "--limit", "30", "--json") in recorded_calls
    assert ("ports", "--all", "--json") in recorded_calls


def test_orca_cli_client_handles_timeout_and_nonzero_exit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Timeouts kill subprocess and raise OrcaCliError; is_reachable returns False."""

    class _SlowProcess(_FakeProcess):
        async def communicate(self) -> tuple[bytes, bytes]:
            await asyncio.sleep(1.0)
            return b"{}", b""

    slow_proc = _SlowProcess(stdout=b"")

    async def fake_exec_slow(program: str, *args: str, **kwargs: Any) -> _SlowProcess:
        return slow_proc

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec_slow)
    client = OrcaCliClient(timeout_s=0.01)

    with pytest.raises(OrcaCliError, match="timed out"):
        asyncio.run(client.fetch_fleet_snapshot())
    assert slow_proc.killed is True
    assert asyncio.run(client.is_reachable()) is False

    async def fake_exec_fail(program: str, *args: str, **kwargs: Any) -> _FakeProcess:
        return _FakeProcess(stdout=b"", stderr=b"daemon not running", returncode=1)

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec_fail)
    with pytest.raises(OrcaCliError, match="exited with 1"):
        asyncio.run(client.fetch_fleet_snapshot())
    assert asyncio.run(client.is_reachable()) is False


class _StubOrcaClient:
    def __init__(self) -> None:
        self.calls = 0
        self.fail_next = False
        self.reachable = True

    async def fetch_fleet_snapshot(self) -> OrcaFleetSnapshot:
        self.calls += 1
        if self.fail_next:
            raise OrcaCliError("orca status timed out after 5.0s")
        snap = OrcaFleetSnapshot()
        snap.status.reachable = self.reachable
        snap.memory.app_mem_mb = 1600 + self.calls
        return snap

    async def is_reachable(self) -> bool:
        return self.reachable


def test_collect_orca_ttl_and_stale_fallback() -> None:
    """CollectOrca serves TTL-cached snapshots and preserves last snapshot with stale=True."""

    async def _run() -> None:
        now = [100.0]
        stub = _StubOrcaClient()
        collector = CollectOrca(client=stub, ttl_s=20.0, clock=lambda: now[0])

        # Initial cold fetch fails -> returns empty snapshot marked stale=True
        stub.fail_next = True
        cold_fail = await collector.collect()
        assert cold_fail.meta.stale is True
        assert "timed out" in (cold_fail.meta.error or "")
        assert collector.latest is None

        # Subsequent fetch succeeds -> cached for 20s
        stub.fail_next = False
        first = await collector.collect()
        assert first.meta.stale is False
        assert first.memory.app_mem_mb == 1602
        assert stub.calls == 2

        # Within TTL -> no new client call
        now[0] = 110.0
        cached = await collector.collect()
        assert cached.memory.app_mem_mb == 1602
        assert stub.calls == 2

        # After TTL expires and client fails -> returns last cached snapshot with stale=True
        now[0] = 125.0
        stub.fail_next = True
        stale = await collector.collect()
        assert stale.meta.stale is True
        assert stale.memory.app_mem_mb == 1602
        assert stale.status.reachable is True
        assert "timed out" in (stale.meta.error or "")

        # Recovery clears stale flag
        stub.fail_next = False
        recovered = await collector.collect()
        assert recovered.meta.stale is False
        assert recovered.meta.error is None
        assert recovered.memory.app_mem_mb == 1604

    asyncio.run(_run())
