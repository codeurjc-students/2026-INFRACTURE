import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  executionOutcomeView,
  formatDuration,
  formatTimestamp,
  localDateRangeToIso,
} from "~/features/execution-history/history-format";
import type { ExecutionSummaryDTO } from "~/features/execution-history/model/ExecutionSummaryDTO";
import ExecutionHistoryRoute, {
  ErrorBoundary,
  clientLoader,
  meta,
} from "~/routes/execution-history";

const { getExecutionHistory } = vi.hoisted(() => ({
  getExecutionHistory: vi.fn(),
}));

vi.mock(
  "~/features/execution-history/api/execution-history-service",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("~/features/execution-history/api/execution-history-service")
      >();
    return {
      ...actual,
      getExecutionHistory,
    };
  },
);

function summary(
  id: number,
  overrides: Partial<ExecutionSummaryDTO> = {},
): ExecutionSummaryDTO {
  return {
    id,
    projectId: 1,
    projectName: "Cache lab",
    scenarioId: 10,
    scenarioName: `Scenario ${id}`,
    scenarioRevision: 2,
    phase: "RELEASED",
    stopCause: "STOP_REQUESTED",
    outcome: "COMPLETED",
    failureReason: null,
    interruptedAt: null,
    interruptedPhase: null,
    createdAt: "2026-11-21T10:00:00Z",
    releasedAt: "2026-11-21T10:00:45Z",
    durationSeconds: 45,
    ...overrides,
  };
}

function renderHistory(
  initialEntries = ["/history"],
  loaderImpl = clientLoader,
) {
  const Stub = createRoutesStub([
    {
      path: "/history",
      Component: ExecutionHistoryRoute,
      ErrorBoundary,
      loader: loaderImpl as never,
    },
  ]);
  return render(<Stub initialEntries={initialEntries} />);
}

describe("execution history helpers", () => {
  it("labels stop causes accurately without false success", () => {
    expect(
      executionOutcomeView({
        phase: "RELEASED",
        outcome: "COMPLETED",
        stopCause: "STOP_REQUESTED",
        interruptedPhase: null,
      }).label,
    ).toBe("Stopped by you");
    expect(
      executionOutcomeView({
        phase: "RELEASED",
        outcome: "COMPLETED",
        stopCause: "TIME_LIMIT",
        interruptedPhase: null,
      }).label,
    ).toBe("Time limit reached");
    expect(
      executionOutcomeView({
        phase: "RELEASED",
        outcome: "FAILED",
        stopCause: "FAILURE",
        interruptedPhase: null,
      }).label,
    ).toBe("Failed");
    expect(
      executionOutcomeView({
        phase: "RELEASED",
        outcome: "INTERRUPTED",
        stopCause: "INTERRUPTION",
        interruptedPhase: "RUNNING",
      }).label,
    ).toBe("Interrupted by restart");
    expect(
      executionOutcomeView({
        phase: "RELEASED",
        outcome: "INTERRUPTED",
        stopCause: "ACCOUNT_DEACTIVATED",
        interruptedPhase: null,
      }).label,
    ).toBe("Interrupted by account deactivation");
    expect(
      executionOutcomeView({
        phase: "STOPPING",
        outcome: null,
        stopCause: "ACCOUNT_DEACTIVATED",
        interruptedPhase: null,
      }).label,
    ).toBe("Account deactivated, stopping");
    expect(
      executionOutcomeView({
        phase: "STOPPING",
        outcome: null,
        stopCause: "FAILURE",
        interruptedPhase: null,
      }).label,
    ).toBe("Failed, cleaning up");
    expect(
      executionOutcomeView({
        phase: "STOPPING",
        outcome: null,
        stopCause: "INTERRUPTION",
        interruptedPhase: "STARTING",
      }).label,
    ).toBe("Interrupted, cleaning up");
    expect(
      executionOutcomeView({
        phase: "STOPPING",
        outcome: null,
        stopCause: "STOP_REQUESTED",
        interruptedPhase: null,
      }).label,
    ).toBe("Stopping");
    expect(
      executionOutcomeView({
        phase: "STOPPING",
        outcome: null,
        stopCause: "TIME_LIMIT",
        interruptedPhase: null,
      }).label,
    ).toBe("Time limit reached, stopping");
    expect(
      executionOutcomeView({
        phase: "RUNNING",
        outcome: null,
        stopCause: null,
        interruptedPhase: null,
      }).label,
    ).toBe("Running");
    expect(
      executionOutcomeView({
        phase: "RESERVED",
        outcome: null,
        stopCause: null,
        interruptedPhase: null,
      }).label,
    ).toBe("Reserved");
    expect(
      executionOutcomeView({
        phase: "STARTING",
        outcome: null,
        stopCause: null,
        interruptedPhase: null,
      }).label,
    ).toBe("Starting");
  });

  it("formats durations, timestamps, and validates local date windows", () => {
    expect(formatDuration(null)).toBe("In progress");
    expect(formatDuration(0)).toBe("< 1 s");
    expect(formatDuration(45)).toBe("45 s");
    expect(formatDuration(125)).toBe("2 m 05 s");
    expect(formatDuration(3720)).toBe("1 h 02 m");
    expect(formatTimestamp(null)).toBe("—");
    expect(formatTimestamp("2026-11-21T10:00:00Z")).toContain("2026");

    expect(localDateRangeToIso("", "")).toEqual({
      from: undefined,
      to: undefined,
    });
    expect(localDateRangeToIso("2026-11-21", "2026-11-20").invalid).toBe(true);
    expect(localDateRangeToIso("bad-date", "").invalid).toBe(true);
    expect(localDateRangeToIso("2026-02-30", "").invalid).toBe(true);
    expect(localDateRangeToIso("", "bad-date").invalid).toBe(true);
    expect(localDateRangeToIso("2026-11-20", "").from).toBeDefined();
    expect(localDateRangeToIso("2026-11-20", "").to).toBeUndefined();
    expect(localDateRangeToIso("", "2026-11-21").from).toBeUndefined();
    expect(localDateRangeToIso("", "2026-11-21").to).toBeDefined();
    const valid = localDateRangeToIso("2026-11-20", "2026-11-21");
    expect(valid.invalid).toBeUndefined();
    expect(Date.parse(valid.to!) > Date.parse(valid.from!)).toBe(true);
  });
});

describe("ExecutionHistoryRoute", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows ten runs, loads more results, and preserves prior runs on error with retry", async () => {
    const firstTen = Array.from({ length: 10 }, (_, i) => summary(20 - i));
    getExecutionHistory
      .mockResolvedValueOnce({
        content: firstTen,
        page: { size: 10, number: 0, totalElements: 12, totalPages: 2 },
      })
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({
        content: [summary(10), summary(9)],
        page: { size: 10, number: 1, totalElements: 12, totalPages: 2 },
      });

    renderHistory();

    expect(await screen.findByText("Scenario 20")).toBeInTheDocument();
    expect(screen.getByText("Showing 10 of 12")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More results" }));
    expect(
      await screen.findByText("Could not load more executions"),
    ).toBeInTheDocument();
    expect(screen.getByText("Scenario 20")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Scenario 9")).toBeInTheDocument();
    expect(screen.getByText("Showing 12 of 12")).toBeInTheDocument();
  });

  it("shows invalid date range without calling the API and renders empty and error states", async () => {
    getExecutionHistory.mockClear();
    renderHistory(["/history?fromDate=2026-11-25&toDate=2026-11-20"]);
    expect(await screen.findByText("Invalid date range")).toBeInTheDocument();
    expect(getExecutionHistory).not.toHaveBeenCalled();
    cleanup();

    getExecutionHistory.mockResolvedValueOnce({
      content: [],
      page: { size: 10, number: 0, totalElements: 0, totalPages: 0 },
    });
    renderHistory(["/history?result=FAILED"]);
    expect(await screen.findByText("No matching executions")).toBeInTheDocument();
    cleanup();

    getExecutionHistory.mockRejectedValueOnce(new Error("boom"));
    renderHistory(["/history"]);
    expect(
      await screen.findByText("Your history could not be loaded"),
    ).toBeInTheDocument();
  });

  it("resets filter controls when navigating back to unfiltered history", async () => {
    getExecutionHistory
      .mockResolvedValueOnce({
        content: [summary(1, { outcome: "FAILED", stopCause: "FAILURE" })],
        page: { size: 10, number: 0, totalElements: 1, totalPages: 1 },
      })
      .mockResolvedValueOnce({
        content: [summary(1), summary(2)],
        page: { size: 10, number: 0, totalElements: 2, totalPages: 1 },
      });

    renderHistory(["/history?result=FAILED"]);
    const resultTrigger = await screen.findByRole("combobox", {
      name: "Result",
    });
    expect(resultTrigger).toHaveTextContent("Failed");

    fireEvent.click(screen.getByRole("link", { name: "Reset" }));
    expect(await screen.findByText("Scenario 2")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Result" }),
    ).toHaveTextContent("All results");
  });

  it("applies result, date, order, and scenario filters and retries error boundary", async () => {
    expect(meta()).toEqual([{ title: "Execution history | Infracture" }]);

    getExecutionHistory.mockImplementation(async (filters = {}) => {
      if (filters.scenarioId === undefined && filters.result === "FAILED") {
        return {
          content: [],
          page: { size: 10, number: 0, totalElements: 0, totalPages: 0 },
        };
      }
      return {
        content: [summary(5, { scenarioId: 77, scenarioName: "Orders API" })],
        page: { size: 10, number: 0, totalElements: 1, totalPages: 1 },
      };
    });

    renderHistory();
    expect(await screen.findByText("1 execution")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Filter by scenario Orders API" }),
    );
    expect(await screen.findByText("Scenario #77")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-11-20" },
    });
    expect(await screen.findByDisplayValue("2026-11-20")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-11-21" },
    });
    expect(await screen.findByDisplayValue("2026-11-21")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox", { name: "Result" }));
    const failedOption = await screen.findByRole("option", { name: "Failed" });
    fireEvent.pointerDown(failedOption);
    fireEvent.mouseDown(failedOption);
    fireEvent.pointerUp(failedOption);
    fireEvent.mouseUp(failedOption);
    fireEvent.click(failedOption);
    await waitFor(() => {
      expect(
        screen.getByRole("combobox", { name: "Result" }),
      ).toHaveTextContent("Failed");
    });

    fireEvent.click(screen.getByRole("combobox", { name: "Order" }));
    const longestOption = await screen.findByRole("option", {
      name: "Longest duration",
    });
    fireEvent.pointerDown(longestOption);
    fireEvent.mouseDown(longestOption);
    fireEvent.pointerUp(longestOption);
    fireEvent.mouseUp(longestOption);
    fireEvent.click(longestOption);
    await waitFor(() => {
      expect(
        screen.getByRole("combobox", { name: "Order" }),
      ).toHaveTextContent("Longest duration");
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Clear scenario filter" }),
    );
    expect(
      await screen.findByText("No matching executions"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Clear filters" }),
    ).toBeInTheDocument();
    expect(getExecutionHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scenarioId: undefined,
        result: "FAILED",
        sort: "longest",
      }),
      0,
      10,
    );
    cleanup();

    getExecutionHistory.mockReset();
    getExecutionHistory
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({
        content: [],
        page: { size: 10, number: 0, totalElements: 0, totalPages: 0 },
      });
    renderHistory(["/history"]);
    expect(
      await screen.findByText("Your history could not be loaded"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No executions yet")).toBeInTheDocument();
  });
});
