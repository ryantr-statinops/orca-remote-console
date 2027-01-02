export function App() {
  return (
    <main className="min-h-dvh bg-canvas px-4 py-6 text-slate-100">
      <div className="mx-auto max-w-md rounded-xl border border-hairline bg-surface p-4">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold tracking-tight">
            Orca Remote Console
          </h1>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-healthy/15 px-2.5 py-0.5 text-xs font-medium text-healthy">
            <span className="h-1.5 w-1.5 rounded-full bg-healthy" />
            Ready
          </span>
        </div>
        <p className="mt-2 text-sm text-slate-400">
          Mobile PWA scaffold initialized. Telemetry views and live sync coming
          next.
        </p>
        <div className="telemetry-mono mt-4 grid grid-cols-2 gap-2 border-t border-hairline pt-3 text-xs text-slate-300">
          <div>Canvas: #090D16</div>
          <div>Surface: #111827</div>
        </div>
      </div>
    </main>
  );
}

export default App;
