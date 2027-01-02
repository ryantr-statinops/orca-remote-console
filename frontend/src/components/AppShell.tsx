import type { ReactNode } from "react";
import type { ConnectionStatus } from "../hooks/useTelemetryStream";
import { Toast, type ToastItem } from "./Toast";

export type AppTab = "overview" | "fleet" | "system";

interface TabDefinition {
  id: AppTab;
  navLabel: string;
  pageHeader: string;
}

const TABS: TabDefinition[] = [
  { id: "overview", navLabel: "Overview", pageHeader: "Overview" },
  { id: "fleet", navLabel: "Fleet", pageHeader: "Fleet & Workloads" },
  { id: "system", navLabel: "System", pageHeader: "System & Actions" },
];

interface AppShellProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  connectionStatus: ConnectionStatus;
  isStale: boolean;
  isSyncing: boolean;
  toasts: ToastItem[];
  onDismissToast: (id: string) => void;
  headerActions?: ReactNode;
  children: ReactNode;
}

export function AppShell({
  activeTab,
  onTabChange,
  connectionStatus,
  isStale,
  isSyncing,
  toasts,
  onDismissToast,
  headerActions,
  children,
}: AppShellProps) {
  const currentTab = TABS.find((tab) => tab.id === activeTab) ?? TABS[0];

  const statusLabel =
    connectionStatus === "connected"
      ? "Live"
      : connectionStatus === "connecting"
        ? "Connecting"
        : "Offline";

  const statusDotClass =
    connectionStatus === "connected"
      ? "bg-healthy"
      : connectionStatus === "connecting"
        ? "bg-warning"
        : "bg-critical";

  const statusPillClass =
    connectionStatus === "connected"
      ? "bg-healthy/15 text-healthy"
      : connectionStatus === "connecting"
        ? "bg-warning/15 text-warning"
        : "bg-critical/15 text-critical";

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-slate-100">
      <header
        className="shrink-0 z-30 border-b border-hairline bg-canvas pb-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
        style={{ paddingTop: "calc(0.75rem + env(safe-area-inset-top))" }}
      >
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
          <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight text-slate-100">
            {currentTab.pageHeader}
          </h1>
          <div className="flex shrink-0 items-center gap-2">
            {isSyncing && (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 rounded-full bg-orca/15 px-2.5 py-0.5 text-xs font-medium text-orca"
              >
                Syncing...
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${statusPillClass}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
              {statusLabel}
            </span>
            {headerActions}
          </div>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain pt-3 pb-[calc(5rem+env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
          {connectionStatus === "disconnected" && (
            <div
              role="alert"
              className="rounded-xl border border-critical/40 bg-critical/10 px-3.5 py-2.5 text-xs font-medium text-critical"
            >
              Connection lost — reconnecting to host...
            </div>
          )}

          {isStale && (
            <div
              role="status"
              className="rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs font-medium text-warning"
            >
              Showing cached Orca data — latest refresh timed out.
            </div>
          )}

          {children}
        </div>
      </main>

      <Toast toasts={toasts} onDismiss={onDismissToast} />

      <nav
        aria-label="Primary navigation"
        className="shrink-0 z-40 border-t border-hairline bg-surface pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="mx-auto grid max-w-2xl grid-cols-3">
          {TABS.map((tab) => {
            const isActive = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                aria-current={isActive ? "page" : undefined}
                className={`flex min-h-12 items-center justify-center text-xs font-medium transition-colors ${
                  isActive
                    ? "text-orca"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {tab.navLabel}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
