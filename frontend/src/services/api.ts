import type {
  ActionResult,
  AlertEvent,
  HealthResponse,
  HistoryRange,
  LogsResponse,
  MetricsHistoryResponse,
  SnapshotResponse,
  StorageBreakdownResponse,
} from "../types/telemetry";
import { getToken } from "./token";

export const AUTH_REQUIRED_MESSAGE =
  "Console token required. Enter your token in System -> Token Settings to run actions.";

export class ApiError extends Error {
  readonly status: number;
  readonly isUnauthorized: boolean;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.isUnauthorized = status === 401;
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  options: { auth?: boolean } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");

  if (options.auth) {
    const token = getToken();
    if (!token) {
      throw new ApiError(401, AUTH_REQUIRED_MESSAGE);
    }
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(path, { ...init, headers });

  if (response.status === 401) {
    throw new ApiError(401, AUTH_REQUIRED_MESSAGE);
  }

  if (!response.ok) {
    let message = response.statusText || `Request failed (${response.status})`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string" && body.detail.trim().length > 0) {
        message = body.detail;
      }
    } catch {
      // Ignore non-JSON error responses.
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as T;
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return request<HealthResponse>("/api/health", { signal });
}

export function fetchSnapshot(signal?: AbortSignal): Promise<SnapshotResponse> {
  return request<SnapshotResponse>("/api/snapshot", { signal });
}

export function fetchMetricsHistory(
  range: HistoryRange = "1h",
  signal?: AbortSignal,
): Promise<MetricsHistoryResponse> {
  return request<MetricsHistoryResponse>(
    `/api/metrics/history?range=${encodeURIComponent(range)}`,
    { signal },
  );
}

export function fetchLogs(
  source = "console",
  lines = 150,
  signal?: AbortSignal,
): Promise<LogsResponse> {
  const params = new URLSearchParams({
    source,
    lines: String(lines),
  });
  return request<LogsResponse>(`/api/logs?${params.toString()}`, { signal });
}

export function fetchStorageBreakdown(
  signal?: AbortSignal,
): Promise<StorageBreakdownResponse> {
  return request<StorageBreakdownResponse>("/api/storage/breakdown", {
    signal,
  });
}

export function ackEvent(eventId: number): Promise<AlertEvent> {
  return request<AlertEvent>(
    `/api/events/${eventId}/ack`,
    { method: "POST" },
    { auth: true },
  );
}

export function terminateProcess(pid: number): Promise<ActionResult> {
  return request<ActionResult>(
    `/api/actions/processes/${pid}/terminate`,
    { method: "POST" },
    { auth: true },
  );
}

export function restartOrca(): Promise<ActionResult> {
  return request<ActionResult>(
    "/api/actions/orca/restart",
    { method: "POST" },
    { auth: true },
  );
}

export function runAutomation(automationId: string): Promise<ActionResult> {
  return request<ActionResult>(
    `/api/actions/automations/${encodeURIComponent(automationId)}/run`,
    { method: "POST" },
    { auth: true },
  );
}
