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
    <div className="flex min-h-dvh flex-col bg-canvas text-slate-100">
      <header
        className="sticky top-0 z-30 border-b border-hairline bg-canvas/95 px-4 pb-3 backdrop-blur"
        style={{ paddingTop: "calc(0.75rem + env(safe-area-inset-top))" }}
      >
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            {currentTab.pageHeader}
          </h1>
          <div className="flex items-center gap-2">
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
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3 px-4 pt-3 pb-24">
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

        <main className="flex-1">{children}</main>
      </div>

      <Toast toasts={toasts} onDismiss={onDismissToast} />

      <nav
        aria-label="Primary navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-surface/95 backdrop-blur"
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
