import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ActivityMap from "~/features/profile/components/activity-map";

const year = {
  from: "2025-12-22",
  to: "2026-12-22",
  days: [
    { date: "2025-12-22", projects: 1, scenarios: 0, runs: 0 },
    { date: "2026-11-30", projects: 0, scenarios: 1, runs: 1 },
    { date: "2026-12-01", projects: 1, scenarios: 1, runs: 2 },
    { date: "2026-12-22", projects: 0, scenarios: 0, runs: 8 },
  ],
};

const placeOf = (date: string) => {
  const { gridColumn, gridRow } = dayOf(date).style;
  return { week: gridColumn, row: gridRow };
};
const dayOf = (date: string) =>
  document.querySelector<HTMLElement>(`[data-date="${date}"]`)!;

describe("the activity map", () => {
  // West of Greenwich, where a date read as an instant would fall on the day before.
  beforeEach(() => vi.stubEnv("TZ", "America/New_York"));
  afterEach(() => vi.unstubAllEnvs());

  it("draws every day of the year in its week, hotter the more was done", () => {
    expect(new Date("2026-12-22").getDate()).toBe(21);
    render(<ActivityMap activity={year} />);

    const days = document.querySelectorAll<HTMLElement>("[data-date]");
    expect(days).toHaveLength(366);
    expect(days[0].dataset.date).toBe("2025-12-22");
    expect(placeOf("2025-12-22")).toEqual({ week: "1", row: "2" });
    // The second day of the last week, under the row of the months.
    expect(placeOf("2026-12-22")).toEqual({ week: "53", row: "3" });
    expect(
      ["2025-12-23", "2025-12-22", "2026-11-30", "2026-12-01", "2026-12-22"].map(
        (date) => dayOf(date).dataset.level,
      ),
    ).toEqual(["0", "1", "2", "3", "4"]);
  });

  it("says the year, each month and the day that is pointed at in words", () => {
    render(<ActivityMap activity={year} />);

    expect(
      screen.getByText("11 runs, 2 new scenarios and 2 new projects in the last year."),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("list")).getAllByRole("listitem").map((month) => month.textContent),
    ).toEqual([
      "December 2025: 1 new project",
      "November 2026: 1 run and 1 new scenario",
      "December 2026: 10 runs, 1 new scenario and 1 new project",
    ]);

    fireEvent.pointerOver(dayOf("2026-12-22"));
    expect(screen.getByText("8 runs on Tuesday 22 December")).toBeInTheDocument();
    fireEvent.pointerOver(dayOf("2026-12-20"));
    expect(screen.getByText("Nothing on Sunday 20 December")).toBeInTheDocument();
    const map = document.querySelector(".activity-map")!;
    fireEvent.pointerLeave(map, { pointerType: "touch" });
    expect(screen.getByText("Nothing on Sunday 20 December")).toBeInTheDocument();
    fireEvent.pointerLeave(map, { pointerType: "mouse" });
    expect(screen.queryByText(/on Sunday/)).not.toBeInTheDocument();
  });

  it("tells a new account how to fill it", () => {
    render(<ActivityMap activity={{ ...year, days: [] }} />);

    expect(screen.getByText(/Every project, scenario and run counts/)).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });
});
