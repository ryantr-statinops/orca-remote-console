import { useMemo, useState } from "react";
import { BottomActionSheet } from "../components/BottomActionSheet";
import { ExpandableList } from "../components/ui/ExpandableList";
import {
  SegmentedControl,
  type SegmentedOption,
} from "../components/ui/SegmentedControl";
import type {
  OrcaAutomation,
  OrcaBotItem,
  OrcaPort,
  SnapshotResponse,
} from "../types/telemetry";
import type { FleetItemStatusFilter, FleetSubTab } from "./OverviewPage";

interface FleetPageProps {
  snapshot: SnapshotResponse | null;
  onRunAutomation: (automationId: string) => Promise<void>;
  subTab?: FleetSubTab;
  onSubTabChange?: (subTab: FleetSubTab) => void;
  statusFilter?: FleetItemStatusFilter;
  onStatusFilterChange?: (filter: FleetItemStatusFilter) => void;
}

type AutomationFilter = "all" | "enabled" | "paused";

interface PortGroup {
  key: string;
  process: string;
  worktreeId: string | null;
  worktreeName: string | null;
  entries: OrcaPort[];
}

const CLOSED_ITEM_STATUSES = new Set([
  "done",
  "closed",
  "completed",
  "cancelled",
  "canceled",
  "archived",
]);

const ITEM_STATUS_RANK: Record<string, number> = {
  "needs-you": 0,
  "in-progress": 1,
  waiting: 2,
};

const STATUS_FILTERS: { id: FleetItemStatusFilter; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "needs-you", label: "Needs You" },
  { id: "in-progress", label: "In Progress" },
  { id: "waiting", label: "Waiting" },
  { id: "all", label: "All" },
];

const AUTOMATION_FILTERS: { id: AutomationFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "enabled", label: "Enabled" },
  { id: "paused", label: "Paused" },
];

function formatPortProcessLabel(process: string | null | undefined): string {
  const trimmed = process?.trim() ?? "";
  if (
    !trimmed ||
    trimmed.toLowerCase() === "unknown" ||
    trimmed.toLowerCase() === "unknown process"
  ) {
    return "System listener";
  }
  return trimmed;
}

function isClosedItem(item: OrcaBotItem): boolean {
  return CLOSED_ITEM_STATUSES.has(item.status.toLowerCase());
}

function getItemRank(item: OrcaBotItem): number {
  const status = item.status.toLowerCase();
  if (status in ITEM_STATUS_RANK) {
    return ITEM_STATUS_RANK[status];
  }
  return CLOSED_ITEM_STATUSES.has(status) ? 4 : 3;
}

export function FleetPage({
  snapshot,
  onRunAutomation,
  subTab,
  onSubTabChange,
  statusFilter,
  onStatusFilterChange,
}: FleetPageProps) {
  const [internalSubTab, setInternalSubTab] = useState<FleetSubTab>("items");
  const [internalStatusFilter, setInternalStatusFilter] =
    useState<FleetItemStatusFilter>("active");
  const [selectedBot, setSelectedBot] = useState<string>("all");
  const [automationFilter, setAutomationFilter] =
    useState<AutomationFilter>("all");
  const [pendingAutomation, setPendingAutomation] =
    useState<OrcaAutomation | null>(null);
  const [isRunningAutomation, setIsRunningAutomation] = useState(false);

  const activeSubTab = subTab ?? internalSubTab;
  const activeStatusFilter = statusFilter ?? internalStatusFilter;

  const handleSubTabChange = (next: FleetSubTab) => {
    if (subTab === undefined) {
      setInternalSubTab(next);
    }
    onSubTabChange?.(next);
  };

  const handleStatusFilterChange = (next: FleetItemStatusFilter) => {
    if (statusFilter === undefined) {
      setInternalStatusFilter(next);
    }
    onStatusFilterChange?.(next);
  };

  const orca = snapshot?.orca;

  const activeItemCount = useMemo(() => {
    if (!orca) return 0;
    return orca.items.filter((item) => !isClosedItem(item)).length;
  }, [orca]);

  const filteredItems = useMemo(() => {
    if (!orca) return [];
    return orca.items
      .filter((item) => {
        if (activeStatusFilter === "active") {
          if (isClosedItem(item)) return false;
        } else if (
          activeStatusFilter !== "all" &&
          item.status !== activeStatusFilter
        ) {
          return false;
        }
        if (selectedBot !== "all" && item.bot_name !== selectedBot) {
          return false;
        }
        return true;
      })
      .sort((a, b) => getItemRank(a) - getItemRank(b));
  }, [orca, activeStatusFilter, selectedBot]);

  const portGroups = useMemo<PortGroup[]>(() => {
    if (!orca) return [];
    const worktreeNames = new Map<string, string>();
    for (const wt of orca.worktrees) {
      worktreeNames.set(wt.worktree_id, wt.display_name);
    }

    const groups = new Map<string, PortGroup>();
    for (const entry of orca.ports) {
      const processLabel = formatPortProcessLabel(entry.process);
      const key = `${entry.worktree_id ?? "__host__"}::${processLabel}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          process: processLabel,
          worktreeId: entry.worktree_id,
          worktreeName: entry.worktree_id
            ? (worktreeNames.get(entry.worktree_id) ?? null)
            : null,
          entries: [],
        };
        groups.set(key, group);
      }
      group.entries.push(entry);
    }

    for (const group of groups.values()) {
      group.entries.sort((a, b) => a.port - b.port);
    }
    return Array.from(groups.values());
  }, [orca]);

  const filteredAutomations = useMemo(() => {
    if (!orca) return [];
    return orca.automations.filter((automation) => {
      if (automationFilter === "enabled") return automation.enabled;
      if (automationFilter === "paused") return !automation.enabled;
      return true;
    });
  }, [orca, automationFilter]);

  if (!snapshot || !orca) {
    return (
      <section className="rounded-xl border border-hairline bg-surface p-4">
        <p className="text-sm text-slate-400">Loading fleet workloads...</p>
      </section>
    );
  }

  const segmentedOptions: SegmentedOption<FleetSubTab>[] = [
    { id: "items", label: "Items", count: activeItemCount },
    {
      id: "worktrees",
      label: "Worktrees",
      count: orca.worktrees.length + orca.ports.length,
    },
    { id: "automations", label: "Automations", count: orca.automations.length },
  ];

  const hasActiveItemFilter =
    activeStatusFilter !== "all" || selectedBot !== "all";

  const clearItemFilters = () => {
    handleStatusFilterChange("all");
    setSelectedBot("all");
  };

  const handleConfirmRun = async () => {
    if (!pendingAutomation) return;
    setIsRunningAutomation(true);
    try {
      await onRunAutomation(pendingAutomation.id);
    } catch {
      // Error toast is already displayed by App.
    } finally {
      setIsRunningAutomation(false);
      setPendingAutomation(null);
    }
  };

  return (
    <section className="space-y-3">
      {!orca.status.reachable && (
        <div
          role="alert"
          className="rounded-xl border border-critical/40 bg-critical/10 px-3.5 py-2.5 text-xs font-medium text-critical"
        >
          Orca runtime unreachable. Check that orca serve is running on the
          host.
        </div>
      )}

      <SegmentedControl
        sticky
        ariaLabel="Fleet sections"
        options={segmentedOptions}
        value={activeSubTab}
        onChange={handleSubTabChange}
      />

      {activeSubTab === "items" && (
        <div className="rounded-xl border border-hairline bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Bots &amp; Items
            </h2>
            <span className="telemetry-mono text-xs text-slate-400">
              {filteredItems.length} shown · {activeItemCount} active
            </span>
          </div>

          {orca.items.length === 0 ? (
            <p className="mt-3 text-sm text-slate-400">No open bot items.</p>
          ) : (
            <ExpandableList
              className="mt-3"
              items={filteredItems}
              initialLimit={5}
              itemLabel="items"
              searchable
              searchPlaceholder="Search items by title or bot..."
              filterFn={(item, query) => {
                const lower = query.toLowerCase();
                return (
                  item.title.toLowerCase().includes(lower) ||
                  item.bot_name.toLowerCase().includes(lower) ||
                  item.status.toLowerCase().includes(lower)
                );
              }}
              keyExtractor={(item) => item.id}
              headerSlot={
                <div className="flex w-full min-w-0 flex-col gap-2">
                  {orca.bots.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedBot("all")}
                        className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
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
                          className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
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

                  <div className="flex flex-wrap gap-1.5">
                    {STATUS_FILTERS.map((filter) => {
                      const isActive = activeStatusFilter === filter.id;
                      return (
                        <button
                          key={filter.id}
                          type="button"
                          onClick={() => handleStatusFilterChange(filter.id)}
                          className={`inline-flex min-h-11 items-center rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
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
                </div>
              }
              emptyState={
                <div className="rounded-lg border border-hairline bg-canvas/40 p-3 text-sm text-slate-400">
                  <p>
                    No items match this filter. Clear filters to view all
                    workloads.
                  </p>
                  {hasActiveItemFilter && (
                    <button
                      type="button"
                      onClick={clearItemFilters}
                      className="mt-2 inline-flex min-h-11 items-center rounded-lg bg-orca/20 px-3.5 py-2 text-xs font-medium text-orca hover:bg-orca/30"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              }
              renderItem={(item) => {
                const isNeedsYou = item.status === "needs-you";
                return (
                  <div
                    className={`rounded-lg border px-3 py-2.5 text-xs ${
                      isNeedsYou
                        ? "border-[#38BDF8]/60 bg-[#38BDF8]/10"
                        : "border-hairline bg-canvas/50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 flex-1 break-words font-medium text-slate-100">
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
                  </div>
                );
              }}
            />
          )}
        </div>
      )}

      {activeSubTab === "worktrees" && (
        <div className="space-y-3">
          <div className="min-w-0 overflow-hidden rounded-xl border border-hairline bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Active Worktrees
              </h2>
              <span className="telemetry-mono text-xs text-orca">
                {orca.worktrees.length} active ·{" "}
                {orca.memory.total_session_mem_mb} MiB
              </span>
            </div>

            {orca.worktrees.length === 0 ? (
              <p className="mt-3 text-sm text-slate-400">
                No active worktrees. Start a worktree in Orca to monitor its
                session and memory here.
              </p>
            ) : (
              <ExpandableList
                className="mt-3"
                items={orca.worktrees}
                initialLimit={5}
                itemLabel="worktrees"
                searchable
                searchPlaceholder="Search worktrees or branch..."
                filterFn={(wt, query) => {
                  const lower = query.toLowerCase();
                  return (
                    wt.display_name.toLowerCase().includes(lower) ||
                    wt.repo.toLowerCase().includes(lower) ||
                    (wt.branch ?? "").toLowerCase().includes(lower) ||
                    (wt.workspace_status ?? "").toLowerCase().includes(lower)
                  );
                }}
                keyExtractor={(wt) => wt.worktree_id}
                renderItem={(wt) => (
                  <div className="flex min-w-0 items-center justify-between gap-3 overflow-hidden rounded-lg border border-orca/25 bg-canvas/50 px-3 py-2.5 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 truncate font-medium text-slate-100">
                          {wt.display_name}
                        </span>
                        {wt.workspace_status && (
                          <span className="shrink-0 rounded-full bg-orca/15 px-2 py-0.5 text-[11px] font-medium text-orca">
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
                  </div>
                )}
              />
            )}
          </div>

          <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-hairline bg-surface p-4">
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
              <ExpandableList
                className="mt-3"
                items={portGroups}
                initialLimit={5}
                itemLabel="port groups"
                searchable
                searchPlaceholder="Search ports, process, worktree..."
                filterFn={(group, query) => {
                  const lower = query.toLowerCase();
                  return (
                    group.process.toLowerCase().includes(lower) ||
                    (group.worktreeId ?? "").toLowerCase().includes(lower) ||
                    (group.worktreeName ?? "").toLowerCase().includes(lower) ||
                    group.entries.some(
                      (entry) =>
                        String(entry.port).includes(lower) ||
                        entry.protocol.toLowerCase().includes(lower) ||
                        (entry.pid !== null && String(entry.pid).includes(lower)),
                    )
                  );
                }}
                keyExtractor={(group) => group.key}
                renderItem={(group) => {
                  const uniquePorts = Array.from(
                    new Map(
                      group.entries.map((entry) => [
                        `${entry.protocol}:${entry.port}`,
                        entry,
                      ]),
                    ).values(),
                  );
                  const uniquePids = Array.from(
                    new Set(
                      group.entries
                        .map((entry) => entry.pid)
                        .filter((pid): pid is number => pid !== null),
                    ),
                  );

                  return (
                    <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-hairline bg-canvas/50 px-3 py-2.5 text-xs">
                      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="min-w-0 truncate font-medium text-slate-100">
                            {group.process}
                          </div>
                          {group.worktreeId && (
                            <div className="min-w-0 truncate text-[11px] text-slate-400">
                              {group.worktreeName ?? group.worktreeId}
                            </div>
                          )}
                        </div>
                        {uniquePids.length > 0 && (
                          <span className="telemetry-mono shrink-0 rounded bg-white/5 px-1.5 py-0.5 text-[11px] text-slate-400">
                            PID {uniquePids.join(", ")}
                          </span>
                        )}
                      </div>
                      <div className="telemetry-mono mt-2 flex min-w-0 flex-wrap gap-1.5 text-slate-300">
                        {uniquePorts.map((entry) => (
                          <span
                            key={`${entry.protocol}-${entry.port}`}
                            className="inline-flex max-w-full items-center gap-1 rounded-md border border-hairline bg-surface px-2 py-0.5 text-[11px]"
                          >
                            <span>:{entry.port}</span>
                            <span className="text-slate-400">
                              /{entry.protocol}
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                }}
              />
            )}
          </div>
        </div>
      )}

      {activeSubTab === "automations" && (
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
            <ExpandableList
              className="mt-3"
              items={filteredAutomations}
              initialLimit={5}
              itemLabel="automations"
              searchable
              searchPlaceholder="Search automations..."
              filterFn={(automation, query) => {
                const lower = query.toLowerCase();
                return (
                  automation.name.toLowerCase().includes(lower) ||
                  (automation.schedule ?? "manual")
                    .toLowerCase()
                    .includes(lower) ||
                  (automation.last_status ?? "").toLowerCase().includes(lower)
                );
              }}
              keyExtractor={(automation) => automation.id}
              headerSlot={
                <div className="flex flex-wrap gap-1.5">
                  {AUTOMATION_FILTERS.map((filter) => {
                    const isActive = automationFilter === filter.id;
                    return (
                      <button
                        key={filter.id}
                        type="button"
                        onClick={() => setAutomationFilter(filter.id)}
                        className={`inline-flex min-h-11 items-center rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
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
              }
              renderItem={(automation) => (
                <div className="flex min-w-0 items-center justify-between gap-3 overflow-hidden rounded-lg border border-hairline bg-canvas/50 px-3 py-2.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate font-medium text-slate-100">
                        {automation.name}
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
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
                    className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg bg-orca/20 px-3.5 py-2 text-xs font-medium text-orca transition-colors hover:bg-orca/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70"
                  >
                    Run
                  </button>
                </div>
              )}
            />
          )}
        </div>
      )}

      {/* Bottom Action Sheet for Run automation */}
      <BottomActionSheet
        open={pendingAutomation !== null}
        title={pendingAutomation ? `Run ${pendingAutomation.name}?` : ""}
        body="This starts a new automation run on the host."
        confirmLabel="Run automation"
        confirmTone="primary"
        isLoading={isRunningAutomation}
        loadingLabel="Starting..."
        onConfirm={handleConfirmRun}
        onCancel={() => setPendingAutomation(null)}
      />
    </section>
  );
}
