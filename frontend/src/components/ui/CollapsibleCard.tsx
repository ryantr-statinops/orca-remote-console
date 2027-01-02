import { useId, useState, type ReactNode } from "react";

export interface CollapsibleCardProps {
  title: ReactNode;
  summary?: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Expand/collapse card wrapper with a >= 44px header hit target,
 * optional summary pill, and optional header actions outside the toggle button.
 */
export function CollapsibleCard({
  title,
  summary,
  defaultOpen = false,
  open,
  onOpenChange,
  actions,
  children,
  className = "",
}: CollapsibleCardProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const headerId = useId();
  const contentId = useId();

  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : internalOpen;

  const handleToggle = () => {
    const nextOpen = !isOpen;
    if (!isControlled) {
      setInternalOpen(nextOpen);
    }
    onOpenChange?.(nextOpen);
  };

  const hasSummary =
    summary !== undefined && summary !== null && summary !== false;
  const hasActions =
    actions !== undefined && actions !== null && actions !== false;

  return (
    <section
      className={`min-w-0 rounded-xl border border-hairline bg-surface ${className}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          id={headerId}
          type="button"
          aria-expanded={isOpen}
          aria-controls={contentId}
          onClick={handleToggle}
          className={`flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl py-2.5 text-left transition-colors hover:bg-white/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70 ${
            hasActions ? "pl-4 pr-2" : "px-4"
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="min-w-0 break-words text-xs font-semibold uppercase tracking-wider text-slate-400">
              {title}
            </span>
            {hasSummary && (
              <span className="telemetry-mono max-w-[50%] shrink-0 truncate rounded-full border border-hairline bg-canvas/70 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                {summary}
              </span>
            )}
          </div>
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${
              isOpen ? "rotate-180" : ""
            }`}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M5.25 7.5L10 12.25L14.75 7.5"
            />
          </svg>
        </button>

        {hasActions && (
          <div className="flex shrink-0 items-center gap-1.5 pr-3">
            {actions}
          </div>
        )}
      </div>

      {isOpen && (
        <div
          id={contentId}
          role="region"
          aria-labelledby={headerId}
          className="min-w-0 border-t border-hairline px-4 py-3"
        >
          {children}
        </div>
      )}
    </section>
  );
}
