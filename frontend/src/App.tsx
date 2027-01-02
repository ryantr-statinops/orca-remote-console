import { useCallback, useState } from "react";
import { AppShell, type AppTab } from "./components/AppShell";
import { TelemetryCharts } from "./components/charts/TelemetryCharts";
import type { ToastItem, ToastTone } from "./components/Toast";
import { useTelemetryStream } from "./hooks/useTelemetryStream";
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

  const { snapshot, connectionStatus, isSyncing, error } =
    useTelemetryStream();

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
        <section className="space-y-3">
          <div className="rounded-xl border border-hairline bg-surface p-4">
            <h2 className="text-sm font-medium text-slate-300">
              Host &amp; Orca Summary
            </h2>
            {snapshot ? (
              <div className="telemetry-mono mt-3 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-400">CPU</div>
                  <div className="text-base font-semibold text-slate-100">
                    {snapshot.host.cpu_pct.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">RAM</div>
                  <div className="text-base font-semibold text-slate-100">
                    {snapshot.host.ram_pct.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Worktrees</div>
                  <div className="text-base font-semibold text-orca">
                    {snapshot.orca.memory.worktree_count}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Active Alerts</div>
                  <div className="text-base font-semibold text-slate-100">
                    {snapshot.events.filter((e) => !e.acked).length}
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-sm text-slate-400">
                Loading telemetry snapshot...
              </p>
            )}
          </div>
        </section>
      )}

      {activeTab === "fleet" && (
        <section className="space-y-3">
          <div className="rounded-xl border border-hairline bg-surface p-4">
            <h2 className="text-sm font-medium text-slate-300">
              Active Worktrees
            </h2>
            {snapshot && snapshot.orca.worktrees.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">
                No active worktrees. Start a worktree in Orca to monitor its
                session and memory here.
              </p>
            ) : snapshot ? (
              <ul className="mt-3 space-y-2">
                {snapshot.orca.worktrees.map((wt) => (
                  <li
                    key={wt.worktree_id}
                    className="flex items-center justify-between rounded-lg border border-hairline bg-canvas/50 px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-100">
                        {wt.display_name}
                      </div>
                      <div className="text-slate-400">
                        {wt.repo} {wt.branch ? `(${wt.branch})` : ""}
                      </div>
                    </div>
                    <div className="telemetry-mono text-right text-slate-300">
                      {wt.memory_mb} MiB
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-slate-400">
                Loading fleet workloads...
              </p>
            )}
          </div>
        </section>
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
