import { useEffect } from "react";

export type BottomActionSheetTone = "primary" | "danger";

interface BottomActionSheetProps {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  confirmTone?: BottomActionSheetTone;
  isLoading?: boolean;
  loadingLabel?: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function BottomActionSheet({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel = "Cancel",
  confirmTone = "primary",
  isLoading = false,
  loadingLabel,
  onConfirm,
  onCancel,
}: BottomActionSheetProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isLoading) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isLoading, onCancel]);

  if (!open) {
    return null;
  }

  const confirmButtonClass =
    confirmTone === "danger"
      ? "bg-critical text-white hover:bg-critical/90"
      : "bg-orca text-canvas hover:bg-orca/90";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bottom-action-sheet-title"
      onClick={() => {
        if (!isLoading) {
          onCancel();
        }
      }}
    >
      <div
        className="w-full max-w-2xl rounded-t-2xl border-t border-hairline bg-surface p-5 shadow-2xl"
        style={{
          paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))",
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <h3
          id="bottom-action-sheet-title"
          className="text-base font-semibold text-slate-100"
        >
          {title}
        </h3>
        <p className="mt-1.5 text-sm text-slate-400">{body}</p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void onConfirm()}
            className={`min-h-11 flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50 ${confirmButtonClass}`}
          >
            {isLoading ? (loadingLabel ?? `${confirmLabel}...`) : confirmLabel}
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={onCancel}
            className="min-h-11 flex-1 rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-sm font-medium text-slate-300 hover:text-slate-100 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
