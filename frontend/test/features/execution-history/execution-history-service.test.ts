import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getExecutionDetail,
  getExecutionEventPage,
  getExecutionHistory,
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
