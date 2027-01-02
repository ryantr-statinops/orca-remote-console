import { useRef, type KeyboardEvent } from "react";

export interface SegmentedOption<T extends string | number = string> {
  id: T;
  label: string;
  count?: number;
}

export interface SegmentedControlProps<T extends string | number = string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
  sticky?: boolean;
  ariaLabel?: string;
}

/**
 * Accessible mobile segmented sub-tab control with >= 44px touch targets
 * and optional count badges.
 */
export function SegmentedControl<T extends string | number = string>({
  options,
  value,
  onChange,
  className = "",
  sticky = false,
  ariaLabel,
}: SegmentedControlProps<T>) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  if (options.length === 0) {
    return null;
  }

  const hasSelectedOption = options.some((option) => option.id === value);

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % options.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = options.length - 1;
    }

    if (nextIndex === null) {
      return;
    }

    event.preventDefault();
    const nextOption = options[nextIndex];
    onChange(nextOption.id);
    tabRefs.current[nextIndex]?.focus();
  };

  const tablist = (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`flex w-full min-w-0 items-center gap-1 rounded-xl border border-hairline bg-surface p-1 ${
        sticky ? "" : className
      }`}
    >
      {options.map((option, index) => {
        const isActive = option.id === value;
        return (
          <button
            key={String(option.id)}
            ref={(node) => {
              tabRefs.current[index] = node;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive || (!hasSelectedOption && index === 0) ? 0 : -1}
            onClick={() => onChange(option.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={`flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 sm:gap-1.5 rounded-lg px-1.5 sm:px-2 py-1.5 text-[11px] sm:text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70 ${
              isActive
                ? "bg-canvas text-slate-100 ring-1 ring-hairline"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <span className="min-w-0 truncate">{option.label}</span>
            {typeof option.count === "number" && (
              <span
                className={`telemetry-mono shrink-0 rounded-full px-1.5 py-0.5 text-[11px] leading-none ${
                  isActive
                    ? "bg-orca/20 text-orca"
                    : "bg-white/10 text-slate-400"
                }`}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  if (sticky) {
    return (
      <div
        className={`sticky top-0 z-20 -mx-4 bg-canvas px-4 pt-1 pb-2 ${className}`}
      >
        {tablist}
      </div>
    );
  }

  return tablist;
}
