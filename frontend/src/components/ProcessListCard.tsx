import { useState } from "react";
import type { ProcessInfo } from "../types/telemetry";
import { ExpandableList } from "./ui/ExpandableList";

interface ProcessListCardProps {
  processes: ProcessInfo[];
  onRequestEndProcess: (process: ProcessInfo) => void;
}

export function ProcessListCard({
  processes,
  onRequestEndProcess,
}: ProcessListCardProps) {
  const [explainedPid, setExplainedPid] = useState<number | null>(null);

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

      <div className="mt-3">
        <ExpandableList
          items={processes}
          initialLimit={5}
          itemLabel="processes"
          keyExtractor={(proc) => String(proc.pid)}
          emptyState={
            <p className="text-sm text-slate-400">No process data available.</p>
          }
          renderItem={(proc) => {
            const isExplained = proc.protected && explainedPid === proc.pid;
            return (
              <div className="rounded-lg border border-hairline bg-canvas/50 px-3 py-2.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 truncate font-medium text-slate-100">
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
                      aria-label="Protected system process"
                      aria-expanded={isExplained}
                      title="Protected system process"
                      onClick={() =>
                        setExplainedPid((prev) =>
                          prev === proc.pid ? null : proc.pid,
                        )
                      }
                      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas px-2.5 text-slate-400 transition-colors hover:border-orca/40 hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70"
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 20 20"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.75}
                        className="h-4 w-4"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M6.5 9V6.5a3.5 3.5 0 1 1 7 0V9m-8 0h9a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 14.5 17h-9A1.5 1.5 0 0 1 4 15.5v-5A1.5 1.5 0 0 1 5.5 9Z"
                        />
                      </svg>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onRequestEndProcess(proc)}
                      className="min-h-11 shrink-0 rounded-lg border border-critical/40 bg-critical/10 px-3 py-2 text-xs font-medium text-critical hover:bg-critical/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-critical/70"
                    >
                      End process
                    </button>
                  )}
                </div>

                {isExplained && (
                  <p className="mt-2 rounded border border-hairline bg-surface/80 px-2.5 py-1.5 text-[11px] text-slate-400">
                    Protected system process — cannot be terminated from the
                    console.
                  </p>
                )}
              </div>
            );
          }}
        />
      </div>
    </div>
  );
}
