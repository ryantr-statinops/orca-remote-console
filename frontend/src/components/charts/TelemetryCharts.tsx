import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { fetchLogs, fetchMetricsHistory } from "../../services/api";
import type {
  AlertEvent,
  HistoryRange,
  HostHistoryPoint,
  HostSnapshot,
  LogsResponse,
  OrcaFleetSnapshot,
  OrcaHistoryPoint,
} from "../../types/telemetry";
import { echarts, type TelemetryChartOption } from "./echartsSetup";
import { ScrubReadoutBar, type ScrubReadoutData } from "./ScrubReadoutBar";

const CHART_GROUP = "telemetry-sync";
const RANGES: HistoryRange[] = ["1h", "6h", "24h", "7d", "30d"];

interface TelemetryChartsProps {
  events: AlertEvent[];
  latestHost: HostSnapshot | null;
  latestOrca: OrcaFleetSnapshot | null;
}

function findNearestIndex<T extends { ts: number }>(
  points: readonly T[],
  targetTsSec: number,
): number {
  if (points.length === 0) return -1;
  let bestIdx = 0;
  let bestDiff = Math.abs(points[0].ts - targetTsSec);
  for (let i = 1; i < points.length; i += 1) {
    const diff = Math.abs(points[i].ts - targetTsSec);
    if (diff < bestDiff) {
      bestIdx = i;
      bestDiff = diff;
    }
  }
  return bestIdx;
}

function findNearestPoint<T extends { ts: number }>(
  points: readonly T[],
  targetTsSec: number,
): T | null {
  const idx = findNearestIndex(points, targetTsSec);
  return idx >= 0 ? points[idx] : null;
}

function severityColor(severity: AlertEvent["severity"]): string {
  if (severity === "critical") return "#F43F5E";
  if (severity === "warning") return "#F59E0B";
  return "#38BDF8";
}

function formatEventTime(tsSec: number): string {
  return new Date(tsSec * 1000).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function TelemetryCharts({
  events,
  latestHost,
  latestOrca,
}: TelemetryChartsProps) {
  const [range, setRange] = useState<HistoryRange>("1h");
  const [hostPoints, setHostPoints] = useState<HostHistoryPoint[]>([]);
  const [orcaPoints, setOrcaPoints] = useState<OrcaHistoryPoint[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const sliderId = useId();
  const [scrubToggle, setScrubToggle] = useState<boolean>(false);
  const [isTouching, setIsTouching] = useState<boolean>(false);
  const [isInspecting, setIsInspecting] = useState<boolean>(false);
  const [scrubTsSec, setScrubTsSec] = useState<number | null>(null);

  const [selectedEvent, setSelectedEvent] = useState<AlertEvent | null>(null);
  const [contextLogs, setContextLogs] = useState<LogsResponse | null>(null);
  const [logsLoading, setLogsLoading] = useState<boolean>(false);
  const [logsError, setLogsError] = useState<string | null>(null);

  const hostChartContainerRef = useRef<HTMLDivElement | null>(null);
  const orcaChartContainerRef = useRef<HTMLDivElement | null>(null);
  const hostChartRef = useRef<echarts.ECharts | null>(null);
  const orcaChartRef = useRef<echarts.ECharts | null>(null);
  const logsAbortRef = useRef<AbortController | null>(null);

  const isScrubMode = scrubToggle || scrubTsSec !== null;

  // Fetch historical metrics whenever range changes.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setIsInspecting(false);
    setScrubTsSec(null);

    fetchMetricsHistory(range, controller.signal)
      .then((res) => {
        setHostPoints(res.host);
        setOrcaPoints(res.orca);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          err instanceof Error ? err.message : "Failed to load metric history";
        setError(message);
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [range]);

  // Append live 5s updates when viewing live-capable ranges and not paused.
  useEffect(() => {
    if (isInspecting || (range !== "1h" && range !== "6h")) {
      return;
    }

    if (latestHost) {
      const hostTs = Math.floor(
        Date.parse(latestHost.meta.collected_at) / 1000,
      );
      if (Number.isFinite(hostTs)) {
        setHostPoints((prev) => {
          const last = prev[prev.length - 1];
          if (last && hostTs <= last.ts) return prev;
          const nextPoint: HostHistoryPoint = {
            ts: hostTs,
            cpu_pct: latestHost.cpu_pct,
            cpu_max: null,
            ram_pct: latestHost.ram_pct,
            ram_max: null,
            temp_c: latestHost.temp_c,
            disk_pct: latestHost.disk_pct,
            battery_pct: latestHost.battery_pct,
            gpu_pct: latestHost.gpu?.gpu_pct ?? null,
          };
          return [...prev, nextPoint];
        });
      }
    }

    if (latestOrca) {
      const orcaTs = Math.floor(
        Date.parse(latestOrca.meta.collected_at) / 1000,
      );
      if (Number.isFinite(orcaTs)) {
        setOrcaPoints((prev) => {
          const last = prev[prev.length - 1];
          if (last && orcaTs <= last.ts) return prev;
          const nextPoint: OrcaHistoryPoint = {
            ts: orcaTs,
            app_mem_mb: latestOrca.memory.app_mem_mb,
            worktree_count: latestOrca.memory.worktree_count,
            total_session_mem_mb: latestOrca.memory.total_session_mem_mb,
          };
          return [...prev, nextPoint];
        });
      }
    }
  }, [latestHost, latestOrca, isInspecting, range]);

  // Open Spike-to-Context for an alert event marker.
  const openEventContext = useCallback((event: AlertEvent) => {
    logsAbortRef.current?.abort();
    const controller = new AbortController();
    logsAbortRef.current = controller;

    setSelectedEvent(event);
    setLogsLoading(true);
    setLogsError(null);
    setContextLogs(null);

    const logSource = event.source === "orca" ? "orca" : "console";
    fetchLogs(logSource, 100, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setContextLogs(res);
        setLogsLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLogsError(
          "Unable to read logs. Verify the unit or log source is available.",
        );
        setLogsLoading(false);
      });
  }, []);

  useEffect(() => {
    return () => {
      logsAbortRef.current?.abort();
    };
  }, []);

  // Initialize synchronized ECharts instances.
  useEffect(() => {
    const hostEl = hostChartContainerRef.current;
    const orcaEl = orcaChartContainerRef.current;
    if (!hostEl || !orcaEl) return;

    const hostChart = echarts.init(hostEl, undefined, { renderer: "canvas" });
    const orcaChart = echarts.init(orcaEl, undefined, { renderer: "canvas" });

    hostChart.group = CHART_GROUP;
    orcaChart.group = CHART_GROUP;
    echarts.connect(CHART_GROUP);

    hostChartRef.current = hostChart;
    orcaChartRef.current = orcaChart;

    // Configure base layout, axes, and dataZoom once so subsequent series updates do not reset zoom.
    const baseHostOption: TelemetryChartOption = {
      animation: false,
      grid: { top: 18, right: 38, bottom: 24, left: 38 },
      tooltip: {
        trigger: "axis",
        triggerOn: "none",
        axisPointer: {
          type: "line",
          lineStyle: { color: "rgba(56, 189, 248, 0.6)", width: 1 },
        },
        formatter: () => "",
        backgroundColor: "transparent",
        borderWidth: 0,
        padding: 0,
      },
      dataZoom: [
        {
          type: "inside",
          xAxisIndex: 0,
          filterMode: "none",
          zoomOnMouseWheel: true,
          moveOnMouseMove: false,
          preventDefaultMouseMove: false,
        },
      ],
      xAxis: {
        type: "time",
        axisLine: { lineStyle: { color: "rgba(255,255,255,0.12)" } },
        axisLabel: { color: "#94A3B8", fontSize: 10 },
        splitLine: { show: false },
      },
      yAxis: [
        {
          type: "value",
          min: 0,
          max: 100,
          axisLabel: { color: "#38BDF8", fontSize: 10, formatter: "{value}%" },
          splitLine: { lineStyle: { color: "rgba(255,255,255,0.06)" } },
        },
        {
          type: "value",
          min: 20,
          max: 110,
          axisLabel: { color: "#F59E0B", fontSize: 10, formatter: "{value}°" },
          splitLine: { show: false },
        },
      ],
    };

    const baseOrcaOption: TelemetryChartOption = {
      animation: false,
      grid: { top: 14, right: 38, bottom: 24, left: 46 },
      tooltip: {
        trigger: "axis",
        triggerOn: "none",
        axisPointer: {
          type: "line",
          lineStyle: { color: "rgba(16, 185, 129, 0.6)", width: 1 },
        },
        formatter: () => "",
        backgroundColor: "transparent",
        borderWidth: 0,
        padding: 0,
      },
      dataZoom: [
        {
          type: "inside",
          xAxisIndex: 0,
          filterMode: "none",
          zoomOnMouseWheel: true,
          moveOnMouseMove: false,
          preventDefaultMouseMove: false,
        },
      ],
      xAxis: {
        type: "time",
        axisLine: { lineStyle: { color: "rgba(255,255,255,0.12)" } },
        axisLabel: { color: "#94A3B8", fontSize: 10 },
        splitLine: { show: false },
      },
      yAxis: {
        type: "value",
        min: 0,
        axisLabel: { color: "#10B981", fontSize: 10, formatter: "{value}M" },
        splitLine: { lineStyle: { color: "rgba(255,255,255,0.06)" } },
      },
    };

    hostChart.setOption(baseHostOption);
    orcaChart.setOption(baseOrcaOption);

    const handleAxisPointer = (params: unknown) => {
      const event = params as { axesInfo?: Array<{ value?: number }> };
      const valueMs = event.axesInfo?.[0]?.value;
      if (typeof valueMs === "number" && Number.isFinite(valueMs)) {
        setScrubTsSec(Math.round(valueMs / 1000));
      }
    };

    const handleDataZoom = (params: unknown) => {
      const zoom = params as {
        start?: number;
        end?: number;
        batch?: Array<{ start?: number; end?: number }>;
      };
      const start = zoom.batch?.[0]?.start ?? zoom.start ?? 0;
      const end = zoom.batch?.[0]?.end ?? zoom.end ?? 100;
      if (start > 0.5 || end < 99.5) {
        setIsInspecting(true);
      } else {
        setIsInspecting(false);
      }
    };

    const handleMarkPointClick = (params: unknown) => {
      const clicked = params as { data?: { alertEvent?: AlertEvent } };
      if (clicked.data?.alertEvent) {
        openEventContext(clicked.data.alertEvent);
      }
    };

    hostChart.on("updateAxisPointer", handleAxisPointer);
    orcaChart.on("updateAxisPointer", handleAxisPointer);
    hostChart.on("datazoom", handleDataZoom);
    orcaChart.on("datazoom", handleDataZoom);
    hostChart.on("click", { componentType: "markPoint" }, handleMarkPointClick);

    const observer = new ResizeObserver(() => {
      hostChart.resize();
      orcaChart.resize();
    });
    observer.observe(hostEl);
    observer.observe(orcaEl);

    return () => {
      observer.disconnect();
      hostChart.off("updateAxisPointer", handleAxisPointer);
      orcaChart.off("updateAxisPointer", handleAxisPointer);
      hostChart.off("datazoom", handleDataZoom);
      orcaChart.off("datazoom", handleDataZoom);
      hostChart.off("click", handleMarkPointClick);
      echarts.disconnect(CHART_GROUP);
      hostChart.dispose();
      orcaChart.dispose();
      hostChartRef.current = null;
      orcaChartRef.current = null;
    };
  }, [openEventContext]);

  // Filter alert events that fall inside the active chart time window.
  const visibleEvents = useMemo(() => {
    if (hostPoints.length === 0) return [];
    const minTs = hostPoints[0].ts;
    const maxTs = hostPoints[hostPoints.length - 1].ts;
    return events.filter((ev) => ev.ts >= minTs && ev.ts <= maxTs);
  }, [events, hostPoints]);

  // Sync tooltip.triggerOn with Scrub mode without touching series or dataZoom.
  useEffect(() => {
    const triggerOn = scrubToggle ? "mousemove|click" : "none";
    hostChartRef.current?.setOption({ tooltip: { triggerOn } });
    orcaChartRef.current?.setOption({ tooltip: { triggerOn } });
    if (!scrubToggle) {
      hostChartRef.current?.dispatchAction({ type: "hideTip" });
      orcaChartRef.current?.dispatchAction({ type: "hideTip" });
    }
  }, [scrubToggle]);

  // Update Host CPU / Temp chart series (skip during active touch to avoid mid-gesture resets).
  useEffect(() => {
    const chart = hostChartRef.current;
    if (!chart || isTouching) return;

    const cpuSeriesData: Array<[number, number]> = hostPoints.map((pt) => [
      pt.ts * 1000,
      pt.cpu_pct,
    ]);
    const tempSeriesData: Array<[number, number | null]> = hostPoints.map(
      (pt) => [pt.ts * 1000, pt.temp_c],
    );

    const markPoints = visibleEvents.map((ev) => {
      const nearest = findNearestPoint(hostPoints, ev.ts);
      const yVal = nearest ? nearest.cpu_pct : 50;
      return {
        name: ev.rule_id,
        coord: [ev.ts * 1000, yVal],
        value: "!",
        alertEvent: ev,
        itemStyle: {
          color: severityColor(ev.severity),
        },
      };
    });

    const option: TelemetryChartOption = {
      series: [
        {
          name: "Host CPU",
          type: "line",
          yAxisIndex: 0,
          showSymbol: false,
          smooth: 0.2,
          lineStyle: { color: "#38BDF8", width: 2 },
          itemStyle: { color: "#38BDF8" },
          data: cpuSeriesData,
          markPoint: {
            symbol: "pin",
            symbolSize: 40,
            label: { color: "#090D16", fontSize: 12, fontWeight: "bold" },
            data: markPoints as never,
          },
        },
        {
          name: "Host Temp",
          type: "line",
          yAxisIndex: 1,
          showSymbol: false,
          smooth: 0.2,
          lineStyle: { color: "#F59E0B", width: 1.5 },
          itemStyle: { color: "#F59E0B" },
          data: tempSeriesData,
        },
      ],
    };

    chart.setOption(option, { notMerge: false });
  }, [hostPoints, visibleEvents, isTouching]);

  // Update Orca Worktree RAM chart series (skip during active touch to avoid mid-gesture resets).
  useEffect(() => {
    const chart = orcaChartRef.current;
    if (!chart || isTouching) return;

    const sessionRamData: Array<[number, number]> = orcaPoints.map((pt) => [
      pt.ts * 1000,
      pt.total_session_mem_mb,
    ]);
    const appRamData: Array<[number, number]> = orcaPoints.map((pt) => [
      pt.ts * 1000,
      pt.app_mem_mb,
    ]);

    const option: TelemetryChartOption = {
      series: [
        {
          name: "Worktree RAM",
          type: "line",
          showSymbol: false,
          smooth: 0.2,
          lineStyle: { color: "#10B981", width: 2 },
          itemStyle: { color: "#10B981" },
          data: sessionRamData,
        },
        {
          name: "Orca App RAM",
          type: "line",
          showSymbol: false,
          smooth: 0.2,
          lineStyle: { color: "#94A3B8", width: 1.5, type: "dashed" },
          itemStyle: { color: "#94A3B8" },
          data: appRamData,
        },
      ],
    };

    chart.setOption(option, { notMerge: false });
  }, [orcaPoints, isTouching]);

  const hideTips = useCallback(() => {
    hostChartRef.current?.dispatchAction({ type: "hideTip" });
    orcaChartRef.current?.dispatchAction({ type: "hideTip" });
  }, []);

  const handleJumpToLive = () => {
    setIsInspecting(false);
    setScrubTsSec(null);
    hideTips();
    hostChartRef.current?.dispatchAction({
      type: "dataZoom",
      start: 0,
      end: 100,
    });
    orcaChartRef.current?.dispatchAction({
      type: "dataZoom",
      start: 0,
      end: 100,
    });
  };

  const dispatchScrubAtPointer = (
    chart: echarts.ECharts | null,
    el: HTMLDivElement | null,
    clientX: number,
    clientY: number,
  ) => {
    if (!chart || !el) return;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    chart.dispatchAction({
      type: "showTip",
      x,
      y,
    });
  };

  const makePointerHandlers = (which: "host" | "orca") => ({
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!scrubToggle) return;
      setIsTouching(true);
      const chart =
        which === "host" ? hostChartRef.current : orcaChartRef.current;
      const el =
        which === "host"
          ? hostChartContainerRef.current
          : orcaChartContainerRef.current;
      dispatchScrubAtPointer(chart, el, e.clientX, e.clientY);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!scrubToggle) return;
      const chart =
        which === "host" ? hostChartRef.current : orcaChartRef.current;
      const el =
        which === "host"
          ? hostChartContainerRef.current
          : orcaChartContainerRef.current;
      dispatchScrubAtPointer(chart, el, e.clientX, e.clientY);
    },
    onPointerUp: () => {
      if (isTouching) {
        setIsTouching(false);
      }
      if (scrubToggle) {
        hideTips();
      }
    },
    onPointerCancel: () => {
      if (isTouching) {
        setIsTouching(false);
      }
      if (scrubToggle) {
        hideTips();
      }
    },
    onPointerLeave: () => {
      if (isTouching) {
        setIsTouching(false);
      }
      if (scrubToggle) {
        hideTips();
      }
    },
  });

  const timelineTimestamps = useMemo(() => {
    const tsSet = new Set<number>();
    for (const pt of hostPoints) tsSet.add(pt.ts);
    for (const pt of orcaPoints) tsSet.add(pt.ts);
    return Array.from(tsSet).sort((a, b) => a - b);
  }, [hostPoints, orcaPoints]);

  const sliderIndex = useMemo(() => {
    if (timelineTimestamps.length === 0) return 0;
    if (scrubTsSec === null) return timelineTimestamps.length - 1;
    let bestIdx = 0;
    let bestDiff = Math.abs(timelineTimestamps[0] - scrubTsSec);
    for (let i = 1; i < timelineTimestamps.length; i += 1) {
      const diff = Math.abs(timelineTimestamps[i] - scrubTsSec);
      if (diff < bestDiff) {
        bestIdx = i;
        bestDiff = diff;
      }
    }
    return bestIdx;
  }, [timelineTimestamps, scrubTsSec]);

  const handleSliderScrub = (nextIndex: number) => {
    if (timelineTimestamps.length === 0) return;
    const clamped = Math.max(
      0,
      Math.min(timelineTimestamps.length - 1, nextIndex),
    );
    if (clamped === timelineTimestamps.length - 1) {
      setScrubTsSec(null);
      hideTips();
      return;
    }
    const targetTs = timelineTimestamps[clamped];
    setScrubTsSec(targetTs);

    const hostIdx = findNearestIndex(hostPoints, targetTs);
    if (hostIdx >= 0) {
      hostChartRef.current?.dispatchAction({
        type: "showTip",
        seriesIndex: 0,
        dataIndex: hostIdx,
      });
    }
    const orcaIdx = findNearestIndex(orcaPoints, targetTs);
    if (orcaIdx >= 0) {
      orcaChartRef.current?.dispatchAction({
        type: "showTip",
        seriesIndex: 0,
        dataIndex: orcaIdx,
      });
    }
  };

  // Compute readout data for the fixed ScrubReadoutBar.
  const readoutData: ScrubReadoutData = useMemo(() => {
    const targetTs =
      scrubTsSec ??
      (hostPoints.length > 0 ? hostPoints[hostPoints.length - 1].ts : null);
    const hostPt =
      targetTs !== null ? findNearestPoint(hostPoints, targetTs) : null;
    const orcaPt =
      targetTs !== null ? findNearestPoint(orcaPoints, targetTs) : null;

    return {
      ts: hostPt?.ts ?? orcaPt?.ts ?? targetTs,
      cpuPct: hostPt?.cpu_pct ?? null,
      tempC: hostPt?.temp_c ?? null,
      worktreeRamMb: orcaPt?.total_session_mem_mb ?? null,
      appRamMb: orcaPt?.app_mem_mb ?? null,
      worktreeCount: orcaPt?.worktree_count ?? null,
    };
  }, [scrubTsSec, hostPoints, orcaPoints]);

  const surroundingEvents = useMemo(() => {
    if (!selectedEvent) return [];
    return events.filter(
      (ev) => Math.abs(ev.ts - selectedEvent.ts) <= 600,
    );
  }, [events, selectedEvent]);

  return (
    <div className="space-y-3 rounded-xl border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-medium text-slate-200">
            Telemetry History
          </h2>
          <p className="text-[11px] text-slate-400">
            Synced Host CPU/Temp &amp; Orca Worktree RAM
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isInspecting && (
            <button
              type="button"
              onClick={handleJumpToLive}
              className="min-h-11 rounded-lg bg-orca/20 px-3 py-2 text-xs font-medium text-orca hover:bg-orca/30"
            >
              Jump to Live
            </button>
          )}
          <button
            type="button"
            aria-pressed={scrubToggle}
            onClick={() => {
              setScrubToggle((prev) => {
                const next = !prev;
                if (!next) {
                  setScrubTsSec(null);
                  setIsTouching(false);
                  hideTips();
                }
                return next;
              });
            }}
            className={`min-h-11 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
              scrubToggle
                ? "border-orca bg-orca/20 text-orca"
                : "border-hairline bg-canvas/60 text-slate-300 hover:text-slate-100"
            }`}
          >
            {scrubToggle ? "Scrubbing" : "Scrub"}
          </button>
        </div>
      </div>

      {/* Range Selector */}
      <div
        role="group"
        aria-label="History range"
        className="grid grid-cols-5 gap-1.5 rounded-lg bg-canvas/60 p-1"
      >
        {RANGES.map((r) => {
          const active = r === range;
          return (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`min-h-11 rounded-md py-2 text-xs font-medium transition-colors ${
                active
                  ? "bg-surface text-orca shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {r}
            </button>
          );
        })}
      </div>

      {/* Fixed Readout Bar pinned above chart canvases */}
      <ScrubReadoutBar
        data={readoutData}
        range={range}
        isScrubMode={isScrubMode}
        isInspecting={isInspecting}
      />

      {error && (
        <div className="rounded-lg border border-critical/40 bg-critical/10 px-3 py-2 text-xs text-critical">
          {error}
        </div>
      )}

      {loading && hostPoints.length === 0 && (
        <p className="text-xs text-slate-400">Loading telemetry history...</p>
      )}

      {/* Host CPU / Temp Chart */}
      <div>
        <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
          <span>Host CPU % / Temp °C</span>
          {visibleEvents.length > 0 && (
            <span className="text-warning">
              {visibleEvents.length} alert marker
              {visibleEvents.length === 1 ? "" : "s"} (tap to inspect)
            </span>
          )}
        </div>
        <div
          ref={hostChartContainerRef}
          className={`h-44 w-full ${scrubToggle ? "touch-none" : "touch-pan-y"}`}
          {...makePointerHandlers("host")}
        />
      </div>

      {/* Orca Worktree RAM Chart */}
      <div>
        <div className="mb-1 text-[11px] text-slate-400">
          Orca Worktree RAM (MiB)
        </div>
        <div
          ref={orcaChartContainerRef}
          className={`h-40 w-full ${scrubToggle ? "touch-none" : "touch-pan-y"}`}
          {...makePointerHandlers("orca")}
        />
      </div>

      {/* Thumb-friendly timeline scrub slider (allows vertical page scroll over charts) */}
      {timelineTimestamps.length > 1 && (
        <div className="rounded-lg border border-hairline bg-canvas/50 px-3 py-2">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <label htmlFor={sliderId} className="font-medium">
              Timeline Scrub
            </label>
            <div className="flex items-center gap-2">
              <span className="telemetry-mono">
                {scrubTsSec !== null ? formatEventTime(scrubTsSec) : "Live"}
              </span>
              {scrubTsSec !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setScrubTsSec(null);
                    hideTips();
                  }}
                  className="min-h-11 rounded-lg px-2.5 text-xs font-medium text-orca hover:bg-orca/15"
                >
                  Live
                </button>
              )}
            </div>
          </div>
          <input
            id={sliderId}
            type="range"
            min={0}
            max={timelineTimestamps.length - 1}
            step={1}
            value={sliderIndex}
            aria-label="Scrub telemetry timeline"
            onChange={(event) => handleSliderScrub(Number(event.target.value))}
            className="mt-1 h-11 w-full cursor-pointer accent-orca"
          />
        </div>
      )}

      {/* Spike-to-Context Alert Marker Panel */}
      {selectedEvent && (
        <div className="rounded-lg border border-hairline bg-canvas/80 p-3 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: severityColor(selectedEvent.severity),
                  }}
                />
                <span className="font-semibold text-slate-100">
                  {selectedEvent.rule_id}
                </span>
                <span className="telemetry-mono text-[10px] text-slate-400">
                  {formatEventTime(selectedEvent.ts)}
                </span>
              </div>
              <p className="mt-1 text-slate-300">{selectedEvent.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedEvent(null)}
              className="min-h-11 min-w-11 shrink-0 rounded-lg px-3 py-2 text-xs text-slate-400 hover:bg-surface hover:text-slate-100"
            >
              Close
            </button>
          </div>

          {surroundingEvents.length > 1 && (
            <div className="mt-2 border-t border-hairline pt-2">
              <div className="text-[11px] font-medium text-slate-400">
                Surrounding Events (±10m)
              </div>
              <ul className="mt-1 space-y-1">
                {surroundingEvents.map((ev, idx) => (
                  <li
                    key={ev.id ?? `${ev.ts}-${idx}`}
                    className="flex items-center justify-between gap-2 text-[11px] text-slate-300"
                  >
                    <span className="truncate">{ev.message}</span>
                    <span className="telemetry-mono shrink-0 text-slate-500">
                      {formatEventTime(ev.ts)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-2 border-t border-hairline pt-2">
            <div className="text-[11px] font-medium text-slate-400">
              Log Context ({selectedEvent.source === "orca" ? "orca" : "console"})
            </div>
            {logsLoading ? (
              <p className="mt-1 text-[11px] text-slate-400">
                Loading logs...
              </p>
            ) : logsError ? (
              <p className="mt-1 text-[11px] text-critical">{logsError}</p>
            ) : contextLogs && contextLogs.lines.length === 0 ? (
              <p className="mt-1 text-[11px] text-slate-400">
                No log lines available for this source.
              </p>
            ) : contextLogs ? (
              <pre className="telemetry-mono mt-1 max-h-40 overflow-auto rounded bg-canvas p-2 text-[10px] leading-relaxed text-slate-300">
                {contextLogs.lines.slice(-25).join("\n")}
              </pre>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
