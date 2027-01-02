import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { AlertBanner } from "../components/AlertBanner";
import { FleetPage } from "../pages/FleetPage";
import { OverviewPage } from "../pages/OverviewPage";
import type { AlertEvent, SnapshotResponse } from "../types/telemetry";

const mockStreamState = vi.hoisted(() => ({
  snapshot: null as SnapshotResponse | null,
}));

vi.mock("../hooks/useTelemetryStream", () => ({
  useTelemetryStream: () => ({
    snapshot: mockStreamState.snapshot,
    connectionStatus: "connected" as const,
    isSyncing: false,
    error: null,
    applyAckedEvent: vi.fn(),
    refreshSnapshot: vi.fn(),
  }),
}));

vi.mock("../components/charts/TelemetryCharts", () => ({
  TelemetryCharts: () => <div>Mock Charts</div>,
}));

function makeSnapshot(overrides?: Partial<SnapshotResponse>): SnapshotResponse {
  return {
    generated_at: "2027-01-02T03:00:00Z",
    events: [],
    host: {
      cpu_pct: 24.5,
      load_avg: [0.5, 0.4, 0.3],
      ram_pct: 48.0,
      ram_used_mb: 7680,
      ram_total_mb: 16000,
      swap_pct: 0,
      disk_pct: 38,
      net_rx_bytes: 100,
      net_tx_bytes: 200,
      temp_c: 52,
      battery_pct: 92,
      on_ac: true,
      gpu: null,
      top_processes: [],
      meta: {
        collected_at: "2027-01-02T03:00:00Z",
        stale: false,
        error: null,
      },
    },
    services: {
      services: [
        { name: "orca-serve", status: "active", active: true },
        { name: "tailscaled", status: "active", active: true },
        { name: "cloudflared", status: "inactive", active: false },
      ],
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
        worktree_count: 6,
      },
      worktrees: Array.from({ length: 6 }, (_, idx) => ({
        worktree_id: `wt-${idx + 1}`,
        repo: "orca-remote-console",
        branch: `feat/branch-${idx + 1}`,
        display_name: `Worktree ${idx + 1}`,
        workspace_status: "working",
        last_activity_at: null,
        is_archived: false,
        cpu_pct: 5.2,
        memory_mb: 100 + idx * 10,
        session_count: 1,
      })),
      bots: [
        {
          bot_id: "bot-1",
          bot_name: "builder",
          counts: { "needs-you": 2, "in-progress": 3, waiting: 1 },
        },
        {
          bot_id: "bot-2",
          bot_name: "reviewer",
          counts: { "needs-you": 0, "in-progress": 1, waiting: 0 },
        },
      ],
      items: [
        {
          id: "item-waiting",
          bot_name: "builder",
          title: "Waiting task",
          status: "waiting",
          created_at: null,
        },
        {
          id: "item-closed",
          bot_name: "builder",
          title: "Completed historical item",
          status: "done",
          created_at: null,
        },
        {
          id: "item-needs-1",
          bot_name: "builder",
          title: "Approve deployment decision",
          status: "needs-you",
          created_at: null,
        },
        {
          id: "item-prog-1",
          bot_name: "reviewer",
          title: "Review PR 1",
          status: "in-progress",
          created_at: null,
        },
        {
          id: "item-prog-2",
          bot_name: "builder",
          title: "Review PR 2",
          status: "in-progress",
          created_at: null,
        },
        {
          id: "item-prog-3",
          bot_name: "builder",
          title: "Review PR 3",
          status: "in-progress",
          created_at: null,
        },
        {
          id: "item-needs-2",
          bot_name: "builder",
          title: "Second needs-you item",
          status: "needs-you",
          created_at: null,
        },
      ],
      item_counts: { "needs-you": 2, "in-progress": 4, waiting: 1 },
      automations: Array.from({ length: 6 }, (_, idx) => ({
        id: `auto-${idx + 1}`,
        name: `Automation ${idx + 1}`,
        enabled: idx % 2 === 0,
        schedule: "0 * * * *",
        last_status: "succeeded",
        last_run_at: null,
      })),
      ports: [
        {
          port: 5173,
          protocol: "tcp",
          process: "vite",
          worktree_id: "wt-1",
          pid: 1001,
        },
        {
          port: 5174,
          protocol: "tcp",
          process: "vite",
          worktree_id: "wt-1",
          pid: 1001,
        },
        {
          port: 8001,
          protocol: "tcp",
          process: "uvicorn",
          worktree_id: "wt-2",
          pid: 1002,
        },
        {
          port: 8002,
          protocol: "tcp",
          process: "node",
          worktree_id: "wt-3",
          pid: 1003,
        },
        {
          port: 8003,
          protocol: "tcp",
          process: "postgres",
          worktree_id: null,
          pid: 1004,
        },
        {
          port: 8004,
          protocol: "tcp",
          process: "redis",
          worktree_id: null,
          pid: 1005,
        },
        {
          port: 8005,
          protocol: "tcp",
          process: "worker",
          worktree_id: "wt-4",
          pid: 1006,
        },
      ],
      meta: {
        collected_at: "2027-01-02T03:00:00Z",
        stale: false,
        error: null,
      },
    },
    ...overrides,
  };
}

describe("AlertBanner P4-3 cap & priority", () => {
  afterEach(() => {
    cleanup();
  });

  it("caps active alerts at 2 prioritized by severity and newest, and expands via View all N alerts", () => {
    const events: AlertEvent[] = [
      {
        id: 1,
        ts: 1700000100,
        rule_id: "r1",
        severity: "info",
        source: "host",
        message: "Older info alert",
        acked: false,
        acked_at: null,
        resolved_at: null,
      },
      {
        id: 2,
        ts: 1700000200,
        rule_id: "r2",
        severity: "warning",
        source: "service",
        message: "Newer warning alert",
        acked: false,
        acked_at: null,
        resolved_at: null,
      },
      {
        id: 3,
        ts: 1700000050,
        rule_id: "r3",
        severity: "critical",
        source: "orca",
        message: "Critical alert",
        acked: false,
        acked_at: null,
        resolved_at: null,
      },
      {
        id: 4,
        ts: 1700000300,
        rule_id: "r4",
        severity: "critical",
        source: "host",
        message: "Acked critical alert",
        acked: true,
        acked_at: 1700000310,
        resolved_at: null,
      },
    ];

    render(<AlertBanner events={events} onAck={vi.fn()} />);

    const visibleAlerts = screen.getAllByRole("alert");
    expect(visibleAlerts).toHaveLength(2);
    expect(visibleAlerts[0]).toHaveTextContent("Critical alert");
    expect(visibleAlerts[1]).toHaveTextContent("Newer warning alert");
    expect(screen.queryByText("Older info alert")).not.toBeInTheDocument();

    const ackButtons = screen.getAllByRole("button", { name: "Ack" });
    expect(ackButtons[0]).toHaveClass("min-h-11");

    const toggle = screen.getByRole("button", { name: "View all 3 alerts" });
    expect(toggle).toHaveClass("min-h-11");
    fireEvent.click(toggle);

    expect(screen.getAllByRole("alert")).toHaveLength(3);
    expect(screen.getByText("Older info alert")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Show fewer alerts" }),
    ).toBeInTheDocument();
  });
});

describe("OverviewPage P4-3 priority & deep-links", () => {
  afterEach(() => {
    cleanup();
  });

  it("places Orca Runtime above Host metrics and collapsed Watched Services, and deep-links KPI tiles", () => {
    const onOpenFleet = vi.fn();
    render(
      <OverviewPage
        snapshot={makeSnapshot()}
        onAckEvent={vi.fn()}
        onOpenFleet={onOpenFleet}
      />,
    );

    const orcaHeading = screen.getByText("Orca Runtime");
    const cpuLabel = screen.getByText("CPU");
    const servicesBtn = screen.getByRole("button", {
      name: /Watched Services/i,
    });

    expect(
      orcaHeading.compareDocumentPosition(cpuLabel) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      cpuLabel.compareDocumentPosition(servicesBtn) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(servicesBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("2/3 active")).toBeInTheDocument();
    expect(screen.queryByText("tailscaled")).not.toBeInTheDocument();

    fireEvent.click(servicesBtn);
    expect(servicesBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("tailscaled")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Worktrees/i }));
    expect(onOpenFleet).toHaveBeenLastCalledWith({ subTab: "worktrees" });

    fireEvent.click(screen.getByRole("button", { name: /Needs You/i }));
    expect(onOpenFleet).toHaveBeenLastCalledWith({
      subTab: "items",
      statusFilter: "needs-you",
    });

    fireEvent.click(screen.getByRole("button", { name: /In Progress/i }));
    expect(onOpenFleet).toHaveBeenLastCalledWith({
      subTab: "items",
      statusFilter: "in-progress",
    });

    fireEvent.click(screen.getByRole("button", { name: /Waiting/i }));
    expect(onOpenFleet).toHaveBeenLastCalledWith({
      subTab: "items",
      statusFilter: "waiting",
    });

    const viewFleetBtn = screen.getByRole("button", { name: "View Fleet →" });
    expect(viewFleetBtn).toHaveClass("min-h-11");
    fireEvent.click(viewFleetBtn);
    expect(onOpenFleet).toHaveBeenLastCalledWith();
  });
});

describe("FleetPage & App P4-3 segmented tabs and deep-linking", () => {
  afterEach(() => {
    cleanup();
    mockStreamState.snapshot = null;
  });

  it("renders SegmentedControl with Top 5 caps, grouped ports, and compact Run button", () => {
    const onRunAutomation = vi.fn().mockResolvedValue(undefined);
    render(
      <FleetPage snapshot={makeSnapshot()} onRunAutomation={onRunAutomation} />,
    );

    const tablist = screen.getByRole("tablist", { name: "Fleet sections" });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");

    // Items defaults to active/open (excludes closed 'Completed historical item') and caps at 5
    expect(
      screen.queryByText("Completed historical item"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(
      screen.getByText("Approve deployment decision"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show all (6)" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(6);

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("Completed historical item")).toBeInTheDocument();

    // Switch to Worktrees & Ports
    fireEvent.click(tabs[1]);
    expect(screen.getByText("Active Worktrees")).toBeInTheDocument();
    expect(screen.getByText("Listening Ports")).toBeInTheDocument();
    // 5 worktrees + 5 grouped port rows = 10 listitems
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    // Grouped vite ports on wt-1 appear together
    expect(screen.getByText(":5173")).toBeInTheDocument();
    expect(screen.getByText(":5174")).toBeInTheDocument();

    // Switch to Automations
    fireEvent.click(tabs[2]);
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    const runButtons = screen.getAllByRole("button", { name: "Run" });
    expect(runButtons[0]).toHaveClass("min-h-11");

    fireEvent.click(runButtons[0]);
    expect(screen.getByText("Run Automation 1?")).toBeInTheDocument();
  });

  it("deep-links from Overview KPI tiles directly to matching Fleet sub-tab and filter in App", () => {
    mockStreamState.snapshot = makeSnapshot();
    render(<App />);

    // Tapping Needs You on Overview jumps to Fleet -> Items with Needs You active
    fireEvent.click(screen.getByRole("button", { name: /Needs You/i }));

    const fleetNavBtn = screen.getByRole("button", { name: "Fleet" });
    expect(fleetNavBtn).toHaveAttribute("aria-current", "page");

    const fleetRegion = screen.getByRole("tablist", { name: "Fleet sections" });
    const tabs = within(fleetRegion).getAllByRole("tab");
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");

    expect(screen.getByText("Approve deployment decision")).toBeInTheDocument();
    expect(screen.getByText("Second needs-you item")).toBeInTheDocument();
    expect(screen.queryByText("Waiting task")).not.toBeInTheDocument();

    // Switch back to Overview and tap Worktrees
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    fireEvent.click(screen.getByRole("button", { name: /Worktrees/i }));

    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Active Worktrees")).toBeInTheDocument();
  });
});
