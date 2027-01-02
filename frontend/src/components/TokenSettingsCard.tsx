import { useEffect, useState, type FormEvent } from "react";
import { AUTH_REQUIRED_MESSAGE } from "../services/api";

interface TokenSettingsCardProps {
  storedToken: string | null;
  onSaveToken: (nextToken: string) => void;
}

export function TokenSettingsCard({
  storedToken,
  onSaveToken,
}: TokenSettingsCardProps) {
  const [tokenInput, setTokenInput] = useState<string>(() => storedToken ?? "");
  const [showToken, setShowToken] = useState(false);

  useEffect(() => {
    setTokenInput(storedToken ?? "");
  }, [storedToken]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSaveToken(tokenInput);
  };

  const handleClear = () => {
    setTokenInput("");
    onSaveToken("");
  };

  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Token Settings
        </h2>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
            storedToken
              ? "bg-healthy/15 text-healthy"
              : "bg-warning/15 text-warning"
          }`}
        >
          {storedToken ? "Configured" : "Not set"}
        </span>
      </div>

      <p className="mt-1.5 text-xs text-slate-400">
        {storedToken
          ? "Console token is stored for authenticated actions."
          : AUTH_REQUIRED_MESSAGE}
      </p>

      <form onSubmit={handleSubmit} className="mt-3 flex flex-wrap gap-2">
        <input
          type={showToken ? "text" : "password"}
          value={tokenInput}
          onChange={(event) => setTokenInput(event.target.value)}
          placeholder="Paste CONSOLE_TOKEN"
          aria-label="Console token"
          autoComplete="off"
          spellCheck={false}
          className="telemetry-mono min-h-11 min-w-[10rem] flex-1 rounded-lg border border-hairline bg-canvas px-3 py-2 text-base sm:text-xs text-slate-100 placeholder:text-slate-500 focus:border-orca focus:outline-none"
        />
        <button
          type="button"
          onClick={() => setShowToken((prev) => !prev)}
          className="min-h-11 min-w-11 rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs font-medium text-slate-300 hover:text-slate-100"
        >
          {showToken ? "Hide" : "Show"}
        </button>
        <button
          type="submit"
          className="min-h-11 rounded-lg bg-orca/20 px-3.5 py-2 text-xs font-medium text-orca hover:bg-orca/30"
        >
          Save
        </button>
        {storedToken && (
          <button
            type="button"
            onClick={handleClear}
            className="min-h-11 rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs font-medium text-slate-400 hover:text-critical"
          >
            Clear
          </button>
        )}
      </form>
    </div>
  );
}
