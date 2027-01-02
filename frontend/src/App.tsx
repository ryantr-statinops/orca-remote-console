import { useCallback, useState } from "react";
import { AppShell, type AppTab } from "./components/AppShell";
import { TOAST_MESSAGES, type ToastItem, type ToastTone } from "./components/Toast";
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
          storedToken={storedToken}
          onSaveToken={handleSaveToken}
          onTerminateProcess={handleTerminateProcess}
          onRestartOrca={handleRestartOrca}
          onAckEvent={handleAckEvent}
          onNotify={addToast}
        />
      </div>
    </AppShell>
  );
}

export default App;
