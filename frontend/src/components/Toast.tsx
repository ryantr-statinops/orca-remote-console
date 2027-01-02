export type ToastTone = "success" | "error" | "info";

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

export const TOAST_MESSAGES = {
  processEnded: "Process ended",
  orcaRestarted: "Orca restarted",
  automationStarted: "Automation started",
  alertAcknowledged: "Alert acknowledged",
} as const;

interface ToastProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const TONE_STYLES: Record<ToastTone, string> = {
  success: "border-healthy/40 bg-surface text-healthy",
  error: "border-critical/40 bg-surface text-critical",
  info: "border-orca/40 bg-surface text-orca",
};

export function Toast({ toasts, onDismiss }: ToastProps) {
  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-[60] mx-auto flex max-w-md flex-col gap-2 px-4"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={`pointer-events-auto flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm font-medium shadow-lg backdrop-blur ${TONE_STYLES[toast.tone]}`}
        >
          <span className="text-slate-100">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="inline-flex min-h-11 shrink-0 items-center rounded-md px-2.5 py-2 text-xs font-medium text-slate-400 hover:bg-white/5 hover:text-slate-200"
          >
            Dismiss
          </button>
        </div>
      ))}
    </div>
  );
}
