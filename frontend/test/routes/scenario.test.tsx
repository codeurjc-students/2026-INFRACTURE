import "../react-flow-mocks";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getComponentContracts,
  getComponentTemplates,
} from "~/features/component-catalogue/api/component-template-service";
import { getWorkloadProfiles } from "~/features/component-catalogue/api/workload-profile-service";

import { getProject } from "~/features/projects/api/project-service";
import {
  getAllScenarios,
  getScenario,
  updateScenario,
} from "~/features/projects/api/scenario-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import {
  getGraph,
  saveGraph,
} from "~/features/scenario-canvas/api/graph-service";
import {
  getCurrentExecution,
  getExecutionMetrics,
  runScenario,
  stopExecution,
} from "~/features/scenario-canvas/api/execution-service";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import {
  draftKey,
  readDraft,
  writeDraft,
} from "~/features/scenario-canvas/draft-storage";
import type { ScenarioGraphDTO } from "~/features/scenario-canvas/model/ScenarioGraphDTO";
import ScenarioRoute, {
  clientAction,
  clientLoader,
  ErrorBoundary,
} from "~/routes/scenario";
import { HttpError, renewSession } from "~/shared/api/api-fetch";
import { FakeEventSource } from "../event-source-mock";
import {
  componentContracts,
  constantHttp,
  httpService,
  loadBalancer,
  postgresql,
  rabbitmq,
  redis,
  repeatedRead,
  taskProducer,
  weightedCrud,
  worker,
} from "../fixtures/component-templates";

vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");
vi.mock("~/features/scenario-canvas/api/graph-service");
// The stream URL stays real, so a test reads which cursor the page resumes from.
vi.mock(
  "~/features/scenario-canvas/api/execution-service",
  async (original) => ({
    ...(await original()),
    getCurrentExecution: vi.fn(),
    getExecutionMetrics: vi.fn(),
    runScenario: vi.fn(),
    stopExecution: vi.fn(),
  }),
);
vi.mock("~/shared/api/api-fetch", async (original) => ({
  ...(await original()),
  renewSession: vi.fn(),
}));
vi.mock("~/features/component-catalogue/api/component-template-service");
vi.mock("~/features/component-catalogue/api/workload-profile-service");

const project = { id: 7, name: "Cache lab" } as ProjectDTO;
const scenario: ScenarioDTO = {
  id: 3,
  name: "Cold cache",
  description: "Empty Redis.",
  revision: 1,
  createdAt: "2026-10-18T10:00:00Z",
  updatedAt: "2026-10-20T10:00:00Z",
};

const emptyGraph: ScenarioGraphDTO = {
  revision: 1,
  components: [],
  connections: [],
  workload: null,
  issues: [],
};
const savedGraph: ScenarioGraphDTO = {
  revision: 2,
  components: [
    {
      key: "11111111-1111-4111-8111-111111111111",
      templateKey: "http-service",
      type: "HTTP_SERVICE",
      name: "Orders API",
      position: { x: 0, y: 0 },
      profile: "STATELESS",
      parameters: { responseDelayMs: 9000 },
    },
  ],
  connections: [],
  workload: null,
  issues: [
    {
      severity: "ERROR",
      code: "PARAMETER_OUT_OF_RANGE",
      message: "responseDelayMs must be between 0 and 5000",
      target: {
        kind: "COMPONENT",
        key: "11111111-1111-4111-8111-111111111111",
      },
      field: "responseDelayMs",
    },
  ],
};

// Orders API uses the cache port of CACHE_ASIDE; with STATELESS that port no longer exists.
function connectedGraph(profile: string): ScenarioGraphDTO {
  return {
    revision: 2,
    components: [
      {
        key: "11111111-1111-4111-8111-111111111111",
        templateKey: "http-service",
        type: "HTTP_SERVICE",
        name: "Orders API",
        position: { x: 0, y: 0 },
        profile,
        parameters: { responseDelayMs: 0 },
      },
      {
        key: "22222222-2222-4222-8222-222222222222",
        templateKey: "redis",
        type: "REDIS",
        name: "orders-cache",
        position: { x: 400, y: 0 },
        profile: "DEFAULT",
        parameters: {},
      },
    ],
    connections: [
      {
        sourceKey: "11111111-1111-4111-8111-111111111111",
        port: "cache",
        targetKey: "22222222-2222-4222-8222-222222222222",
      },
    ],
    workload: null,
    issues: [],
  };
}

// The saved graph without errors, so Run is allowed.
const runnableGraph: ScenarioGraphDTO = {
  ...savedGraph,
  components: [
    { ...savedGraph.components[0], parameters: { responseDelayMs: 0 } },
  ],
  issues: [],
};

function execution(overrides: Partial<ExecutionDTO> = {}): ExecutionDTO {
  return {
    id: 12,
    scenarioId: 3,
    scenarioRevision: 2,
    phase: "RESERVED",
    stopCause: null,
    outcome: null,
    failureReason: null,
    interruptedAt: null,
    interruptedPhase: null,
    cleanupFailures: 0,
    cleanupError: null,
    cleanupRetryNeeded: false,
    createdAt: "2026-11-07T10:00:00Z",
    deadlineAt: null,
    secondsLeft: null,
    releasedAt: null,
    components: [],
    workload: null,
    ...overrides,
  };
}

// A lifecycle event of execution 12, as the stream sends it.
function phase(id: number, value: string) {
  return {
    id,
    executionId: 12,
    componentKey: null,
    kind: "EVENT",
    at: "2026-11-07T10:00:00Z",
    type: "PHASE",
    phase: value,
  };
}

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function ScenarioTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;

  return <ScenarioRoute loaderData={loaderData} />;
}

// With a user id, the scenario sits under the private layout that loads the signed-in account.
function renderScenario(id = "3", userId?: number) {
  const scenarioRoute = {
    path: "/projects/:projectId/scenarios/:scenarioId",
    loader: clientLoader as never,
    action: clientAction as never,
    Component: ScenarioTestRoute,
    ErrorBoundary,
  };
  const routes =
    userId === undefined
      ? [scenarioRoute]
      : [
          {
            id: "routes/private-layout",
            loader: () => ({ user: { id: userId } }),
            Component: Outlet,
            children: [scenarioRoute],
          },
        ];
  const router = createMemoryRouter(
    [
      ...routes,
      { path: "/catalogue", Component: () => <p>Catalogue page</p> },
      { path: "/login", Component: () => <p>Login page</p> },
    ],
    { initialEntries: [`/projects/7/scenarios/${id}`] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

beforeEach(() => {
  vi.mocked(getGraph).mockResolvedValue(emptyGraph);
  vi.mocked(getCurrentExecution).mockResolvedValue(null);
  vi.mocked(getExecutionMetrics).mockResolvedValue({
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
  vi.mocked(getComponentTemplates).mockResolvedValue({
    content: [httpService, redis],
    page: { size: 100, number: 0, totalElements: 2, totalPages: 1 },
  });
  vi.mocked(getComponentContracts).mockResolvedValue(componentContracts);
  vi.mocked(getWorkloadProfiles).mockResolvedValue([
    constantHttp,
    repeatedRead,
    weightedCrud,
    taskProducer,
  ]);
});

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
  localStorage.clear();
});

describe("scenario route", () => {
  it("identifies the open scenario and starts with an empty canvas", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    renderScenario();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cold cache" }),
    ).toBeInTheDocument();
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(breadcrumb).toHaveTextContent("Cache lab/Cold cache");
    expect(
      within(breadcrumb).getByRole("link", { name: "Cache lab" }),
    ).toHaveAttribute("href", "/projects/7");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(await screen.findByLabelText("Description")).toHaveValue(
      "Empty Redis.",
    );
    expect(screen.getByText("Scenario, revision 1")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "No components yet" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Graph saved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Saved" })).toBeDisabled();
    expect(getScenario).toHaveBeenCalledWith("7", "3");
    expect(getGraph).toHaveBeenCalledWith("7", "3");
    expect(getComponentTemplates).toHaveBeenCalledWith(0, 100);
    expect(getComponentContracts).toHaveBeenCalled();
    expect(getWorkloadProfiles).toHaveBeenCalled();
  });

  it("changes to another scenario of the project without leaving the canvas", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockImplementation(async (_, id) =>
      id === "4" ? { ...scenario, id: 4, name: "Warm cache" } : scenario,
    );
    vi.mocked(getAllScenarios)
      .mockRejectedValueOnce(new HttpError(503, "Service Unavailable"))
      .mockResolvedValue([
        { ...scenario, id: 4, name: "Warm cache" },
        scenario,
      ]);
    renderScenario();

    const trigger = await screen.findByRole("button", {
      name: "Switch scenario",
    });
    fireEvent.click(trigger);
    expect(
      await screen.findByText("The scenarios could not be loaded."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "New scenario" }),
    ).toHaveAttribute("href", "/projects/7/scenarios/new");
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    expect(
      await screen.findByRole("menuitem", { name: "Cold cache" }),
    ).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("menuitem", { name: "Warm cache" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Warm cache" }),
    ).toBeInTheDocument();
  });

  it("adds a node from the palette, edits it and saves the graph", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    vi.mocked(saveGraph).mockImplementation(
      async (_project, _scenario, graph) => ({
        revision: 2,
        components: graph.components.map((component) => ({
          ...component,
          type: "HTTP_SERVICE",
        })),
        connections: graph.connections,
        workload: graph.workload,
        issues: [],
      }),
    );
    renderScenario();

    fireEvent.click(
      await screen.findByRole("button", { name: "Add HTTP Service" }),
    );
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    fireEvent.change(within(inspector).getByLabelText("Name"), {
      target: { value: "Orders API" },
    });
    fireEvent.change(within(inspector).getByLabelText("Response delay"), {
      target: { value: "2.5" },
    });
    expect(
      within(inspector).getByText("Use a whole number."),
    ).toBeInTheDocument();
    const delay = within(inspector).getByLabelText("Response delay");
    fireEvent.blur(delay);
    expect(delay).toHaveValue(0);
    fireEvent.change(delay, { target: { value: "9000" } });
    expect(
      within(inspector).getByText("Use a value from 0 to 5000."),
    ).toBeInTheDocument();
    fireEvent.blur(delay);
    expect(delay).toHaveValue(5000);
    fireEvent.change(delay, { target: { value: "" } });
    fireEvent.blur(delay);
    expect(delay).toHaveValue(0);
    fireEvent.change(delay, { target: { value: "250" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Graph saved")).toBeInTheDocument();
    expect(screen.getByText("Revision 2")).toBeInTheDocument();
    const sent = vi.mocked(saveGraph).mock.calls[0];
    expect(sent[0]).toBe("7");
    expect(sent[1]).toBe("3");
    expect(sent[2]).toMatchObject({
      revision: 1,
      components: [
        {
          templateKey: "http-service",
          name: "Orders API",
          profile: "STATELESS",
          parameters: { responseDelayMs: 250 },
        },
      ],
    });
    expect(sent[2].components[0].key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("fills contract defaults and shows labels, units and descriptions on profile switch", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    renderScenario();

    fireEvent.click(
      await screen.findByRole("button", { name: "Add HTTP Service" }),
    );
    const inspector = screen.getByRole("complementary", { name: "Inspector" });

    fireEvent.click(within(inspector).getByLabelText("Profile"));
    const cacheAsideOption = await screen.findByRole("option", {
      name: "CACHE_ASIDE",
    });
    fireEvent.pointerDown(cacheAsideOption);
    fireEvent.mouseDown(cacheAsideOption);
    fireEvent.pointerUp(cacheAsideOption);
    fireEvent.click(cacheAsideOption);

    const ttl = await within(inspector).findByLabelText("Cache TTL");
    expect(ttl).toHaveValue(60);
    expect(
      within(inspector).getByText(
        "Seconds a cached item stays in Redis before expiring. (1–600 s)",
      ),
    ).toBeInTheDocument();

    fireEvent.change(ttl, { target: { value: "" } });
    fireEvent.blur(ttl);
    expect(ttl).toHaveValue(60);

    fireEvent.click(within(inspector).getByLabelText("Profile"));
    const downstreamOption = await screen.findByRole("option", {
      name: "DOWNSTREAM_HTTP",
    });
    fireEvent.pointerDown(downstreamOption);
    fireEvent.mouseDown(downstreamOption);
    fireEvent.pointerUp(downstreamOption);
    fireEvent.click(downstreamOption);
    expect(
      await within(inspector).findByLabelText("Downstream timeout"),
    ).toHaveValue(3000);
  });

  it("adds a load, aims it at a component and saves it with the graph", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(saveGraph).mockImplementation(
      async (_project, _scenario, graph) => ({
        ...runnableGraph,
        revision: 3,
        workload: graph.workload,
      }),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Load" }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(
      within(inspector).getByText(/The scenario has no load/),
    ).toBeInTheDocument();
    fireEvent.click(
      within(inspector).getByRole("button", { name: "Add load" }),
    );
    expect(within(inspector).getByLabelText("Requests per second")).toHaveValue(
      5,
    );
    expect(within(inspector).getByLabelText("Duration")).toHaveValue(60);
    fireEvent.click(within(inspector).getByLabelText("Target"));
    fireEvent.click(await screen.findByRole("option", { name: "Orders API" }));
    fireEvent.change(within(inspector).getByLabelText("Requests per second"), {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Graph saved")).toBeInTheDocument();
    const sent = vi.mocked(saveGraph).mock.calls[0][2];
    expect(sent.workload).toMatchObject({
      targetKey: "11111111-1111-4111-8111-111111111111",
      profile: "CONSTANT_HTTP",
      parameters: {
        requestsPerSecond: 20,
        virtualUsers: 2,
        durationSeconds: 60,
      },
    });
    expect(sent.workload?.seed).toBeGreaterThanOrEqual(0);

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Remove load" }),
    );
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(
      within(inspector).getByRole("button", { name: "Add load" }),
    ).toBeInTheDocument();
  });

  it("offers as target only the components that accept the load", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue({
      ...connectedGraph("STATELESS"),
      connections: [],
    });
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Load" }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    fireEvent.click(
      within(inspector).getByRole("button", { name: "Add load" }),
    );
    expect(
      within(inspector).getByText(
        "Components that offer HTTP can receive this load.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(inspector).getByLabelText("Target"));

    expect(
      await screen.findByRole("option", { name: "Orders API" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "orders-cache" })).toBeNull();
  });

  it("opens the load from its issue, and keeps it read-only while an experiment runs", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue({
      ...runnableGraph,
      workload: {
        targetKey: null,
        profile: "CONSTANT_HTTP",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 60,
        },
        seed: 7,
      },
      issues: [
        {
          severity: "ERROR",
          code: "WORKLOAD_WITHOUT_TARGET",
          message: "Choose the node that receives the load",
          target: { kind: "WORKLOAD", key: null },
          field: "targetKey",
        },
      ],
    });
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "1 issue" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: /Choose the node that receives the load/,
      }),
    );
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(
      within(inspector).getByRole("heading", { name: "Load" }),
    ).toBeInTheDocument();
    expect(within(inspector).getByLabelText("Random seed")).toHaveValue(7);
    expect(
      within(inspector).getByText("Choose the node that receives the load"),
    ).toBeInTheDocument();
  });

  it("draws the load as traffic entering its target, not as a connection", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue({
      ...runnableGraph,
      workload: {
        targetKey: "11111111-1111-4111-8111-111111111111",
        profile: "CONSTANT_HTTP",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 60,
        },
        seed: 7,
      },
    });
    renderScenario();

    const node = await screen.findByLabelText(
      "Orders API, HTTP Service, receives the load at 5 req/s",
    );
    expect(within(node).getByTestId("traffic")).toHaveTextContent("5 req/s");
    expect(within(node).getByTestId("traffic")).not.toHaveAttribute(
      "data-sending",
    );
    expect(document.querySelectorAll(".react-flow__edge")).toHaveLength(0);
  });

  it("shows what the load did in the last experiment, without turning missing values into 0", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RELEASED",
        stopCause: "STOP_REQUESTED",
        outcome: "COMPLETED",
        releasedAt: "2026-11-09T10:01:00Z",
        workload: {
          targetKey: "11111111-1111-4111-8111-111111111111",
          profile: "CONSTANT_HTTP",
          contractVersion: 1,
          parameters: {
            requestsPerSecond: 5,
            virtualUsers: 2,
            durationSeconds: 60,
          },
          seed: 7,
          summaryCollectedAt: "2026-11-09T10:00:50Z",
          completed: false,
          summary: {
            requests: 42,
            failedRequests: 0,
            droppedIterations: 0,
            averageLatencyMs: 28.36,
            p95LatencyMs: null,
            operations: null,
          },
        },
      }),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Load" }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(within(inspector).getByText("Last experiment")).toBeInTheDocument();
    expect(within(inspector).getByText("Stopped early")).toBeInTheDocument();
    const executed = within(inspector).getByLabelText("Executed load");
    expect(executed).toHaveTextContent("profileCONSTANT_HTTP");
    expect(executed).toHaveTextContent("requestsPerSecond5");
    expect(executed).toHaveTextContent("seed7");
    const summary = within(inspector).getByLabelText("Load summary");
    expect(summary).toHaveTextContent("requests42");
    expect(summary).toHaveTextContent("failed0");
    expect(summary).toHaveTextContent("average28.4 ms");
    expect(summary).toHaveTextContent("p95—");
    expect(
      within(inspector).getByRole("button", { name: "Add load" }),
    ).toBeInTheDocument();
  });

  it("shows REPEATED_READ fields, keeps an incompatible target disabled with its error, and shows its executed summary", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue({
      ...runnableGraph,
      workload: {
        targetKey: "11111111-1111-4111-8111-111111111111",
        profile: "REPEATED_READ",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 60,
          datasetSize: 10,
        },
        seed: 42,
      },
      issues: [
        {
          severity: "ERROR",
          code: "CAPABILITY_MISMATCH",
          message:
            "The load REPEATED_READ needs HTTP and RESOURCE_READ, which Orders API does not offer",
          target: { kind: "WORKLOAD", key: null },
          field: "targetKey",
        },
      ],
    });
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RELEASED",
        stopCause: "STOP_REQUESTED",
        outcome: "COMPLETED",
        releasedAt: "2026-11-09T10:01:00Z",
        workload: {
          targetKey: "11111111-1111-4111-8111-111111111111",
          profile: "REPEATED_READ",
          contractVersion: 1,
          parameters: {
            requestsPerSecond: 5,
            virtualUsers: 2,
            durationSeconds: 60,
            datasetSize: 10,
          },
          seed: 42,
          summaryCollectedAt: "2026-11-09T10:00:50Z",
          completed: true,
          summary: {
            requests: 150,
            failedRequests: 0,
            droppedIterations: 0,
            averageLatencyMs: 9.2,
            p95LatencyMs: 18.5,
            operations: null,
          },
        },
      }),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Load" }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(within(inspector).getByLabelText("Dataset size")).toHaveValue(10);
    expect(
      within(inspector).getByText(
        "The load REPEATED_READ needs HTTP and RESOURCE_READ, which Orders API does not offer",
      ),
    ).toBeInTheDocument();
    const executed = within(inspector).getByLabelText("Executed load");
    expect(executed).toHaveTextContent("profileREPEATED_READ");
    expect(executed).toHaveTextContent("datasetSize10");
    expect(executed).toHaveTextContent("seed42");
    const summary = within(inspector).getByLabelText("Load summary");
    expect(summary).toHaveTextContent("requests150");
    fireEvent.click(within(inspector).getByLabelText("Target"));
    expect(
      await screen.findByRole("option", { name: "Orders API" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("shows live WEIGHTED_CRUD weight sum, server sum error, and sorted per-operation summary", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue({
      ...runnableGraph,
      workload: {
        targetKey: "11111111-1111-4111-8111-111111111111",
        profile: "WEIGHTED_CRUD",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 60,
          datasetSize: 10,
          readWeight: 60,
          createWeight: 20,
          updateWeight: 20,
        },
        seed: 42,
      },
      issues: [
        {
          severity: "ERROR",
          code: "WEIGHTS_MUST_SUM_100",
          message:
            "readWeight, createWeight and updateWeight must sum to 100 (got 90)",
          target: { kind: "WORKLOAD", key: null },
          field: null,
        },
      ],
    });
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RELEASED",
        stopCause: "STOP_REQUESTED",
        outcome: "COMPLETED",
        releasedAt: "2026-11-09T10:01:00Z",
        workload: {
          targetKey: "11111111-1111-4111-8111-111111111111",
          profile: "WEIGHTED_CRUD",
          contractVersion: 1,
          parameters: {
            requestsPerSecond: 5,
            virtualUsers: 2,
            durationSeconds: 60,
            datasetSize: 10,
            readWeight: 60,
            createWeight: 20,
            updateWeight: 20,
          },
          seed: 42,
          summaryCollectedAt: "2026-11-09T10:00:50Z",
          completed: true,
          summary: {
            requests: 100,
            failedRequests: 1,
            droppedIterations: 0,
            averageLatencyMs: 8.5,
            p95LatencyMs: 17.0,
            operations: {
              update: {
                requests: 0,
                failedRequests: 0,
                averageLatencyMs: null,
                p95LatencyMs: null,
              },
              read: {
                requests: 70,
                failedRequests: 0,
                averageLatencyMs: 6.2,
                p95LatencyMs: 12.1,
              },
              create: {
                requests: 30,
                failedRequests: 1,
                averageLatencyMs: 11.4,
                p95LatencyMs: 21.0,
              },
            },
          },
        },
      }),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Load" }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(within(inspector).getByText("Total: 100 / 100")).toBeInTheDocument();
    expect(
      within(inspector).getByText(
        "readWeight, createWeight and updateWeight must sum to 100 (got 90)",
      ),
    ).toBeInTheDocument();

    fireEvent.change(within(inspector).getByLabelText("Read weight"), {
      target: { value: "50" },
    });
    expect(within(inspector).getByText("Total: 90 / 100")).toBeInTheDocument();

    const table = within(inspector).getByRole("table", {
      name: "Operations summary",
    });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(
      rows.map((row) => within(row).getAllByRole("cell")[0].textContent),
    ).toEqual(["create", "read", "update"]);
    expect(rows[0]).toHaveTextContent("create30111.4 ms21 ms");
    expect(rows[1]).toHaveTextContent("read7006.2 ms12.1 ms");
    expect(rows[2]).toHaveTextContent("update00——");
  });

  it("shows TASK_PRODUCER permitted fields, flags incompatible targets without deleting them, and displays publication failures", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getComponentTemplates).mockResolvedValue({
      content: [httpService, rabbitmq],
      page: { size: 100, number: 0, totalElements: 2, totalPages: 1 },
    });
    vi.mocked(getGraph).mockResolvedValue({
      revision: 2,
      components: [
        {
          key: "11111111-1111-4111-8111-111111111111",
          templateKey: "http-service",
          type: "HTTP_SERVICE",
          name: "Tasks API",
          position: { x: 100, y: 100 },
          profile: "QUEUE_PRODUCER",
          parameters: { responseDelayMs: 0 },
        },
        {
          key: "22222222-2222-4222-8222-222222222222",
          templateKey: "rabbitmq",
          type: "RABBITMQ",
          name: "Tasks Broker",
          position: { x: 320, y: 100 },
          profile: "DEFAULT",
          parameters: {},
        },
      ],
      connections: [
        {
          sourceKey: "11111111-1111-4111-8111-111111111111",
          port: "queue",
          targetKey: "22222222-2222-4222-8222-222222222222",
        },
      ],
      workload: {
        targetKey: "22222222-2222-4222-8222-222222222222",
        profile: "TASK_PRODUCER",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 30,
        },
        seed: 42,
      },
      issues: [
        {
          severity: "ERROR",
          code: "CAPABILITY_MISMATCH",
          message:
            "The load TASK_PRODUCER needs HTTP and TASK_CREATE, which Tasks Broker does not offer",
          target: { kind: "WORKLOAD", key: null },
          field: "targetKey",
        },
      ],
    });
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RELEASED",
        stopCause: "STOP_REQUESTED",
        outcome: "COMPLETED",
        releasedAt: "2026-11-09T10:01:00Z",
        workload: {
          targetKey: "11111111-1111-4111-8111-111111111111",
          profile: "TASK_PRODUCER",
          contractVersion: 1,
          parameters: {
            requestsPerSecond: 5,
            virtualUsers: 2,
            durationSeconds: 30,
          },
          seed: 42,
          summaryCollectedAt: "2026-11-09T10:00:50Z",
          completed: false,
          summary: {
            requests: 40,
            failedRequests: 3,
            droppedIterations: 0,
            averageLatencyMs: 11.5,
            p95LatencyMs: 24.0,
            operations: null,
          },
        },
      }),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Load" }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(within(inspector).getByLabelText("Requests per second")).toHaveValue(
      5,
    );
    expect(within(inspector).getByLabelText("Virtual users")).toHaveValue(2);
    expect(within(inspector).getByLabelText("Duration")).toHaveValue(30);
    expect(
      within(inspector).queryByLabelText("Dataset size"),
    ).not.toBeInTheDocument();
    expect(within(inspector).queryByText(/Total:/)).not.toBeInTheDocument();
    expect(
      within(inspector).getByText(
        "The load TASK_PRODUCER needs HTTP and TASK_CREATE, which Tasks Broker does not offer",
      ),
    ).toBeInTheDocument();

    const executed = within(inspector).getByLabelText("Executed load");
    expect(executed).toHaveTextContent("profileTASK_PRODUCER");
    expect(executed).toHaveTextContent("seed42");
    const summary = within(inspector).getByLabelText("Load summary");
    expect(summary).toHaveTextContent("requests40");
    expect(summary).toHaveTextContent("failed3");
    expect(
      within(inspector).queryByRole("table", { name: "Operations summary" }),
    ).not.toBeInTheDocument();

    // Incompatible saved target stays listed as disabled while QUEUE_PRODUCER is selectable.
    fireEvent.click(within(inspector).getByLabelText("Target"));
    expect(
      await screen.findByRole("option", { name: "Tasks Broker" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      await screen.findByRole("option", { name: "Tasks API" }),
    ).not.toHaveAttribute("aria-disabled", "true");
  });

  it("shows the load but changes nothing while the experiment holds the scenario", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue({
      ...runnableGraph,
      workload: {
        targetKey: "11111111-1111-4111-8111-111111111111",
        profile: "CONSTANT_HTTP",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 60,
        },
        seed: 7,
      },
    });
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RUNNING",
        workload: {
          targetKey: "11111111-1111-4111-8111-111111111111",
          profile: "CONSTANT_HTTP",
          contractVersion: 1,
          parameters: {
            requestsPerSecond: 5,
            virtualUsers: 2,
            durationSeconds: 60,
          },
          seed: 7,
          summaryCollectedAt: null,
          completed: null,
          summary: null,
        },
      }),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Load" }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(
      within(inspector).getByLabelText("Requests per second"),
    ).toBeDisabled();
    expect(
      within(inspector).getByRole("button", { name: "Remove load" }),
    ).toBeDisabled();
    expect(within(inspector).getByText("Sending traffic")).toBeInTheDocument();
    expect(screen.getByTestId("traffic")).toHaveAttribute(
      "data-sending",
      "true",
    );
  });

  it("shows saved nodes with their contract issues", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue(savedGraph);
    renderScenario();

    expect(await screen.findByText("Orders API")).toBeInTheDocument();
    expect(screen.getByText("1 error")).toBeInTheDocument();
    expect(
      screen.queryByRole("complementary", { name: "Inspector" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 issue" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: /responseDelayMs must be between 0 and 5000/,
      }),
    );
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(within(inspector).getByLabelText("Name")).toHaveValue("Orders API");
    expect(
      within(inspector).getByText("Use a value from 0 to 5000."),
    ).toBeInTheDocument();
    fireEvent.click(
      within(inspector).getByRole("button", { name: "Close configuration" }),
    );
    expect(
      screen.queryByRole("complementary", { name: "Inspector" }),
    ).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "No components yet" }),
    ).toBeNull();
  });

  it("lists errors apart from warnings, locates them and flags them as old after an edit", async () => {
    const orders = "11111111-1111-4111-8111-111111111111";
    const cache = "22222222-2222-4222-8222-222222222222";
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue({
      ...connectedGraph("CACHE_ASIDE"),
      issues: [
        {
          severity: "ERROR",
          code: "DEPENDENCY_CYCLE",
          message: "Orders API → orders-cache closes a dependency cycle",
          target: { kind: "CONNECTION", key: `${orders}:cache:${cache}` },
          field: "cache",
        },
        {
          severity: "WARNING",
          code: "NO_CONSUMER",
          message: "Tasks published to orders-cache accumulate",
          target: { kind: "COMPONENT", key: cache },
          field: null,
        },
        {
          severity: "ERROR",
          code: "EMPTY_SCENARIO",
          message: "Add at least one component to run the scenario",
          target: { kind: "SCENARIO", key: null },
          field: null,
        },
      ],
    });
    renderScenario();

    expect(
      await screen.findByLabelText(
        "Orders API Cache orders-cache, not allowed",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("1 warning")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "3 issues" }));
    const panel = screen.getByRole("complementary", { name: "Inspector" });
    expect(
      within(panel).getByRole("heading", { name: "Issues" }),
    ).toBeInTheDocument();
    expect(
      within(panel).getByText(
        "2 errors block running the scenario. Warnings do not.",
      ),
    ).toBeInTheDocument();
    expect(
      within(panel).getByText("Add at least one component to run the scenario"),
    ).toBeInTheDocument();
    expect(within(panel).getAllByText("Error:")).toHaveLength(2);
    expect(within(panel).getAllByText("Warning:")).toHaveLength(1);

    fireEvent.click(within(panel).getByRole("button", { name: /accumulate/ }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(within(inspector).getByLabelText("Name")).toHaveValue(
      "orders-cache",
    );
    expect(
      within(inspector).getByText("Tasks published to orders-cache accumulate"),
    ).toBeInTheDocument();

    fireEvent.change(within(inspector).getByLabelText("Name"), {
      target: { value: "hot-cache" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "3 issues, from the last save" }),
    );
    expect(
      screen.getByText(
        "These issues come from the last save. Save to check your changes.",
      ),
    ).toBeInTheDocument();
  });

  it("draws saved connections and lists them in the inspector", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue(connectedGraph("CACHE_ASIDE"));
    renderScenario();

    expect(
      await screen.findByLabelText("Orders API Cache orders-cache"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("Orders API"));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(
      within(inspector).getByRole("heading", { name: "Connections" }),
    ).toBeInTheDocument();
    expect(
      within(inspector).getByText("Cache → orders-cache"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText("orders-cache"));
    expect(
      within(
        screen.getByRole("complementary", { name: "Inspector" }),
      ).getByText("Orders API → Cache"),
    ).toBeInTheDocument();
  });

  it("keeps a connection the profile no longer allows, flags it and removes it", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getGraph).mockResolvedValue(connectedGraph("STATELESS"));
    vi.mocked(saveGraph).mockImplementation(
      async (_project, _scenario, graph) => ({
        ...connectedGraph("STATELESS"),
        revision: 3,
        connections: graph.connections,
      }),
    );
    renderScenario();

    expect(
      await screen.findByLabelText(
        "Orders API cache orders-cache, not allowed",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("Orders API"));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(
      within(inspector).getByText(
        "Orders API has no port cache in profile STATELESS",
      ),
    ).toBeInTheDocument();

    fireEvent.click(
      within(inspector).getByRole("button", {
        name: "Remove connection cache → orders-cache",
      }),
    );
    expect(within(inspector).queryByText("cache → orders-cache")).toBeNull();
    expect(screen.getAllByText("Orders API").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Graph saved")).toBeInTheDocument();
    expect(vi.mocked(saveGraph).mock.calls[0][2]).toMatchObject({
      revision: 2,
      components: [{ name: "Orders API" }, { name: "orders-cache" }],
      connections: [],
    });
  });

  it("saves with the keyboard shortcut and shows where a dragged component lands", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    vi.mocked(saveGraph).mockResolvedValue({ ...emptyGraph, revision: 2 });
    renderScenario();

    const canvas = (
      await screen.findByRole("heading", { name: "No components yet" })
    ).closest(".relative")!;
    fireEvent.dragOver(canvas, {
      dataTransfer: {
        types: ["application/x-infracture-template"],
        dropEffect: "none",
      },
    });
    expect(screen.getByText("Drop to add it here")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(saveGraph).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add Redis" }));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(await screen.findByText("Revision 2")).toBeInTheDocument();
    expect(saveGraph).toHaveBeenCalledTimes(1);
  });

  it("keeps unsaved work in the browser and offers it back on the next visit", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    renderScenario("3", 5);

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    expect(readDraft(draftKey(5, 3))).toMatchObject({
      baseRevision: 1,
      components: [{ templateKey: "redis", type: "REDIS", name: "Redis" }],
    });

    activeRouters.splice(0).forEach((router) => router.dispose());
    cleanup();
    renderScenario("3", 5);
    expect(
      await screen.findByText("You have unsaved changes from earlier"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Redis", { selector: "p" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));

    expect(
      await screen.findByText("Redis", { selector: "p[title]" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(
      screen.queryByText("You have unsaved changes from earlier"),
    ).toBeNull();
  });

  it("discards a stored draft when asked and never shows it to another account", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    writeDraft(draftKey(5, 3), {
      baseRevision: 1,
      components: [{ ...savedGraph.components[0], position: { x: 10, y: 10 } }],
      savedAt: "2026-10-31T10:00:00Z",
    });

    renderScenario("3", 6);
    expect(await screen.findByText("Graph saved")).toBeInTheDocument();
    expect(
      screen.queryByText("You have unsaved changes from earlier"),
    ).toBeNull();

    activeRouters.splice(0).forEach((router) => router.dispose());
    cleanup();
    renderScenario("3", 5);
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(
      screen.queryByText("You have unsaved changes from earlier"),
    ).toBeNull();
    expect(readDraft(draftKey(5, 3))).toBeNull();
  });

  it("keeps the work when the session expires and links back after signing in", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    vi.mocked(saveGraph).mockRejectedValue(
      new HttpError(401, "Authentication is required."),
    );
    renderScenario("3", 5);

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Your session has expired"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute(
      "href",
      "/login?redirectTo=%2Fprojects%2F7%2Fscenarios%2F3",
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(readDraft(draftKey(5, 3))?.components).toHaveLength(1);
  });

  it("offers back the version discarded after a conflict", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    vi.mocked(saveGraph).mockRejectedValue(
      new HttpError(409, "Saved after revision 1."),
    );
    renderScenario("3", 5);

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    vi.mocked(getGraph).mockResolvedValueOnce(savedGraph);
    fireEvent.click(
      await screen.findByRole("button", { name: "Load that version" }),
    );

    expect(
      await screen.findByText("You have unsaved changes from earlier"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/The scenario was saved after that \(revision 2\)/),
    ).toBeInTheDocument();
    expect(readDraft(draftKey(5, 3))?.components[0].templateKey).toBe("redis");
  });

  it("keeps the load in the version discarded after a conflict", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    vi.mocked(saveGraph).mockRejectedValue(
      new HttpError(409, "Saved after revision 1."),
    );
    renderScenario("3", 5);

    fireEvent.click(await screen.findByRole("button", { name: "Load" }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    fireEvent.click(
      within(inspector).getByRole("button", { name: "Add load" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    vi.mocked(getGraph).mockResolvedValueOnce(savedGraph);
    fireEvent.click(
      await screen.findByRole("button", { name: "Load that version" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveGraph).toHaveBeenCalledTimes(2));
    expect(vi.mocked(saveGraph).mock.calls[1][2].workload).toMatchObject({
      profile: "CONSTANT_HTTP",
      parameters: { requestsPerSecond: 5 },
    });
  });

  it("keeps local changes when the save fails and explains why", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    vi.mocked(saveGraph).mockRejectedValue(
      new HttpError(400, "Component Redis: name is required"),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(
        "Component Redis: name is required Your changes are still here.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("detects a save from another tab and can save the local graph over it", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    vi.mocked(saveGraph)
      .mockRejectedValueOnce(
        new HttpError(
          409,
          "The scenario was saved after revision 1. Reload it to continue from revision 2.",
        ),
      )
      .mockResolvedValueOnce({ ...savedGraph, revision: 3, issues: [] });
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("This scenario was saved somewhere else"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    vi.mocked(getGraph).mockResolvedValueOnce(savedGraph);
    fireEvent.click(screen.getByRole("button", { name: "Save mine over it" }));

    expect(await screen.findByText("Revision 3")).toBeInTheDocument();
    expect(vi.mocked(saveGraph).mock.calls[1][2].revision).toBe(2);
    expect(
      vi.mocked(saveGraph).mock.calls[1][2].components[0].templateKey,
    ).toBe("redis");
  });

  it("can discard the local graph and reload the saved one after a conflict", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    vi.mocked(saveGraph).mockRejectedValue(
      new HttpError(409, "Saved after revision 1."),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    vi.mocked(getGraph).mockResolvedValueOnce(savedGraph);
    fireEvent.click(
      await screen.findByRole("button", { name: "Load that version" }),
    );

    expect(await screen.findByText("Orders API")).toBeInTheDocument();
    expect(screen.getByText("Revision 2")).toBeInTheDocument();
    expect(screen.getByText("Graph saved")).toBeInTheDocument();
  });

  it("saves a new name and description", async () => {
    const saved = { ...scenario, name: "Warm cache", description: null };
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario)
      .mockResolvedValueOnce(scenario)
      .mockResolvedValue(saved);
    vi.mocked(updateScenario).mockResolvedValue(saved);
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Details" }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Warm cache" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: " " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Changes saved")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Warm cache" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toHaveValue("");
    expect(updateScenario).toHaveBeenCalledWith("7", "3", {
      name: "Warm cache",
      description: "",
    });
  });

  it("asks for a name before saving", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Details" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByText("Enter a name for the scenario."),
    ).toBeInTheDocument();
    expect(updateScenario).not.toHaveBeenCalled();
  });

  it("shows the not-found page for a scenario outside the project", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockRejectedValue(
      new HttpError(404, "Scenario not found"),
    );
    renderScenario("99");

    expect(
      await screen.findByRole("heading", { name: "Scenario not found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Go to your projects" }),
    ).toHaveAttribute("href", "/projects");
  });

  it("shows an error when the scenario cannot be loaded and retries", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario)
      .mockRejectedValueOnce(new HttpError(503, "Service Unavailable"))
      .mockResolvedValueOnce(scenario);
    renderScenario();

    expect(
      await screen.findByRole("heading", { name: "Scenario unavailable" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cold cache" }),
    ).toBeInTheDocument();
  });
});

describe("running the scenario", () => {
  beforeEach(() => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
  });

  it("runs the saved revision once even when Run is clicked twice", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    let reserve!: (execution: ExecutionDTO) => void;
    vi.mocked(runScenario).mockReturnValue(
      new Promise((resolve) => {
        reserve = resolve;
      }),
    );
    renderScenario();

    const run = await screen.findByRole("button", { name: "Run" });
    fireEvent.click(run);
    fireEvent.click(run);
    expect(run).toBeDisabled();
    reserve(execution());

    expect(await screen.findByRole("button", { name: "Stop" })).toBeEnabled();
    expect(runScenario).toHaveBeenCalledExactlyOnceWith("7", "3", 2);
  });

  it("saves before Run and runs nothing while the saved scenario has errors", async () => {
    vi.mocked(getGraph).mockResolvedValue(savedGraph);
    renderScenario();

    const run = await screen.findByRole("button", { name: "Run" });
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute(
      "title",
      "Fix the errors first: they block Run",
    );

    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    let confirm!: (graph: ScenarioGraphDTO) => void;
    vi.mocked(saveGraph).mockReturnValue(
      new Promise((resolve) => {
        confirm = resolve;
      }),
    );
    cleanup();
    renderScenario();
    fireEvent.click(
      await screen.findByRole("button", { name: "Add HTTP Service" }),
    );
    expect(screen.getByRole("button", { name: "Run" })).toHaveAttribute(
      "title",
      "Save your changes and run them",
    );
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(screen.getByRole("button", { name: "Run" })).toHaveAttribute(
      "title",
      "Saving your changes",
    );
    confirm({ ...savedGraph, revision: 3 });

    expect(await screen.findByText("Revision 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toHaveAttribute(
      "title",
      "Fix the errors first: they block Run",
    );
    expect(runScenario).not.toHaveBeenCalled();
  });

  it("saves pending changes and runs exactly the revision the server confirmed", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(saveGraph).mockResolvedValue({ ...runnableGraph, revision: 3 });
    vi.mocked(runScenario).mockResolvedValue(
      execution({ scenarioRevision: 3 }),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    expect(await screen.findByRole("button", { name: "Stop" })).toBeEnabled();
    expect(vi.mocked(saveGraph).mock.calls[0][2].revision).toBe(2);
    expect(runScenario).toHaveBeenCalledExactlyOnceWith("7", "3", 3);
  });

  it("does not run when saving the changes fails, and keeps them", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(saveGraph).mockRejectedValue(
      new HttpError(409, "The scenario was saved after revision 2."),
    );
    vi.mocked(getCurrentExecution).mockResolvedValue(null);
    renderScenario("3", 5);

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    expect(
      await screen.findByText("This scenario was saved somewhere else"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toHaveAttribute(
      "title",
      "Resolve the save conflict first",
    );
    expect(runScenario).not.toHaveBeenCalled();
    expect(readDraft(draftKey(5, 3))?.components).toHaveLength(2);
  });

  it("starts nothing when the session expires on Run, nor after signing in again", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(saveGraph).mockRejectedValue(
      new HttpError(401, "Authentication is required."),
    );
    renderScenario("3", 5);

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    expect(
      await screen.findByText("Your session has expired"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toHaveAttribute(
      "title",
      "Sign in again first",
    );
    expect(readDraft(draftKey(5, 3))?.components).toHaveLength(2);

    // Back from the sign-in page: the draft is offered and nothing runs until Run is pressed.
    activeRouters.splice(0).forEach((router) => router.dispose());
    cleanup();
    renderScenario("3", 5);
    expect(
      await screen.findByText("You have unsaved changes from earlier"),
    ).toBeInTheDocument();
    expect(runScenario).not.toHaveBeenCalled();
  });

  it("keeps the work in the draft and turns read-only when another tab started an experiment", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(saveGraph).mockRejectedValue(
      new HttpError(
        409,
        "The scenario is read-only while an experiment uses it. Stop it to edit the scenario.",
      ),
    );
    renderScenario("3", 5);

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({ phase: "RUNNING" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Read-only")).toBeInTheDocument();
    expect(
      await screen.findByText("You have unsaved changes from earlier"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore" })).toBeDisabled();
    expect(
      screen.queryByText("This scenario was saved somewhere else"),
    ).toBeNull();
    expect(screen.queryByText("orders-cache")).toBeNull();
    expect(readDraft(draftKey(5, 3))?.components).toHaveLength(2);
  });

  it("learns on returning to the tab that another tab reserved the scenario", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    renderScenario("3", 5);

    fireEvent.click(await screen.findByRole("button", { name: "Add Redis" }));
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({ phase: "STARTING" }),
    );
    fireEvent.focus(window);

    expect(await screen.findByText("Read-only")).toBeInTheDocument();
    expect(
      await screen.findByText("You have unsaved changes from earlier"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    expect(saveGraph).not.toHaveBeenCalled();
  });

  it("shows the revision another tab saved instead of running it on its own", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(runScenario).mockRejectedValue(
      new HttpError(
        409,
        "The scenario was saved after revision 2. Reload it to run revision 3.",
      ),
    );
    vi.mocked(getCurrentExecution).mockResolvedValue(null);
    renderScenario();

    await screen.findByText("Revision 2");
    vi.mocked(getGraph).mockResolvedValue({
      ...runnableGraph,
      revision: 3,
      components: [{ ...runnableGraph.components[0], name: "Orders API v2" }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Another tab saved revision 3, so revision 2 did not run.",
    );
    expect(screen.getByText("Revision 3")).toBeInTheDocument();
    expect(screen.getByText("Orders API v2")).toBeInTheDocument();
    expect(runScenario).toHaveBeenCalledExactlyOnceWith("7", "3", 2);
  });

  it("stops the running experiment and shows that it is stopping", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({ phase: "RUNNING" }),
    );
    vi.mocked(stopExecution).mockResolvedValue(
      execution({ phase: "RUNNING", stopCause: "STOP_REQUESTED" }),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));

    expect(
      await screen.findByRole("button", { name: "Stopping…" }),
    ).toBeDisabled();
    expect(stopExecution).toHaveBeenCalledExactlyOnceWith("7", "3", 12);
  });

  it("shows a failed cleanup and retries it once the automatic attempts are spent", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    const stuck = {
      phase: "STOPPING",
      stopCause: "STOP_REQUESTED",
      cleanupFailures: 3,
      cleanupError: "docker volume rm failed: volume is in use",
      cleanupRetryNeeded: true,
    } as const;
    vi.mocked(getCurrentExecution).mockResolvedValue(execution(stuck));
    vi.mocked(stopExecution).mockResolvedValue(
      execution({ ...stuck, cleanupFailures: 0, cleanupRetryNeeded: false }),
    );
    renderScenario();

    const alert = await screen.findByText("The cleanup could not finish");
    const message = alert.closest('[role="alert"]')!;
    expect(message).toHaveTextContent(
      "docker volume rm failed: volume is in use",
    );
    expect(message).toHaveTextContent("press Retry cleanup");
    expect(screen.getByText("Cleanup failed")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Run" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry cleanup" }));

    expect(
      await screen.findByRole("button", { name: "Stopping…" }),
    ).toBeDisabled();
    expect(stopExecution).toHaveBeenCalledExactlyOnceWith("7", "3", 12);
    expect(
      screen.queryByText("The cleanup could not finish"),
    ).not.toBeInTheDocument();
  });

  it("says the backend restarted while the experiment ran and keeps Run blocked until its containers are gone", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "STOPPING",
        stopCause: "INTERRUPTION",
        interruptedAt: "2026-11-07T10:05:00Z",
        interruptedPhase: "RUNNING",
      }),
    );
    renderScenario();

    const title = await screen.findByText(
      "The backend restarted while this experiment was running",
    );
    expect(title.closest('[role="status"]')).toHaveTextContent(
      "Its containers are being removed. Run unlocks when that ends.",
    );
    expect(screen.getByText("Interrupted, cleaning up")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Run" }),
    ).not.toBeInTheDocument();
  });

  it("explains an experiment interrupted while starting was not resumed, until dismissed", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RELEASED",
        stopCause: "INTERRUPTION",
        outcome: "INTERRUPTED",
        interruptedAt: "2026-11-07T10:05:00Z",
        interruptedPhase: "STARTING",
        releasedAt: "2026-11-07T10:05:04Z",
      }),
    );
    renderScenario();

    const title = await screen.findByText(
      "The backend restarted while this experiment was starting",
    );
    const notice = title.closest('[role="status"]')!;
    expect(notice).toHaveTextContent(
      "It was not resumed. Run starts a new experiment.",
    );
    expect(screen.getByRole("button", { name: "Run" })).toBeEnabled();

    fireEvent.click(
      within(notice as HTMLElement).getByRole("button", { name: "Dismiss" }),
    );

    expect(
      screen.queryByText(
        "The backend restarted while this experiment was starting",
      ),
    ).not.toBeInTheDocument();
  });

  it("says the backend retries a failed cleanup on its own", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "STOPPING",
        stopCause: "FAILURE",
        failureReason: "Orders API is unhealthy",
        cleanupFailures: 1,
        cleanupError: "docker network rm failed: network has active endpoints",
      }),
    );
    renderScenario();

    const alerts = await screen.findAllByRole("alert");
    const cleanupAlert = alerts.find((alert) =>
      alert.textContent?.includes("The cleanup failed, trying again"),
    )!;
    expect(cleanupAlert).toHaveTextContent("network has active endpoints");
    expect(
      alerts.some((alert) =>
        alert.textContent?.includes("Orders API is unhealthy"),
      ),
    ).toBe(true);
    expect(screen.getByText("Cleanup failed, retrying")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stopping…" })).toBeDisabled();
  });

  it("follows the experiment through its events until it is released", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    const key = runnableGraph.components[0].key;
    const running = execution({
      phase: "RUNNING",
      components: [
        {
          key,
          name: "Orders API",
          type: "HTTP_SERVICE",
          status: "HEALTHY",
          response: '{"component":"orders-api"}',
        },
      ],
    });
    vi.mocked(getCurrentExecution)
      .mockResolvedValueOnce(execution({ phase: "STARTING" }))
      .mockResolvedValueOnce(running)
      .mockResolvedValue(
        execution({
          phase: "RELEASED",
          stopCause: "STOP_REQUESTED",
          outcome: "COMPLETED",
        }),
      );
    renderScenario();

    expect(await screen.findByText("Starting")).toBeInTheDocument();
    await waitFor(() => expect(FakeEventSource.latest()).toBeDefined());
    const stream = FakeEventSource.latest();
    expect(stream.url).toBe(
      "/api/v1/projects/7/scenarios/3/executions/12/events",
    );
    stream.open();
    stream.emit("event", phase(1, "RUNNING"));
    expect(await screen.findByText("Running")).toBeInTheDocument();
    const node = screen.getByRole("group", { name: /Orders API/ });
    // React Flow copies the nodes into its store in an effect, so a node can show its state one
    // render after the header.
    expect(await within(node).findByText("Healthy")).toBeInTheDocument();
    fireEvent.click(within(node).getByText("Orders API"));
    expect(
      within(
        screen.getByRole("complementary", { name: "Inspector" }),
      ).getByRole("figure", { name: "Response" }),
    ).toHaveTextContent('{"component":"orders-api"}');

    // A log line only joins the activity; it does not read the execution again.
    stream.emit("log", {
      id: 2,
      executionId: 12,
      componentKey: key,
      kind: "LOG",
      at: "2026-11-07T10:00:05Z",
      line: "Started DemoApplication",
    });
    expect(getCurrentExecution).toHaveBeenCalledTimes(2);
    stream.emit("event", phase(3, "RELEASED"));

    expect(await screen.findByText("Completed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeEnabled();
    // The node also clears its state one render after the header.
    await waitFor(() =>
      expect(screen.queryByText("Healthy")).not.toBeInTheDocument(),
    );
    expect(stream.readyState).toBe(FakeEventSource.CLOSED);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it("lists what happened in the experiment, newest last, with its source", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    const key = runnableGraph.components[0].key;
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RUNNING",
        components: [
          {
            key,
            name: "Orders API",
            type: "HTTP_SERVICE",
            status: "HEALTHY",
            response: null,
          },
        ],
      }),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Activity" }));
    const panel = screen.getByRole("region", { name: "Activity" });
    expect(within(panel).getByRole("status")).toHaveTextContent("Connecting…");
    const stream = FakeEventSource.latest();
    stream.open();
    stream.emit("event", phase(1, "RUNNING"));
    stream.emit("state", {
      id: 2,
      executionId: 12,
      componentKey: key,
      kind: "STATE",
      at: "2026-11-07T10:00:02Z",
      status: "HEALTHY",
    });
    stream.emit("log", {
      id: 3,
      executionId: 12,
      componentKey: null,
      kind: "LOG",
      at: "2026-11-07T10:00:03Z",
      line: "running (00m05s), 2/2 VUs",
    });
    stream.emit("state", {
      id: 2,
      executionId: 12,
      componentKey: key,
      kind: "STATE",
      at: "2026-11-07T10:00:02Z",
      status: "HEALTHY",
    });

    const items = within(
      await within(panel).findByRole("list", { name: "Events" }),
    ).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("ExperimentEvery component is healthy"),
      expect.stringContaining("Orders APIHealthy"),
      expect.stringContaining("Loadrunning (00m05s), 2/2 VUs"),
    ]);
    expect(within(panel).getByRole("status")).toHaveTextContent("Live");
  });

  it("renews the session and resumes the stream after the last event without showing a reconnection", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({ phase: "RUNNING" }),
    );
    vi.mocked(renewSession).mockResolvedValue(true);
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Activity" }));
    const first = FakeEventSource.latest();
    first.open();
    first.emit("event", phase(4, "RUNNING"));
    first.emit("renew", { after: 4 });

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(first.readyState).toBe(FakeEventSource.CLOSED);
    expect(FakeEventSource.latest().url).toBe(
      "/api/v1/projects/7/scenarios/3/executions/12/events?after=4",
    );
    expect(renewSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Reconnecting…")).not.toBeInTheDocument();
  });

  it("says when the stream is cut and when it cannot be resumed", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({ phase: "RUNNING" }),
    );
    vi.mocked(renewSession).mockResolvedValue(false);
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Activity" }));
    const panel = screen.getByRole("region", { name: "Activity" });
    const stream = FakeEventSource.latest();
    stream.open();
    stream.fail(false);
    expect(await within(panel).findByRole("status")).toHaveTextContent(
      "Reconnecting…",
    );
    stream.fail(true);

    expect(await within(panel).findByRole("status")).toHaveTextContent(
      "Not receiving updates. Reload the page to try again.",
    );
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(screen.getByText("Running")).toBeInTheDocument();
  });

  // Reopening the canvas recovers the server's countdown instead of starting a new one.
  it("counts down from the time the server gives and takes its figure again on each event", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution)
      .mockResolvedValueOnce(
        execution({
          phase: "RUNNING",
          deadlineAt: "2026-11-07T10:40:00Z",
          secondsLeft: 600,
        }),
      )
      .mockResolvedValue(
        execution({
          phase: "RUNNING",
          deadlineAt: "2026-11-07T10:40:00Z",
          secondsLeft: 300,
        }),
      );
    renderScenario();

    const timer = await screen.findByRole("timer", { name: "Time left" });
    expect(timer).toHaveTextContent("10:00 left");
    await waitFor(() => expect(FakeEventSource.latest()).toBeDefined());
    FakeEventSource.latest().emit("event", phase(1, "RUNNING"));
    await waitFor(() =>
      expect(
        screen.getByRole("timer", { name: "Time left" }),
      ).toHaveTextContent("5:00 left"),
    );
  });

  it("says the experiment ended at its time limit", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RELEASED",
        stopCause: "TIME_LIMIT",
        outcome: "COMPLETED",
        deadlineAt: "2026-11-07T10:40:00Z",
      }),
    );
    renderScenario();

    expect(await screen.findByText("Time limit reached")).toBeInTheDocument();
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeEnabled();
  });

  it("keeps the scenario read-only while the experiment holds it", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({ phase: "RUNNING" }),
    );
    renderScenario();

    expect(await screen.findByText("Read-only")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add HTTP Service" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Stop the experiment to add components."),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByText("Orders API"));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(within(inspector).getByLabelText("Name")).toBeDisabled();
    expect(
      within(inspector).getByRole("button", { name: "Delete component" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByLabelText("Name")).toBeDisabled();
  });

  it("explains why the experiment failed until the message is dismissed", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RELEASED",
        stopCause: "FAILURE",
        outcome: "FAILED",
        failureReason: "Orders API is unhealthy",
        components: [
          {
            key: runnableGraph.components[0].key,
            name: "Orders API",
            type: "HTTP_SERVICE",
            status: "UNHEALTHY",
            response: null,
          },
        ],
      }),
    );
    renderScenario();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The experiment failed");
    expect(screen.getByText("Unhealthy")).toBeInTheDocument();
    expect(alert).toHaveTextContent("Orders API is unhealthy");
    expect(screen.getByText("Failed")).toBeInTheDocument();
    fireEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Unhealthy")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeEnabled();
  });

  it("explains why Run was rejected and lets the message go", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    vi.mocked(runScenario).mockRejectedValue(
      new HttpError(
        409,
        "Another experiment is running. Run this scenario when it ends.",
      ),
    );
    renderScenario();

    fireEvent.click(await screen.findByRole("button", { name: "Run" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not run the scenario");
    expect(alert).toHaveTextContent("Another experiment is running.");
    fireEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeEnabled();
  });

  it("shows the counters the selected service published, with their rate and missing readings", async () => {
    vi.mocked(getGraph).mockResolvedValue(runnableGraph);
    const key = runnableGraph.components[0].key;
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RUNNING",
        components: [
          {
            key,
            name: "Orders API",
            type: "HTTP_SERVICE",
            status: "HEALTHY",
            response: '{"component":"orders-api"}',
          },
        ],
      }),
    );
    vi.mocked(getExecutionMetrics).mockResolvedValue({
      source: "DOCKER_STATS",
      cpuUnit: "PERCENT_OF_ONE_CORE",
      memoryUnit: "BYTES",
      intervalSeconds: 5,
      capturing: true,
      hasMore: false,
      nextAfter: 2,
      components: [
        {
          key,
          name: "Orders API",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: [
            { name: "requests", kind: "COUNTER", unit: null },
            { name: "errors", kind: "COUNTER", unit: null },
            { name: "database_queries", kind: "COUNTER", unit: null },
          ],
        },
      ],
      samples: [
        {
          id: 1,
          componentKey: key,
          at: "2026-11-07T10:00:00Z",
          cpuPercent: 5,
          memoryBytes: 1024,
          counters: { requests: 100, errors: 0 },
        },
        {
          id: 2,
          componentKey: key,
          at: "2026-11-07T10:00:05Z",
          cpuPercent: 6,
          memoryBytes: 1024,
          counters: { requests: 150, errors: 0 },
        },
      ],
    });
    renderScenario();

    const node = await screen.findByRole("group", { name: /Orders API/ });
    fireEvent.click(within(node).getByText("Orders API"));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    const counters = await within(inspector).findByRole("figure", {
      name: "Counters",
    });

    expect(counters).toHaveTextContent("Requests150 · 10/s");
    expect(counters).toHaveTextContent("Errors0 · 0/s");
    expect(counters).toHaveTextContent("Database queriesNo reading");
  });

  it("shows cache-aside counters on the HTTP node and no fabricated counters on Redis", async () => {
    const httpKey = "3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10";
    const redisKey = "0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e";
    vi.mocked(getGraph).mockResolvedValue({
      revision: 2,
      components: [
        {
          key: httpKey,
          templateKey: "http-service",
          type: "HTTP_SERVICE",
          name: "Orders API",
          position: { x: 100, y: 100 },
          profile: "CACHE_ASIDE",
          parameters: { responseDelayMs: 0 },
        },
        {
          key: redisKey,
          templateKey: "redis",
          type: "REDIS",
          name: "Orders Cache",
          position: { x: 350, y: 100 },
          profile: "DEFAULT",
          parameters: {},
        },
      ],
      connections: [{ sourceKey: httpKey, port: "cache", targetKey: redisKey }],
      workload: null,
      issues: [],
    });
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RUNNING",
        components: [
          {
            key: httpKey,
            name: "Orders API",
            type: "HTTP_SERVICE",
            status: "HEALTHY",
            response:
              '{"component":"orders-api","mode":"CACHE_ASIDE","items":100}',
          },
          {
            key: redisKey,
            name: "Orders Cache",
            type: "REDIS",
            status: "HEALTHY",
            response: null,
          },
        ],
      }),
    );
    vi.mocked(getExecutionMetrics).mockResolvedValue({
      source: "DOCKER_STATS",
      cpuUnit: "PERCENT_OF_ONE_CORE",
      memoryUnit: "BYTES",
      intervalSeconds: 5,
      capturing: true,
      hasMore: false,
      nextAfter: 2,
      components: [
        {
          key: httpKey,
          name: "Orders API",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: [
            { name: "requests", kind: "COUNTER", unit: null },
            { name: "errors", kind: "COUNTER", unit: null },
            { name: "cache_hits", kind: "COUNTER", unit: null },
            { name: "cache_misses", kind: "COUNTER", unit: null },
            { name: "cache_errors", kind: "COUNTER", unit: null },
            { name: "database_queries", kind: "COUNTER", unit: null },
          ],
        },
        {
          key: redisKey,
          name: "Orders Cache",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: [],
        },
      ],
      samples: [
        {
          id: 1,
          componentKey: httpKey,
          at: "2026-11-07T10:00:00Z",
          cpuPercent: 5,
          memoryBytes: 1024,
          counters: {
            requests: 20,
            errors: 0,
            cache_hits: 15,
            cache_misses: 5,
            cache_errors: 0,
            database_queries: 6,
          },
        },
        {
          id: 2,
          componentKey: httpKey,
          at: "2026-11-07T10:00:05Z",
          cpuPercent: 6,
          memoryBytes: 1024,
          counters: {
            requests: 40,
            errors: 0,
            cache_hits: 35,
            cache_misses: 5,
            cache_errors: 0,
            database_queries: 6,
          },
        },
      ],
    });
    renderScenario();

    const httpNode = await screen.findByText("Orders API");
    fireEvent.click(httpNode);
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    const counters = await within(inspector).findByRole("figure", {
      name: "Counters",
    });

    expect(counters).toHaveTextContent("Cache hits35 · 4/s");
    expect(counters).toHaveTextContent("Cache misses5 · 0/s");
    expect(counters).toHaveTextContent("Cache errors0 · 0/s");
    expect(counters).toHaveTextContent("Database queries6 · 0/s");

    const redisNode = screen.getByRole("group", { name: /^Orders Cache/ });
    fireEvent.click(within(redisNode).getByText("Orders Cache"));
    expect(
      within(inspector).queryByRole("figure", { name: "Counters" }),
    ).not.toBeInTheDocument();
  });

  it("shows Publishes to dependency, NO_CONSUMER warning, and RabbitMQ gauges with unit and timestamp", async () => {
    vi.mocked(getComponentTemplates).mockResolvedValue({
      content: [httpService, redis, rabbitmq],
      page: { size: 100, number: 0, totalElements: 3, totalPages: 1 },
    });
    const producerKey = "11111111-1111-4111-8111-111111111111";
    const brokerKey = "22222222-2222-4222-8222-222222222222";
    vi.mocked(getGraph).mockResolvedValue({
      revision: 2,
      components: [
        {
          key: producerKey,
          templateKey: "http-service",
          name: "Orders Producer",
          type: "HTTP_SERVICE",
          position: { x: 0, y: 0 },
          profile: "QUEUE_PRODUCER",
          parameters: { responseDelayMs: 0 },
        },
        {
          key: brokerKey,
          templateKey: "rabbitmq",
          name: "Tasks Broker",
          type: "RABBITMQ",
          position: { x: 240, y: 0 },
          profile: "DEFAULT",
          parameters: {},
        },
      ],
      connections: [
        { sourceKey: producerKey, port: "queue", targetKey: brokerKey },
      ],
      workload: null,
      issues: [
        {
          severity: "WARNING",
          code: "NO_CONSUMER",
          message:
            "Tasks published to Tasks Broker accumulate because no Worker consumes them",
          target: { kind: "COMPONENT", key: brokerKey },
          field: null,
        },
      ],
    });
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RUNNING",
        components: [
          {
            key: producerKey,
            name: "Orders Producer",
            type: "HTTP_SERVICE",
            status: "HEALTHY",
            response:
              '{"component":"Orders Producer","mode":"QUEUE_PRODUCER","queue":"infracture.tasks"}',
          },
          {
            key: brokerKey,
            name: "Tasks Broker",
            type: "RABBITMQ",
            status: "HEALTHY",
            response: null,
          },
        ],
      }),
    );
    vi.mocked(getExecutionMetrics).mockResolvedValue({
      source: "DOCKER_STATS",
      cpuUnit: "PERCENT_OF_ONE_CORE",
      memoryUnit: "BYTES",
      intervalSeconds: 5,
      capturing: true,
      hasMore: false,
      nextAfter: 2,
      components: [
        {
          key: producerKey,
          name: "Orders Producer",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: [
            { name: "requests", kind: "COUNTER", unit: null },
            { name: "errors", kind: "COUNTER", unit: null },
            { name: "tasks_published", kind: "COUNTER", unit: "tasks" },
            { name: "tasks_publish_failed", kind: "COUNTER", unit: "tasks" },
          ],
        },
        {
          key: brokerKey,
          name: "Tasks Broker",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: [
            { name: "messages_ready", kind: "GAUGE", unit: "messages" },
            { name: "messages_unacked", kind: "GAUGE", unit: "messages" },
            { name: "messages_published", kind: "COUNTER", unit: "messages" },
            { name: "messages_delivered", kind: "COUNTER", unit: "messages" },
          ],
        },
      ],
      samples: [
        {
          id: 1,
          componentKey: producerKey,
          at: "2026-11-29T18:00:00Z",
          cpuPercent: 4,
          memoryBytes: 1024,
          counters: {
            requests: 2,
            errors: 0,
            tasks_published: 2,
            tasks_publish_failed: 0,
          },
        },
        {
          id: 2,
          componentKey: producerKey,
          at: "2026-11-29T18:00:05Z",
          cpuPercent: 5,
          memoryBytes: 1024,
          counters: {
            requests: 5,
            errors: 0,
            tasks_published: 5,
            tasks_publish_failed: 0,
          },
        },
        {
          id: 3,
          componentKey: brokerKey,
          at: "2026-11-29T18:00:00Z",
          cpuPercent: 2,
          memoryBytes: 145_000_000,
          counters: {
            messages_ready: 2,
            messages_unacked: 0,
            messages_published: 2,
            messages_delivered: 0,
          },
        },
        {
          id: 4,
          componentKey: brokerKey,
          at: "2026-11-29T18:00:05Z",
          cpuPercent: 2,
          memoryBytes: 145_000_000,
          counters: {
            messages_ready: 5,
            messages_unacked: 0,
            messages_published: 5,
            messages_delivered: 0,
          },
        },
      ],
    });
    renderScenario();

    const producerNode = await screen.findByText("Orders Producer");
    fireEvent.click(producerNode);
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(inspector).toHaveTextContent("Publishes to → Tasks Broker");
    const producerCounters = await within(inspector).findByRole("figure", {
      name: "Counters",
    });
    expect(producerCounters).toHaveTextContent(
      "Tasks published5 tasks · 0.6/s",
    );
    expect(producerCounters).toHaveTextContent("Publish failures0 tasks · 0/s");

    const brokerNode = screen.getByRole("group", { name: /^Tasks Broker/ });
    fireEvent.click(within(brokerNode).getByText("Tasks Broker"));
    expect(inspector).toHaveTextContent(
      "Tasks published to Tasks Broker accumulate because no Worker consumes them",
    );
    expect(inspector).not.toHaveTextContent("No response yet");
    const brokerCounters = await within(inspector).findByRole("figure", {
      name: "Counters",
    });
    expect(brokerCounters.querySelector("time")?.getAttribute("datetime")).toBe(
      "2026-11-29T18:00:05Z",
    );
    expect(brokerCounters).toHaveTextContent("Messages ready5 messages");
    expect(brokerCounters).not.toHaveTextContent(/Messages ready5 messages ·/);
    expect(brokerCounters).toHaveTextContent("Messages unacked0 messages");
    expect(brokerCounters).toHaveTextContent(
      "Messages published5 messages · 0.6/s",
    );
    expect(brokerCounters).toHaveTextContent(
      "Messages delivered0 messages · 0/s",
    );
  });

  it("renders Worker consumer parameters, Consumes from dependency, and task outcome counters without HTTP response or individual worker controls", async () => {
    const brokerKey = "22222222-2222-4222-8222-222222222222";
    const workerKey = "33333333-3333-4333-8333-333333333333";
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue({ ...scenario, revision: 2 });
    vi.mocked(getComponentTemplates).mockResolvedValue({
      content: [httpService, rabbitmq, worker],
      page: { size: 100, number: 0, totalElements: 3, totalPages: 1 },
    });
    vi.mocked(getGraph).mockResolvedValue({
      revision: 2,
      components: [
        {
          key: brokerKey,
          templateKey: "rabbitmq",
          type: "RABBITMQ",
          name: "Tasks Broker",
          position: { x: 320, y: 100 },
          profile: "DEFAULT",
          parameters: {},
        },
        {
          key: workerKey,
          templateKey: "worker",
          type: "WORKER",
          name: "Orders Worker",
          position: { x: 560, y: 100 },
          profile: "CONSUMER",
          parameters: {
            processingMs: 150,
            failurePercent: 25,
            maxAttempts: 3,
          },
        },
      ],
      connections: [
        { sourceKey: workerKey, port: "queue", targetKey: brokerKey },
      ],
      workload: null,
      issues: [],
    });
    vi.mocked(getCurrentExecution).mockResolvedValue(
      execution({
        phase: "RUNNING",
        components: [
          {
            key: brokerKey,
            type: "RABBITMQ",
            name: "Tasks Broker",
            status: "HEALTHY",
            response: null,
          },
          {
            key: workerKey,
            type: "WORKER",
            name: "Orders Worker",
            status: "HEALTHY",
            response: null,
          },
        ],
      }),
    );
    vi.mocked(getExecutionMetrics).mockResolvedValue({
      source: "DOCKER_STATS",
      cpuUnit: "PERCENT_OF_ONE_CORE",
      memoryUnit: "BYTES",
      intervalSeconds: 5,
      capturing: true,
      hasMore: false,
      nextAfter: 2,
      components: [
        {
          key: workerKey,
          name: "Orders Worker",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: [
            { name: "tasks_completed", kind: "COUNTER", unit: "tasks" },
            { name: "tasks_retried", kind: "COUNTER", unit: "tasks" },
            { name: "tasks_failed", kind: "COUNTER", unit: "tasks" },
            { name: "processing_time_avg_ms", kind: "GAUGE", unit: "ms" },
          ],
        },
      ],
      samples: [
        {
          id: 1,
          componentKey: workerKey,
          at: "2026-12-06T10:00:00Z",
          cpuPercent: 3,
          memoryBytes: 120_000_000,
          counters: {
            tasks_completed: 4,
            tasks_retried: 2,
            tasks_failed: 1,
            processing_time_avg_ms: 152.4,
          },
        },
        {
          id: 2,
          componentKey: workerKey,
          at: "2026-12-06T10:00:05Z",
          cpuPercent: 4,
          memoryBytes: 121_000_000,
          counters: {
            tasks_completed: 9,
            tasks_retried: 4,
            tasks_failed: 2,
            processing_time_avg_ms: 151.8,
          },
        },
      ],
    });
    renderScenario();

    const workerNode = await screen.findByText("Orders Worker");
    fireEvent.click(workerNode);
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(inspector).toHaveTextContent("Consumes from → Tasks Broker");
    expect(inspector).not.toHaveTextContent("No response yet");
    expect(within(inspector).getByLabelText("Processing time")).toHaveValue(
      150,
    );
    expect(within(inspector).getByLabelText("Failure rate")).toHaveValue(25);
    expect(within(inspector).getByLabelText("Max attempts")).toHaveValue(3);
    expect(
      within(inspector).queryByRole("button", { name: /stop|restart|pause/i }),
    ).toBeNull();

    const workerCounters = await within(inspector).findByRole("figure", {
      name: "Counters",
    });
    expect(workerCounters).toHaveTextContent("Tasks completed9 tasks · 1/s");
    expect(workerCounters).toHaveTextContent("Tasks retried4 tasks · 0.4/s");
    expect(workerCounters).toHaveTextContent("Tasks failed2 tasks · 0.2/s");
    expect(workerCounters).toHaveTextContent("Avg processing time151.8 ms");
    expect(workerCounters).not.toHaveTextContent(
      /Avg processing time151\.8 ms ·/,
    );
  });

  it("keeps existing disabled-template nodes editable, connected, and workload-eligible using type contracts", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    vi.mocked(getGraph).mockResolvedValue(connectedGraph("CACHE_ASIDE"));
    // http-service is disabled so it is absent from the enabled catalogue, while contracts stay available.
    vi.mocked(getComponentTemplates).mockResolvedValue({
      content: [redis],
      page: { size: 100, number: 0, totalElements: 1, totalPages: 1 },
    });
    renderScenario();

    const apiNode = await screen.findByText("Orders API");
    expect(
      screen.queryByRole("button", { name: "Add HTTP Service" }),
    ).not.toBeInTheDocument();

    fireEvent.click(apiNode);
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(within(inspector).getByText("HTTP Service")).toBeInTheDocument();
    expect(
      within(inspector).getByText(/Disabled in catalogue/),
    ).toBeInTheDocument();
    expect(within(inspector).getByLabelText("Profile")).toHaveTextContent(
      "CACHE_ASIDE",
    );
    expect(within(inspector).getByLabelText("Response delay")).toHaveValue(0);
    expect(inspector).toHaveTextContent("Cache → orders-cache");

    // Disabled-template HTTP node still qualifies as a load target via its type contract.
    fireEvent.click(screen.getByRole("button", { name: "Load" }));
    fireEvent.click(screen.getByRole("button", { name: "Add load" }));
    expect(
      screen.getByText("Components that offer HTTP can receive this load."),
    ).toBeInTheDocument();
  });

  it("places Load Balancer under Networking, enables REPEATED_READ via backend intersection, and renders per-backend evidence", async () => {
    const lbKey = "11111111-1111-4111-8111-111111111111";
    const api1Key = "22222222-2222-4222-8222-222222222222";
    const api2Key = "33333333-3333-4333-8333-333333333333";
    const dbKey = "44444444-4444-4444-8444-444444444444";
    const cacheKey = "55555555-5555-4555-8555-555555555555";
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenario).mockResolvedValue(scenario);
    vi.mocked(getComponentTemplates).mockResolvedValue({
      content: [httpService, loadBalancer, postgresql, redis],
      page: { size: 100, number: 0, totalElements: 4, totalPages: 1 },
    });
    vi.mocked(getGraph).mockResolvedValue({
      revision: 3,
      components: [
        {
          key: lbKey,
          templateKey: "load-balancer",
          type: "LOAD_BALANCER",
          name: "edge-lb",
          position: { x: 0, y: 0 },
          profile: "ROUND_ROBIN",
          parameters: {
            healthCheckIntervalMs: 2000,
            unhealthyThreshold: 2,
            healthyThreshold: 2,
          },
        },
        {
          key: api1Key,
          templateKey: "http-service",
          type: "HTTP_SERVICE",
          name: "api-1",
          position: { x: 260, y: -80 },
          profile: "CACHE_ASIDE",
          parameters: { responseDelayMs: 0 },
        },
        {
          key: api2Key,
          templateKey: "http-service",
          type: "HTTP_SERVICE",
          name: "api-2",
          position: { x: 260, y: 80 },
          profile: "CACHE_ASIDE",
          parameters: { responseDelayMs: 0 },
        },
        {
          key: dbKey,
          templateKey: "postgresql",
          type: "POSTGRESQL",
          name: "shared-db",
          position: { x: 520, y: -80 },
          profile: "DEFAULT",
          parameters: {},
        },
        {
          key: cacheKey,
          templateKey: "redis",
          type: "REDIS",
          name: "shared-cache",
          position: { x: 520, y: 80 },
          profile: "DEFAULT",
          parameters: {},
        },
      ],
      connections: [
        { sourceKey: lbKey, port: "backends", targetKey: api1Key },
        { sourceKey: lbKey, port: "backends", targetKey: api2Key },
        { sourceKey: api1Key, port: "database", targetKey: dbKey },
        { sourceKey: api1Key, port: "cache", targetKey: cacheKey },
        { sourceKey: api2Key, port: "database", targetKey: dbKey },
        { sourceKey: api2Key, port: "cache", targetKey: cacheKey },
      ],
      workload: {
        targetKey: lbKey,
        profile: "REPEATED_READ",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 30,
          datasetSize: 10,
        },
        seed: 7,
      },
      issues: [],
    });
    vi.mocked(getCurrentExecution).mockResolvedValue({
      id: 42,
      scenarioId: 10,
      scenarioRevision: 3,
      phase: "RUNNING",
      stopCause: null,
      outcome: null,
      failureReason: null,
      cleanupFailures: 0,
      cleanupError: null,
      cleanupRetryNeeded: false,
      createdAt: "2026-12-08T10:00:00Z",
      deadlineAt: "2026-12-08T10:30:00Z",
      secondsLeft: 1700,
      interruptedAt: null,
      interruptedPhase: null,
      releasedAt: null,
      components: [
        {
          key: lbKey,
          name: "edge-lb",
          type: "LOAD_BALANCER",
          status: "HEALTHY",
          response: '{"component":"api-2"}',
        },
        {
          key: api1Key,
          name: "api-1",
          type: "HTTP_SERVICE",
          status: "EXITED",
          response: null,
        },
        {
          key: api2Key,
          name: "api-2",
          type: "HTTP_SERVICE",
          status: "HEALTHY",
          response: '{"component":"api-2"}',
        },
      ],
      workload: {
        targetKey: lbKey,
        profile: "REPEATED_READ",
        contractVersion: 1,
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 30,
          datasetSize: 10,
        },
        seed: 7,
        completed: null,
        summary: null,
        summaryCollectedAt: null,
      },
    });
    vi.mocked(getExecutionMetrics).mockResolvedValue({
      source: "DOCKER_STATS",
      cpuUnit: "PERCENT_OF_ONE_CORE",
      memoryUnit: "BYTES",
      intervalSeconds: 5,
      capturing: true,
      hasMore: false,
      nextAfter: 2,
      components: [
        {
          key: lbKey,
          name: "edge-lb",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: [
            { name: "requests", kind: "COUNTER", unit: null },
            { name: "active_backends", kind: "GAUGE", unit: null },
            {
              name: `backend:${api1Key}:requests`,
              kind: "COUNTER",
              unit: null,
              subject: api1Key,
              subjectLabel: "api-1",
            },
            {
              name: `backend:${api1Key}:up`,
              kind: "GAUGE",
              unit: "state",
              subject: api1Key,
              subjectLabel: "api-1",
            },
            {
              name: `backend:${api2Key}:requests`,
              kind: "COUNTER",
              unit: null,
              subject: api2Key,
              subjectLabel: "api-2",
            },
            {
              name: `backend:${api2Key}:up`,
              kind: "GAUGE",
              unit: "state",
              subject: api2Key,
              subjectLabel: "api-2",
            },
          ],
        },
      ],
      samples: [
        {
          id: 1,
          componentKey: lbKey,
          at: "2026-12-08T10:00:00Z",
          cpuPercent: 1,
          memoryBytes: 24_000_000,
          counters: {
            requests: 20,
            active_backends: 2,
            [`backend:${api1Key}:requests`]: 10,
            [`backend:${api1Key}:up`]: 1,
            [`backend:${api2Key}:requests`]: 10,
            [`backend:${api2Key}:up`]: 1,
          },
        },
        {
          id: 2,
          componentKey: lbKey,
          at: "2026-12-08T10:00:05Z",
          cpuPercent: 1,
          memoryBytes: 24_000_000,
          counters: {
            requests: 45,
            active_backends: 1,
            [`backend:${api1Key}:requests`]: 10,
            [`backend:${api1Key}:up`]: 0,
            [`backend:${api2Key}:requests`]: 35,
            [`backend:${api2Key}:up`]: 1,
          },
        },
      ],
    });
    renderScenario();

    const networkingGroup = await screen.findByRole("region", {
      name: "Networking",
    });
    expect(
      within(networkingGroup).getByRole("button", {
        name: "Add Load Balancer",
      }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText("edge-lb"));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(inspector).toHaveTextContent("Backends → api-1");
    expect(inspector).toHaveTextContent("Backends → api-2");
    expect(
      within(inspector).getByLabelText("Health check interval"),
    ).toHaveValue(2000);

    const lbCounters = await within(inspector).findByRole("figure", {
      name: "Counters",
    });
    expect(lbCounters).toHaveTextContent("Requests45 · 5/s");
    expect(lbCounters).toHaveTextContent("Active backends1");

    const lbBackends = await within(inspector).findByRole("figure", {
      name: "Backends",
    });
    expect(lbBackends).toHaveTextContent("api-1DOWN10 · 0/s");
    expect(lbBackends).toHaveTextContent("api-2UP35 · 5/s");
  });

  it("manages inspector keyboard focus, preserves typed details on Escape, and respects open Select popups", async () => {
    renderScenario();
    const loadButton = await screen.findByRole("button", { name: "Load" });
    loadButton.focus();
    fireEvent.click(loadButton);

    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    await waitFor(() => expect(inspector).toHaveFocus());

    // Pressing Escape inside the inspector closes it and returns focus to the triggering button.
    fireEvent.keyDown(inspector, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Inspector" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(loadButton).toHaveFocus());

    // Opening Details keeps focus on the auto-focused Name input and Escape inside textarea preserves typed text.
    const detailsButton = screen.getByRole("button", { name: "Details" });
    detailsButton.focus();
    fireEvent.click(detailsButton);
    const detailsInspector = screen.getByRole("complementary", {
      name: "Inspector",
    });
    const descriptionField =
      within(detailsInspector).getByLabelText("Description");
    fireEvent.change(descriptionField, {
      target: { value: "Unsaved note kept on Escape" },
    });
    fireEvent.keyDown(descriptionField, { key: "Escape" });
    expect(
      screen.getByRole("complementary", { name: "Inspector" }),
    ).toBeInTheDocument();
    expect(descriptionField).toHaveValue("Unsaved note kept on Escape");

    // Clicking Close restores focus back to Details button (never orphaned on document.body).
    fireEvent.click(
      within(detailsInspector).getByRole("button", { name: "Close details" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Inspector" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(detailsButton).toHaveFocus());

    // With a Base UI Select popup open inside NodeInspector, Escape closes the popup without closing the inspector.
    fireEvent.click(screen.getByRole("button", { name: "Add HTTP Service" }));
    const nodeInspector = screen.getByRole("complementary", {
      name: "Inspector",
    });
    const profileTrigger = within(nodeInspector).getByLabelText("Profile");
    fireEvent.click(profileTrigger);
    expect(
      await screen.findByRole("option", { name: "CACHE_ASIDE" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(profileTrigger, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("option", { name: "CACHE_ASIDE" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("complementary", { name: "Inspector" }),
    ).toBeInTheDocument();

    // Opening Load, then selecting a node directly, then closing focuses the node rather than the stale Load button.
    loadButton.focus();
    fireEvent.click(loadButton);
    const addedNode = document.querySelector<HTMLElement>(".react-flow__node")!;
    fireEvent.click(addedNode);
    const reopenedNodeInspector = screen.getByRole("complementary", {
      name: "Inspector",
    });
    fireEvent.click(
      within(reopenedNodeInspector).getByRole("button", {
        name: "Close configuration",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Inspector" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(addedNode).toHaveFocus());
    expect(loadButton).not.toHaveFocus();

    // Deleting a selected component via the inspector restores focus to the canvas area rather than document.body.
    fireEvent.click(addedNode);
    const deleteInspector = screen.getByRole("complementary", {
      name: "Inspector",
    });
    fireEvent.click(
      within(deleteInspector).getByRole("button", {
        name: "Delete component",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Inspector" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });
});
