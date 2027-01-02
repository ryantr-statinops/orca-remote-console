import { useState } from "react";
import type { AlertEvent, AlertSeverity } from "../types/telemetry";

interface AlertBannerProps {
  events: AlertEvent[];
  onAck: (eventId: number) => Promise<void>;
}

const MAX_VISIBLE_ALERTS = 2;

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  critical: 3,
  warning: 2,
  info: 1,
};

const SEVERITY_STYLES: Record<
  AlertSeverity,
  { container: string; badge: string; label: string }
> = {
  critical: {
    container: "border-critical/40 bg-critical/10",
    badge: "bg-critical/20 text-critical",
    label: "Critical",
  },
  warning: {
    container: "border-warning/40 bg-warning/10",
    badge: "bg-warning/20 text-warning",
    label: "Warning",
  },
  info: {
    container: "border-orca/40 bg-orca/10",
    badge: "bg-orca/20 text-orca",
    label: "Info",
  },
};

function toTimestampMs(ts: number): number {
  return ts > 1_000_000_000_000 ? ts : ts * 1000;
}

function formatEventTime(ts: number): string {
  return new Date(toTimestampMs(ts)).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function AlertBanner({ events, onAck }: AlertBannerProps) {
  const [ackingIds, setAckingIds] = useState<Set<number>>(new Set());
  const [showAll, setShowAll] = useState(false);

  const prioritizedAlerts = events
    .filter((event) => !event.acked)
    .sort((a, b) => {
      const severityDiff =
        (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0);
      if (severityDiff !== 0) {
        return severityDiff;
      }
      return toTimestampMs(b.ts) - toTimestampMs(a.ts);
    });

  const hasHiddenAlerts = prioritizedAlerts.length > MAX_VISIBLE_ALERTS;
  const visibleAlerts =
    hasHiddenAlerts && !showAll
      ? prioritizedAlerts.slice(0, MAX_VISIBLE_ALERTS)
      : prioritizedAlerts;

  const handleAck = async (eventId: number) => {
    setAckingIds((prev) => {
      const next = new Set(prev);
      next.add(eventId);
      return next;
    });
    try {
      await onAck(eventId);
    } finally {
      setAckingIds((prev) => {
        const next = new Set(prev);
        next.delete(eventId);
        return next;
      });
    }
  };

  if (prioritizedAlerts.length === 0) {
    return (
      <div
        role="status"
        className="flex items-center gap-2.5 rounded-xl border border-healthy/30 bg-healthy/10 px-3.5 py-2.5 text-sm text-healthy"
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-healthy" />
        <span>All systems nominal — no active alerts.</span>
      </div>
    );
  }

  return (
    <div className="space-y-2" aria-label="Active alerts">
      {visibleAlerts.map((event, index) => {
        const style = SEVERITY_STYLES[event.severity] ?? SEVERITY_STYLES.info;
        const isAcking = event.id !== null && ackingIds.has(event.id);
        const key = event.id ?? `${event.rule_id}-${event.ts}-${index}`;

        return (
          <div
            key={key}
            role="alert"
            className={`flex items-start justify-between gap-3 rounded-xl border px-3.5 py-3 ${style.container}`}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${style.badge}`}
                >
                  {style.label}
                </span>
                <span className="text-xs font-medium text-slate-400">
                  {event.source}
                </span>
                <span className="telemetry-mono text-xs text-slate-400">
                  {formatEventTime(event.ts)}
                </span>
              </div>
              <p className="min-w-0 break-words text-sm text-slate-100">
                {event.message}
              </p>
            </div>

            {event.id !== null && (
              <button
                type="button"
                disabled={isAcking}
                onClick={() => void handleAck(event.id!)}
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-surface/80 px-3.5 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70 disabled:opacity-50"
              >
                {isAcking ? "Acking..." : "Ack"}
              </button>
            )}
          </div>
        );
      })}

      {hasHiddenAlerts && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((prev) => !prev)}
          className="flex min-h-11 w-full items-center justify-center rounded-xl border border-hairline bg-surface px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-orca/40 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70"
        >
          {showAll
            ? "Show fewer alerts"
            : `View all ${prioritizedAlerts.length} alerts`}
        </button>
      )}
    </div>
  );
}
