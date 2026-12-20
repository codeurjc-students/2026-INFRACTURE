import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ComponentParts from "~/features/landing/components/component-parts";
import RunsBoard from "~/features/landing/components/runs-board";
import StateList from "~/features/landing/components/state-list";
import { installLandingMocks } from "../../landing-mocks";

beforeEach(() => {
  vi.useFakeTimers();
  installLandingMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("landing sections", () => {
  it("opens one example run at a time", () => {
    render(<RunsBoard />);
    const failed = screen.getByRole("button", { name: /Worker backlog/ });
    const baseline = screen.getByRole("button", { name: /Catalog baseline/ });
    expect(failed).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(baseline);
    expect(failed).toHaveAttribute("aria-expanded", "false");
    expect(baseline).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(baseline);
    expect(baseline).toHaveAttribute("aria-expanded", "false");
  });

  it("highlights the state under the pointer, or the one nearest the middle", () => {
    render(<StateList />);
    const rows = screen.getAllByRole("listitem");
    rows.forEach((row, index) => {
      row.getBoundingClientRect = () =>
        new DOMRect(0, window.innerHeight / 2 + (index - 1) * 80 - 40, 100, 80);
    });

    fireEvent.scroll(window);
    act(() => vi.advanceTimersByTime(50));
    expect(rows[1]).toHaveClass("is-hot");

    fireEvent.pointerEnter(rows[2]);
    fireEvent.scroll(window);
    act(() => vi.advanceTimersByTime(50));
    expect(rows[2]).toHaveClass("is-hot");
    expect(rows[1]).not.toHaveClass("is-hot");
  });

  it("breaks a component from its button and announces its state", () => {
    render(<ComponentParts />);

    fireEvent.click(screen.getByRole("button", { name: "Break PostgreSQL" }));
    expect(
      screen.getByRole("button", { name: "PostgreSQL: Failed" }),
    ).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2400));
    expect(
      screen.getByRole("button", { name: "PostgreSQL: Recovering" }),
    ).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1400));
    expect(
      screen.getByRole("button", { name: "Break PostgreSQL" }),
    ).toBeInTheDocument();
  });
});
