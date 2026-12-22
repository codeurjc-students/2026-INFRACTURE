import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getExecutionDetail,
  getExecutionEventPage,
  getExecutionHistory,
  getFinishedRuns,
  getNeighbourRuns,
} from "~/features/execution-history/api/execution-history-service";

const { apiFetch } = vi.hoisted(() => ({
  apiFetch: vi.fn(),
}));

vi.mock("~/shared/api/api-fetch", () => ({
  apiFetch,
}));

describe("execution-history-service", () => {
  beforeEach(() => {
    apiFetch.mockReset();
    apiFetch.mockResolvedValue({});
  });

  it("requests paginated history with defaults and optional filters", async () => {
    await getExecutionHistory();
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/executions?page=0&size=10");

    await getExecutionHistory(
      {
        scenarioId: 42,
        result: "FAILED",
        from: "2026-11-01T00:00:00.000Z",
        to: "2026-11-02T00:00:00.000Z",
        sort: "longest",
      },
      2,
      25,
    );
    expect(apiFetch).toHaveBeenLastCalledWith(
      "/api/v1/executions?page=2&size=25&scenarioId=42&result=FAILED&from=2026-11-01T00%3A00%3A00.000Z&to=2026-11-02T00%3A00%3A00.000Z&sort=longest",
    );
  });

  it("asks for the run right before and the one right after, without the run itself", async () => {
    const createdAt = "2026-11-01T10:00:00.123456Z";
    apiFetch
      .mockResolvedValueOnce({ content: [{ id: 6 }] })
      .mockResolvedValueOnce({
        content: [{ id: 7 }, { id: 9, phase: "RELEASED" }],
      });
    expect(await getNeighbourRuns(42, { id: 7, createdAt })).toEqual({
      older: { id: 6 },
      newer: { id: 9, phase: "RELEASED" },
    });
    const at = encodeURIComponent(createdAt);
    expect(apiFetch.mock.calls).toEqual([
      [`/api/v1/executions?page=0&size=1&scenarioId=42&to=${at}`],
      [`/api/v1/executions?page=0&size=2&scenarioId=42&from=${at}&sort=oldest`],
    ]);

    apiFetch.mockResolvedValueOnce({ content: [] }).mockResolvedValueOnce({
      content: [{ id: 7 }, { id: 10, phase: "RUNNING" }],
    });
    expect(await getNeighbourRuns(42, { id: 7, createdAt })).toEqual({
      older: undefined,
      newer: undefined,
    });
  });

  it("leaves the run that is going on out of the finished ones", async () => {
    const live = { id: 9, phase: "RUNNING", createdAt: "2026-11-01T10:00:00Z" };
    const ended = { content: [{ id: 8, phase: "RELEASED" }] };
    apiFetch.mockResolvedValueOnce(ended);
    expect(await getFinishedRuns({ scenarioId: 42 })).toEqual({
      page: ended,
      live: null,
    });
    expect(apiFetch).toHaveBeenCalledOnce();

    apiFetch
      .mockResolvedValueOnce({ content: [live, ...ended.content] })
      .mockResolvedValueOnce(ended);
    expect(await getFinishedRuns({ scenarioId: 42 }, 1)).toEqual({
      page: ended,
      live,
    });
    expect(apiFetch).toHaveBeenLastCalledWith(
      `/api/v1/executions?page=0&size=1&scenarioId=42&to=${encodeURIComponent(live.createdAt)}`,
    );
  });

  it("requests execution detail and bounded event pages with encoded path segments", async () => {
    await getExecutionDetail(1, 2, 3);
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/projects/1/scenarios/2/executions/3",
    );

    await getExecutionEventPage(1, 2, 3, "EVENTS");
    expect(apiFetch).toHaveBeenLastCalledWith(
      "/api/v1/projects/1/scenarios/2/executions/3/event-page?category=EVENTS&after=0&limit=100",
    );

    await getExecutionEventPage("p/1", "s 2", 9, "LOGS", 50, 200);
    expect(apiFetch).toHaveBeenLastCalledWith(
      "/api/v1/projects/p%2F1/scenarios/s%202/executions/9/event-page?category=LOGS&after=50&limit=200",
    );
  });
});
