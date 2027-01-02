import { useCallback, useState } from "react";
import { AppShell, type AppTab } from "./components/AppShell";
import { TelemetryCharts } from "./components/charts/TelemetryCharts";
import { TOAST_MESSAGES, type ToastItem, type ToastTone } from "./components/Toast";
import { useTelemetryStream } from "./hooks/useTelemetryStream";
import { FleetPage } from "./pages/FleetPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ackEvent, runAutomation } from "./services/api";
import {
  clearToken,
  initTokenOnboarding,
  setToken,
} from "./services/token";

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("overview");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [storedToken, setStoredToken] = useState<string | null>(() =>
    initTokenOnboarding(),
  );
  const [tokenInput, setTokenInput] = useState<string>(
    () => storedToken ?? "",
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

  const handleSaveToken = () => {
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      clearToken();
      setStoredToken(null);
      addToast("Console token cleared", "info");
      return;
    }
    setToken(trimmed);
    setStoredToken(trimmed);
    addToast("Console token saved", "success");
  };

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

      {activeTab === "overview" && (
        <OverviewPage
          snapshot={snapshot}
          onAckEvent={handleAckEvent}
          onOpenFleet={() => setActiveTab("fleet")}
        />
      )}

      {activeTab === "fleet" && (
        <FleetPage
          snapshot={snapshot}
          onRunAutomation={handleRunAutomation}
        />
      )}

      {activeTab === "system" && (
        <section className="space-y-3">
          <TelemetryCharts
            events={snapshot?.events ?? []}
            latestHost={snapshot?.host ?? null}
            latestOrca={snapshot?.orca ?? null}
          />
          <div className="rounded-xl border border-hairline bg-surface p-4">
            <h2 className="text-sm font-medium text-slate-300">
              Token Settings
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {storedToken
                ? "Console token is stored for authenticated actions."
                : "Console token required. Enter your token in Settings to run actions."}
            </p>
            <div className="mt-3 flex gap-2">
              <input
                type="password"
                value={tokenInput}
                onChange={(event) => setTokenInput(event.target.value)}
                placeholder="Paste CONSOLE_TOKEN"
                aria-label="Console token"
                className="telemetry-mono min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-orca focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveToken}
                className="rounded-lg bg-orca/20 px-3.5 py-2 text-xs font-medium text-orca hover:bg-orca/30"
              >
                Save
              </button>
            </div>
          </div>
        </section>
      )}
    </AppShell>
  );
}

export default App;
