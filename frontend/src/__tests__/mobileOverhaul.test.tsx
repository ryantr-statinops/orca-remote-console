import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { AppShell } from "../components/AppShell";
import { BottomActionSheet } from "../components/BottomActionSheet";
import { LogsDrawer } from "../components/LogsDrawer";
import { ProcessListCard } from "../components/ProcessListCard";
import { TokenSettingsCard } from "../components/TokenSettingsCard";
import { TelemetryCharts } from "../components/charts/TelemetryCharts";
import { echarts } from "../components/charts/echartsSetup";
import { FleetPage } from "../pages/FleetPage";
import { SystemPage } from "../pages/SystemPage";
import { fetchLogs, fetchMetricsHistory } from "../services/api";
import type { AlertEvent, ProcessInfo, SnapshotResponse } from "../types/telemetry";

type ChartEventHandler = (params: unknown) => void;

const chartRegistry = vi.hoisted(() => ({
  handlers: new Map<string, ChartEventHandler[]>(),
  dispatchAction: vi.fn(),
  dispose: vi.fn(),
}));

const mockStreamState = vi.hoisted(() => ({
  snapshot: null as SnapshotResponse | null,
  applyAckedEvent: vi.fn(),
  refreshSnapshot: vi.fn(),
}));

vi.mock("../hooks/useTelemetryStream", () => ({
  useTelemetryStream: () => ({
    snapshot: mockStreamState.snapshot,
    connectionStatus: "connected" as const,
    isSyncing: false,
    error: null,
    applyAckedEvent: mockStreamState.applyAckedEvent,
    refreshSnapshot: mockStreamState.refreshSnapshot,
  }),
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
    dispose: chartRegistry.dispose,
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
    ackEvent: vi.fn(),
  };
});

class MockResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function makeProcesses(count: number): ProcessInfo[] {
  return Array.from({ length: count }, (_, idx) => ({
    pid: 1000 + idx,
    name: `worker-${idx + 1}`,
    username: idx === 0 ? "root" : "ryantran",
    cpu_pct: 12.5 - idx,
    ram_mb: 256 + idx * 16,
    protected: idx === 0,
  }));
}

function makeEvents(count: number): AlertEvent[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: idx + 1,
    ts: 1700000000 + idx * 60,
    rule_id: `rule-${idx + 1}`,
    severity: idx % 3 === 0 ? "critical" : idx % 2 === 0 ? "warning" : "info",
    source: idx % 2 === 0 ? "host" : "orca",
    message: `Alert message ${idx + 1}`,
    acked: idx % 2 === 1,
    acked_at: idx % 2 === 1 ? 1700000500 : null,
    resolved_at: null,
  }));
}

function makeSnapshot(overrides?: Partial<SnapshotResponse>): SnapshotResponse {
  return {
    generated_at: "2027-01-02T03:00:00Z",
    events: makeEvents(7),
    host: {
      cpu_pct: 28.4,
      load_avg: [0.6, 0.5, 0.4],
      ram_pct: 52.0,
      ram_used_mb: 8320,
      ram_total_mb: 16000,
      swap_pct: 0,
      disk_pct: 40,
      net_rx_bytes: 100,
      net_tx_bytes: 200,
      temp_c: 56,
      battery_pct: 94,
      on_ac: true,
      gpu: null,
      top_processes: makeProcesses(7),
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
        app_mem_mb: 180,
        total_session_mem_mb: 420,
        worktree_count: 3,
      },
      worktrees: [
        {
          worktree_id: "wt-1",
          repo: "orca-remote-console",
          branch: "feat/p4-5",
          display_name: "feat-p4-5",
          workspace_status: "working",
          last_activity_at: null,
          is_archived: false,
          cpu_pct: 4.1,
          memory_mb: 150,
          session_count: 1,
        },
      ],
      bots: [],
      items: [
        {
          id: "item-1",
          bot_name: "builder",
          title: "Verify Phase 4 mobile overhaul",
          status: "in-progress",
          created_at: null,
        },
      ],
      item_counts: { "needs-you": 0, "in-progress": 1, waiting: 0 },
      automations: [],
      ports: [],
      meta: {
        collected_at: "2027-01-02T03:00:00Z",
        stale: false,
        error: null,
      },
    },
    ...overrides,
  };
}

describe("Phase 4 Mobile UX Overhaul regression guards", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
    chartRegistry.handlers.clear();
    chartRegistry.dispatchAction.mockClear();
    chartRegistry.dispose.mockClear();
    mockStreamState.snapshot = null;
    mockStreamState.applyAckedEvent.mockReset();
    mockStreamState.refreshSnapshot.mockReset();
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    vi.mocked(fetchMetricsHistory).mockResolvedValue({
      range: "1h",
      resolution_s: 5,
      host: [],
      orca: [],
    });
    vi.mocked(fetchLogs).mockResolvedValue({
      source: "console",
      unit: "orca-remote-console.service",
      lines: ["line 1", "line 2"],
      line_count: 2,
      truncated: false,
      collected_at: "2027-01-02T03:00:00Z",
    });
  });

  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("enforces AppShell isolated viewport, solid opaque header, truncated title, and Toast bottom inset", () => {
    const { container } = render(
      <AppShell
        activeTab="fleet"
        onTabChange={vi.fn()}
        connectionStatus="connected"
        isStale={false}
        isSyncing={false}
        toasts={[{ id: "t-1", message: "Saved", tone: "success" }]}
        onDismissToast={vi.fn()}
      >
        <div>Body</div>
      </AppShell>,
    );

    const shell = container.firstElementChild as HTMLElement;
    expect(shell).toHaveClass("h-dvh", "overflow-hidden");

    const header = screen.getByRole("banner");
    expect(header).toHaveClass("bg-canvas");
    expect(header.className).not.toContain("backdrop-blur");
    expect(header.className).not.toContain("bg-canvas/95");

    const heading = screen.getByRole("heading", {
      level: 1,
      name: "Fleet & Workloads",
    });
    expect(heading).toHaveClass("min-w-0", "truncate");

    const main = screen.getByRole("main");
    expect(main).toHaveClass("overflow-y-auto", "overscroll-y-contain");

    const toastStatus = screen.getByText("Saved").closest("[aria-live='polite']");
    expect(toastStatus).not.toBeNull();
    expect(toastStatus).toHaveClass(
      "bottom-[calc(4.5rem+env(safe-area-inset-bottom))]",
    );
  });

  it("preserves Fleet and System sub-tab state across Overview/Fleet/System navigation and opens TokenSettings from header Settings sheet", () => {
    mockStreamState.snapshot = makeSnapshot();
    render(<App />);

    // Warning dot appears on Settings gear when no token is stored
    const settingsBtn = screen.getByRole("button", { name: "Settings" });
    expect(settingsBtn).toHaveClass("min-h-11", "min-w-11");
    expect(settingsBtn.querySelector(".bg-warning")).toBeInTheDocument();

    // Switch to Fleet -> select Worktrees sub-tab
    fireEvent.click(screen.getByRole("button", { name: "Fleet" }));
    const fleetTablist = screen.getByRole("tablist", { name: "Fleet sections" });
    const worktreesTab = within(fleetTablist).getByRole("tab", {
      name: /Worktrees/i,
    });
    fireEvent.click(worktreesTab);
    expect(worktreesTab).toHaveAttribute("aria-selected", "true");

    // Switch to System -> select Events sub-tab and toggle Unacked only
    fireEvent.click(screen.getByRole("button", { name: "System" }));
    const systemTablist = screen.getByRole("tablist", {
      name: "System sections",
    });
    const eventsLogsTab = within(systemTablist).getByRole("tab", {
      name: /Events/i,
    });
    fireEvent.click(eventsLogsTab);
    expect(eventsLogsTab).toHaveAttribute("aria-selected", "true");

    const unackedBtn = screen.getByRole("button", { name: /Unacked only/i });
    fireEvent.click(unackedBtn);
    expect(unackedBtn).toHaveAttribute("aria-pressed", "true");

    // Navigate away to Overview and back to Fleet & System
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    fireEvent.click(screen.getByRole("button", { name: "Fleet" }));
    expect(
      within(screen.getByRole("tablist", { name: "Fleet sections" })).getByRole(
        "tab",
        { name: /Worktrees/i },
      ),
    ).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("button", { name: "System" }));
    expect(
      within(
        screen.getByRole("tablist", { name: "System sections" }),
      ).getByRole("tab", { name: /Events/i }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("button", { name: /Unacked only/i }),
    ).toHaveAttribute("aria-pressed", "true");

    // Open header Settings sheet and configure token
    fireEvent.click(settingsBtn);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Settings")).toBeInTheDocument();
    expect(within(dialog).getByText("Token Settings")).toBeInTheDocument();

    const tokenInput = within(dialog).getByLabelText("Console token");
    fireEvent.change(tokenInput, { target: { value: "my-secret-token" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(window.localStorage.getItem("orca_console_token")).toBe(
      "my-secret-token",
    );
    expect(settingsBtn.querySelector(".bg-warning")).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("uses text-base anti-zoom input in TokenSettingsCard and syncs external storedToken updates", () => {
    const onSaveToken = vi.fn();
    const { rerender } = render(
      <TokenSettingsCard storedToken={null} onSaveToken={onSaveToken} />,
    );

    const input = screen.getByLabelText("Console token");
    expect(input).toHaveClass("text-base", "sm:text-xs", "min-h-11");
    expect(input).toHaveValue("");
    expect(screen.getByText("Not set")).toBeInTheDocument();

    rerender(
      <TokenSettingsCard
        storedToken="synced-token-42"
        onSaveToken={onSaveToken}
      />,
    );
    expect(input).toHaveValue("synced-token-42");
    expect(screen.getByText("Configured")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();

    rerender(
      <TokenSettingsCard storedToken={null} onSaveToken={onSaveToken} />,
    );
    expect(input).toHaveValue("");
    expect(screen.getByText("Not set")).toBeInTheDocument();
  });

  it("caps ProcessListCard at Top 5 with Show all expansion and compact protected badge", () => {
    const processes = makeProcesses(7);
    render(
      <ProcessListCard
        processes={processes}
        onRequestEndProcess={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(
      screen.getByRole("button", { name: "Protected system process" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("worker-7")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show all (7)" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
    expect(screen.getByText("worker-7")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  it("toggles LogsDrawer line wrapping between wrapped and unwrapped pre", async () => {
    render(<LogsDrawer />);

    fireEvent.click(screen.getByRole("button", { name: "View logs" }));

    await waitFor(() => {
      expect(screen.getByText(/line 1/)).toBeInTheDocument();
    });

    const wrapBtn = screen.getByRole("button", { name: "Wrap" });
    expect(wrapBtn).toHaveAttribute("aria-pressed", "true");
    expect(wrapBtn).toHaveClass("min-h-11");

    const pre = screen.getByText(/line 1/).closest("pre");
    expect(pre).toHaveClass("whitespace-pre-wrap", "break-words");

    fireEvent.click(wrapBtn);
    expect(wrapBtn).toHaveAttribute("aria-pressed", "false");
    expect(pre).toHaveClass("whitespace-pre");
    expect(pre).not.toHaveClass("whitespace-pre-wrap");
  });

  it("segments SystemPage into 3 views and enforces Event Timeline Top 5 cap, Unacked filter, and Ack loading state", async () => {
    let resolveAck!: () => void;
    const onAckEvent = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveAck = resolve;
        }),
    );

    render(
      <SystemPage
        snapshot={makeSnapshot()}
        onTerminateProcess={vi.fn()}
        onRestartOrca={vi.fn()}
        onAckEvent={onAckEvent}
      />,
    );

    const tablist = screen.getByRole("tablist", { name: "System sections" });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual([
      "Charts",
      "Processes7",
      "Events7",
    ]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");

    // Switch to Events
    fireEvent.click(tabs[2]);
    expect(screen.getByText("Event Timeline")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: "Show all (7)" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);

    // Filter to Unacked only (events 1, 3, 5, 7 -> 4 unacked)
    const unackedFilter = screen.getByRole("button", { name: /Unacked only/i });
    expect(unackedFilter).toHaveTextContent("4");
    fireEvent.click(unackedFilter);
    expect(unackedFilter).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.queryByText("Acknowledged")).not.toBeInTheDocument();

    // Trigger Acknowledge on the first unacked event and verify in-flight loading state
    const ackButtons = screen.getAllByRole("button", { name: "Acknowledge" });
    expect(ackButtons).toHaveLength(4);
    fireEvent.click(ackButtons[0]);

    const ackingBtn = screen.getByRole("button", { name: "Acking..." });
    expect(ackingBtn).toBeDisabled();
    expect(
      screen.getAllByRole("button", { name: "Acknowledge" }),
    ).toHaveLength(3);

    resolveAck();
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Acking..." }),
      ).not.toBeInTheDocument();
    });
    expect(onAckEvent).toHaveBeenCalledTimes(1);
  });

  it("supports TelemetryCharts explicit Scrub toggle, dedicated scrub slider readout, and clean unmount cleanup", async () => {
    vi.mocked(fetchMetricsHistory).mockResolvedValue({
      range: "1h",
      resolution_s: 5,
      host: [
        {
          ts: 1700000000,
          cpu_pct: 12.3,
          cpu_max: null,
          ram_pct: 40.0,
          ram_max: null,
          temp_c: 48.5,
          disk_pct: 30.0,
          battery_pct: 90.0,
          gpu_pct: null,
        },
        {
          ts: 1700000060,
          cpu_pct: 34.5,
          cpu_max: null,
          ram_pct: 42.0,
          ram_max: null,
          temp_c: 55.0,
          disk_pct: 30.0,
          battery_pct: 90.0,
          gpu_pct: null,
        },
        {
          ts: 1700000120,
          cpu_pct: 78.9,
          cpu_max: null,
          ram_pct: 45.0,
          ram_max: null,
          temp_c: 66.2,
          disk_pct: 30.0,
          battery_pct: 90.0,
          gpu_pct: null,
        },
      ],
      orca: [
        {
          ts: 1700000000,
          app_mem_mb: 110,
          worktree_count: 1,
          total_session_mem_mb: 220,
        },
        {
          ts: 1700000060,
          app_mem_mb: 120,
          worktree_count: 2,
          total_session_mem_mb: 330,
        },
        {
          ts: 1700000120,
          app_mem_mb: 130,
          worktree_count: 3,
          total_session_mem_mb: 440,
        },
      ],
    });

    const { container, unmount } = render(
      <TelemetryCharts events={[]} latestHost={null} latestOrca={null} />,
    );

    const slider = await screen.findByRole("slider", {
      name: "Scrub telemetry timeline",
    });
    expect(slider).toHaveAttribute("min", "0");
    expect(slider).toHaveAttribute("max", "2");
    expect(slider).toHaveValue("2");
    expect(screen.getByText("78.9%")).toBeInTheDocument();

    // Explicit Scrub toggle switches touch-pan-y -> touch-none and readout badge
    const scrubToggle = screen.getByRole("button", { name: "Scrub" });
    expect(scrubToggle).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelector(".touch-pan-y")).toBeInTheDocument();

    fireEvent.click(scrubToggle);
    expect(
      screen.getByRole("button", { name: "Scrubbing" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelector(".touch-none")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Scrubbing" }));
    expect(screen.getByRole("button", { name: "Scrub" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // Move dedicated timeline slider to index 0
    fireEvent.change(slider, { target: { value: "0" } });
    expect(screen.getByText("12.3%")).toBeInTheDocument();
    expect(screen.getByText("48.5°C")).toBeInTheDocument();
    expect(screen.getByText("220 MiB")).toBeInTheDocument();
    expect(chartRegistry.dispatchAction).toHaveBeenCalledWith({
      type: "showTip",
      seriesIndex: 0,
      dataIndex: 0,
    });

    // Reset via slider Live button
    const liveButtons = screen.getAllByRole("button", { name: "Live" });
    fireEvent.click(liveButtons[0]);
    expect(screen.getByText("78.9%")).toBeInTheDocument();

    // Unmount disposes ECharts instances and disconnects chart group cleanly
    unmount();
    expect(echarts.disconnect).toHaveBeenCalledWith("telemetry-sync");
    expect(chartRegistry.dispose).toHaveBeenCalledTimes(2);
  });

  it("aborts pending TelemetryCharts history and log requests cleanly on unmount", async () => {
    let capturedHistorySignal: AbortSignal | undefined;
    vi.mocked(fetchMetricsHistory).mockImplementation((_range, signal) => {
      capturedHistorySignal = signal;
      return new Promise(() => {
        // Keep pending across unmount
      });
    });

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const { unmount } = render(
      <TelemetryCharts events={[]} latestHost={null} latestOrca={null} />,
    );

    await waitFor(() => {
      expect(capturedHistorySignal).toBeDefined();
    });
    expect(capturedHistorySignal?.aborted).toBe(false);

    unmount();
    expect(capturedHistorySignal?.aborted).toBe(true);
    expect(consoleErrorSpy).not.toHaveBeenCalled();

    consoleErrorSpy.mockRestore();
  });

  it("locks document.body and main scroll when BottomActionSheet opens and restores on close and unmount", () => {
    document.body.style.overflow = "auto";

    const { rerender, unmount } = render(
      <div>
        <main style={{ overflow: "auto" }}>Content</main>
        <BottomActionSheet
          open={false}
          title="Confirm action"
          onCancel={vi.fn()}
        />
      </div>,
    );

    const main = screen.getByRole("main");
    expect(document.body.style.overflow).toBe("auto");
    expect(main.style.overflow).toBe("auto");

    rerender(
      <div>
        <main style={{ overflow: "auto" }}>Content</main>
        <BottomActionSheet
          open={true}
          title="Confirm action"
          onCancel={vi.fn()}
        />
      </div>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    expect(main.style.overflow).toBe("hidden");

    rerender(
      <div>
        <main style={{ overflow: "auto" }}>Content</main>
        <BottomActionSheet
          open={false}
          title="Confirm action"
          onCancel={vi.fn()}
        />
      </div>,
    );
    expect(document.body.style.overflow).toBe("auto");
    expect(main.style.overflow).toBe("auto");

    // Verify unmount while open also restores overflow
    rerender(
      <div>
        <main style={{ overflow: "auto" }}>Content</main>
        <BottomActionSheet
          open={true}
          title="Confirm action"
          onCancel={vi.fn()}
        />
      </div>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    expect(main.style.overflow).toBe("hidden");

    unmount();
    expect(document.body.style.overflow).toBe("auto");
    expect(main.style.overflow).toBe("auto");
  });

  it("renders FleetPage SegmentedControl with solid top-0 bg-canvas sticky wrapper and short labels", () => {
    const snapshot = makeSnapshot();
    render(
      <FleetPage
        snapshot={snapshot}
        onRunAutomation={vi.fn()}
        subTab="worktrees"
      />,
    );

    const tablist = screen.getByRole("tablist", { name: "Fleet sections" });
    const stickyWrapper = tablist.parentElement as HTMLElement;
    expect(stickyWrapper).toHaveClass(
      "sticky",
      "top-0",
      "z-20",
      "-mx-4",
      "px-4",
      "bg-canvas",
    );
    expect(stickyWrapper.className).not.toContain("/95");
    expect(stickyWrapper.className).not.toContain("backdrop-blur");
    expect(tablist).toHaveClass("bg-surface");
    expect(tablist.className).not.toContain("/95");
    expect(tablist.className).not.toContain("backdrop-blur");

    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual([
      "Items1",
      "Worktrees1",
      "Automations0",
    ]);
  });

  it("renders FleetPage Listening Ports with wrapped port pills, overflow guards, short placeholder, and fallback process label", () => {
    const snapshot = makeSnapshot();
    snapshot.orca.ports = [
      { port: 53, protocol: "unknown", process: "", worktree_id: null, pid: null },
      { port: 443, protocol: "https", process: null, worktree_id: null, pid: null },
      { port: 631, protocol: "unknown", process: "unknown", worktree_id: null, pid: null },
      { port: 6768, protocol: "unknown", process: "", worktree_id: "wt-1", pid: 4301 },
      { port: 43483, protocol: "unknown", process: "", worktree_id: "wt-1", pid: 4301 },
    ];

    render(
      <FleetPage
        snapshot={snapshot}
        onRunAutomation={vi.fn()}
        subTab="worktrees"
      />,
    );

    expect(
      screen.getByPlaceholderText("Search ports, process, worktree..."),
    ).toBeInTheDocument();

    const fallbackLabels = screen.getAllByText("System listener");
    expect(fallbackLabels).toHaveLength(2);
    expect(screen.getByText("PID 4301")).toBeInTheDocument();

    const port53 = screen.getByText(":53");
    const portsWrapContainer = port53.closest(".flex-wrap") as HTMLElement;
    expect(portsWrapContainer).toHaveClass("flex-wrap", "gap-1.5", "min-w-0");

    const rowCard = portsWrapContainer.parentElement as HTMLElement;
    expect(rowCard).toHaveClass("min-w-0", "max-w-full", "overflow-hidden");

    const sectionCard = rowCard.closest(".rounded-xl") as HTMLElement;
    expect(sectionCard).toHaveClass("min-w-0", "max-w-full", "overflow-hidden");
  });
});
