/**
 * TypeScript API contracts mirroring `backend/app/domain/models.py`.
 */

export type AlertSeverity = "info" | "warning" | "critical";
export type AlertSource = "host" | "service" | "orca" | "action";
export type HistoryRange = "1h" | "6h" | "24h" | "7d" | "30d";
export type ServiceState = "active" | "failed" | "inactive" | "unknown";

export interface CollectorMeta {
  collected_at: string;
  stale: boolean;
  error: string | null;
}

export interface GpuMetrics {
  gpu_pct: number;
  vram_used_mb: number;
  vram_total_mb: number;
  gpu_temp_c: number | null;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  username: string | null;
  cpu_pct: number;
  ram_mb: number;
  protected: boolean;
}

export interface HostSnapshot {
  cpu_pct: number;
  load_avg: [number, number, number];
  ram_pct: number;
  ram_used_mb: number;
  ram_total_mb: number;
  swap_pct: number;
  disk_pct: number;
  net_rx_bytes: number;
  net_tx_bytes: number;
  temp_c: number | null;
  battery_pct: number | null;
  on_ac: boolean;
  gpu: GpuMetrics | null;
  top_processes: ProcessInfo[];
  meta: CollectorMeta;
}

export interface ServiceStatus {
  name: string;
  status: ServiceState;
  active: boolean;
}

export interface ServicesSnapshot {
  services: ServiceStatus[];
  meta: CollectorMeta;
}

export interface OrcaRuntimeStatus {
  app_running: boolean;
  app_pid: number | null;
  runtime_state: string;
  reachable: boolean;
  connection_state: string | null;
  app_version: string | null;
  graph_state: string | null;
}

export interface OrcaMemorySummary {
  app_mem_mb: number;
  total_session_mem_mb: number;
  worktree_count: number;
}

export interface OrcaWorktree {
  worktree_id: string;
  repo: string;
  branch: string | null;
  display_name: string;
  workspace_status: string | null;
  last_activity_at: string | null;
  is_archived: boolean;
  cpu_pct: number;
  memory_mb: number;
  session_count: number;
}

export interface OrcaBotSummary {
  bot_id: string;
  bot_name: string;
  counts: Record<string, number>;
}

export interface OrcaBotItem {
  id: string;
  bot_name: string;
  title: string;
  status: string;
  created_at: string | null;
}

export interface OrcaAutomation {
  id: string;
  name: string;
  enabled: boolean;
  schedule: string | null;
  last_status: string | null;
  last_run_at: string | null;
}

export interface OrcaPort {
  port: number;
  protocol: string;
  process: string | null;
  worktree_id: string | null;
  pid: number | null;
}

export interface OrcaFleetSnapshot {
  status: OrcaRuntimeStatus;
  memory: OrcaMemorySummary;
  worktrees: OrcaWorktree[];
  bots: OrcaBotSummary[];
  items: OrcaBotItem[];
  item_counts: Record<string, number>;
  automations: OrcaAutomation[];
  ports: OrcaPort[];
  meta: CollectorMeta;
}

export interface AlertEvent {
  id: number | null;
  ts: number;
  rule_id: string;
  severity: AlertSeverity;
  source: AlertSource;
  message: string;
  acked: boolean;
  acked_at: number | null;
  resolved_at: number | null;
}

export interface HostSample {
  ts: number;
  cpu_pct: number;
  ram_pct: number;
  ram_used_mb: number;
  swap_pct: number;
  temp_c: number | null;
  disk_pct: number;
  battery_pct: number | null;
  on_ac: boolean;
  gpu_pct: number | null;
  vram_used_mb: number | null;
  gpu_temp_c: number | null;
}

export interface HostSample1m {
  ts_min: number;
  cpu_avg: number;
  cpu_max: number;
  ram_avg: number;
  ram_max: number;
  temp_max: number | null;
  gpu_max: number | null;
}

export interface OrcaSample {
  ts: number;
  app_mem_mb: number;
  worktree_count: number;
  total_session_mem_mb: number;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  db_ok: boolean;
  db_wal: boolean;
  orca_reachable: boolean;
  uptime_s: number;
  collected_at: string;
}

export interface SnapshotResponse {
  host: HostSnapshot;
  services: ServicesSnapshot;
  orca: OrcaFleetSnapshot;
  events: AlertEvent[];
  generated_at: string;
}

export interface HostHistoryPoint {
  ts: number;
  cpu_pct: number;
  cpu_max: number | null;
  ram_pct: number;
  ram_max: number | null;
  temp_c: number | null;
  disk_pct: number | null;
  battery_pct: number | null;
  gpu_pct: number | null;
}

export interface OrcaHistoryPoint {
  ts: number;
  app_mem_mb: number;
  worktree_count: number;
  total_session_mem_mb: number;
}

export interface MetricsHistoryResponse {
  range: HistoryRange;
  resolution_s: number;
  host: HostHistoryPoint[];
  orca: OrcaHistoryPoint[];
}

export interface LogsResponse {
  source: string;
  unit: string | null;
  lines: string[];
  line_count: number;
  truncated: boolean;
  collected_at: string;
}

export interface StorageEntry {
  label: string;
  path: string;
  size_bytes: number;
  size_mb: number;
}

export interface StorageBreakdownResponse {
  entries: StorageEntry[];
  total_bytes: number;
  cached: boolean;
  collected_at: string;
}

export interface ActionResult {
  ok: boolean;
  message: string;
  detail: Record<string, string | number | boolean | null>;
}

export interface WsDeltaFrame {
  type: "delta";
  ts: string;
  host: HostSnapshot;
  services: ServicesSnapshot | null;
  orca: OrcaFleetSnapshot | null;
}

export interface WsAlertFrame {
  type: "alert";
  event: AlertEvent;
}

export interface WsHeartbeatFrame {
  type: "heartbeat";
  ts: string;
}

export type WsLiveFrame = WsDeltaFrame | WsAlertFrame | WsHeartbeatFrame;
