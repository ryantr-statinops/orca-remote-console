import { useMemo, useState } from "react";
import { BottomActionSheet } from "../components/BottomActionSheet";
import { TelemetryCharts } from "../components/charts/TelemetryCharts";
import { LogsDrawer } from "../components/LogsDrawer";
import { ProcessListCard } from "../components/ProcessListCard";
import { StorageBreakdownCard } from "../components/StorageBreakdownCard";
import type { ToastTone } from "../components/Toast";
import { TokenSettingsCard } from "../components/TokenSettingsCard";
import type {
  AlertSeverity,
  ProcessInfo,
  SnapshotResponse,
} from "../types/telemetry";

interface SystemPageProps {
  snapshot: SnapshotResponse | null;
  storedToken: string | null;
  onSaveToken: (nextToken: string) => void;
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
  storedToken,
  onSaveToken,
  onTerminateProcess,
  onRestartOrca,
  onAckEvent,
  onNotify,
}: SystemPageProps) {
  const [pendingProcess, setPendingProcess] = useState<ProcessInfo | null>(
    null,
  );
  const [confirmRestartOpen, setConfirmRestartOpen] = useState(false);
  const [isSubmittingAction, setIsSubmittingAction] = useState(false);

  const events = useMemo(() => {
    if (!snapshot) return [];
    return [...snapshot.events].sort((a, b) => b.ts - a.ts);
  }, [snapshot]);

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
    <section className="space-y-4">
      <TelemetryCharts
        events={snapshot?.events ?? []}
        latestHost={snapshot?.host ?? null}
        latestOrca={snapshot?.orca ?? null}
      />

      {/* Quick Actions */}
      <div className="rounded-xl border border-hairline bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Quick Actions
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {restartDisabledReason ??
                "orca-serve.service is active under systemd --user."}
            </p>
          </div>
          <button
            type="button"
            aria-disabled={!isOrcaSupervised}
            onClick={handleRestartClick}
            className={`shrink-0 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors ${
              isOrcaSupervised
                ? "border-warning/40 bg-warning/10 text-warning hover:bg-warning/20"
                : "cursor-not-allowed border-hairline bg-canvas text-slate-500"
            }`}
          >
            Restart Orca
          </button>
        </div>
      </div>

      {/* Top Processes */}
      <ProcessListCard
        processes={snapshot?.host.top_processes ?? []}
        onRequestEndProcess={setPendingProcess}
      />

      {/* Logs */}
      <LogsDrawer />

      {/* Storage Breakdown */}
      <StorageBreakdownCard />

      {/* Event Timeline */}
      <div className="rounded-xl border border-hairline bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Event Timeline
          </h2>
          <span className="telemetry-mono text-xs text-slate-400">
            {events.length}
          </span>
        </div>

        {events.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">
            No recent events recorded.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {events.map((ev, idx) => (
              <li
                key={ev.id ?? `${ev.rule_id}-${ev.ts}-${idx}`}
                className="flex items-start justify-between gap-3 rounded-lg border border-hairline bg-canvas/50 px-3 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${SEVERITY_DOT[ev.severity]}`}
                    />
                    <span className="font-medium text-slate-100">
                      {ev.rule_id}
                    </span>
                    <span className="telemetry-mono text-[11px] text-slate-500">
                      {formatEventTimestamp(ev.ts)}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-300">{ev.message}</p>
                </div>
                {ev.id !== null && !ev.acked ? (
                  <button
                    type="button"
                    onClick={() => void onAckEvent(ev.id!)}
                    className="shrink-0 rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-orca/40 hover:text-orca"
                  >
                    Acknowledge
                  </button>
                ) : ev.acked ? (
                  <span className="shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-slate-400">
                    Acknowledged
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Token Settings */}
      <TokenSettingsCard storedToken={storedToken} onSaveToken={onSaveToken} />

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
