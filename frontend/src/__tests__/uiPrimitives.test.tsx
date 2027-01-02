import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CollapsibleCard } from "../components/ui/CollapsibleCard";
import { ExpandableList } from "../components/ui/ExpandableList";
import { SegmentedControl } from "../components/ui/SegmentedControl";

describe("SegmentedControl", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders accessible tabs with count badges, min-h-11 targets, and handles clicks", () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="Fleet sections"
        sticky
        options={[
          { id: "worktrees", label: "Worktrees", count: 4 },
          { id: "items", label: "Items", count: 12 },
          { id: "bots", label: "Bots" },
        ]}
        value="worktrees"
        onChange={onChange}
      />,
    );

    const tablist = screen.getByRole("tablist", { name: "Fleet sections" });
    const stickyWrapper = tablist.parentElement as HTMLElement;
    expect(stickyWrapper).toHaveClass("sticky", "top-0", "bg-canvas", "-mx-4", "px-4");
    expect(stickyWrapper.className).not.toContain("/95");
    expect(stickyWrapper.className).not.toContain("backdrop-blur");
    expect(tablist).toHaveClass("bg-surface");
    expect(tablist.className).not.toContain("bg-surface/95");
    expect(tablist.className).not.toContain("backdrop-blur");

    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute("aria-selected", "false");
    expect(tabs[0]).toHaveClass("min-h-11", "min-w-0");
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();

    fireEvent.click(tabs[1]);
    expect(onChange).toHaveBeenCalledWith("items");
  });

  it("supports keyboard arrow, Home, and End navigation", () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        options={[
          { id: "a", label: "Alpha" },
          { id: "b", label: "Beta" },
          { id: "c", label: "Gamma" },
        ]}
        value="a"
        onChange={onChange}
      />,
    );

    const tabs = screen.getAllByRole("tab");
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("b");
    expect(tabs[1]).toHaveFocus();

    fireEvent.keyDown(tabs[1], { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("c");
    expect(tabs[2]).toHaveFocus();

    fireEvent.keyDown(tabs[2], { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("a");
    expect(tabs[0]).toHaveFocus();

    fireEvent.keyDown(tabs[0], { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("c");
    expect(tabs[2]).toHaveFocus();
  });
});

describe("CollapsibleCard", () => {
  afterEach(() => {
    cleanup();
  });

  it("toggles open and closed in uncontrolled mode with min-h-11 header", () => {
    render(
      <CollapsibleCard title="Services" summary="3/3 active">
        <p>Service body</p>
      </CollapsibleCard>,
    );

    const toggle = screen.getByRole("button", { name: /Services/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveClass("min-h-11");
    expect(screen.getByText("3/3 active")).toBeInTheDocument();
    expect(screen.queryByText("Service body")).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Service body")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Service body")).not.toBeInTheDocument();
  });

  it("supports controlled mode and header actions without toggling on action click", () => {
    const onOpenChange = vi.fn();
    const onAction = vi.fn();
    const { rerender } = render(
      <CollapsibleCard
        title="Storage"
        open={false}
        onOpenChange={onOpenChange}
        actions={
          <button type="button" onClick={onAction}>
            Refresh
          </button>
        }
      >
        <p>Disk rows</p>
      </CollapsibleCard>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();

    const toggle = screen.getByRole("button", { name: /Storage/i });
    fireEvent.click(toggle);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(screen.queryByText("Disk rows")).not.toBeInTheDocument();

    rerender(
      <CollapsibleCard
        title="Storage"
        open={true}
        onOpenChange={onOpenChange}
      >
        <p>Disk rows</p>
      </CollapsibleCard>,
    );
    expect(screen.getByText("Disk rows")).toBeInTheDocument();
  });
});

describe("ExpandableList", () => {
  afterEach(() => {
    cleanup();
  });

  const sampleItems = Array.from({ length: 8 }, (_, idx) => ({
    id: `item-${idx + 1}`,
    name: `Worker ${idx + 1}`,
  }));

  it("caps rendered items at 5 by default and toggles Show all / Show less", () => {
    render(
      <ExpandableList
        items={sampleItems}
        keyExtractor={(item) => item.id}
        renderItem={(item) => <span>{item.name}</span>}
      />,
    );

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("Worker 1")).toBeInTheDocument();
    expect(screen.getByText("Worker 5")).toBeInTheDocument();
    expect(screen.queryByText("Worker 6")).not.toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "Show all (8)" });
    expect(toggle).toHaveClass("min-h-11");
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    expect(screen.getByText("Worker 8")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Show less" }),
    ).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.queryByText("Worker 6")).not.toBeInTheDocument();
  });

  it("supports search with text-base sm:text-xs input, clear button, headerSlot, and emptyState", () => {
    render(
      <ExpandableList
        items={sampleItems}
        initialLimit={3}
        searchable
        itemLabel="workers"
        filterFn={(item, q) =>
          item.name.toLowerCase().includes(q.toLowerCase())
        }
        headerSlot={<span>Filter chips</span>}
        emptyState={<p>Nothing matches</p>}
        keyExtractor={(item) => item.id}
        renderItem={(item) => <span>{item.name}</span>}
      />,
    );

    expect(screen.getByText("Filter chips")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);

    const input = screen.getByPlaceholderText("Filter workers...");
    expect(input).toHaveClass("text-base", "sm:text-xs", "min-h-11", "pr-3");
    expect(
      screen.queryByRole("button", { name: "Clear search" }),
    ).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Worker 7" } });
    expect(input).toHaveClass("pr-11");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("Worker 7")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Show all/i }),
    ).not.toBeInTheDocument();

    const clearBtn = screen.getByRole("button", { name: "Clear search" });
    expect(clearBtn).toHaveClass("min-h-11");

    fireEvent.change(input, { target: { value: "nonexistent" } });
    expect(screen.getByText("Nothing matches")).toBeInTheDocument();

    fireEvent.click(clearBtn);
    expect(input).toHaveValue("");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
});
