import { AlertBanner } from "../components/AlertBanner";
import { MetricCard, type MetricTone } from "../components/MetricCard";
import { CollapsibleCard } from "../components/ui/CollapsibleCard";
import type { ServiceState, SnapshotResponse } from "../types/telemetry";

export type FleetSubTab = "items" | "worktrees" | "automations";
export type FleetItemStatusFilter =
  | "active"
  | "all"
  | "needs-you"
  | "in-progress"
  | "waiting";

export interface FleetDeepLink {
  subTab: FleetSubTab;
  statusFilter?: FleetItemStatusFilter;
}

interface OverviewPageProps {
  snapshot: SnapshotResponse | null;
  onAckEvent: (eventId: number) => Promise<void>;
  onOpenFleet?: (target?: FleetDeepLink) => void;
}

const SERVICE_PILL_STYLES: Record<
  ServiceState,
  { pill: string; dot: string }
> = {
  active: {
    pill: "border-healthy/30 bg-healthy/10 text-healthy",
    dot: "bg-healthy",
  },
  failed: {
    pill: "border-critical/40 bg-critical/15 text-critical",
    dot: "bg-critical",
  },
  inactive: {
    pill: "border-hairline bg-canvas/60 text-slate-400",
    dot: "bg-slate-500",
  },
  unknown: {
    pill: "border-warning/30 bg-warning/10 text-warning",
    dot: "bg-warning",
  },
};

function getRamTone(ramPct: number): MetricTone {
  if (ramPct > 90) return "critical";
  if (ramPct > 80) return "warning";
  return "healthy";
}

function getCpuTone(cpuPct: number): MetricTone {
  if (cpuPct > 90) return "critical";
  if (cpuPct > 75) return "warning";
  return "healthy";
}

function getTempTone(tempC: number | null): MetricTone {
  if (tempC === null) return "neutral";
  if (tempC > 85) return "warning";
  return "healthy";
}

export function OverviewPage({
  snapshot,
  onAckEvent,
  onOpenFleet,
}: OverviewPageProps) {
  if (!snapshot) {
    return (
      <section className="rounded-xl border border-hairline bg-surface p-4">
        <p className="text-sm text-slate-400">Loading telemetry snapshot...</p>
      </section>
    );
  }

  const { host, services, orca, events } = snapshot;
  const batteryTone: MetricTone =
    !host.on_ac || (host.battery_pct !== null && host.battery_pct < 30)
      ? "warning"
      : "healthy";

  const needsYouCount = orca.item_counts["needs-you"] ?? 0;
  const inProgressCount = orca.item_counts["in-progress"] ?? 0;
  const waitingCount = orca.item_counts["waiting"] ?? 0;
  const activeServicesCount = services.services.filter((svc) => svc.active).length;

  return (
    <section className="space-y-3">
      <AlertBanner events={events} onAck={onAckEvent} />

      <div className="rounded-xl border border-hairline bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Orca Runtime
          </h2>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
              orca.status.reachable
                ? "bg-healthy/15 text-healthy"
                : "bg-critical/15 text-critical"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                orca.status.reachable ? "bg-healthy" : "bg-critical"
              }`}
            />
            {orca.status.reachable ? "Reachable" : "Unreachable"}
          </span>
        </div>

        {!orca.status.reachable && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-critical/40 bg-critical/10 px-3 py-2 text-xs text-critical"
          >
            Orca runtime unreachable. Check that orca serve is running on the
            host.
          </div>
        )}

        <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
          <button
            type="button"
            onClick={() => onOpenFleet?.({ subTab: "worktrees" })}
            className="min-h-11 rounded-lg border border-hairline bg-canvas/50 p-2.5 text-left transition-colors hover:border-orca/40 hover:bg-canvas/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70"
          >
            <div className="text-slate-400">Worktrees</div>
            <div className="telemetry-mono mt-1 text-lg font-semibold text-orca">
              {orca.memory.worktree_count}
            </div>
          </button>
          <button
            type="button"
            onClick={() =>
              onOpenFleet?.({ subTab: "items", statusFilter: "needs-you" })
            }
            className={`min-h-11 rounded-lg border p-2.5 text-left transition-colors hover:border-orca/50 hover:bg-canvas/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70 ${
              needsYouCount > 0
                ? "border-[#38BDF8]/40 bg-[#38BDF8]/10"
                : "border-hairline bg-canvas/50"
            }`}
          >
            <div className="text-slate-400">Needs You</div>
            <div className="telemetry-mono mt-1 text-lg font-semibold text-orca">
              {needsYouCount}
            </div>
          </button>
          <button
            type="button"
            onClick={() =>
              onOpenFleet?.({ subTab: "items", statusFilter: "in-progress" })
            }
            className="min-h-11 rounded-lg border border-hairline bg-canvas/50 p-2.5 text-left transition-colors hover:border-orca/40 hover:bg-canvas/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70"
          >
            <div className="text-slate-400">In Progress</div>
            <div className="telemetry-mono mt-1 text-lg font-semibold text-slate-100">
              {inProgressCount}
            </div>
          </button>
          <button
            type="button"
            onClick={() =>
              onOpenFleet?.({ subTab: "items", statusFilter: "waiting" })
            }
            className="min-h-11 rounded-lg border border-hairline bg-canvas/50 p-2.5 text-left transition-colors hover:border-orca/40 hover:bg-canvas/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70"
          >
            <div className="text-slate-400">Waiting</div>
            <div className="telemetry-mono mt-1 text-lg font-semibold text-slate-100">
              {waitingCount}
            </div>
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span className="telemetry-mono">
            App {orca.memory.app_mem_mb} MiB · Sessions{" "}
            {orca.memory.total_session_mem_mb} MiB
            {orca.status.app_version ? ` · v${orca.status.app_version}` : ""}
          </span>
          {onOpenFleet && (
            <button
              type="button"
              onClick={() => onOpenFleet()}
              className="inline-flex min-h-11 items-center rounded-lg px-2.5 py-2 font-medium text-orca transition-colors hover:bg-orca/10 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70"
            >
              View Fleet →
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <MetricCard
          label="CPU"
          value={`${host.cpu_pct.toFixed(1)}%`}
          subValue={`Load ${host.load_avg.map((v) => v.toFixed(2)).join(" ")}`}
          percent={host.cpu_pct}
          tone={getCpuTone(host.cpu_pct)}
        />
        <MetricCard
          label="RAM"
          value={`${host.ram_pct.toFixed(1)}%`}
          subValue={`${Math.round(host.ram_used_mb)} / ${Math.round(host.ram_total_mb)} MiB`}
          percent={host.ram_pct}
          tone={getRamTone(host.ram_pct)}
        />
        <MetricCard
          label="Temp"
          value={host.temp_c !== null ? `${Math.round(host.temp_c)}°C` : "N/A"}
          subValue={`Disk ${host.disk_pct.toFixed(0)}%`}
          tone={getTempTone(host.temp_c)}
        />
        <MetricCard
          label="Power"
          value={
            host.battery_pct !== null
              ? `${Math.round(host.battery_pct)}%`
              : host.on_ac
                ? "AC"
                : "Battery"
          }
          subValue={host.on_ac ? "On AC power" : "On battery"}
          percent={host.battery_pct}
          badge={host.on_ac ? "AC" : "Battery"}
          tone={batteryTone}
        />

        {host.gpu !== null && (
          <MetricCard
            className="col-span-2"
            label="GPU / VRAM"
            value={`${Math.round(host.gpu.gpu_pct)}%`}
            subValue={`VRAM ${Math.round(host.gpu.vram_used_mb)} / ${Math.round(host.gpu.vram_total_mb)} MiB${
              host.gpu.gpu_temp_c !== null
                ? ` · ${Math.round(host.gpu.gpu_temp_c)}°C`
                : ""
            }`}
            percent={host.gpu.gpu_pct}
            tone={
              host.gpu.gpu_temp_c !== null && host.gpu.gpu_temp_c > 85
                ? "warning"
                : "orca"
            }
          />
        )}
      </div>

      <CollapsibleCard
        title="Watched Services"
        summary={`${activeServicesCount}/${services.services.length} active`}
        defaultOpen={false}
      >
        {services.services.length === 0 ? (
          <p className="text-sm text-slate-400">
            No watched services configured.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {services.services.map((service) => {
              const style =
                SERVICE_PILL_STYLES[service.status] ??
                SERVICE_PILL_STYLES.unknown;
              return (
                <span
                  key={service.name}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${style.pill}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                  <span>{service.name}</span>
                  <span className="opacity-75">· {service.status}</span>
                </span>
              );
            })}
          </div>
        )}
      </CollapsibleCard>
    </section>
  );
}
