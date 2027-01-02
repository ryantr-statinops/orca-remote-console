import { useMemo, useState } from "react";
import { BottomActionSheet } from "../components/BottomActionSheet";
import { TelemetryCharts } from "../components/charts/TelemetryCharts";
import { LogsDrawer } from "../components/LogsDrawer";
import { ProcessListCard } from "../components/ProcessListCard";
import { StorageBreakdownCard } from "../components/StorageBreakdownCard";
import type { ToastTone } from "../components/Toast";
import { CollapsibleCard } from "../components/ui/CollapsibleCard";
import { ExpandableList } from "../components/ui/ExpandableList";
import {
  SegmentedControl,
  type SegmentedOption,
} from "../components/ui/SegmentedControl";
import type {
  AlertSeverity,
  ProcessInfo,
  SnapshotResponse,
} from "../types/telemetry";

export type SystemSubView = "charts" | "processes" | "events-logs";

interface SystemPageProps {
  snapshot: SnapshotResponse | null;
  onTerminateProcess: (pid: number) => Promise<void>;
  onRestartOrca: () => Promise<void>;
  onAckEvent: (eventId: number) => Promise<void>;
  onNotify?: (message: string, tone?: ToastTone) => void;
}

const SEVERITY_DOT: Record<AlertSeverity, string> = {
  critical: "bg-critical",
  warning: "bg-warning",
  info: "bg-orca",
};

function formatEventTimestamp(tsSec: number): string {
  return new Date(tsSec * 1000).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function SystemPage({
  snapshot,
  onTerminateProcess,
  onRestartOrca,
  onAckEvent,
  onNotify,
}: SystemPageProps) {
  const [subView, setSubView] = useState<SystemSubView>("charts");
  const [unackedOnly, setUnackedOnly] = useState(false);
  const [ackingIds, setAckingIds] = useState<Set<number>>(new Set());
  const [pendingProcess, setPendingProcess] = useState<ProcessInfo | null>(
    null,
  );
  const [confirmRestartOpen, setConfirmRestartOpen] = useState(false);
  const [isSubmittingAction, setIsSubmittingAction] = useState(false);

  const events = useMemo(() => {
    if (!snapshot) return [];
    return [...snapshot.events].sort((a, b) => b.ts - a.ts);
  }, [snapshot]);

  const unackedCount = useMemo(
    () => events.filter((ev) => !ev.acked).length,
    [events],
  );

  const filteredEvents = useMemo(
    () => (unackedOnly ? events.filter((ev) => !ev.acked) : events),
    [events, unackedOnly],
  );

  const processes = snapshot?.host.top_processes ?? [];

  const subViewOptions: SegmentedOption<SystemSubView>[] = [
    { id: "charts", label: "Charts" },
    { id: "processes", label: "Processes", count: processes.length },
    { id: "events-logs", label: "Events", count: events.length },
  ];

  const handleAck = async (eventId: number) => {
    setAckingIds((prev) => {
      const next = new Set(prev);
      next.add(eventId);
      return next;
    });
    try {
      await onAckEvent(eventId);
    } finally {
      setAckingIds((prev) => {
        const next = new Set(prev);
        next.delete(eventId);
        return next;
      });
    }
  };

  const orcaServeService = snapshot?.services.services.find(
    (svc) => svc.name === "orca-serve" || svc.name === "orca-serve.service",
  );
  const isOrcaDesktop = Boolean(snapshot?.orca.status.app_running);
  const isOrcaSupervised = Boolean(orcaServeService?.active) && !isOrcaDesktop;

  const restartDisabledReason = !snapshot
    ? "Waiting for host telemetry..."
    : isOrcaDesktop
      ? "Orca is running under Orca Desktop (not systemd --user supervised)."
      : !isOrcaSupervised
        ? "Restart Orca is disabled when orca serve is not managed by systemd --user."
        : null;

  const handleConfirmTerminate = async () => {
    if (!pendingProcess) return;
    setIsSubmittingAction(true);
    try {
      await onTerminateProcess(pendingProcess.pid);
    } catch {
      // Error toast is already displayed by App.
    } finally {
      setIsSubmittingAction(false);
      setPendingProcess(null);
    }
  };

  const handleConfirmRestart = async () => {
    setIsSubmittingAction(true);
    try {
      await onRestartOrca();
    } catch {
      // Error toast is already displayed by App.
    } finally {
      setIsSubmittingAction(false);
      setConfirmRestartOpen(false);
    }
  };

  const handleRestartClick = () => {
    if (!isOrcaSupervised) {
      onNotify?.(
        restartDisabledReason ??
          "Restart Orca is disabled when orca serve is not managed by systemd --user.",
        "info",
      );
      return;
    }
    setConfirmRestartOpen(true);
  };

  return (
    <section className="space-y-3">
      <SegmentedControl
        sticky
        ariaLabel="System sections"
        options={subViewOptions}
        value={subView}
        onChange={setSubView}
      />

      {subView === "charts" && (
        <div className="space-y-3">
          <TelemetryCharts
            events={snapshot?.events ?? []}
            latestHost={snapshot?.host ?? null}
            latestOrca={snapshot?.orca ?? null}
          />

          {/* Quick Actions */}
          <div className="min-w-0 overflow-hidden rounded-xl border border-hairline bg-surface p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Quick Actions
                </h2>
                <p className="mt-1 break-words text-xs text-slate-400">
                  {restartDisabledReason ??
                    "orca-serve.service is active under systemd --user."}
                </p>
              </div>
              <button
                type="button"
                aria-disabled={!isOrcaSupervised}
                onClick={handleRestartClick}
                className={`min-h-11 shrink-0 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors ${
                  isOrcaSupervised
                    ? "border-warning/40 bg-warning/10 text-warning hover:bg-warning/20"
                    : "cursor-not-allowed border-hairline bg-canvas text-slate-500"
                }`}
              >
                Restart Orca
              </button>
            </div>
          </div>
        </div>
      )}

      {subView === "processes" && (
        <div className="space-y-3">
          <ProcessListCard
            processes={processes}
            onRequestEndProcess={setPendingProcess}
          />

          <CollapsibleCard title="Storage Breakdown" defaultOpen={false}>
            <StorageBreakdownCard embedded />
          </CollapsibleCard>
        </div>
      )}

      {subView === "events-logs" && (
        <div className="space-y-3">
          {/* Event Timeline */}
          <div className="min-w-0 overflow-hidden rounded-xl border border-hairline bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Event Timeline
              </h2>
              <span className="telemetry-mono text-xs text-slate-400">
                {filteredEvents.length}
                {unackedOnly ? ` / ${events.length}` : ""}
              </span>
            </div>

            <div className="mt-3">
              <ExpandableList
                items={filteredEvents}
                initialLimit={5}
                itemLabel="events"
                searchable
                searchPlaceholder="Search events or messages..."
                filterFn={(ev, query) => {
                  const lower = query.toLowerCase();
                  return (
                    ev.rule_id.toLowerCase().includes(lower) ||
                    ev.message.toLowerCase().includes(lower) ||
                    ev.source.toLowerCase().includes(lower)
                  );
                }}
                keyExtractor={(ev, idx) =>
                  String(ev.id ?? `${ev.rule_id}-${ev.ts}-${idx}`)
                }
                headerSlot={
                  <button
                    type="button"
                    aria-pressed={unackedOnly}
                    onClick={() => setUnackedOnly((prev) => !prev)}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                      unackedOnly
                        ? "border-orca/50 bg-orca/15 text-orca"
                        : "border-hairline bg-canvas/50 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <span>Unacked only</span>
                    <span className="telemetry-mono rounded-full bg-white/10 px-1.5 py-0.5 text-[11px] leading-none">
                      {unackedCount}
                    </span>
                  </button>
                }
                emptyState={
                  <p className="rounded-lg border border-hairline bg-canvas/50 px-3 py-4 text-center text-xs text-slate-400">
                    {events.length === 0
                      ? "No recent events recorded."
                      : unackedOnly
                        ? "No unacknowledged events."
                        : "No matching events."}
                  </p>
                }
                renderItem={(ev) => {
                  const isAcking = ev.id !== null && ackingIds.has(ev.id);
                  return (
                    <div className="flex min-w-0 items-start justify-between gap-3 overflow-hidden rounded-lg border border-hairline bg-canvas/50 px-3 py-2.5 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${SEVERITY_DOT[ev.severity]}`}
                          />
                          <span className="min-w-0 truncate font-medium text-slate-100">
                            {ev.rule_id}
                          </span>
                          <span className="telemetry-mono shrink-0 text-[11px] text-slate-500">
                            {formatEventTimestamp(ev.ts)}
                          </span>
                        </div>
                        <p className="mt-1 min-w-0 break-words text-slate-300">
                          {ev.message}
                        </p>
                      </div>
                      {ev.id !== null && !ev.acked ? (
                        <button
                          type="button"
                          disabled={isAcking}
                          onClick={() => void handleAck(ev.id!)}
                          className="min-h-11 shrink-0 rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs font-medium text-slate-200 hover:border-orca/40 hover:text-orca disabled:opacity-50"
                        >
                          {isAcking ? "Acking..." : "Acknowledge"}
                        </button>
                      ) : ev.acked ? (
                        <span className="shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-slate-400">
                          Acknowledged
                        </span>
                      ) : null}
                    </div>
                  );
                }}
              />
            </div>
          </div>

          <LogsDrawer />
        </div>
      )}

      {/* Bottom Action Sheet: End process */}
      <BottomActionSheet
        open={pendingProcess !== null}
        title={
          pendingProcess
            ? `End ${pendingProcess.name} (PID ${pendingProcess.pid})?`
            : ""
        }
        body="This sends SIGTERM to the process. Unsaved work in this process may be lost."
        confirmLabel="End process"
        confirmTone="danger"
        isLoading={isSubmittingAction}
        loadingLabel="Ending..."
        onConfirm={handleConfirmTerminate}
        onCancel={() => setPendingProcess(null)}
      />

      {/* Bottom Action Sheet: Restart Orca */}
      <BottomActionSheet
        open={confirmRestartOpen}
        title="Restart Orca runtime?"
        body="Active Orca agent sessions will briefly disconnect while the supervised service restarts."
        confirmLabel="Restart Orca"
        confirmTone="danger"
        isLoading={isSubmittingAction}
        loadingLabel="Restarting..."
        onConfirm={handleConfirmRestart}
        onCancel={() => setConfirmRestartOpen(false)}
      />
    </section>
  );
}
