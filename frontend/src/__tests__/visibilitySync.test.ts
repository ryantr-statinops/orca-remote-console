import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTelemetryStream } from "../hooks/useTelemetryStream";
import { fetchSnapshot } from "../services/api";
import type { SnapshotResponse } from "../types/telemetry";

vi.mock("../services/api", () => ({
  fetchSnapshot: vi.fn(),
}));

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent<string>) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  close(): void {
    this.readyState = MockWebSocket.CLOSED;
  }
}

function makeSnapshot(cpuPct: number, generatedAt: string): SnapshotResponse {
  return {
    generated_at: generatedAt,
    events: [],
    host: {
      cpu_pct: cpuPct,
      load_avg: [0.5, 0.4, 0.3],
      ram_pct: 45.0,
      ram_used_mb: 7200,
      ram_total_mb: 16000,
      swap_pct: 0,
      disk_pct: 35,
      net_rx_bytes: 1000,
      net_tx_bytes: 500,
      temp_c: 55,
      battery_pct: 90,
      on_ac: true,
      gpu: null,
      top_processes: [],
      meta: { collected_at: generatedAt, stale: false, error: null },
    },
    services: {
      services: [],
      meta: { collected_at: generatedAt, stale: false, error: null },
    },
    orca: {
      status: {
        app_running: true,
        app_pid: 1234,
        runtime_state: "running",
        reachable: true,
        connection_state: "connected",
        app_version: "1.0.0",
        graph_state: "ready",
      },
      memory: {
        app_mem_mb: 150,
        total_session_mem_mb: 300,
        worktree_count: 2,
      },
      worktrees: [],
      bots: [],
      items: [],
      item_counts: {},
      automations: [],
      ports: [],
      meta: { collected_at: generatedAt, stale: false, error: null },
    },
  };
}

describe("useTelemetryStream visibilitychange resync", () => {
  let visibilityState: DocumentVisibilityState = "visible";

  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
    visibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilityState,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("resyncs snapshot when returning from hidden to visible", async () => {
    const firstSnapshot = makeSnapshot(18.2, "2027-01-02T03:00:00Z");
    const secondSnapshot = makeSnapshot(64.7, "2027-01-02T03:05:00Z");

    const fetchMock = vi.mocked(fetchSnapshot);
    fetchMock
      .mockResolvedValueOnce(firstSnapshot)
      .mockResolvedValueOnce(secondSnapshot);

    const { result, unmount } = renderHook(() => useTelemetryStream());

    await waitFor(() => {
      expect(result.current.snapshot?.host.cpu_pct).toBe(18.2);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Visible -> visible without hidden should not resync
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Simulate backgrounding and returning to foreground
    act(() => {
      visibilityState = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Simulate WebSocket closing while backgrounded
    act(() => {
      MockWebSocket.instances[0].readyState = MockWebSocket.CLOSED;
      visibilityState = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() => {
      expect(result.current.snapshot?.host.cpu_pct).toBe(64.7);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(MockWebSocket.instances.length).toBeGreaterThanOrEqual(2);

    unmount();
  });
});
