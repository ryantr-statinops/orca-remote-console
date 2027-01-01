"""Application service for collecting Orca fleet telemetry with TTL and stale cache."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Callable

from app.domain.models import CollectorMeta, OrcaFleetSnapshot, utc_now
from app.domain.ports import IOrcaClient


class CollectOrca:
    """Caches `IOrcaClient` snapshots for `ttl_s` and serves stale data on failure."""

    def __init__(
        self,
        client: IOrcaClient,
        ttl_s: float = 20.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._client = client
        self._ttl_s = ttl_s
        self._clock = clock
        self._lock = asyncio.Lock()
        self._cached: OrcaFleetSnapshot | None = None
        self._last_fetch_s: float | None = None

    @property
    def latest(self) -> OrcaFleetSnapshot | None:
        """Return the last successfully cached snapshot, if any."""
        return self._cached

    def _is_fresh(self) -> bool:
        if self._cached is None or self._last_fetch_s is None:
            return False
        return (self._clock() - self._last_fetch_s) < self._ttl_s

    async def collect(self, *, force: bool = False) -> OrcaFleetSnapshot:
        """Return a fresh or TTL-cached snapshot, falling back to `stale=True` on error."""
        if not force and self._is_fresh():
            assert self._cached is not None
            return self._cached

        async with self._lock:
            if not force and self._is_fresh():
                assert self._cached is not None
                return self._cached

            try:
                snapshot = await self._client.fetch_fleet_snapshot()
            except Exception as exc:
                if self._cached is not None:
                    return self._cached.model_copy(
                        update={
                            "meta": CollectorMeta(
                                collected_at=self._cached.meta.collected_at,
                                stale=True,
                                error=str(exc),
                            )
                        }
                    )
                return OrcaFleetSnapshot(
                    meta=CollectorMeta(collected_at=utc_now(), stale=True, error=str(exc))
                )

            self._cached = snapshot
            self._last_fetch_s = self._clock()
            return snapshot

    async def is_reachable(self) -> bool:
        """Delegate runtime reachability check to the underlying `IOrcaClient`."""
        return await self._client.is_reachable()
