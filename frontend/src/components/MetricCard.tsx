export type MetricTone = "neutral" | "healthy" | "warning" | "critical" | "orca";

interface MetricCardProps {
  label: string;
  value: string;
  subValue?: string;
  percent?: number | null;
  tone?: MetricTone;
  badge?: string;
  className?: string;
}

const VALUE_TONE_CLASS: Record<MetricTone, string> = {
  neutral: "text-slate-100",
  healthy: "text-healthy",
  warning: "text-warning",
  critical: "text-critical",
  orca: "text-orca",
};

const BAR_TONE_CLASS: Record<MetricTone, string> = {
  neutral: "bg-slate-400",
  healthy: "bg-healthy",
  warning: "bg-warning",
  critical: "bg-critical",
  orca: "bg-orca",
};

const BADGE_TONE_CLASS: Record<MetricTone, string> = {
  neutral: "bg-white/10 text-slate-300",
  healthy: "bg-healthy/15 text-healthy",
  warning: "bg-warning/15 text-warning",
  critical: "bg-critical/15 text-critical",
  orca: "bg-orca/15 text-orca",
};

export function MetricCard({
  label,
  value,
  subValue,
  percent,
  tone = "neutral",
  badge,
  className = "",
}: MetricCardProps) {
  const clampedPercent =
    typeof percent === "number" && Number.isFinite(percent)
      ? Math.max(0, Math.min(100, percent))
      : null;

  return (
    <div
      className={`rounded-xl border border-hairline bg-surface p-3.5 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        {badge && (
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${BADGE_TONE_CLASS[tone]}`}
          >
            {badge}
          </span>
        )}
      </div>

      <div
        className={`telemetry-mono mt-1.5 text-xl font-semibold tracking-tight ${VALUE_TONE_CLASS[tone]}`}
      >
        {value}
      </div>

      {subValue && (
        <div className="telemetry-mono mt-0.5 text-xs text-slate-400">
          {subValue}
        </div>
      )}

      {clampedPercent !== null && (
        <div
          className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10"
          role="progressbar"
          aria-valuenow={Math.round(clampedPercent)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${label} utilization`}
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ${BAR_TONE_CLASS[tone]}`}
            style={{ width: `${clampedPercent}%` }}
          />
        </div>
      )}
    </div>
  );
}
