import { useMemo, useState } from "react";
import type { OrcaAutomation, SnapshotResponse } from "../types/telemetry";

interface FleetPageProps {
  snapshot: SnapshotResponse | null;
  onRunAutomation: (automationId: string) => Promise<void>;
}

type ItemStatusFilter = "all" | "needs-you" | "in-progress" | "waiting";

const STATUS_FILTERS: { id: ItemStatusFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "needs-you", label: "Needs You" },
  { id: "in-progress", label: "In Progress" },
  { id: "waiting", label: "Waiting" },
];

export function FleetPage({ snapshot, onRunAutomation }: FleetPageProps) {
  const [statusFilter, setStatusFilter] = useState<ItemStatusFilter>("all");
  const [selectedBot, setSelectedBot] = useState<string>("all");
  const [pendingAutomation, setPendingAutomation] =
    useState<OrcaAutomation | null>(null);
  const [isRunningAutomation, setIsRunningAutomation] = useState(false);

  const orca = snapshot?.orca;

  const filteredItems = useMemo(() => {
    if (!orca) return [];
    return orca.items.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) {
        return false;
      }
      if (selectedBot !== "all" && item.bot_name !== selectedBot) {
        return false;
      }
      return true;
    });
  }, [orca, statusFilter, selectedBot]);

  if (!snapshot || !orca) {
    return (
      <section className="rounded-xl border border-hairline bg-surface p-4">
        <p className="text-sm text-slate-400">Loading fleet workloads...</p>
      </section>
    );
  }

  const hasActiveFilter = statusFilter !== "all" || selectedBot !== "all";

  const clearFilters = () => {
    setStatusFilter("all");
    setSelectedBot("all");
  };

  const handleConfirmRun = async () => {
    if (!pendingAutomation) return;
    setIsRunningAutomation(true);
    try {
      await onRunAutomation(pendingAutomation.id);
      setPendingAutomation(null);
    } finally {
      setIsRunningAutomation(false);
    }
  };

  return (
    <section className="space-y-4">
      {!orca.status.reachable && (
        <div
          role="alert"
          className="rounded-xl border border-critical/40 bg-critical/10 px-3.5 py-2.5 text-xs font-medium text-critical"
        >
          Orca runtime unreachable. Check that orca serve is running on the
          host.
        </div>
      )}

      {/* Active Worktrees */}
      <div className="rounded-xl border border-hairline bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Active Worktrees
          </h2>
          <span className="telemetry-mono text-xs text-orca">
            {orca.worktrees.length} active · {orca.memory.total_session_mem_mb}{" "}
            MiB
          </span>
        </div>

        {orca.worktrees.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">
            No active worktrees. Start a worktree in Orca to monitor its
            session and memory here.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {orca.worktrees.map((wt) => (
              <li
                key={wt.worktree_id}
                className="flex items-center justify-between gap-3 rounded-lg border border-orca/25 bg-canvas/50 px-3 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium text-slate-100">
                      {wt.display_name}
                    </span>
                    {wt.workspace_status && (
                      <span className="rounded-full bg-orca/15 px-2 py-0.5 text-[11px] font-medium text-orca">
                        {wt.workspace_status}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-slate-400">
                    {wt.repo}
                    {wt.branch ? ` · ${wt.branch}` : ""}
                  </div>
                </div>
                <div className="telemetry-mono shrink-0 text-right">
                  <div className="font-semibold text-slate-100">
                    {wt.memory_mb} MiB
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {wt.session_count} sess · {wt.cpu_pct.toFixed(1)}%
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Bots & Open Items */}
      <div className="rounded-xl border border-hairline bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Bots &amp; Open Items
          </h2>
          <span className="telemetry-mono text-xs text-slate-400">
            {orca.items.length} open
          </span>
        </div>

        {orca.bots.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedBot("all")}
              className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                selectedBot === "all"
                  ? "border-orca/50 bg-orca/15 text-orca"
                  : "border-hairline bg-canvas/50 text-slate-400 hover:text-slate-200"
              }`}
            >
              All bots
            </button>
            {orca.bots.map((bot) => (
              <button
                key={bot.bot_id}
                type="button"
                onClick={() => setSelectedBot(bot.bot_name)}
                className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                  selectedBot === bot.bot_name
                    ? "border-orca/50 bg-orca/15 text-orca"
                    : "border-hairline bg-canvas/50 text-slate-400 hover:text-slate-200"
                }`}
              >
                {bot.bot_name}
              </button>
            ))}
          </div>
        )}

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map((filter) => {
            const isActive = statusFilter === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                onClick={() => setStatusFilter(filter.id)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  isActive
                    ? "border-orca bg-orca/20 text-orca"
                    : "border-hairline bg-canvas/40 text-slate-400 hover:text-slate-200"
                }`}
              >
                {filter.label}
              </button>
            );
          })}
        </div>

        {orca.items.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">No open bot items.</p>
        ) : filteredItems.length === 0 ? (
          <div className="mt-3 rounded-lg border border-hairline bg-canvas/40 p-3 text-sm text-slate-400">
            <p>
              No items match this filter. Clear filters to view all workloads.
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-2 rounded-lg bg-orca/20 px-3 py-1.5 text-xs font-medium text-orca hover:bg-orca/30"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {filteredItems.map((item) => {
              const isNeedsYou = item.status === "needs-you";
              return (
                <li
                  key={item.id}
                  className={`rounded-lg border px-3 py-2.5 text-xs ${
                    isNeedsYou
                      ? "border-[#38BDF8]/60 bg-[#38BDF8]/10"
                      : "border-hairline bg-canvas/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-slate-100">
                      {item.title}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        isNeedsYou
                          ? "bg-[#38BDF8]/20 text-[#38BDF8]"
                          : "bg-white/10 text-slate-300"
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-400">{item.bot_name}</div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Active Listening Ports */}
      <div className="rounded-xl border border-hairline bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Listening Ports
          </h2>
          <span className="telemetry-mono text-xs text-slate-400">
            {orca.ports.length}
          </span>
        </div>

        {orca.ports.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">
            No active listening ports.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {orca.ports.map((entry, idx) => (
              <li
                key={`${entry.protocol}-${entry.port}-${entry.pid ?? idx}`}
                className="flex items-center justify-between gap-3 rounded-lg border border-hairline bg-canvas/50 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-slate-100">
                    {entry.process ?? "unknown process"}
                  </div>
                  {entry.worktree_id && (
                    <div className="truncate text-slate-400">
                      {entry.worktree_id}
                    </div>
                  )}
                </div>
                <div className="telemetry-mono shrink-0 text-right text-slate-300">
                  <div>
                    :{entry.port}{" "}
                    <span className="text-slate-400">/{entry.protocol}</span>
                  </div>
                  {entry.pid !== null && (
                    <div className="text-[11px] text-slate-400">
                      PID {entry.pid}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Automations */}
      <div className="rounded-xl border border-hairline bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Automations
          </h2>
          <span className="telemetry-mono text-xs text-slate-400">
            {orca.automations.length}
          </span>
        </div>

        {orca.automations.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">
            No automations configured.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {orca.automations.map((automation) => (
              <li
                key={automation.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-hairline bg-canvas/50 px-3 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium text-slate-100">
                      {automation.name}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        automation.enabled
                          ? "bg-healthy/15 text-healthy"
                          : "bg-white/10 text-slate-400"
                      }`}
                    >
                      {automation.enabled ? "Enabled" : "Paused"}
                    </span>
                  </div>
                  <div className="telemetry-mono mt-0.5 truncate text-slate-400">
                    {automation.schedule ?? "Manual"}
                    {automation.last_status
                      ? ` · ${automation.last_status}`
                      : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingAutomation(automation)}
                  className="shrink-0 rounded-lg bg-orca/20 px-3 py-1.5 text-xs font-medium text-orca hover:bg-orca/30"
                >
                  Run automation
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Bottom Action Sheet for Run automation */}
      {pendingAutomation && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="run-automation-title"
        >
          <div
            className="w-full max-w-2xl rounded-t-2xl border-t border-hairline bg-surface p-5 shadow-2xl"
            style={{
              paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))",
            }}
          >
            <h3
              id="run-automation-title"
              className="text-base font-semibold text-slate-100"
            >
              Run {pendingAutomation.name}?
            </h3>
            <p className="mt-1.5 text-sm text-slate-400">
              This starts a new automation run on the host.
            </p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
              <button
                type="button"
                disabled={isRunningAutomation}
                onClick={() => void handleConfirmRun()}
                className="min-h-11 flex-1 rounded-xl bg-orca px-4 py-2.5 text-sm font-semibold text-canvas hover:bg-orca/90 disabled:opacity-50"
              >
                {isRunningAutomation ? "Starting..." : "Run automation"}
              </button>
              <button
                type="button"
                disabled={isRunningAutomation}
                onClick={() => setPendingAutomation(null)}
                className="min-h-11 flex-1 rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-sm font-medium text-slate-300 hover:text-slate-100 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
