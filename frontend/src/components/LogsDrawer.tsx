import { useCallback, useEffect, useState } from "react";
import { fetchLogs } from "../services/api";
import type { LogsResponse } from "../types/telemetry";

export type AllowlistedLogSource = "console" | "orca" | "orca-serve";

const LOG_SOURCES: { id: AllowlistedLogSource; label: string }[] = [
  { id: "console", label: "Console" },
  { id: "orca", label: "Orca" },
  { id: "orca-serve", label: "Orca Serve" },
];

const DEFAULT_LOG_LINES = 150;

export function LogsDrawer() {
  const [isOpen, setIsOpen] = useState(false);
  const [source, setSource] = useState<AllowlistedLogSource>("console");
  const [wrapLines, setWrapLines] = useState(true);
  const [data, setData] = useState<LogsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const loadLogs = useCallback(
    async (activeSource: AllowlistedLogSource, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchLogs(activeSource, DEFAULT_LOG_LINES, signal);
        if (!signal?.aborted) {
          setData(result);
        }
      } catch {
        if (!signal?.aborted) {
          setError(
            "Unable to read logs. Verify the unit or log source is available.",
          );
          setData(null);
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    void loadLogs(source, controller.signal);
    return () => controller.abort();
  }, [isOpen, source, refreshTick, loadLogs]);

  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Logs
          </h2>
          {data?.unit && isOpen && (
            <p className="telemetry-mono mt-0.5 text-[11px] text-slate-500">
              {data.unit}
              {data.line_count > 0 ? ` · ${data.line_count} lines` : ""}
              {data.truncated ? " (truncated)" : ""}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          className="min-h-11 rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs font-medium text-slate-200 hover:border-orca/40 hover:text-orca"
        >
          {isOpen ? "Hide logs" : "View logs"}
        </button>
      </div>

      {isOpen && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Log source"
            >
              {LOG_SOURCES.map((item) => {
                const isActive = item.id === source;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSource(item.id)}
                    className={`min-h-11 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      isActive
                        ? "border-orca bg-orca/20 text-orca"
                        : "border-hairline bg-canvas/50 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-pressed={wrapLines}
                onClick={() => setWrapLines((prev) => !prev)}
                className={`min-h-11 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  wrapLines
                    ? "border-orca bg-orca/20 text-orca"
                    : "border-hairline bg-canvas text-slate-300 hover:text-slate-100"
                }`}
              >
                Wrap
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => setRefreshTick((tick) => tick + 1)}
                className="min-h-11 rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 disabled:opacity-50"
              >
                Refresh
              </button>
            </div>
          </div>

          {loading ? (
            <p className="text-sm text-slate-400">Loading logs...</p>
          ) : error ? (
            <div
              role="alert"
              className="rounded-lg border border-critical/40 bg-critical/10 px-3 py-2 text-xs text-critical"
            >
              {error}
            </div>
          ) : !data || data.lines.length === 0 ? (
            <p className="text-sm text-slate-400">
              No log lines available for this source.
            </p>
          ) : (
            <pre
              className={`telemetry-mono max-h-72 overflow-auto rounded-lg border border-hairline bg-canvas p-3 text-[11px] leading-relaxed text-slate-300 ${
                wrapLines ? "whitespace-pre-wrap break-words" : "whitespace-pre"
              }`}
            >
              {data.lines.join("\n")}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
