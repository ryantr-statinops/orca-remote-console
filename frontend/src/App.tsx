import { useCallback, useState } from "react";
import { AppShell, type AppTab } from "./components/AppShell";
import { BottomActionSheet } from "./components/BottomActionSheet";
import { TOAST_MESSAGES, type ToastItem, type ToastTone } from "./components/Toast";
import { TokenSettingsCard } from "./components/TokenSettingsCard";
import { useTelemetryStream } from "./hooks/useTelemetryStream";
import { FleetPage } from "./pages/FleetPage";
import {
  OverviewPage,
  type FleetDeepLink,
  type FleetItemStatusFilter,
  type FleetSubTab,
} from "./pages/OverviewPage";
import { SystemPage } from "./pages/SystemPage";
import {
  ackEvent,
  restartOrca,
  runAutomation,
  terminateProcess,
} from "./services/api";
import {
  clearToken,
  initTokenOnboarding,
  setToken,
} from "./services/token";

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("overview");
  const [fleetSubTab, setFleetSubTab] = useState<FleetSubTab>("items");
  const [fleetStatusFilter, setFleetStatusFilter] =
    useState<FleetItemStatusFilter>("active");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [storedToken, setStoredToken] = useState<string | null>(() =>
    initTokenOnboarding(),
  );

  const {
    snapshot,
    connectionStatus,
    isSyncing,
    error,
    applyAckedEvent,
    refreshSnapshot,
  } = useTelemetryStream();

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const addToast = useCallback(
    (message: string, tone: ToastTone = "success") => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev, { id, message, tone }]);
      window.setTimeout(() => {
        dismissToast(id);
      }, 3500);
    },
    [dismissToast],
  );

  const isStale = Boolean(
    snapshot &&
      (snapshot.orca.meta.stale ||
        snapshot.host.meta.stale ||
        snapshot.services.meta.stale),
  );

  const handleAckEvent = useCallback(
    async (eventId: number) => {
      try {
        const updated = await ackEvent(eventId);
        applyAckedEvent(updated);
        addToast(TOAST_MESSAGES.alertAcknowledged, "success");
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Unable to acknowledge alert";
        addToast(message, "error");
      }
    },
    [addToast, applyAckedEvent],
  );

  const handleRunAutomation = useCallback(
    async (automationId: string) => {
      try {
        await runAutomation(automationId);
        addToast(TOAST_MESSAGES.automationStarted, "success");
        void refreshSnapshot();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Unable to start automation";
        addToast(message, "error");
        throw err;
      }
    },
    [addToast, refreshSnapshot],
  );

  const handleTerminateProcess = useCallback(
    async (pid: number) => {
      try {
        await terminateProcess(pid);
        addToast(TOAST_MESSAGES.processEnded, "success");
        void refreshSnapshot();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Unable to end process";
        addToast(message, "error");
        throw err;
      }
    },
    [addToast, refreshSnapshot],
  );

  const handleRestartOrca = useCallback(async () => {
    try {
      await restartOrca();
      addToast(TOAST_MESSAGES.orcaRestarted, "success");
      void refreshSnapshot();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to restart Orca";
      addToast(message, "error");
      throw err;
    }
  }, [addToast, refreshSnapshot]);

  const handleSaveToken = useCallback(
    (nextToken: string) => {
      const trimmed = nextToken.trim();
      if (!trimmed) {
        clearToken();
        setStoredToken(null);
        addToast("Console token cleared", "info");
        return;
      }
      setToken(trimmed);
      setStoredToken(trimmed);
      addToast("Console token saved", "success");
    },
    [addToast],
  );

  const handleOpenFleet = useCallback((target?: FleetDeepLink) => {
    if (target) {
      setFleetSubTab(target.subTab);
      if (target.subTab === "items") {
        setFleetStatusFilter(target.statusFilter ?? "active");
      }
    }
    setActiveTab("fleet");
  }, []);

  return (
    <AppShell
      activeTab={activeTab}
      onTabChange={setActiveTab}
      connectionStatus={connectionStatus}
      isStale={isStale}
      isSyncing={isSyncing}
      toasts={toasts}
      onDismissToast={dismissToast}
      headerActions={
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          aria-label="Settings"
          title="Settings"
          className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-hairline bg-surface text-slate-300 transition-colors hover:border-orca/40 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            className="h-5 w-5"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 0 0-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 0 0-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 0 0-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 0 0-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 0 0 1.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065Z"
            />
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
            />
          </svg>
          {!storedToken && (
            <span
              aria-hidden="true"
              className="absolute right-2 top-2 h-2 w-2 rounded-full bg-warning"
            />
          )}
        </button>
      }
    >
      {error && !snapshot && (
        <div className="mb-3 rounded-xl border border-critical/40 bg-critical/10 p-3.5 text-sm text-critical">
          {error}
        </div>
      )}

      <div
        className={activeTab === "overview" ? undefined : "hidden"}
        hidden={activeTab !== "overview"}
      >
        <OverviewPage
          snapshot={snapshot}
          onAckEvent={handleAckEvent}
          onOpenFleet={handleOpenFleet}
        />
      </div>

      <div
        className={activeTab === "fleet" ? undefined : "hidden"}
        hidden={activeTab !== "fleet"}
      >
        <FleetPage
          snapshot={snapshot}
          onRunAutomation={handleRunAutomation}
          subTab={fleetSubTab}
          onSubTabChange={setFleetSubTab}
          statusFilter={fleetStatusFilter}
          onStatusFilterChange={setFleetStatusFilter}
        />
      </div>

      <div
        className={activeTab === "system" ? undefined : "hidden"}
        hidden={activeTab !== "system"}
      >
        <SystemPage
          snapshot={snapshot}
          onTerminateProcess={handleTerminateProcess}
          onRestartOrca={handleRestartOrca}
          onAckEvent={handleAckEvent}
          onNotify={addToast}
        />
      </div>

      <BottomActionSheet
        open={settingsOpen}
        title="Settings"
        cancelLabel="Close"
        onCancel={() => setSettingsOpen(false)}
      >
        <TokenSettingsCard
          storedToken={storedToken}
          onSaveToken={handleSaveToken}
        />
      </BottomActionSheet>
    </AppShell>
  );
}

export default App;
