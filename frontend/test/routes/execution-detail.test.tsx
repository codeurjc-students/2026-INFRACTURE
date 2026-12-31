import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../react-flow-mocks";
import type { ExecutionSummaryDTO } from "~/features/execution-history/model/ExecutionSummaryDTO";
import { getProject } from "~/features/projects/api/project-service";
import { getScenario } from "~/features/projects/api/scenario-service";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import type { ExecutionEventDTO } from "~/features/scenario-canvas/model/ExecutionEventDTO";
import ExecutionDetailRoute, {
  ErrorBoundary,
  clientLoader,
} from "~/routes/execution-detail";
import LiveRunRoute, { clientLoader as liveLoader } from "~/routes/live-run";
import ScenarioRunsRoute, {
  clientLoader as runsLoader,
} from "~/routes/scenario-runs";
import { FakeEventSource } from "../event-source-mock";
import { HttpError } from "~/shared/api/api-fetch";

const {
  getExecutionDetail,
  getExecutionHistory,
  getFinishedRuns,
  getNeighbourRuns,
  getExecutionEventPage,
  getExecutionMetrics,
  getCurrentExecution,
  stopExecution,
} = vi.hoisted(() => ({
  getExecutionDetail: vi.fn(),
  getExecutionHistory: vi.fn(),
  getFinishedRuns: vi.fn(),
  getCurrentExecution: vi.fn(),
  stopExecution: vi.fn(),
  getNeighbourRuns: vi.fn(),
  getExecutionEventPage: vi.fn(),
  getExecutionMetrics: vi.fn(),
}));

vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");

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
      getExecutionHistory,
      getFinishedRuns,
      getNeighbourRuns,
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
      getCurrentExecution,
      stopExecution,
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

const START = Date.parse("2026-11-21T10:00:00Z");
const at = (second: number) => new Date(START + second * 1000).toISOString();

// Requests come in from the start; from second 60 the database gets slower and the API fails.
function metricsPage(seconds: number[], hasMore = false) {
  const component = (key: string, name: string) => ({
    key,
    name,
    cpuLimitPercent: 50,
    memoryLimitBytes: 100 * 1024 * 1024,
    counters:
      key === ORDERS_KEY
        ? [
            { name: "requests", kind: "COUNTER", unit: null },
            { name: "database_queries", kind: "COUNTER", unit: null },
          ]
        : [],
  });
  return {
    source: "DOCKER_STATS",
    cpuUnit: "PERCENT_OF_ONE_CORE",
    memoryUnit: "BYTES",
    intervalSeconds: 5,
    capturing: false,
    hasMore,
    nextAfter: seconds.at(-1) ?? 0,
    components: [component(ORDERS_KEY, "orders-api"), component(DB_KEY, "orders-db")],
    samples: seconds.flatMap((second) => [
      {
        id: second,
        componentKey: ORDERS_KEY,
        at: at(second),
        cpuPercent: 10,
        memoryBytes: 40 * 1024 * 1024,
        counters: {
          requests: second * 10,
          errors: Math.max(0, second - 60),
          database_queries: second * 5,
        },
      },
      {
        id: second + 1,
        componentKey: DB_KEY,
        at: at(second),
        cpuPercent: 20,
        memoryBytes: (second > 60 ? 95 : 30) * 1024 * 1024,
        counters: {},
      },
    ]),
  };
}

const everyFive = (from: number, to: number) =>
  Array.from({ length: (to - from) / 5 + 1 }, (_, i) => from + i * 5);

const event = (
  id: number,
  second: number,
  rest: Partial<ExecutionEventDTO>,
): ExecutionEventDTO => ({
  id,
  executionId: 42,
  componentKey: null,
  kind: "EVENT",
  at: at(second),
  ...rest,
});

const FAILURE = [
  event(1, 0, { type: "PHASE", phase: "RESERVED" }),
  event(2, 8, { kind: "STATE", componentKey: DB_KEY, status: "HEALTHY" }),
  event(3, 9, { kind: "STATE", componentKey: ORDERS_KEY, status: "HEALTHY" }),
  event(4, 10, { type: "PHASE", phase: "RUNNING" }),
  event(5, 90, { kind: "STATE", componentKey: DB_KEY, status: "EXITED" }),
  event(6, 91, { type: "STOP", cause: "FAILURE", reason: "orders-db exited" }),
];

const LOGS = [
  event(7, 20, { kind: "LOG", componentKey: DB_KEY, line: "ready to accept connections" }),
  event(8, 21, { kind: "LOG", componentKey: ORDERS_KEY, line: "Started DemoApplication" }),
];

const failed: Partial<ExecutionDTO> = {
  stopCause: "FAILURE",
  outcome: "FAILED",
  failureReason: "orders-db exited",
  interruptedAt: null,
  interruptedPhase: null,
  durationSeconds: 100,
  components: detail().components.map((component) => ({
    ...component,
    status: component.key === DB_KEY ? "EXITED" : "HEALTHY",
  })),
  evidence: {
    logs: { retentionDays: 7, expiredAt: null },
    events: { retentionDays: 30, expiredAt: null },
    metrics: { retentionDays: 30, expiredAt: null },
  },
};

function eventPage(items: ExecutionEventDTO[], hasMore = false) {
  return {
    items,
    hasMore,
    nextAfter: items.at(-1)?.id ?? 0,
    expiredAt: null,
    retentionDays: 30,
  };
}

function summary(id: number, overrides: Partial<ExecutionSummaryDTO> = {}) {
  return {
    ...detail(),
    id,
    projectName: "Shop",
    createdAt: at(-id * 60),
    outcome: "COMPLETED",
    stopCause: "STOP_REQUESTED",
    ...overrides,
  } as ExecutionSummaryDTO;
}

function runsPage(content: ExecutionSummaryDTO[], total = content.length, number = 0) {
  return {
    content,
    page: { size: 10, number, totalElements: total, totalPages: Math.ceil(total / 10) },
  };
}

const finished = (
  page: ReturnType<typeof runsPage>,
  live: ExecutionSummaryDTO | null = null,
) => ({ page, live });

const runList = () =>
  within(screen.getByRole("navigation", { name: "Runs of this scenario" }));

function renderDetail(path = "/projects/1/scenarios/2/executions/42") {
  const Stub = createRoutesStub([
    {
      path: "/projects/:projectId/scenarios/:scenarioId/executions/:executionId",
      Component: ExecutionDetailRoute as never,
      ErrorBoundary,
      loader: clientLoader as never,
    },
    {
      path: "/projects/:projectId/scenarios/:scenarioId/executions",
      Component: ScenarioRunsRoute as never,
      loader: runsLoader as never,
    },
    {
      path: "/projects/:projectId/scenarios/:scenarioId/live",
      Component: LiveRunRoute as never,
      loader: liveLoader as never,
    },
    {
      path: "/projects/:projectId/scenarios/:scenarioId",
      Component: () => <p>Design page</p>,
    },
  ]);
  return render(<Stub initialEntries={[path]} />);
}

const board = () => screen.getByRole("list", { name: "Connections" });
const deck = () => screen.getByRole("region", { name: "Along the run" });
const figure = (name: RegExp) => within(deck()).getByRole("button", { name });
const report = async () =>
  fireEvent.click(await screen.findByRole("button", { name: "Report" }));
const row = (name: string) =>
  within(screen.getByRole("table", { name: "Components" })).getByRole("row", {
    name: new RegExp(`^${name}`),
  });
const piece = (name: string) =>
  within(screen.getByRole("group", { name: "Components" })).getByRole("button", {
    name: new RegExp(`^${name}`),
  });
const openPiece = async (name: string) => {
  await screen.findByRole("list", { name: "Connections" });
  fireEvent.click(piece(name));
};
const timeline = () => screen.getByRole("slider", { name: "Moment of the run" });

describe("ExecutionDetailRoute", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getProject).mockResolvedValue({ id: 1, name: "Shop" } as never);
    vi.mocked(getScenario).mockResolvedValue({
      id: 2,
      name: "Frozen orders scenario",
    } as never);
    getFinishedRuns.mockResolvedValue(finished(runsPage([summary(42)])));
    getNeighbourRuns.mockResolvedValue({});
    getExecutionDetail.mockResolvedValue(detail(failed));
    getExecutionEventPage.mockImplementation(
      (_p: string, _s: string, _e: number, category: string) =>
        Promise.resolve(eventPage(category === "LOGS" ? LOGS : FAILURE)),
    );
    getExecutionMetrics.mockResolvedValue(metricsPage(everyFive(10, 90)));
  });

  it("shows the run inside its scenario, without a way to run it from there", async () => {
    renderDetail();

    expect(
      await screen.findByRole("heading", { name: "Frozen orders scenario" }),
    ).toBeInTheDocument();
    const views = within(
      screen.getByRole("navigation", { name: "Scenario views" }),
    );
    expect(views.getByRole("link", { name: "Runs" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(views.getByRole("link", { name: "Design" })).toHaveAttribute(
      "href",
      "/projects/1/scenarios/2",
    );
    expect(
      screen.queryByRole("button", { name: "Run" }),
    ).not.toBeInTheDocument();
    const bar = within(screen.getByRole("banner"));
    expect(bar.getByText("Failed")).toBeVisible();
    expect(bar.getByText(/after 1 m 40 s/)).toBeVisible();
    // The board and the chart already say why it failed, and nothing repeats it.
    expect(piece("orders-db")).toHaveTextContent("Stopped");
    expect(screen.queryByText("orders-db exited")).not.toBeInTheDocument();
  });

  it("says what went through every connection, in total and at one moment", async () => {
    renderDetail();

    await screen.findByRole("list", { name: "Connections" });
    // The load knows what it sent; the components, what they had counted at the last reading.
    expect(board()).toHaveTextContent("Load to orders-api: 120 requests");
    expect(board()).toHaveTextContent("orders-api to orders-db: 450 queries");

    fireEvent.change(timeline(), { target: { value: "50" } });

    expect(board()).toHaveTextContent("Load to orders-api: 10/s requests");
    expect(board()).toHaveTextContent("orders-api to orders-db: 5/s queries");
    expect(deck()).toHaveTextContent("0:50 / 1:40");

    fireEvent.click(screen.getByRole("button", { name: "Whole run" }));
    expect(board()).toHaveTextContent("Load to orders-api: 120 requests");
    expect(deck()).toHaveTextContent("1:40 in all");
  });

  it("keeps what is known when the backend could not read the counters", async () => {
    const page = metricsPage(everyFive(10, 90));
    getExecutionMetrics.mockResolvedValue({
      ...page,
      samples: page.samples.map((sample) => ({ ...sample, counters: {} })),
    });
    renderDetail();

    expect(
      await screen.findByText(/^No request counts were read in this run/),
    ).toBeVisible();
    expect(board()).toHaveTextContent(
      `Load to orders-api: ${detail().workload!.summary!.requests} requests`,
    );
    expect(piece("orders-api")).toHaveTextContent("CPU 20%");
    await openPiece("orders-api");
    expect(figure(/^CPU 20%/)).toHaveAttribute("aria-pressed", "true");
    expect(within(deck()).queryByRole("button", { name: /^Requests/ })).not.toBeInTheDocument();
    await report();
    expect(row("orders-api")).toHaveTextContent("20%");
    expect(row("orders-api")).not.toHaveTextContent("requests");
  });

  it("marks a component that stopped although the run went on without it", async () => {
    getExecutionDetail.mockResolvedValue(
      detail({ ...failed, outcome: "COMPLETED", stopCause: "STOP_REQUESTED" }),
    );
    getExecutionEventPage.mockResolvedValue(
      eventPage([
        event(1, 40, { kind: "STATE", componentKey: DB_KEY, status: "EXITED" }),
        event(2, 91, { type: "STOP", cause: "STOP_REQUESTED" }),
      ]),
    );
    renderDetail();

    await screen.findByRole("list", { name: "Connections" });
    expect(piece("orders-db")).toHaveTextContent("Stopped");
    // Its name on the chart leads to that moment.
    fireEvent.click(within(deck()).getByRole("button", { name: "orders-db stopped" }));
    expect(timeline()).toHaveValue("40");

    fireEvent.click(screen.getByRole("button", { name: "Whole run" }));
    fireEvent.click(screen.getByRole("button", { name: "Watch the failure" }));
    expect(timeline()).toHaveValue("30");
  });

  it("shows the figures of the component that is pressed and its own logs, and goes back", async () => {
    renderDetail();
    await openPiece("orders-db");

    expect(within(deck()).getByRole("heading", { name: "orders-db" })).toBeVisible();
    fireEvent.click(figure(/^Memory 95%/));
    expect(figure(/^Memory 95%/)).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "What happened" }));
    expect(await screen.findByText("ready to accept connections")).toBeVisible();
    expect(screen.queryByText("Started DemoApplication")).not.toBeInTheDocument();

    // Escape closes one thing at a time.
    fireEvent.keyDown(deck(), { key: "Escape" });
    expect(screen.queryByText("ready to accept connections")).not.toBeInTheDocument();
    fireEvent.keyDown(deck(), { key: "Escape" });
    expect(within(deck()).getByRole("heading", { name: "Whole system" })).toBeVisible();

    await openPiece("orders-api");
    expect(figure(/^Database queries 450/)).toBeVisible();

    // How it was set takes the place of what it did, and the whole system has none.
    fireEvent.click(screen.getByRole("button", { name: "What happened" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.queryByRole("region", { name: "What happened" })).toBeNull();
    const settings = screen.getByRole("region", { name: "Settings" });
    expect(within(settings).getByText("Memory limit")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back to the whole system" }));
    expect(within(deck()).getByRole("heading", { name: "Whole system" })).toBeVisible();
    expect(settings).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
  });

  it("shows the figures of the whole system at any moment, and draws the one pressed", async () => {
    renderDetail();
    await screen.findByRole("list", { name: "Connections" });
    expect(figure(/^Requests 120/)).toHaveAttribute("aria-pressed", "true");
    expect(deck()).toHaveTextContent("Average answer 13 ms");
    expect(deck()).toHaveTextContent("Highest memory 95% orders-db");

    fireEvent.change(timeline(), { target: { value: "50" } });
    expect(figure(/^Requests 500 10\/s now/)).toBeVisible();
    expect(figure(/^Failed 0/)).toBeVisible();

    fireEvent.change(timeline(), { target: { value: "80" } });
    fireEvent.click(figure(/^Failed 20 1\/s now/));
    expect(figure(/^Failed/)).toHaveAttribute("aria-pressed", "true");
    expect(piece("orders-api")).toHaveTextContent("1/s failed");
  });

  it("compares every component and says how each one was set in the report", async () => {
    renderDetail();
    await report();

    expect(row("orders-api")).toHaveTextContent("30 failed");
    expect(row("orders-api")).toHaveTextContent("450 queries");
    expect(row("orders-db")).toHaveTextContent("Stopped");
    const api = within(screen.getByRole("article", { name: "orders-api" }));
    expect(api.getByText("infracture/demo-app:0.1.0")).toBeVisible();
    expect(api.getByText("Response delay ms")).toBeVisible();
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  });

  it("starts with the processor when there was no load", async () => {
    getExecutionDetail.mockResolvedValue(detail({ ...failed, workload: null }));
    renderDetail();

    await screen.findByRole("list", { name: "Connections" });
    expect(figure(/^Highest CPU 40% orders-db/)).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: /^Load/ })).not.toBeInTheDocument();
  });

  it("keeps the conclusions for the report, with the reason first", async () => {
    renderDetail();
    await screen.findByRole("list", { name: "Connections" });
    expect(screen.queryByRole("list", { name: "What stands out" })).not.toBeInTheDocument();

    await report();
    const found = within(screen.getByRole("list", { name: "What stands out" }));
    expect(found.getAllByRole("listitem")[0]).toHaveTextContent("orders-db exited");
    expect(found.getByText("orders-db reached 95% of its memory")).toBeVisible();
  });

  it("gives the reason of a failure that the board cannot show", async () => {
    getExecutionDetail.mockResolvedValue(
      detail({ ...failed, failureReason: "The image could not be downloaded" }),
    );
    getExecutionEventPage.mockResolvedValue(
      eventPage([event(1, 5, { type: "STOP", cause: "FAILURE" })]),
    );
    renderDetail();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The image could not be downloaded",
    );
  });

  it("reports what the load measured and how it was set", async () => {
    const { workload } = detail();
    const read = { requests: 90, failedRequests: 4, averageLatencyMs: 11, p95LatencyMs: 20 };
    getExecutionDetail.mockResolvedValue(
      detail({
        ...failed,
        workload: { ...workload!, summary: { ...workload!.summary!, operations: { READ: read } } },
      }),
    );
    renderDetail();

    await report();

    expect(
      screen.getByText("It stopped before its full duration."),
    ).toBeVisible();
    expect(screen.getByText("Not sent in time")).toBeVisible();
    expect(screen.getByRole("row", { name: "Read 90 4 11 ms 20 ms" })).toBeVisible();
    expect(screen.getByText("Constant HTTP")).toBeVisible();
    expect(screen.getByText("Seed")).toBeVisible();
  });

  it("goes to the moment of an event, also from the report, and plays the failure", async () => {
    renderDetail();

    fireEvent.click(await screen.findByRole("button", { name: "What happened" }));
    fireEvent.click(screen.getByRole("button", { name: /Every component is healthy/ }));
    expect(timeline()).toHaveValue("10");

    fireEvent.click(screen.getByRole("button", { name: "Whole run" }));
    fireEvent.click(screen.getByRole("button", { name: "Watch the failure" }));
    expect(timeline()).toHaveValue("80");
    expect(screen.getByRole("button", { name: "Pause" })).toBeVisible();
    expect(screen.getByRole("button", { name: "1×" })).toHaveAttribute("aria-pressed", "true");

    await report();
    fireEvent.click(screen.getByRole("button", { name: /orders-api: healthy/ }));
    expect(timeline()).toHaveValue("9");
  });

  it("plays the run at the chosen speed up to the end", async () => {
    renderDetail();
    const play = await screen.findByRole("button", { name: "Play" });
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "10×" }));
      fireEvent.click(play);
      expect(screen.getByRole("button", { name: "Pause" })).toBeVisible();
      act(() => vi.advanceTimersByTime(3_000));
      expect(Number((timeline() as HTMLInputElement).value)).toBeCloseTo(30, 0);
      act(() => vi.advanceTimersByTime(30_000));
      expect(deck()).toHaveTextContent("1:40 / 1:40");
      expect(screen.getByRole("button", { name: "Play" })).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the list of runs on request and goes from one to another keeping the component", async () => {
    getFinishedRuns.mockResolvedValue(
      finished(
        runsPage([summary(41), summary(42), summary(43, { failureReason: "It broke" })]),
      ),
    );
    getNeighbourRuns.mockResolvedValue({ older: summary(43) });
    renderDetail();

    await openPiece("orders-db");
    expect(
      screen.queryByRole("navigation", { name: "Runs of this scenario" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show the runs" }));
    const list = runList();
    expect(screen.getByRole("button", { name: "Newer run" })).toBeDisabled();
    expect(list.getAllByRole("link")).toHaveLength(3);
    expect(list.getByRole("link", { name: /It broke/ })).toHaveAttribute(
      "href",
      "/projects/1/scenarios/2/executions/43",
    );

    fireEvent.click(screen.getByRole("button", { name: "Older run" }));
    await waitFor(() =>
      expect(getExecutionDetail).toHaveBeenLastCalledWith("1", "2", "43"),
    );
    expect(within(deck()).getByRole("heading", { name: "orders-db" })).toBeVisible();
  });

  it("loads ten runs at a time and keeps them when the next ones fail", async () => {
    const run = (i: number) => summary(41 + i);
    const live = summary(50, { phase: "RUNNING", outcome: null, stopCause: null });
    getFinishedRuns.mockResolvedValue(
      finished(runsPage(Array.from({ length: 10 }, (_, i) => run(i)), 12), live),
    );
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Show the runs" }));
    const list = runList();
    expect(list.getAllByRole("link")).toHaveLength(10);

    getExecutionHistory.mockRejectedValueOnce(new Error("network down"));
    fireEvent.click(list.getByRole("button", { name: "More results" }));
    expect(await list.findByText("Could not load more runs")).toBeVisible();
    expect(list.getAllByRole("link")).toHaveLength(10);

    getExecutionHistory.mockResolvedValueOnce(runsPage([run(10), run(11)], 12, 1));
    fireEvent.click(list.getByRole("button", { name: "Try again" }));
    expect(await list.findByText("Showing 12 of 12")).toBeVisible();
    // The one going on is not in the list, but it has its own view.
    expect(getExecutionHistory).toHaveBeenLastCalledWith(
      { scenarioId: 2, to: live.createdAt },
      1,
    );
    expect(screen.getByRole("link", { name: "Live" })).toHaveAttribute(
      "href",
      "/projects/1/scenarios/2/live",
    );
  });

  it("lists only the failed runs on request, and says when there are none", async () => {
    getFinishedRuns.mockResolvedValue(finished(runsPage([summary(41), summary(42)])));
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Show the runs" }));
    const list = runList();

    getExecutionHistory.mockRejectedValueOnce(new Error("network down"));
    fireEvent.click(list.getByRole("button", { name: "Failed" }));
    expect(await list.findByText("The runs could not be loaded")).toBeVisible();

    getExecutionHistory.mockResolvedValueOnce(runsPage([]));
    fireEvent.click(list.getByRole("button", { name: "Try again" }));
    expect(
      await list.findByText("No run of this scenario has failed."),
    ).toBeVisible();
    expect(getExecutionHistory).toHaveBeenLastCalledWith(
      { scenarioId: 2, result: "FAILED" },
      0,
    );

    fireEvent.click(list.getByRole("button", { name: "All" }));
    expect(list.getAllByRole("link")).toHaveLength(2);
  });

  it("shows the run even when the other runs cannot be loaded", async () => {
    getFinishedRuns.mockRejectedValue(new Error("network down"));
    getNeighbourRuns.mockRejectedValue(new Error("network down"));
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Show the runs" }));

    expect(runList().getByText("The runs could not be loaded")).toBeVisible();
    expect(board()).toBeVisible();
    expect(screen.getByRole("button", { name: "Older run" })).toBeDisabled();
  });

  it("fills the window and leaves with Escape", async () => {
    renderDetail();

    fireEvent.click(await screen.findByRole("button", { name: "Full screen" }));
    expect(
      screen.getByRole("button", { name: "Leave full screen" }),
    ).toBeVisible();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Full screen" })).toBeVisible();
  });

  it("keeps the design when the evidence expired, and says so without an error", async () => {
    getExecutionDetail.mockResolvedValue(
      detail({
        workload: null,
        evidence: {
          logs: { retentionDays: 7, expiredAt: "2026-11-28T10:02:10Z" },
          events: { retentionDays: 30, expiredAt: "2026-12-21T10:02:10Z" },
          metrics: { retentionDays: 30, expiredAt: "2026-12-21T10:02:10Z" },
        },
      }),
    );
    getExecutionEventPage.mockResolvedValue(eventPage([]));
    getExecutionMetrics.mockResolvedValue({ ...metricsPage([]), components: [] });
    renderDetail();

    expect(
      await screen.findByText("Metrics are kept 30 days, and these are gone."),
    ).toBeVisible();
    expect(board()).toHaveTextContent("orders-api to orders-db: queries");
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
    await report();
    expect(screen.getAllByText("Status expired")).toHaveLength(2);
    expect(
      screen.getByText("Events are kept 30 days, and these are gone."),
    ).toBeVisible();
    expect(
      screen.getByText("Logs are kept 7 days, and these are gone."),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers to try again when the readings or the logs could not be loaded", async () => {
    getExecutionMetrics.mockRejectedValueOnce(new Error("offline"));
    let logs = 0;
    getExecutionEventPage.mockImplementation(
      (_p: string, _s: string, _e: number, category: string, after: number) => {
        if (category === "EVENTS") return Promise.resolve(eventPage(FAILURE));
        logs += 1;
        if (logs === 1) return Promise.resolve(eventPage([LOGS[0]], true));
        if (logs === 2) return Promise.reject(new Error("offline"));
        expect(after).toBe(LOGS[0].id);
        return Promise.resolve(eventPage([LOGS[1]]));
      },
    );
    renderDetail();

    expect(
      await screen.findByText("Some readings or events could not be loaded"),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(board()).toHaveTextContent("orders-api to orders-db: 450 queries"),
    );

    fireEvent.click(screen.getByRole("button", { name: "What happened" }));
    expect(getExecutionEventPage).not.toHaveBeenCalledWith(
      "1", "2", 42, "LOGS", 0, 200,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "With logs" }));
    expect(
      await screen.findByText("The logs could not be loaded"),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const log = await screen.findByText("Started DemoApplication");
    expect(
      log.compareDocumentPosition(screen.getByText("The run failed")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getAllByText("ready to accept connections")).toHaveLength(1);
  });

  it("explains a restart, a failed cleanup and an old name", async () => {
    vi.mocked(getScenario).mockResolvedValue({ id: 2, name: "Renamed" } as never);
    getExecutionDetail.mockResolvedValue(
      detail({ cleanupFailures: 2, cleanupError: "The volume is in use" }),
    );
    renderDetail();

    expect(
      await screen.findByText("The scenario was called Frozen orders scenario then."),
    ).toBeVisible();
    expect(screen.getByText(/^The backend restarted on .* while it was running\.$/)).toBeVisible();
    expect(screen.getByText("The cleanup failed 2 times")).toBeVisible();
  });

  it("labels a run stopped by account deactivation without a restart notice", async () => {
    getExecutionDetail.mockResolvedValue(
      detail({
        stopCause: "ACCOUNT_DEACTIVATED",
        interruptedAt: null,
        interruptedPhase: null,
      }),
    );
    renderDetail();

    expect(
      await screen.findByText("Interrupted by account deactivation"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/The backend restarted/)).not.toBeInTheDocument();
  });

  it("links execution 404 errors to the projects", async () => {
    getExecutionDetail.mockRejectedValue(new HttpError(404, "Not found"));

    renderDetail();

    expect(
      await screen.findByRole("heading", { name: "Execution not found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Go to your projects" }),
    ).toHaveAttribute("href", "/projects");
  });
});

describe("ScenarioRunsRoute", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getProject).mockResolvedValue({ id: 1, name: "Shop" } as never);
    vi.mocked(getScenario).mockResolvedValue({ id: 2, name: "Checkout" } as never);
  });

  it("opens the last run that ended, and not the one going on", async () => {
    getFinishedRuns.mockResolvedValue(
      finished(runsPage([summary(42)]), summary(43, { phase: "RUNNING" })),
    );
    getNeighbourRuns.mockResolvedValue({});
    getExecutionDetail.mockResolvedValue(detail(failed));
    getExecutionEventPage.mockResolvedValue(eventPage([]));
    getExecutionMetrics.mockResolvedValue(metricsPage([]));
    renderDetail("/projects/1/scenarios/2/executions");

    await screen.findByRole("list", { name: "Connections" });
    expect(getExecutionDetail).toHaveBeenCalledWith("1", "2", "42");
  });

  it("points to the design when the scenario has never run", async () => {
    getFinishedRuns.mockResolvedValue(finished(runsPage([])));
    renderDetail("/projects/1/scenarios/2/executions");

    expect(
      await screen.findByRole("heading", { name: "This scenario has not run yet" }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open the design" }),
    ).toHaveAttribute("href", "/projects/1/scenarios/2");
  });
});

describe("LiveRunRoute", () => {
  const LIVE = "/projects/1/scenarios/2/live";
  const running = detail({
    phase: "RUNNING",
    stopCause: null,
    outcome: null,
    interruptedAt: null,
    interruptedPhase: null,
    releasedAt: null,
    durationSeconds: 30,
    workload: {
      ...detail().workload!,
      summaryCollectedAt: null,
      completed: null,
      summary: null,
    },
  });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getProject).mockResolvedValue({ id: 1, name: "Shop" } as never);
    vi.mocked(getScenario).mockResolvedValue({ id: 2, name: "Checkout" } as never);
    getFinishedRuns.mockResolvedValue(finished(runsPage([summary(42)])));
    getNeighbourRuns.mockResolvedValue({});
    getCurrentExecution.mockResolvedValue(running);
    getExecutionDetail.mockResolvedValue(running);
    getExecutionEventPage.mockResolvedValue(eventPage(FAILURE.slice(0, 4)));
    getExecutionMetrics.mockResolvedValue(metricsPage(everyFive(10, 30)));
  });

  const stepMetrics = () => act(() => vi.advanceTimersByTimeAsync(5_000));

  it("follows the run via SSE and 5 s metrics, and leaves it in Runs once it is stopped", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderDetail(LIVE);
      await screen.findByRole("list", { name: "Connections" });
      expect(figure(/^Requests 300 10\/s now/)).toBeVisible();
      expect(screen.getByRole("link", { name: "Live" })).toHaveAttribute("aria-current", "page");
      expect(screen.queryByRole("button", { name: "Play" })).not.toBeInTheDocument();
      await waitFor(() =>
        expect(FakeEventSource.latest()?.url).toBe(
          "/api/v1/projects/1/scenarios/2/executions/42/events?after=4",
        ),
      );

      // A failed metrics read leaves what was there.
      getExecutionMetrics.mockRejectedValueOnce(new Error("offline"));
      await stepMetrics();
      expect(figure(/^Requests 300 10\/s now/)).toBeVisible();

      getExecutionMetrics.mockResolvedValue(metricsPage([35, 40]));
      await stepMetrics();
      expect(figure(/^Requests 400 10\/s now/)).toBeVisible();
      expect(getExecutionMetrics).toHaveBeenLastCalledWith("1", "2", 42, 31);
      expect(board()).toHaveTextContent("Load to orders-api: 10/s requests");

      // It is always the present: there is nothing to go back with, not even an event.
      expect(screen.queryByRole("slider")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Events" }));
      const events = within(screen.getByRole("region", { name: "Events" }));
      expect(events.getByText("Every component is healthy")).toBeVisible();
      expect(events.queryByRole("button", { name: /healthy/ })).not.toBeInTheDocument();
      fireEvent.click(events.getByRole("button", { name: "Close" }));

      stopExecution.mockRejectedValueOnce(new HttpError(503, "Docker does not answer"));
      fireEvent.click(screen.getByRole("button", { name: "Stop run" }));
      expect(await screen.findByText("Docker does not answer")).toBeVisible();

      stopExecution.mockResolvedValue({
        ...running,
        phase: "STOPPING",
        stopCause: "STOP_REQUESTED",
      });
      fireEvent.click(screen.getByRole("button", { name: "Stop run" }));
      expect(await screen.findByRole("button", { name: "Stopping…" })).toBeDisabled();
      expect(stopExecution).toHaveBeenLastCalledWith("1", "2", 42);

      const ended = detail(failed);
      getExecutionDetail.mockResolvedValue(ended);
      getCurrentExecution.mockResolvedValue(ended);
      getExecutionEventPage.mockResolvedValue(eventPage(FAILURE));
      getExecutionMetrics.mockResolvedValue(metricsPage(everyFive(10, 90)));
      act(() => {
        FakeEventSource.latest().emit(
          "event",
          event(99, 90, { type: "PHASE", phase: "RELEASED" }),
        );
      });
      expect(await screen.findByRole("button", { name: "Play" })).toBeVisible();
      expect(screen.queryByRole("link", { name: "Live" })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a component healthy as soon as it is known, without waiting for the next reading", async () => {
    getCurrentExecution.mockResolvedValue({ ...running, durationSeconds: null });
    getExecutionEventPage.mockResolvedValue(
      eventPage([
        event(1, 10, { type: "PHASE", phase: "RUNNING" }),
        event(2, 13, { kind: "STATE", componentKey: ORDERS_KEY, status: "HEALTHY" }),
      ]),
    );
    getExecutionMetrics.mockResolvedValue(metricsPage([12]));
    renderDetail(LIVE);

    await openPiece("orders-api");
    expect(within(deck()).getByText("Healthy")).toBeVisible();
    expect(figure(/^Requests 120/)).toBeVisible();
  });

  it("shows the design from the first second, before there is any reading", async () => {
    getExecutionEventPage.mockResolvedValue(eventPage([]));
    getExecutionMetrics.mockResolvedValue({ ...metricsPage([]), components: [] });
    renderDetail(LIVE);

    await screen.findByRole("list", { name: "Connections" });
    expect(board()).toBeInTheDocument();
    expect(piece("orders-api")).toHaveTextContent("Starting");
    expect(screen.getByRole("button", { name: "Stop run" })).toBeEnabled();
  });

  it("says on the load itself that it has ended", async () => {
    const ended = {
      ...running,
      workload: { ...running.workload!, summaryCollectedAt: at(25), completed: true },
    };
    getCurrentExecution.mockResolvedValue(ended);
    getExecutionDetail.mockResolvedValue(ended);
    renderDetail(LIVE);
    await screen.findByRole("list", { name: "Connections" });
    expect(piece("Load")).toHaveTextContent("Load ended");
  });

  it("takes the address of a run that has not ended to the live view", async () => {
    renderDetail();
    expect(await screen.findByRole("button", { name: "Stop run" })).toBeVisible();
  });

  it("opens the live view from Runs when nothing has ended yet", async () => {
    getFinishedRuns.mockResolvedValue(
      finished(runsPage([]), summary(42, { phase: "RUNNING" })),
    );
    renderDetail("/projects/1/scenarios/2/executions");
    expect(await screen.findByRole("button", { name: "Stop run" })).toBeVisible();
  });

  it("goes back to the design when nothing is running", async () => {
    getCurrentExecution.mockResolvedValue(null);
    renderDetail(LIVE);
    expect(await screen.findByText("Design page")).toBeVisible();
  });

  it("ignores typed storage in the plan so volumes never appear as components", async () => {
    const planWithStorage = {
      project: "infracture-local-exec-42",
      nodes: [
        {
          key: ORDERS_KEY,
          host: `c-${ORDERS_KEY}`,
          container: { image: "infracture/demo-app:0.1.0", storage: [] },
          limits: { cpus: 0.5, memoryBytes: 384 * 1024 * 1024, pids: 200 },
        },
        {
          key: DB_KEY,
          host: `c-${DB_KEY}`,
          container: {
            image: "postgres:18.7-alpine",
            storage: [
              { path: "/var/lib/postgresql", kind: "PERSISTENT" },
              { path: "/var/run/postgresql", kind: "EPHEMERAL" },
            ],
          },
          limits: { cpus: 0.5, memoryBytes: 384 * 1024 * 1024, pids: 200 },
        },
      ],
    };

    getExecutionDetail.mockResolvedValue(detail({ plan: planWithStorage }));
    getExecutionEventPage.mockResolvedValue(eventPage(FAILURE));
    getExecutionMetrics.mockResolvedValue(metricsPage(everyFive(10, 90)));
    renderDetail();

    await report();
    const headers = within(screen.getByRole("table", { name: "Components" }))
      .getAllByRole("rowheader")
      .map((cell) => cell.textContent?.trim());
    expect(headers).toEqual(["orders-api", "orders-db"]);
    expect(screen.queryByText(/\/var\/lib\/postgresql/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/PERSISTENT/i)).not.toBeInTheDocument();

    const db = within(screen.getByRole("article", { name: "orders-db" }));
    expect(db.getByText("postgres:18.7-alpine")).toBeVisible();
    expect(db.getByText("50% of one core")).toBeVisible();
    expect(db.getByText("384 MiB")).toBeVisible();
  });

  it("ignores the infrastructure connection proxy in the plan so it never appears as a component", async () => {
    const planWithProxy = {
      project: "infracture-local-exec-42",
      nodes: [
        {
          key: ORDERS_KEY,
          host: `c-${ORDERS_KEY}`,
          container: { image: "infracture/demo-app:0.1.0" },
          limits: { cpus: 0.5, memoryBytes: 384 * 1024 * 1024, pids: 200 },
        },
        {
          key: DB_KEY,
          host: `c-${DB_KEY}`,
          container: { image: "postgres:18.7-alpine" },
          limits: { cpus: 0.5, memoryBytes: 384 * 1024 * 1024, pids: 200 },
        },
      ],
      proxy: {
        image: "ghcr.io/shopify/toxiproxy:2.13.0@sha256:5d3dae09bc185dcc5ff6cf43abf6062a4a720aff0c4306a471e773acdcd107aa",
        host: "proxy-42",
        apiPort: 8474,
        user: { uid: 65532, gid: 65532 },
        limits: { cpus: 0.5, memoryBytes: 128 * 1024 * 1024, pids: 64 },
        routes: [
          {
            key: `${ORDERS_KEY}:database:${DB_KEY}`,
            alias: `p-${DB_KEY}`,
            listenPort: 20000,
            upstream: `c-${DB_KEY}:5432`,
          },
          {
            key: `workload:${ORDERS_KEY}`,
            alias: `p-${ORDERS_KEY}`,
            listenPort: 20001,
            upstream: `c-${ORDERS_KEY}:8080`,
          },
        ],
      },
    };

    getExecutionDetail.mockResolvedValue(detail({ plan: planWithProxy }));
    getExecutionEventPage.mockResolvedValue(eventPage(FAILURE));
    getExecutionMetrics.mockResolvedValue(metricsPage(everyFive(10, 90)));
    renderDetail();

    await report();
    const headers = within(screen.getByRole("table", { name: "Components" }))
      .getAllByRole("rowheader")
      .map((cell) => cell.textContent?.trim());
    expect(headers).toEqual(["orders-api", "orders-db"]);
    expect(screen.queryByText(/proxy-42/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/toxiproxy/i)).not.toBeInTheDocument();
  });
});
