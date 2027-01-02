import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BottomActionSheet } from "../components/BottomActionSheet";
import { AppShell } from "../components/AppShell";
import { ProcessListCard } from "../components/ProcessListCard";
import { TelemetryCharts } from "../components/charts/TelemetryCharts";
import { OverviewPage } from "../pages/OverviewPage";
import { SystemPage } from "../pages/SystemPage";
import { fetchMetricsHistory } from "../services/api";
import type { GpuMetrics, SnapshotResponse } from "../types/telemetry";

type ChartEventHandler = (params: unknown) => void;

const chartRegistry = vi.hoisted(() => ({
  handlers: new Map<string, ChartEventHandler[]>(),
  dispatchAction: vi.fn(),
}));

vi.mock("../components/charts/echartsSetup", () => {
  const createMockChart = () => ({
    group: "",
    on: vi.fn((event: string, ...args: unknown[]) => {
      const handler = args[args.length - 1] as ChartEventHandler;
      const existing = chartRegistry.handlers.get(event) ?? [];
      existing.push(handler);
      chartRegistry.handlers.set(event, existing);
    }),
    off: vi.fn(),
    setOption: vi.fn(),
    dispatchAction: chartRegistry.dispatchAction,
    resize: vi.fn(),
    dispose: vi.fn(),
  });

  return {
    echarts: {
      init: vi.fn(() => createMockChart()),
      connect: vi.fn(),
      disconnect: vi.fn(),
    },
  };
});

vi.mock("../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/api")>();
  return {
    ...actual,
    fetchMetricsHistory: vi.fn(),
    fetchLogs: vi.fn(),
    fetchStorageBreakdown: vi.fn().mockResolvedValue({
      entries: [],
      total_mb: 0,
    }),
  };
});

class MockResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function makeSnapshot(gpu: GpuMetrics | null): SnapshotResponse {
  return {
    generated_at: "2027-01-02T03:00:00Z",
    events: [],
    host: {
      cpu_pct: 22.5,
      load_avg: [0.4, 0.3, 0.2],
      ram_pct: 50.0,
      ram_used_mb: 8000,
      ram_total_mb: 16000,
      swap_pct: 0,
      disk_pct: 40,
      net_rx_bytes: 100,
      net_tx_bytes: 200,
      temp_c: 54,
      battery_pct: 95,
      on_ac: true,
      gpu,
      top_processes: [],
      meta: {
        collected_at: "2027-01-02T03:00:00Z",
        stale: false,
        error: null,
      },
    },
    services: {
      services: [{ name: "tailscaled", status: "active", active: true }],
      meta: {
        collected_at: "2027-01-02T03:00:00Z",
        stale: false,
        error: null,
      },
    },
    orca: {
      status: {
        app_running: true,
        app_pid: 4242,
        runtime_state: "running",
        reachable: true,
        connection_state: "connected",
        app_version: "1.0.0",
        graph_state: "ready",
      },
      memory: {
        app_mem_mb: 160,
        total_session_mem_mb: 320,
        worktree_count: 2,
      },
      worktrees: [],
      bots: [],
      items: [],
      item_counts: { "needs-you": 1, "in-progress": 2, waiting: 0 },
      automations: [],
      ports: [],
      meta: {
        collected_at: "2027-01-02T03:00:00Z",
        stale: false,
        error: null,
      },
    },
  };
}

describe("UI guards and Pause-on-Inspect state", () => {
  beforeEach(() => {
    chartRegistry.handlers.clear();
    chartRegistry.dispatchAction.mockClear();
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("auto-hides GPU card when host.gpu is null and renders it when present", () => {
    const { rerender } = render(
      <OverviewPage snapshot={makeSnapshot(null)} onAckEvent={vi.fn()} />,
    );

    expect(screen.queryByText("GPU / VRAM")).not.toBeInTheDocument();

    rerender(
      <OverviewPage
        snapshot={makeSnapshot({
          gpu_pct: 42,
          vram_used_mb: 2048,
          vram_total_mb: 8192,
          gpu_temp_c: 64,
        })}
        onAckEvent={vi.fn()}
      />,
    );

    expect(screen.getByText("GPU / VRAM")).toBeInTheDocument();
    expect(screen.getByText("42%")).toBeInTheDocument();
    expect(screen.getByText("VRAM 2048 / 8192 MiB · 64°C")).toBeInTheDocument();
  });

  it("enforces BottomActionSheet copy and disabled guards while loading", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    const { rerender } = render(
      <BottomActionSheet
        open={true}
        title="End worker (PID 4242)?"
        body="This sends SIGTERM to the process. Unsaved work in this process may be lost."
        confirmLabel="End process"
        confirmTone="danger"
        isLoading={true}
        loadingLabel="Ending..."
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const loadingConfirmBtn = screen.getByRole("button", { name: "Ending..." });
    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    expect(loadingConfirmBtn).toBeDisabled();
    expect(cancelBtn).toBeDisabled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();

    rerender(
      <BottomActionSheet
        open={true}
        title="End worker (PID 4242)?"
        body="This sends SIGTERM to the process. Unsaved work in this process may be lost."
        confirmLabel="End process"
        confirmTone="danger"
        isLoading={false}
        loadingLabel="Ending..."
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const confirmBtn = screen.getByRole("button", { name: "End process" });
    expect(confirmBtn).toBeEnabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();

    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("shows compact protected badge for protected processes and allows ending unprotected processes", () => {
    const onRequestEndProcess = vi.fn();
    render(
      <ProcessListCard
        processes={[
          {
            pid: 1,
            name: "systemd",
            username: "root",
            cpu_pct: 0.5,
            ram_mb: 12,
            protected: true,
          },
          {
            pid: 2222,
            name: "python",
            username: "ryantran",
            cpu_pct: 12.0,
            ram_mb: 120,
            protected: false,
          },
        ]}
        onRequestEndProcess={onRequestEndProcess}
      />,
    );

    const protectedBtn = screen.getByRole("button", {
      name: "Protected system process",
    });
    expect(protectedBtn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(protectedBtn);
    expect(protectedBtn).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByText(/Protected system process — cannot be terminated/),
    ).toBeInTheDocument();

    const endButtons = screen.getAllByRole("button", { name: "End process" });
    expect(endButtons).toHaveLength(1);
    expect(endButtons[0]).toBeEnabled();
    fireEvent.click(endButtons[0]);
    expect(onRequestEndProcess).toHaveBeenCalledWith(
      expect.objectContaining({ pid: 2222, name: "python" }),
    );
  });

  it("enters Pause-on-Inspect on dataZoom and resets to Live on Jump to Live", async () => {
    vi.mocked(fetchMetricsHistory).mockResolvedValue({
      range: "1h",
      resolution_s: 5,
      host: [
        {
          ts: 1700000000,
          cpu_pct: 25.0,
          cpu_max: null,
          ram_pct: 40.0,
          ram_max: null,
          temp_c: 55.0,
          disk_pct: 30.0,
          battery_pct: 90.0,
          gpu_pct: null,
        },
      ],
      orca: [
        {
          ts: 1700000000,
          app_mem_mb: 140,
          worktree_count: 1,
          total_session_mem_mb: 260,
        },
      ],
    });

    render(<TelemetryCharts events={[]} latestHost={null} latestOrca={null} />);

    await waitFor(() => {
      expect(fetchMetricsHistory).toHaveBeenCalledWith("1h", expect.any(AbortSignal));
    });

    expect(screen.getByText("Live")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Jump to Live" }),
    ).not.toBeInTheDocument();

    // Simulate user zooming/panning into chart history
    const zoomHandlers = chartRegistry.handlers.get("datazoom") ?? [];
    expect(zoomHandlers.length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "1h" }));
    // Trigger datazoom via registered handler
    const triggerZoom = () => {
      for (const fn of zoomHandlers) {
        fn({ start: 20, end: 80 });
      }
    };
    triggerZoom();

    await waitFor(() => {
      expect(screen.getByText("Inspect")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Jump to Live" }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Jump to Live" }));

    await waitFor(() => {
      expect(screen.getByText("Live")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Jump to Live" }),
      ).not.toBeInTheDocument();
    });

    expect(chartRegistry.dispatchAction).toHaveBeenCalledWith({
      type: "dataZoom",
      start: 0,
      end: 100,
    });
  });

  it("applies safe-area-inset-top padding to AppShell header", () => {
    render(
      <AppShell
        activeTab="overview"
        onTabChange={vi.fn()}
        connectionStatus="connected"
        isStale={false}
        isSyncing={false}
        toasts={[]}
        onDismissToast={vi.fn()}
      >
        <div>Body</div>
      </AppShell>,
    );

    const header = screen.getByRole("banner");
    expect(header).toHaveAttribute(
      "style",
      expect.stringContaining("env(safe-area-inset-top)"),
    );
  });

  it("provides feedback on Restart Orca when unsupervised and closes sheet on error when supervised", async () => {
    vi.mocked(fetchMetricsHistory).mockResolvedValue({
      range: "1h",
      resolution_s: 5,
      host: [],
      orca: [],
    });

    const onNotify = vi.fn();
    const onRestartOrca = vi.fn().mockRejectedValue(new Error("token required"));

    const desktopSnapshot = makeSnapshot(null);
    const { rerender } = render(
      <SystemPage
        snapshot={desktopSnapshot}
        onTerminateProcess={vi.fn()}
        onRestartOrca={onRestartOrca}
        onAckEvent={vi.fn()}
        onNotify={onNotify}
      />,
    );

    const restartBtn = screen.getByRole("button", { name: "Restart Orca" });
    expect(restartBtn).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(restartBtn);
    expect(onNotify).toHaveBeenCalledWith(
      "Orca is running under Orca Desktop (not systemd --user supervised).",
      "info",
    );
    expect(
      screen.queryByRole("dialog"),
    ).not.toBeInTheDocument();

    const supervisedSnapshot = makeSnapshot(null);
    supervisedSnapshot.orca.status.app_running = false;
    supervisedSnapshot.services.services = [
      { name: "orca-serve", status: "active", active: true },
    ];

    rerender(
      <SystemPage
        snapshot={supervisedSnapshot}
        onTerminateProcess={vi.fn()}
        onRestartOrca={onRestartOrca}
        onAckEvent={vi.fn()}
        onNotify={onNotify}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Restart Orca" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();

    const confirmButtons = screen.getAllByRole("button", {
      name: "Restart Orca",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(onRestartOrca).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
