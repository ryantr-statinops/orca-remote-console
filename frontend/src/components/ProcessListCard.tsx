import type { ProcessInfo } from "../types/telemetry";

interface ProcessListCardProps {
  processes: ProcessInfo[];
  onRequestEndProcess: (process: ProcessInfo) => void;
}

export function ProcessListCard({
  processes,
  onRequestEndProcess,
}: ProcessListCardProps) {
  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Top Processes
        </h2>
        <span className="telemetry-mono text-xs text-slate-400">
          {processes.length}
        </span>
      </div>

      {processes.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">No process data available.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {processes.map((proc) => (
            <li
              key={proc.pid}
              className="flex items-center justify-between gap-3 rounded-lg border border-hairline bg-canvas/50 px-3 py-2.5 text-xs"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium text-slate-100">
                    {proc.name}
                  </span>
                  <span className="telemetry-mono shrink-0 text-[11px] text-slate-400">
                    PID {proc.pid}
                  </span>
                </div>
                <div className="telemetry-mono mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-400">
                  <span>CPU {proc.cpu_pct.toFixed(1)}%</span>
                  <span>RAM {Math.round(proc.ram_mb)} MiB</span>
                  {proc.username && <span>{proc.username}</span>}
                </div>
              </div>

              {proc.protected ? (
                <button
                  type="button"
                  disabled
                  title="Protected system process"
                  className="shrink-0 cursor-not-allowed rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-[11px] font-medium text-slate-500"
                >
                  Protected system process
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onRequestEndProcess(proc)}
                  className="shrink-0 rounded-lg border border-critical/40 bg-critical/10 px-3 py-1.5 text-xs font-medium text-critical hover:bg-critical/20"
                >
                  End process
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
