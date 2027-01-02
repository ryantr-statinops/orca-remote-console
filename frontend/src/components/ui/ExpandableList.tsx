import { useMemo, useState, type ReactNode } from "react";

export interface ExpandableListProps<T> {
  items: readonly T[];
  renderItem: (item: T, index: number) => ReactNode;
  keyExtractor: (item: T, index: number) => string;
  initialLimit?: number;
  itemLabel?: string;
  emptyState?: ReactNode;
  searchable?: boolean;
  searchPlaceholder?: string;
  filterFn?: (item: T, query: string) => boolean;
  headerSlot?: ReactNode;
  className?: string;
}

/**
 * Generic disclosure list capped at `initialLimit` items by default,
 * with optional mobile-safe search (`text-base sm:text-xs`), filter slot,
 * and >= 44px expand/collapse controls.
 */
export function ExpandableList<T>({
  items,
  renderItem,
  keyExtractor,
  initialLimit = 5,
  itemLabel,
  emptyState,
  searchable = false,
  searchPlaceholder,
  filterFn,
  headerSlot,
  className = "",
}: ExpandableListProps<T>) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);

  const trimmedQuery = query.trim();
  const effectiveLimit = Number.isFinite(initialLimit)
    ? Math.max(0, Math.floor(initialLimit))
    : 5;

  const filteredItems = useMemo(() => {
    if (!searchable || trimmedQuery.length === 0) {
      return items;
    }
    if (filterFn) {
      return items.filter((item) => filterFn(item, trimmedQuery));
    }
    const lower = trimmedQuery.toLowerCase();
    return items.filter((item) => {
      if (typeof item === "string" || typeof item === "number") {
        return String(item).toLowerCase().includes(lower);
      }
      try {
        return JSON.stringify(item).toLowerCase().includes(lower);
      } catch {
        return false;
      }
    });
  }, [items, searchable, trimmedQuery, filterFn]);

  const hasMore = filteredItems.length > effectiveLimit;
  const visibleItems =
    hasMore && !expanded
      ? filteredItems.slice(0, effectiveLimit)
      : filteredItems;

  const resolvedPlaceholder =
    searchPlaceholder ?? (itemLabel ? `Filter ${itemLabel}...` : "Search...");

  return (
    <div className={`min-w-0 space-y-2.5 ${className}`}>
      {(searchable || headerSlot) && (
        <div className="flex min-w-0 flex-col gap-2">
          {searchable && (
            <div className="relative flex min-w-0 items-center">
              <input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={resolvedPlaceholder}
                aria-label={resolvedPlaceholder}
                className={`min-h-11 w-full min-w-0 rounded-lg border border-hairline bg-canvas py-2 pl-3 text-base sm:text-xs text-slate-100 placeholder:text-slate-500 focus:border-orca focus:outline-none ${
                  query.length > 0 ? "pr-11" : "pr-3"
                }`}
              />
              {query.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="absolute right-0 top-0 flex min-h-11 min-w-11 items-center justify-center rounded-r-lg text-slate-400 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.75}
                    className="h-4 w-4"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M6 6l8 8M14 6l-8 8"
                    />
                  </svg>
                </button>
              )}
            </div>
          )}

          {headerSlot && (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {headerSlot}
            </div>
          )}
        </div>
      )}

      {filteredItems.length === 0 ? (
        emptyState ?? (
          <p className="rounded-lg border border-hairline bg-canvas/50 px-3 py-4 text-center text-xs text-slate-400">
            {trimmedQuery.length > 0
              ? `No matching ${itemLabel ?? "items"}.`
              : `No ${itemLabel ?? "items"} to display.`}
          </p>
        )
      ) : (
        <>
          <ul className="min-w-0 space-y-2">
            {visibleItems.map((item, index) => (
              <li
                key={keyExtractor(item, index)}
                className="min-w-0 break-words"
              >
                {renderItem(item, index)}
              </li>
            ))}
          </ul>

          {hasMore && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="flex min-h-11 w-full items-center justify-center rounded-lg border border-hairline bg-canvas/70 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-orca/40 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orca/70"
            >
              {expanded ? "Show less" : `Show all (${filteredItems.length})`}
            </button>
          )}
        </>
      )}
    </div>
  );
}
