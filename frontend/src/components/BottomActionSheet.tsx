import { useEffect, type ReactNode } from "react";

export type BottomActionSheetTone = "primary" | "danger";

interface BottomActionSheetProps {
  open: boolean;
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmTone?: BottomActionSheetTone;
  isLoading?: boolean;
  loadingLabel?: string;
  onConfirm?: () => void | Promise<void>;
  onCancel: () => void;
  children?: ReactNode;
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
  children,
}: BottomActionSheetProps) {
  useEffect(() => {
    if (!open) return;

    const prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const mainEl = document.querySelector("main");
    const prevMainOverflow = mainEl ? mainEl.style.overflow : "";
    if (mainEl) {
      mainEl.style.overflow = "hidden";
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isLoading) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      if (mainEl) {
        mainEl.style.overflow = prevMainOverflow;
      }
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, isLoading, onCancel]);

  if (!open) {
    return null;
  }

  const confirmButtonClass =
    confirmTone === "danger"
      ? "bg-critical text-white hover:bg-critical/90"
      : "bg-orca text-canvas hover:bg-orca/90";

  const hasConfirmAction = Boolean(confirmLabel && onConfirm);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-xs touch-none"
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
        className="max-h-[85dvh] w-full max-w-2xl overflow-y-auto overscroll-contain touch-pan-y rounded-t-2xl border-t border-hairline bg-surface p-5 shadow-2xl"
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
        {body && <p className="mt-1.5 text-sm text-slate-400">{body}</p>}
        {children && <div className="mt-3">{children}</div>}
        <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
          {hasConfirmAction && (
            <button
              type="button"
              disabled={isLoading}
              onClick={() => void onConfirm!()}
              className={`min-h-11 flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50 ${confirmButtonClass}`}
            >
              {isLoading ? (loadingLabel ?? `${confirmLabel}...`) : confirmLabel}
            </button>
          )}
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
