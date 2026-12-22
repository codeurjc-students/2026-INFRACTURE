import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import ExecutionDetailRoute, {
  ErrorBoundary,
  clientLoader,
} from "~/routes/execution-detail";
import { HttpError } from "~/shared/api/api-fetch";

const { getExecutionDetail, getExecutionEventPage, getExecutionMetrics } =
  vi.hoisted(() => ({
    getExecutionDetail: vi.fn(),
    getExecutionEventPage: vi.fn(),
    getExecutionMetrics: vi.fn(),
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
      getExecutionDetail,
      getExecutionEventPage,
    };
  },
);

vi.mock(
  "~/features/scenario-canvas/api/execution-service",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("~/features/scenario-canvas/api/execution-service")
      >();
    return {
      ...actual,
      getExecutionMetrics,
    };
  },
);

const ORDERS_KEY = "3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10";
const DB_KEY = "7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a";

function detail(overrides: Partial<ExecutionDTO> = {}): ExecutionDTO {
  return {
    id: 42,
    projectId: 1,
    scenarioId: 2,
    scenarioName: "Frozen orders scenario",
    scenarioRevision: 3,
    phase: "RELEASED",
    stopCause: "INTERRUPTION",
    outcome: "INTERRUPTED",
    failureReason: null,
    interruptedAt: "2026-11-21T10:02:00Z",
    interruptedPhase: "RUNNING",
    cleanupFailures: 0,
    cleanupError: null,
    cleanupRetryNeeded: false,
    createdAt: "2026-11-21T10:00:00Z",
    deadlineAt: "2026-11-21T10:30:00Z",
    secondsLeft: null,
    releasedAt: "2026-11-21T10:02:10Z",
    durationSeconds: 130,
    components: [
      {
        key: ORDERS_KEY,
        name: "orders-api",
        type: "HTTP_SERVICE",
        contractVersion: 1,
        profile: "DATABASE_CRUD",
        parameters: { responseDelayMs: 25 },
        status: null,
        response: null,
      },
      {
        key: DB_KEY,
        name: "orders-db",
        type: "POSTGRESQL",
        contractVersion: 1,
        profile: "DEFAULT",
        parameters: {},
        status: null,
        response: null,
      },
    ],
    connections: [{ sourceKey: ORDERS_KEY, port: "database", targetKey: DB_KEY }],
    workload: {
      targetKey: ORDERS_KEY,
      profile: "CONSTANT_HTTP",
      contractVersion: 1,
      parameters: { requestsPerSecond: 10, virtualUsers: 2, durationSeconds: 60 },
      seed: 7,
      summaryCollectedAt: "2026-11-21T10:02:05Z",
      completed: false,
      summary: {
        requests: 120,
        failedRequests: 0,
        droppedIterations: 0,
        averageLatencyMs: 12.5,
        p95LatencyMs: 28.4,
        operations: null,
      },
    },
    plan: {
      project: "infracture-local-exec-42",
      nodes: [
        {
          key: ORDERS_KEY,
          host: "orders-api",
          container: { image: "infracture/demo-app:0.1.0" },
          limits: { cpus: 0.5, memoryBytes: 384 * 1024 * 1024, pids: 200 },
        },
      ],
    },
    evidence: {
      logs: { retentionDays: 7, expiredAt: "2026-11-28T10:02:10Z" },
      events: { retentionDays: 30, expiredAt: null },
      metrics: { retentionDays: 30, expiredAt: null },
    },
    ...overrides,
  };
}

function renderDetail() {
  const Stub = createRoutesStub([
    {
      path: "/projects/:projectId/scenarios/:scenarioId/executions/:executionId",
      Component: ExecutionDetailRoute,
      ErrorBoundary,
      loader: clientLoader as never,
    },
  ]);
  return render(<Stub initialEntries={["/projects/1/scenarios/2/executions/42"]} />);
}

describe("ExecutionDetailRoute", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders immutable snapshot, incomplete workload, expired logs vs available events, and retries errors", async () => {
    getExecutionDetail.mockResolvedValueOnce(detail());
    getExecutionEventPage.mockImplementation(
      (_p: string, _s: string, _e: number, category: string, after: number) => {
        if (category === "LOGS") {
          return Promise.resolve({
            items: [],
            hasMore: false,
            nextAfter: 0,
            expiredAt: "2026-11-28T10:02:10Z",
            retentionDays: 7,
          });
        }
        if (after === 0) {
          return Promise.resolve({
            items: [
              {
                id: 1,
                executionId: 42,
                componentKey: null,
                kind: "EVENT",
                at: "2026-11-21T10:00:00Z",
                type: "PHASE",
                phase: "RESERVED",
              },
            ],
            hasMore: true,
            nextAfter: 1,
            expiredAt: null,
            retentionDays: 30,
          });
        }
        return Promise.reject(new Error("temporary failure"));
      },
    );
    getExecutionMetrics.mockResolvedValueOnce({
      source: "DOCKER_STATS",
      cpuUnit: "PERCENT_OF_ONE_CORE",
      memoryUnit: "BYTES",
      intervalSeconds: 5,
      capturing: false,
      hasMore: false,
      nextAfter: 10,
      components: [
        {
          key: ORDERS_KEY,
          name: "orders-api",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: [{ name: "errors", kind: "COUNTER", unit: null }],
        },
      ],
      samples: [
        {
          id: 10,
          componentKey: ORDERS_KEY,
          at: "2026-11-21T10:01:00Z",
          cpuPercent: 0,
          memoryBytes: 64 * 1024 * 1024,
          counters: { errors: 0 },
        },
      ],
    });

    renderDetail();

    expect(
      await screen.findByRole("heading", { name: "Frozen orders scenario" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Interrupted by restart")).toBeInTheDocument();
    expect(
      screen.getByText(/Incomplete load: stopped before its full configured duration/i),
    ).toBeInTheDocument();
    expect(screen.getByText("infracture/demo-app:0.1.0")).toBeInTheDocument();
    expect(screen.getByText("database")).toBeInTheDocument();

    // Logs expired banner is shown while events remain available.
    expect(await screen.findByText(/^Logs expired on/)).toBeInTheDocument();
    expect(
      await screen.findByText("Run reserved the scenario"),
    ).toBeInTheDocument();

    // Loading next events page fails and offers retry while preserving prior event.
    fireEvent.click(screen.getByRole("button", { name: "Load more events" }));
    expect(await screen.findByText("Could not load events")).toBeInTheDocument();
    expect(screen.getByText("Run reserved the scenario")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("distinguishes expired events and metrics from never-collected evidence", async () => {
    getExecutionDetail.mockResolvedValueOnce(
      detail({
        workload: null,
        evidence: {
          logs: { retentionDays: 7, expiredAt: null },
          events: { retentionDays: 30, expiredAt: "2026-12-21T10:02:10Z" },
          metrics: { retentionDays: 30, expiredAt: "2026-12-21T10:02:10Z" },
        },
      }),
    );
    getExecutionEventPage.mockImplementation(
      (_p: string, _s: string, _e: number, category: string) =>
        Promise.resolve({
          items: [],
          hasMore: false,
          nextAfter: 0,
          expiredAt: category === "EVENTS" ? "2026-12-21T10:02:10Z" : null,
          retentionDays: category === "LOGS" ? 7 : 30,
        }),
    );
    getExecutionMetrics.mockResolvedValueOnce({
      source: "DOCKER_STATS",
      cpuUnit: "PERCENT_OF_ONE_CORE",
      memoryUnit: "BYTES",
      intervalSeconds: 5,
      capturing: false,
      hasMore: false,
      nextAfter: 0,
      components: [],
      samples: [],
    });

    renderDetail();

    expect(await screen.findByText(/^Events expired on/)).toBeInTheDocument();
    expect(screen.getByText(/^Metrics expired on/)).toBeInTheDocument();
    expect(
      await screen.findByText("No logs were collected for this execution."),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Status expired")).toHaveLength(2);
    // Snapshot remains completely intact after expiration.
    expect(screen.getByText("Frozen orders scenario")).toBeInTheDocument();
  });

  it("labels a run stopped by account deactivation without a restart notice", async () => {
    getExecutionDetail.mockResolvedValueOnce(
      detail({
        stopCause: "ACCOUNT_DEACTIVATED",
        interruptedAt: null,
        interruptedPhase: null,
        workload: null,
      }),
    );
    getExecutionEventPage.mockResolvedValue({
      items: [],
      hasMore: false,
      nextAfter: 0,
      expiredAt: null,
      retentionDays: 30,
    });
    getExecutionMetrics.mockResolvedValueOnce({
      source: "DOCKER_STATS",
      cpuUnit: "PERCENT_OF_ONE_CORE",
      memoryUnit: "BYTES",
      intervalSeconds: 5,
      capturing: false,
      hasMore: false,
      nextAfter: 0,
      components: [],
      samples: [],
    });

    renderDetail();

    expect(
      await screen.findByText("Interrupted by account deactivation"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Interrupted by a backend restart/),
    ).not.toBeInTheDocument();
  });

  it("offers a Try again button when metrics fail to load and recovers on retry", async () => {
    getExecutionDetail.mockResolvedValueOnce(
      detail({
        evidence: {
          logs: { retentionDays: 7, expiredAt: null },
          events: { retentionDays: 30, expiredAt: null },
          metrics: { retentionDays: 30, expiredAt: null },
        },
      }),
    );
    getExecutionEventPage.mockResolvedValue({
      items: [],
      hasMore: false,
      nextAfter: 0,
      expiredAt: null,
      retentionDays: 30,
    });
    getExecutionMetrics
      .mockRejectedValueOnce(new Error("metrics unavailable"))
      .mockResolvedValueOnce({
        source: "DOCKER_STATS",
        cpuUnit: "PERCENT_OF_ONE_CORE",
        memoryUnit: "BYTES",
        intervalSeconds: 5,
        capturing: false,
        hasMore: false,
        nextAfter: 10,
        components: [
          {
            key: ORDERS_KEY,
            name: "orders-api",
            cpuLimitPercent: 50,
            memoryLimitBytes: 384 * 1024 * 1024,
            counters: [],
          },
        ],
        samples: [
          {
            id: 10,
            componentKey: ORDERS_KEY,
            at: "2026-11-21T10:01:00Z",
            cpuPercent: 4.5,
            memoryBytes: 64 * 1024 * 1024,
            counters: {},
          },
        ],
      });

    renderDetail();

    expect(await screen.findByText("Could not load metrics")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Latest 4\.5%/)).toBeInTheDocument();
  });

  it("links execution 404 errors back to history", async () => {
    getExecutionDetail.mockRejectedValueOnce(new HttpError(404, "Not found"));

    renderDetail();

    expect(
      await screen.findByRole("heading", { name: "Execution not found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to history" }),
    ).toHaveAttribute("href", "/history");
  });
});
