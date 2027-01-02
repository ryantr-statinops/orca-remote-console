import { useCallback, useEffect, useState } from "react";
import { fetchStorageBreakdown } from "../services/api";
import type { StorageBreakdownResponse } from "../types/telemetry";

function formatStorageSize(bytes: number, sizeMb?: number): string {
  const mb = sizeMb ?? bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GiB`;
  }
  return `${mb.toFixed(1)} MiB`;
}

interface StorageBreakdownCardProps {
  embedded?: boolean;
}

export function StorageBreakdownCard({
  embedded = false,
}: StorageBreakdownCardProps) {
  const [data, setData] = useState<StorageBreakdownResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const loadStorage = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchStorageBreakdown(signal);
      if (!signal?.aborted) {
        setData(result);
      }
    } catch {
      if (!signal?.aborted) {
        setError("Unable to scan storage usage. Try again in a moment.");
        setData(null);
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadStorage(controller.signal);
    return () => controller.abort();
  }, [refreshTick, loadStorage]);

  return (
    <div
      className={
        embedded ? "" : "rounded-xl border border-hairline bg-surface p-4"
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          {!embedded && (
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Storage Breakdown
            </h2>
          )}
          {data && (
            <p
              className={`telemetry-mono text-[11px] text-slate-400 ${
                embedded ? "" : "mt-0.5"
              }`}
            >
              Total {formatStorageSize(data.total_bytes)}
              {data.cached ? " · cached" : ""}
            </p>
          )}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => setRefreshTick((tick) => tick + 1)}
          className="min-h-11 rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 disabled:opacity-50"
        >
          Refresh
        </button>
      </div>

      {loading && !data ? (
        <p className="mt-3 text-sm text-slate-400">Scanning disk usage...</p>
      ) : error ? (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-critical/40 bg-critical/10 px-3 py-2 text-xs text-critical"
        >
          {error}
        </div>
      ) : !data || data.entries.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">
          No storage breakdown data available.
        </p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {data.entries.map((entry) => {
            const pct =
              data.total_bytes > 0
                ? Math.min(100, Math.max(0, (entry.size_bytes / data.total_bytes) * 100))
                : 0;
            return (
              <li
                key={entry.path}
                className="min-w-0 rounded-lg border border-hairline bg-canvas/50 px-3 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-medium text-slate-100">
                    {entry.label}
                  </span>
                  <span className="telemetry-mono shrink-0 text-slate-200">
                    {formatStorageSize(entry.size_bytes, entry.size_mb)}
                  </span>
                </div>
                <div className="telemetry-mono mt-0.5 truncate text-[11px] text-slate-500">
                  {entry.path}
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                  <div
                    className="h-full rounded-full bg-orca/80 transition-all"
                    style={{ width: `${pct.toFixed(1)}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
