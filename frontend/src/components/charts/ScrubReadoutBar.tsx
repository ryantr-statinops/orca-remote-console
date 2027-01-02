import type { HistoryRange } from "../../types/telemetry";

export interface ScrubReadoutData {
  ts: number | null;
  cpuPct: number | null;
  tempC: number | null;
  worktreeRamMb: number | null;
  appRamMb: number | null;
  worktreeCount: number | null;
}

interface ScrubReadoutBarProps {
  data: ScrubReadoutData;
  range: HistoryRange;
  isScrubMode: boolean;
  isInspecting: boolean;
}

function formatReadoutTime(tsSec: number | null, range: HistoryRange): string {
  if (tsSec === null) {
    return "--:--:--";
  }
  const date = new Date(tsSec * 1000);
  if (range === "7d" || range === "30d") {
    return date.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function ScrubReadoutBar({
  data,
  range,
  isScrubMode,
  isInspecting,
}: ScrubReadoutBarProps) {
  const modeLabel = isScrubMode
    ? "Scrub"
    : isInspecting
      ? "Inspect"
      : "Live";

  const modeBadgeClass = isScrubMode
    ? "bg-orca/20 text-orca"
    : isInspecting
      ? "bg-warning/20 text-warning"
      : "bg-healthy/15 text-healthy";

  return (
    <div
      aria-live="polite"
      className="rounded-lg border border-hairline bg-canvas/70 px-3 py-2"
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="telemetry-mono font-medium text-slate-200">
          {formatReadoutTime(data.ts, range)}
        </span>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${modeBadgeClass}`}
        >
          {modeLabel}
        </span>
      </div>

      <div className="telemetry-mono mt-1.5 grid grid-cols-2 gap-x-3 gap-y-2 text-xs sm:grid-cols-3">
        <div className="min-w-0">
          <div className="text-[10px] text-slate-400">Host CPU</div>
          <div className="font-semibold text-orca">
            {data.cpuPct !== null ? `${data.cpuPct.toFixed(1)}%` : "--"}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] text-slate-400">Host Temp</div>
          <div className="font-semibold text-warning">
            {data.tempC !== null ? `${data.tempC.toFixed(1)}°C` : "--"}
          </div>
        </div>
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <div className="text-[10px] text-slate-400">Worktree RAM</div>
          <div className="font-semibold text-healthy">
            {data.worktreeRamMb !== null
              ? `${Math.round(data.worktreeRamMb)} MiB`
              : "--"}
          </div>
          {data.appRamMb !== null && (
            <div className="truncate text-[10px] text-slate-500">
              App {Math.round(data.appRamMb)} MiB
              {data.worktreeCount !== null ? ` · ${data.worktreeCount} wt` : ""}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
