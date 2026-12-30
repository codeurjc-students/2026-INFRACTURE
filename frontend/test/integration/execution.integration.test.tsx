import { renderHook, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  deactivateAdminUser,
  getAdminUser,
  reactivateAdminUser,
} from "~/features/admin/api/admin-user-service";
import { getCurrentUser, login } from "~/features/auth/api/auth-service";
import {
  getExecutionDetail,
  getExecutionEventPage,
  getExecutionHistory,
} from "~/features/execution-history/api/execution-history-service";
import {
  deleteScenario,
  getScenarioDeletions,
  getAllScenarios,
  updateScenario,
} from "~/features/projects/api/scenario-service";
import {
  endExecutionFault,
  executionEventsUrl,
  getCurrentExecution,
  getExecutionMetrics,
  requestComponentFault,
  runScenario,
  stopExecution,
} from "~/features/scenario-canvas/api/execution-service";
import { getWorkloadProfiles } from "~/features/component-catalogue/api/workload-profile-service";
import { getGraph, saveGraph } from "~/features/scenario-canvas/api/graph-service";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import { useExecutionEvents } from "~/features/scenario-canvas/use-execution-events";
import { clientAction as createAction } from "~/routes/new-project";
import { clientAction as createScenarioAction } from "~/routes/new-scenario";
import { clientAction as registerAction } from "~/routes/register";
import { clientLoader as scenarioLoader } from "~/routes/scenario";
import { HttpError } from "~/shared/api/api-fetch";

// The integration-test profile uses a RuntimeEngine that waits for Stop instead of starting Docker,
// so the test still ends with a released execution: the instance admits one execution at a time.
const nodeFetch = globalThis.fetch;
const cookies = new Map<string, string>();
const suffix = Date.now().toString(36);

const HTTP_COMMON: Record<string, number> = {
  responseDelayMs: 0,
  responseJitterMs: 0,
  maxConcurrentRequests: 20,
  errorRatePercent: 0,
};
const CACHE_PARAMS: Record<string, number> = {
  ...HTTP_COMMON,
  cacheTtlSeconds: 60,
};
const PG_PARAMS: Record<string, number> = { queryDelayMs: 0 };

function account(name: string) {
  return {
    username: `${name}_${suffix}`,
    displayName: `Projects ${name}`,
    email: `${name}.${suffix}@example.test`,
    password: "A secure integration password 2026!",
  };
}

beforeAll(() => {
  // Node has no cookie jar: keep the session and CSRF cookies between requests.
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (cookies.size > 0) {
        headers.set(
          "Cookie",
          [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        );
      }
      const response = await nodeFetch(
        new URL(String(input), window.location.origin),
        { ...init, headers },
      );
      for (const setCookie of response.headers.getSetCookie()) {
        const pair = setCookie.split(";")[0];
        const name = pair.slice(0, pair.indexOf("="));
        const value = pair.slice(pair.indexOf("=") + 1);
        if (value) cookies.set(name, value);
        else cookies.delete(name);
        if (!/httponly/i.test(setCookie)) document.cookie = setCookie;
      }
      return response;
    },
  );
});

let projectId = "";
let scenarioId = "";
let current: ExecutionDTO | null = null;

// Waits for the reconciler to clean up and release the execution.
async function released(targetScenarioId = scenarioId) {
  for (let attempt = 0; attempt < 90; attempt++) {
    current = await getCurrentExecution(projectId, targetScenarioId);
    if (current?.phase === "RELEASED") return current;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("The execution was not released within 3 minutes");
}

afterAll(async () => {
  // A failed assertion must not leave containers behind or the instance reserved.
  if (current && current.phase !== "RELEASED") {
    await stopExecution(projectId, scenarioId, current.id).catch(() => null);
    await released().catch(() => null);
  }
  vi.unstubAllGlobals();
});

// Reads a whole event stream with the session cookies and splits it into its messages.
async function events(url: string) {
  const response = await fetch(url, {
    headers: { Accept: "text/event-stream" },
  });
  expect(response.status).toBe(200);
  return (await response.text())
    .split("\n\n")
    .filter((message) => message.trim())
    .map((message) => {
      const fields = Object.fromEntries(
        message.split("\n").map((line) => {
          const colon = line.indexOf(":");
          return [line.slice(0, colon), line.slice(colon + 1)];
        }),
      );
      return {
        id: Number(fields.id),
        event: fields.event,
        data: JSON.parse(fields.data),
      };
    });
}

const RECONNECTION_MS = 100;

// Node has no EventSource. This one follows the same rules over the real connection: it reconnects after any
// stream that ends, with the last id it received, until the page closes it.
class HttpEventSource extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static latest: HttpEventSource;

  readyState = HttpEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  connections = 0;
  private lastEventId = "";
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  constructor(private readonly url: string) {
    super();
    HttpEventSource.latest = this;
    void this.connect();
  }

  private async connect() {
    while (this.readyState !== HttpEventSource.CLOSED) {
      this.connections++;
      const response = await fetch(this.url, {
        headers: {
          Accept: "text/event-stream",
          ...(this.lastEventId && { "Last-Event-ID": this.lastEventId }),
        },
      });
      if (!response.ok) {
        this.readyState = HttpEventSource.CLOSED;
        this.onerror?.();
        return;
      }
      this.readyState = HttpEventSource.OPEN;
      this.onopen?.();
      this.reader = response.body!.getReader();
      await this.read(this.reader);
      if (this.readyState === HttpEventSource.OPEN) {
        this.readyState = HttpEventSource.CONNECTING;
        this.onerror?.();
        await new Promise((resolve) => setTimeout(resolve, RECONNECTION_MS));
      }
    }
  }

  private async read(reader: ReadableStreamDefaultReader<Uint8Array>) {
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      text += decoder.decode(value, { stream: true });
      const messages = text.split("\n\n");
      text = messages.pop()!;
      for (const message of messages) {
        if (this.readyState === HttpEventSource.CLOSED) return;
        this.deliver(message);
      }
    }
  }

  private deliver(message: string) {
    const field = (name: string) =>
      message
        .split("\n")
        .find((line) => line.startsWith(`${name}:`))
        ?.slice(name.length + 1);
    this.lastEventId = field("id") ?? this.lastEventId;
    const type = field("event");
    if (type) {
      this.dispatchEvent(
        new MessageEvent(type, {
          data: field("data"),
          lastEventId: this.lastEventId,
        }),
      );
    }
  }

  // The network drops: the stream ends without the page asking for it.
  cut() {
    void this.reader?.cancel();
  }

  close() {
    this.readyState = HttpEventSource.CLOSED;
    void this.reader?.cancel();
  }
}

// Follows an execution as Live and Design do.
function follow(executionId: number, initialCursor = 0) {
  const received: number[] = [];
  const resets: (string | undefined)[] = [];
  vi.stubGlobal("EventSource", HttpEventSource);
  renderHook(() =>
    useExecutionEvents(projectId, scenarioId, executionId, () => {}, {
      initialCursor,
      onEvent: (event) => received.push(event.id),
      onReset: (snapshot) => resets.push(snapshot.phase),
    }),
  );
  return { received, resets, source: HttpEventSource.latest };
}

// Closed by the page, and still so once the browser would have reconnected.
async function expectClosedForGood(source: HttpEventSource, connections = 1) {
  await waitFor(
    () => expect(source.readyState).toBe(HttpEventSource.CLOSED),
    { timeout: 10_000 },
  );
  await new Promise((resolve) => setTimeout(resolve, 5 * RECONNECTION_MS));
  expect(source.connections).toBe(connections);
}

function submit(path: string, fields: Record<string, string>) {
  const body = new FormData();
  Object.entries(fields).forEach(([name, value]) => body.set(name, value));
  return {
    request: new Request(new URL(path, window.location.origin), {
      method: "POST",
      body,
    }),
  };
}

async function signUp(name: string) {
  const registered = await registerAction(
    submit("/register", account(name)) as never,
  );
  expect((registered as Response).headers.get("Location")).toBe(
    "/account/verify-email",
  );
}

async function create(name: string, description = "") {
  const created = (await createAction(
    submit("/projects/new", { name, description }) as never,
  )) as Response;
  const location = created.headers.get("Location")!;
  expect(location).toMatch(/^\/projects\/\d+$/);
  return location.split("/").pop()!;
}

async function createScenario(projectId: string, name: string) {
  const created = (await createScenarioAction({
    ...submit(`/projects/${projectId}/scenarios/new`, {
      name,
      description: "",
    }),
    params: { projectId },
  } as never)) as Response;
  const location = created.headers.get("Location")!;
  expect(location).toMatch(
    new RegExp(`^/projects/${projectId}/scenarios/\\d+$`),
  );
  return location.split("/").pop()!;
}

describe("execution client against the real API", () => {
  it("runs the saved revision, keeps the scenario read-only and stops it", async () => {
    await signUp("runner");
    projectId = await create("Run lab");
    scenarioId = await createScenario(projectId, "Stateless");
    const graph = {
      revision: 1,
      components: [
        {
          key: crypto.randomUUID(),
          templateKey: "http-service",
          name: "orders-api",
          position: { x: 0, y: 0 },
          profile: "STATELESS",
          parameters: HTTP_COMMON,
        },
      ],
      connections: [],
      workload: null,
    };
    const saved = await saveGraph(projectId, scenarioId, graph);
    await expect(
      getCurrentExecution(projectId, scenarioId),
    ).resolves.toBeNull();

    current = await runScenario(projectId, scenarioId, saved.revision);
    expect(current).toMatchObject({
      scenarioRevision: saved.revision,
      stopCause: null,
      // The deadline is set only once every node is healthy.
      deadlineAt: null,
      secondsLeft: null,
      interruptedAt: null,
      interruptedPhase: null,
      components: [{ name: "orders-api", type: "HTTP_SERVICE" }],
    });
    const again = await runScenario(projectId, scenarioId, saved.revision);
    expect(again.id).toBe(current.id);
    await expect(
      scenarioLoader({ params: { projectId, scenarioId } } as never),
    ).resolves.toMatchObject({ execution: { id: current.id } });

    const edit = await saveGraph(projectId, scenarioId, {
      ...graph,
      revision: saved.revision,
    }).catch((caught: unknown) => caught);
    expect(edit).toBeInstanceOf(HttpError);
    expect(edit).toMatchObject({ status: 409 });

    // The test engine waits for Stop and never starts nodes, so the series is real but empty.
    await expect(
      getExecutionMetrics(projectId, scenarioId, current.id),
    ).resolves.toMatchObject({
      source: "DOCKER_STATS",
      cpuUnit: "PERCENT_OF_ONE_CORE",
      memoryUnit: "BYTES",
      intervalSeconds: 5,
      hasMore: false,
      components: [
        {
          key: current.components[0].key,
          name: "orders-api",
          cpuLimitPercent: 50,
          memoryLimitBytes: 384 * 1024 * 1024,
          counters: expect.arrayContaining([
            { name: "requests", kind: "COUNTER", unit: null },
            { name: "errors", kind: "COUNTER", unit: null },
          ]),
        },
      ],
      samples: [],
    });
    const unknownExecution = await getExecutionMetrics(
      projectId,
      scenarioId,
      current.id + 1000,
    ).catch((caught: unknown) => caught);
    expect(unknownExecution).toBeInstanceOf(HttpError);
    expect(unknownExecution).toMatchObject({ status: 404 });

    const live = follow(current.id);
    await waitFor(() => expect(live.received).not.toHaveLength(0), {
      timeout: 10_000,
    });
    live.source.cut();
    current = await stopExecution(projectId, scenarioId, current.id);
    expect(current).toMatchObject({
      stopCause: "STOP_REQUESTED",
      cleanupFailures: 0,
      cleanupError: null,
      cleanupRetryNeeded: false,
    });
    await expect(released()).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
      cleanupFailures: 0,
    });
    await expect(
      saveGraph(projectId, scenarioId, { ...graph, revision: saved.revision }),
    ).resolves.toMatchObject({ revision: saved.revision + 1 });

    // Another tab saved since: the old revision no longer runs and nothing new starts.
    const stale = await runScenario(
      projectId,
      scenarioId,
      saved.revision,
    ).catch((caught: unknown) => caught);
    expect(stale).toBeInstanceOf(HttpError);
    expect(stale).toMatchObject({ status: 409 });
    await expect(
      getCurrentExecution(projectId, scenarioId),
    ).resolves.toMatchObject({ id: current.id, phase: "RELEASED" });

    // The stream of a released execution sends its whole history and ends, so the body is complete.
    const history = await events(
      executionEventsUrl(projectId, scenarioId, current.id),
    );
    expect(
      history
        .filter((message) => message.event === "event")
        .map((message) => message.data.phase ?? message.data.cause),
    ).toEqual(expect.arrayContaining(["RESERVED", "STOP_REQUESTED", "RELEASED"]));
    expect(history.at(-1)?.data).toMatchObject({
      executionId: current.id,
      type: "PHASE",
      phase: "RELEASED",
    });
    const resumed = await events(
      executionEventsUrl(projectId, scenarioId, current.id, history[0].id),
    );
    expect(resumed.map((message) => message.id)).toEqual(
      history.slice(1).map((message) => message.id),
    );

    // The page that followed the run through a cut got the same events, once each and in order.
    await expectClosedForGood(live.source, 2);
    expect(live.received).toEqual(history.map((message) => message.id));
    expect(live.resets).toEqual([]);

    // Opened again with nothing left to receive, the stream says that the run is over.
    const caughtUp = follow(current.id, history.at(-1)!.id);
    await expectClosedForGood(caughtUp.source);
    expect(caughtUp.received).toEqual([]);
    expect(caughtUp.resets).toEqual(["RELEASED"]);
  }, 240_000);

  it("saves, runs and queries a REPEATED_READ workload against DATABASE_CRUD", async () => {
    const profiles = await getWorkloadProfiles();
    expect(profiles.map((profile) => profile.name)).toEqual([
      "CONSTANT_HTTP",
      "REPEATED_READ",
      "WEIGHTED_CRUD",
      "TASK_PRODUCER",
    ]);
    const ordersKey = crypto.randomUUID();
    const databaseKey = crypto.randomUUID();
    scenarioId = await createScenario(projectId, "Repeated read");
    const savedCrud = await saveGraph(projectId, scenarioId, {
      revision: 1,
      components: [
        {
          key: ordersKey,
          templateKey: "http-service",
          name: "orders-api",
          position: { x: 0, y: 0 },
          profile: "DATABASE_CRUD",
          parameters: HTTP_COMMON,
        },
        {
          key: databaseKey,
          templateKey: "postgresql",
          name: "orders-db",
          position: { x: 300, y: 0 },
          profile: "DEFAULT",
          parameters: PG_PARAMS,
        },
      ],
      connections: [
        { sourceKey: ordersKey, port: "database", targetKey: databaseKey },
      ],
      workload: {
        targetKey: ordersKey,
        profile: "REPEATED_READ",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 30,
          datasetSize: 10,
        },
        seed: 42,
      },
    });
    expect(savedCrud.issues).toEqual([]);
    const reloaded = await getGraph(projectId, scenarioId);
    expect(reloaded.workload).toEqual({
      targetKey: ordersKey,
      profile: "REPEATED_READ",
      parameters: {
        requestsPerSecond: 5,
        virtualUsers: 2,
        durationSeconds: 30,
        datasetSize: 10,
      },
      seed: 42,
      position: null,
    });

    current = await runScenario(projectId, scenarioId, savedCrud.revision);
    expect(current.components.map((component) => component.key)).toEqual([
      ordersKey,
      databaseKey,
    ]);
    const dbPlanNode = current.plan?.nodes.find(
      (node) => node.key === databaseKey,
    ) as { container: { storage?: unknown } } | undefined;
    expect(dbPlanNode?.container.storage).toEqual([
      { path: "/var/lib/postgresql", kind: "PERSISTENT" },
      { path: "/var/run/postgresql", kind: "EPHEMERAL" },
    ]);
    expect(current.workload).toMatchObject({
      targetKey: ordersKey,
      profile: "REPEATED_READ",
      parameters: {
        requestsPerSecond: 5,
        virtualUsers: 2,
        durationSeconds: 30,
        datasetSize: 10,
      },
      seed: 42,
    });
    await expect(
      getCurrentExecution(projectId, scenarioId),
    ).resolves.toMatchObject({
      id: current.id,
      workload: {
        profile: "REPEATED_READ",
        parameters: { datasetSize: 10 },
        seed: 42,
      },
    });

    current = await stopExecution(projectId, scenarioId, current.id);
    await expect(released(scenarioId)).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
    });
  }, 240_000);

  it("serializes WEIGHTED_CRUD, surfaces WEIGHTS_MUST_SUM_100, and reserves a valid run with contractVersion", async () => {
    const ordersKey = crypto.randomUUID();
    const databaseKey = crypto.randomUUID();
    scenarioId = await createScenario(projectId, "Weighted CRUD");
    const components = [
      {
        key: ordersKey,
        templateKey: "http-service",
        name: "orders-api",
        position: { x: 0, y: 0 },
        profile: "DATABASE_CRUD",
        parameters: HTTP_COMMON,
      },
      {
        key: databaseKey,
        templateKey: "postgresql",
        name: "orders-db",
        position: { x: 300, y: 0 },
        profile: "DEFAULT",
        parameters: PG_PARAMS,
      },
    ];
    const connections = [
      { sourceKey: ordersKey, port: "database", targetKey: databaseKey },
    ];

    const invalid = await saveGraph(projectId, scenarioId, {
      revision: 1,
      components,
      connections,
      workload: {
        targetKey: ordersKey,
        profile: "WEIGHTED_CRUD",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 30,
          datasetSize: 10,
          readWeight: 50,
          createWeight: 20,
          updateWeight: 20,
        },
        seed: 42,
      },
    });
    expect(invalid.issues).toContainEqual(
      expect.objectContaining({
        code: "WEIGHTS_MUST_SUM_100",
        field: null,
      }),
    );

    const rejectedRun = await runScenario(
      projectId,
      scenarioId,
      invalid.revision,
    ).catch((caught: unknown) => caught);
    expect(rejectedRun).toBeInstanceOf(HttpError);
    expect(rejectedRun).toMatchObject({ status: 422 });

    const valid = await saveGraph(projectId, scenarioId, {
      revision: invalid.revision,
      components,
      connections,
      workload: {
        targetKey: ordersKey,
        profile: "WEIGHTED_CRUD",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 30,
          datasetSize: 10,
          readWeight: 60,
          createWeight: 20,
          updateWeight: 20,
        },
        seed: 42,
      },
    });
    expect(valid.issues).toEqual([]);

    current = await runScenario(projectId, scenarioId, valid.revision);
    expect(current.workload).toMatchObject({
      targetKey: ordersKey,
      profile: "WEIGHTED_CRUD",
      contractVersion: 2,
      parameters: {
        readWeight: 60,
        createWeight: 20,
        updateWeight: 20,
        datasetSize: 10,
      },
      seed: 42,
    });

    current = await stopExecution(projectId, scenarioId, current.id);
    await expect(released(scenarioId)).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
    });
  }, 240_000);

  it("configures CACHE_ASIDE with Redis and PostgreSQL, declares cache counters on HTTP only, and stops cleanly", async () => {
    await signUp("cacheaside");
    projectId = await create("Cache lab");
    scenarioId = await createScenario(projectId, "Cache aside");
    const ordersKey = crypto.randomUUID();
    const cacheKey = crypto.randomUUID();
    const dbKey = crypto.randomUUID();

    const saved = await saveGraph(projectId, scenarioId, {
      revision: 1,
      components: [
        {
          key: ordersKey,
          templateKey: "http-service",
          name: "orders-api",
          position: { x: 0, y: 0 },
          profile: "CACHE_ASIDE",
          parameters: CACHE_PARAMS,
        },
        {
          key: cacheKey,
          templateKey: "redis",
          name: "orders-cache",
          position: { x: 250, y: -80 },
          profile: "DEFAULT",
          parameters: {},
        },
        {
          key: dbKey,
          templateKey: "postgresql",
          name: "orders-db",
          position: { x: 250, y: 80 },
          profile: "DEFAULT",
          parameters: PG_PARAMS,
        },
      ],
      connections: [
        { sourceKey: ordersKey, port: "cache", targetKey: cacheKey },
        { sourceKey: ordersKey, port: "database", targetKey: dbKey },
      ],
      workload: {
        targetKey: ordersKey,
        profile: "REPEATED_READ",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 30,
          datasetSize: 10,
        },
        seed: 42,
      },
    });
    expect(saved.issues).toEqual([]);

    current = await runScenario(projectId, scenarioId, saved.revision);
    expect(current.components.map((component) => component.key)).toEqual([
      ordersKey,
      cacheKey,
      dbKey,
    ]);
    const cachePlanNode = current.plan?.nodes.find(
      (node) => node.key === cacheKey,
    ) as { container: { storage?: unknown } } | undefined;
    const dbPlanNode = current.plan?.nodes.find(
      (node) => node.key === dbKey,
    ) as { container: { storage?: unknown } } | undefined;
    expect(cachePlanNode?.container.storage).toEqual([]);
    expect(dbPlanNode?.container.storage).toEqual([
      { path: "/var/lib/postgresql", kind: "PERSISTENT" },
      { path: "/var/run/postgresql", kind: "EPHEMERAL" },
    ]);
    await expect(
      getExecutionMetrics(projectId, scenarioId, current.id),
    ).resolves.toMatchObject({
      components: expect.arrayContaining([
        expect.objectContaining({
          key: ordersKey,
          name: "orders-api",
          counters: expect.arrayContaining([
            { name: "requests", kind: "COUNTER", unit: null },
            { name: "errors", kind: "COUNTER", unit: null },
            { name: "cache_hits", kind: "COUNTER", unit: null },
            { name: "cache_misses", kind: "COUNTER", unit: null },
            { name: "cache_errors", kind: "COUNTER", unit: null },
            { name: "database_queries", kind: "COUNTER", unit: null },
          ]),
        }),
        expect.objectContaining({
          key: cacheKey,
          name: "orders-cache",
          counters: [],
        }),
        expect.objectContaining({
          key: dbKey,
          name: "orders-db",
          counters: [],
        }),
      ]),
    });

    current = await stopExecution(projectId, scenarioId, current.id);
    await expect(released(scenarioId)).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
    });
  }, 240_000);

  it("saves QUEUE_PRODUCER connected to RabbitMQ with NO_CONSUMER warning, exposes gauge descriptors, and stops cleanly", async () => {
    await signUp("queueprod");
    projectId = await create("Queue lab");
    scenarioId = await createScenario(projectId, "Queue producer");
    const ordersKey = crypto.randomUUID();
    const brokerKey = crypto.randomUUID();

    const saved = await saveGraph(projectId, scenarioId, {
      revision: 1,
      components: [
        {
          key: ordersKey,
          templateKey: "http-service",
          name: "orders-producer",
          position: { x: 0, y: 0 },
          profile: "QUEUE_PRODUCER",
          parameters: HTTP_COMMON,
        },
        {
          key: brokerKey,
          templateKey: "rabbitmq",
          name: "tasks-broker",
          position: { x: 250, y: 0 },
          profile: "DEFAULT",
          parameters: {},
        },
      ],
      connections: [
        { sourceKey: ordersKey, port: "queue", targetKey: brokerKey },
      ],
      workload: null,
    });
    expect(saved.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: "WARNING",
          code: "NO_CONSUMER",
          target: { kind: "COMPONENT", key: brokerKey },
        }),
      ]),
    );

    current = await runScenario(projectId, scenarioId, saved.revision);
    expect(current.components.map((component) => component.key)).toEqual([
      ordersKey,
      brokerKey,
    ]);
    const brokerPlanNode = current.plan?.nodes.find(
      (node) => node.key === brokerKey,
    ) as { container: { storage?: unknown } } | undefined;
    expect(brokerPlanNode?.container.storage).toEqual([
      { path: "/var/lib/rabbitmq", kind: "PERSISTENT" },
    ]);
    await expect(
      getExecutionMetrics(projectId, scenarioId, current.id),
    ).resolves.toMatchObject({
      components: expect.arrayContaining([
        expect.objectContaining({
          key: ordersKey,
          name: "orders-producer",
          counters: expect.arrayContaining([
            { name: "requests", kind: "COUNTER", unit: null },
            { name: "errors", kind: "COUNTER", unit: null },
            { name: "tasks_published", kind: "COUNTER", unit: "tasks" },
            { name: "tasks_publish_failed", kind: "COUNTER", unit: "tasks" },
          ]),
        }),
        expect.objectContaining({
          key: brokerKey,
          name: "tasks-broker",
          counters: expect.arrayContaining([
            { name: "messages_ready", kind: "GAUGE", unit: "messages" },
            { name: "messages_unacked", kind: "GAUGE", unit: "messages" },
            { name: "messages_published", kind: "COUNTER", unit: "messages" },
            { name: "messages_delivered", kind: "COUNTER", unit: "messages" },
          ]),
        }),
      ]),
    });

    current = await stopExecution(projectId, scenarioId, current.id);
    await expect(released(scenarioId)).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
    });
  }, 240_000);

  it("configures TASK_PRODUCER against QUEUE_PRODUCER, rejects RabbitMQ target, and runs with NO_CONSUMER warning", async () => {
    await signUp("taskprod");
    projectId = await create("Task load lab");
    scenarioId = await createScenario(projectId, "Task producer load");
    const ordersKey = crypto.randomUUID();
    const brokerKey = crypto.randomUUID();
    const components = [
      {
        key: ordersKey,
        templateKey: "http-service",
        name: "tasks-api",
        position: { x: 0, y: 0 },
        profile: "QUEUE_PRODUCER",
        parameters: HTTP_COMMON,
      },
      {
        key: brokerKey,
        templateKey: "rabbitmq",
        name: "tasks-broker",
        position: { x: 250, y: 0 },
        profile: "DEFAULT",
        parameters: {} as Record<string, number>,
      },
    ];
    const connections = [
      { sourceKey: ordersKey, port: "queue", targetKey: brokerKey },
    ];

    const invalid = await saveGraph(projectId, scenarioId, {
      revision: 1,
      components,
      connections,
      workload: {
        targetKey: brokerKey,
        profile: "TASK_PRODUCER",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 30,
        },
        seed: 42,
      },
    });
    expect(invalid.issues).toContainEqual(
      expect.objectContaining({
        code: "CAPABILITY_MISMATCH",
        field: "targetKey",
      }),
    );

    const rejectedRun = await runScenario(
      projectId,
      scenarioId,
      invalid.revision,
    ).catch((caught: unknown) => caught);
    expect(rejectedRun).toBeInstanceOf(HttpError);
    expect(rejectedRun).toMatchObject({ status: 422 });

    const valid = await saveGraph(projectId, scenarioId, {
      revision: invalid.revision,
      components,
      connections,
      workload: {
        targetKey: ordersKey,
        profile: "TASK_PRODUCER",
        parameters: {
          requestsPerSecond: 5,
          virtualUsers: 2,
          durationSeconds: 30,
        },
        seed: 42,
      },
    });
    expect(valid.issues).toEqual([
      expect.objectContaining({
        severity: "WARNING",
        code: "NO_CONSUMER",
        target: { kind: "COMPONENT", key: brokerKey },
      }),
    ]);

    current = await runScenario(projectId, scenarioId, valid.revision);
    expect(current.workload).toMatchObject({
      targetKey: ordersKey,
      profile: "TASK_PRODUCER",
      contractVersion: 1,
      parameters: {
        requestsPerSecond: 5,
        virtualUsers: 2,
        durationSeconds: 30,
      },
      seed: 42,
    });
    await expect(
      getCurrentExecution(projectId, scenarioId),
    ).resolves.toMatchObject({
      id: current.id,
      workload: {
        profile: "TASK_PRODUCER",
        contractVersion: 1,
        seed: 42,
      },
    });

    current = await stopExecution(projectId, scenarioId, current.id);
    await expect(released(scenarioId)).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
    });
  }, 240_000);

  it("configures a Worker consumer with optional PostgreSQL or Redis result stores, rejects multiple stores, and exposes conditional result metrics", async () => {
    const ordersKey = crypto.randomUUID();
    const brokerKey = crypto.randomUUID();
    const workerKey = crypto.randomUUID();
    const dbKey = crypto.randomUUID();
    const cacheKey = crypto.randomUUID();
    const loaded = await scenarioLoader({
      params: { projectId, scenarioId },
    } as never);
    const revision = loaded.graph.revision;

    const workerComponent = {
      key: workerKey,
      templateKey: "worker",
      name: "tasks-worker",
      position: { x: 460, y: 0 },
      profile: "CONSUMER",
      parameters: {
        processingMs: 120,
        concurrency: 1,
        failurePercent: 25,
        maxAttempts: 3,
      },
    };
    const baseComponents = [
      {
        key: ordersKey,
        templateKey: "http-service",
        name: "tasks-api",
        position: { x: 0, y: 0 },
        profile: "QUEUE_PRODUCER",
        parameters: HTTP_COMMON,
      },
      {
        key: brokerKey,
        templateKey: "rabbitmq",
        name: "tasks-broker",
        position: { x: 240, y: 0 },
        profile: "DEFAULT",
        parameters: {} as Record<string, number>,
      },
      workerComponent,
    ];
    const dbComponent = {
      key: dbKey,
      templateKey: "postgresql",
      name: "results-db",
      position: { x: 700, y: -80 },
      profile: "DEFAULT",
      parameters: PG_PARAMS,
    };
    const cacheComponent = {
      key: cacheKey,
      templateKey: "redis",
      name: "results-cache",
      position: { x: 700, y: 80 },
      profile: "DEFAULT",
      parameters: {} as Record<string, number>,
    };
    const workload = {
      targetKey: ordersKey,
      profile: "TASK_PRODUCER",
      parameters: {
        requestsPerSecond: 5,
        virtualUsers: 2,
        durationSeconds: 30,
      },
      seed: 42,
    };

    // Connecting Worker.result to both PostgreSQL and Redis preserves the draft, flags TOO_MANY_CONNECTIONS, and blocks Run.
    const withBothStores = await saveGraph(projectId, scenarioId, {
      revision,
      components: [...baseComponents, dbComponent, cacheComponent],
      connections: [
        { sourceKey: ordersKey, port: "queue", targetKey: brokerKey },
        { sourceKey: workerKey, port: "queue", targetKey: brokerKey },
        { sourceKey: workerKey, port: "result", targetKey: dbKey },
        { sourceKey: workerKey, port: "result", targetKey: cacheKey },
      ],
      workload,
    });
    expect(withBothStores.connections).toHaveLength(4);
    expect(withBothStores.issues).toContainEqual(
      expect.objectContaining({
        code: "TOO_MANY_CONNECTIONS",
        field: "result",
        target: { kind: "COMPONENT", key: workerKey },
      }),
    );
    const rejectedBoth = await runScenario(
      projectId,
      scenarioId,
      withBothStores.revision,
    ).catch((caught: unknown) => caught);
    expect(rejectedBoth).toBeInstanceOf(HttpError);
    expect(rejectedBoth).toMatchObject({ status: 422 });

    // Without optional store, Worker clears NO_CONSUMER and exposes only the 4 base Worker metric descriptors.
    const withoutStore = await saveGraph(projectId, scenarioId, {
      revision: withBothStores.revision,
      components: baseComponents,
      connections: [
        { sourceKey: ordersKey, port: "queue", targetKey: brokerKey },
        { sourceKey: workerKey, port: "queue", targetKey: brokerKey },
      ],
      workload,
    });
    expect(withoutStore.issues).toEqual([]);

    current = await runScenario(projectId, scenarioId, withoutStore.revision);
    const baseMetrics = await getExecutionMetrics(
      projectId,
      scenarioId,
      current.id,
    );
    const baseWorkerMetrics = baseMetrics.components.find(
      (entry) => entry.key === workerKey,
    );
    expect(baseWorkerMetrics?.counters).toHaveLength(4);
    expect(baseWorkerMetrics?.counters).toEqual(
      expect.arrayContaining([
        { name: "tasks_completed", kind: "COUNTER", unit: "tasks" },
        { name: "tasks_retried", kind: "COUNTER", unit: "tasks" },
        { name: "tasks_failed", kind: "COUNTER", unit: "tasks" },
        { name: "processing_time_avg_ms", kind: "GAUGE", unit: "ms" },
      ]),
    );
    current = await stopExecution(projectId, scenarioId, current.id);
    await expect(released(scenarioId)).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
    });

    // With PostgreSQL result store, Worker runs and declares results_written and results_write_failed.
    const withPostgres = await saveGraph(projectId, scenarioId, {
      revision: withoutStore.revision,
      components: [...baseComponents, dbComponent],
      connections: [
        { sourceKey: ordersKey, port: "queue", targetKey: brokerKey },
        { sourceKey: workerKey, port: "queue", targetKey: brokerKey },
        { sourceKey: workerKey, port: "result", targetKey: dbKey },
      ],
      workload,
    });
    expect(withPostgres.issues).toEqual([]);

    current = await runScenario(projectId, scenarioId, withPostgres.revision);
    const pgMetrics = await getExecutionMetrics(
      projectId,
      scenarioId,
      current.id,
    );
    expect(pgMetrics.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: workerKey,
          counters: expect.arrayContaining([
            { name: "tasks_completed", kind: "COUNTER", unit: "tasks" },
            { name: "tasks_retried", kind: "COUNTER", unit: "tasks" },
            { name: "tasks_failed", kind: "COUNTER", unit: "tasks" },
            { name: "results_written", kind: "COUNTER", unit: "results" },
            { name: "results_write_failed", kind: "COUNTER", unit: "results" },
            { name: "processing_time_avg_ms", kind: "GAUGE", unit: "ms" },
          ]),
        }),
        expect.objectContaining({ key: dbKey, counters: [] }),
      ]),
    );
    current = await stopExecution(projectId, scenarioId, current.id);
    await expect(released(scenarioId)).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
    });

    // With Redis result store, Worker also runs and declares result metrics while Redis keeps counters empty.
    const withRedis = await saveGraph(projectId, scenarioId, {
      revision: withPostgres.revision,
      components: [...baseComponents, cacheComponent],
      connections: [
        { sourceKey: ordersKey, port: "queue", targetKey: brokerKey },
        { sourceKey: workerKey, port: "queue", targetKey: brokerKey },
        { sourceKey: workerKey, port: "result", targetKey: cacheKey },
      ],
      workload,
    });
    expect(withRedis.issues).toEqual([]);

    current = await runScenario(projectId, scenarioId, withRedis.revision);
    const redisMetrics = await getExecutionMetrics(
      projectId,
      scenarioId,
      current.id,
    );
    expect(redisMetrics.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: workerKey,
          counters: expect.arrayContaining([
            { name: "results_written", kind: "COUNTER", unit: "results" },
            { name: "results_write_failed", kind: "COUNTER", unit: "results" },
          ]),
        }),
        expect.objectContaining({ key: cacheKey, counters: [] }),
      ]),
    );

    current = await stopExecution(projectId, scenarioId, current.id);
    await expect(released(scenarioId)).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
    });
  }, 240_000);

  it("saves, validates capability intersection, runs, and exposes per-backend Load Balancer metrics through the real API", async () => {
    await signUp("loadbal");
    projectId = await create("Load Balancer lab");
    scenarioId = await createScenario(projectId, "Balanced cache aside");
    const lbKey = crypto.randomUUID();
    const api1Key = crypto.randomUUID();
    const api2Key = crypto.randomUUID();
    const dbKey = crypto.randomUUID();
    const cacheKey = crypto.randomUUID();

    const repeatedReadWorkload = {
      targetKey: lbKey,
      profile: "REPEATED_READ",
      parameters: {
        requestsPerSecond: 5,
        virtualUsers: 2,
        durationSeconds: 30,
        datasetSize: 10,
      },
      seed: 7,
    };

    // Mixed CACHE_ASIDE + STATELESS backends -> REPEATED_READ is rejected with CAPABILITY_MISMATCH.
    const mixed = await saveGraph(projectId, scenarioId, {
      revision: 1,
      components: [
        {
          key: lbKey,
          templateKey: "load-balancer",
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
          name: "api-1",
          position: { x: 260, y: -80 },
          profile: "CACHE_ASIDE",
          parameters: CACHE_PARAMS,
        },
        {
          key: api2Key,
          templateKey: "http-service",
          name: "api-2",
          position: { x: 260, y: 80 },
          profile: "STATELESS",
          parameters: HTTP_COMMON,
        },
        {
          key: dbKey,
          templateKey: "postgresql",
          name: "shared-db",
          position: { x: 520, y: -80 },
          profile: "DEFAULT",
          parameters: PG_PARAMS,
        },
        {
          key: cacheKey,
          templateKey: "redis",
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
      ],
      workload: repeatedReadWorkload,
    });
    expect(mixed.issues).toContainEqual(
      expect.objectContaining({
        code: "CAPABILITY_MISMATCH",
        field: "targetKey",
      }),
    );

    // Two CACHE_ASIDE backends -> valid with 0 issues, Run succeeds, and metrics include per-backend descriptors.
    const balanced = await saveGraph(projectId, scenarioId, {
      revision: mixed.revision,
      components: [
        {
          key: lbKey,
          templateKey: "load-balancer",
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
          name: "api-1",
          position: { x: 260, y: -80 },
          profile: "CACHE_ASIDE",
          parameters: CACHE_PARAMS,
        },
        {
          key: api2Key,
          templateKey: "http-service",
          name: "api-2",
          position: { x: 260, y: 80 },
          profile: "CACHE_ASIDE",
          parameters: CACHE_PARAMS,
        },
        {
          key: dbKey,
          templateKey: "postgresql",
          name: "shared-db",
          position: { x: 520, y: -80 },
          profile: "DEFAULT",
          parameters: PG_PARAMS,
        },
        {
          key: cacheKey,
          templateKey: "redis",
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
      workload: repeatedReadWorkload,
    });
    expect(balanced.issues).toEqual([]);

    current = await runScenario(projectId, scenarioId, balanced.revision);
    const metrics = await getExecutionMetrics(projectId, scenarioId, current.id);
    expect(metrics.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: lbKey,
          name: "edge-lb",
          counters: expect.arrayContaining([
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
          ]),
        }),
      ]),
    );

    current = await stopExecution(projectId, scenarioId, current.id);
    await expect(released(scenarioId)).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
    });
  }, 240_000);

  it("browses own paginated history, keeps immutable snapshots after scenario edits, and observes retention purge", async () => {
    await signUp("histuser");
    projectId = await create("History lab");
    scenarioId = await createScenario(projectId, "Original run");
    const apiKey = crypto.randomUUID();

    const saved = await saveGraph(projectId, scenarioId, {
      revision: 1,
      components: [
        {
          key: apiKey,
          templateKey: "http-service",
          name: "frozen-api",
          position: { x: 0, y: 0 },
          profile: "STATELESS",
          parameters: { ...HTTP_COMMON, responseDelayMs: 15 },
        },
      ],
      connections: [],
      workload: null,
    });
    current = await runScenario(projectId, scenarioId, saved.revision);
    const runId = current.id;
    current = await stopExecution(projectId, scenarioId, runId);
    await expect(released(scenarioId)).resolves.toMatchObject({
      phase: "RELEASED",
      outcome: "COMPLETED",
    });

    // Rename the scenario and wipe its graph after the run finishes.
    await updateScenario(projectId, scenarioId, {
      name: "Renamed after run",
      description: "Edited",
    });
    await saveGraph(projectId, scenarioId, {
      revision: saved.revision,
      components: [],
      connections: [],
      workload: null,
    });

    const page = await getExecutionHistory({
      scenarioId: Number(scenarioId),
      result: "COMPLETED",
      sort: "recent",
    });
    expect(page.content).toHaveLength(1);
    expect(page.content[0]).toMatchObject({
      id: runId,
      scenarioName: "Original run",
      scenarioRevision: saved.revision,
      outcome: "COMPLETED",
    });

    const detail = await getExecutionDetail(projectId, scenarioId, runId);
    expect(detail).toMatchObject({
      id: runId,
      scenarioName: "Original run",
      components: [
        expect.objectContaining({
          key: apiKey,
          name: "frozen-api",
          profile: "STATELESS",
          parameters: { ...HTTP_COMMON, responseDelayMs: 15 },
        }),
      ],
      evidence: {
        logs: { retentionDays: 7, expiredAt: null },
        events: { retentionDays: 30, expiredAt: null },
        metrics: { retentionDays: 30, expiredAt: null },
      },
    });

    const beforePurge = await getExecutionEventPage(
      projectId,
      scenarioId,
      runId,
      "EVENTS",
    );
    expect(beforePurge.items.length).toBeGreaterThan(0);
    expect(beforePurge.expiredAt).toBeNull();

    // Advance retention evaluation past 30 days through the test-only harness without touching JWT clock.
    const csrf = cookies.get("XSRF-TOKEN") ?? "";
    const purgeRes = await fetch(
      "/api/v1/test-harness/retention/purge?advanceDays=31",
      {
        method: "POST",
        headers: { "X-XSRF-TOKEN": csrf },
      },
    );
    expect(purgeRes.status).toBe(200);

    const afterPurge = await getExecutionDetail(projectId, scenarioId, runId);
    expect(afterPurge.scenarioName).toBe("Original run");
    expect(afterPurge.components[0]?.name).toBe("frozen-api");
    expect(afterPurge.evidence?.events.expiredAt).not.toBeNull();
    // WaitingRuntimeEngine collected no logs or metrics, so they stay never-collected (null).
    expect(afterPurge.evidence?.logs.expiredAt).toBeNull();
    expect(afterPurge.evidence?.metrics.expiredAt).toBeNull();

    const expiredEvents = await getExecutionEventPage(
      projectId,
      scenarioId,
      runId,
      "EVENTS",
    );
    expect(expiredEvents.items).toEqual([]);
    expect(expiredEvents.expiredAt).not.toBeNull();

    const purged = follow(runId);
    await expectClosedForGood(purged.source);
    expect(purged.received).toEqual([]);
    expect(purged.resets).toEqual(["RELEASED"]);
  }, 240_000);

  it("stops the experiment of a deleted scenario and removes its history", async () => {
    await signUp("deleter");
    projectId = await create("Deletion lab");
    scenarioId = await createScenario(projectId, "Running when deleted");
    const keptId = await createScenario(projectId, "Kept");
    const saved = await saveGraph(projectId, scenarioId, {
      revision: 1,
      components: [
        {
          key: crypto.randomUUID(),
          templateKey: "http-service",
          name: "orders-api",
          position: { x: 0, y: 0 },
          profile: "STATELESS",
          parameters: HTTP_COMMON,
        },
      ],
      connections: [],
      workload: null,
    });
    const { id: runId } = await runScenario(
      projectId,
      scenarioId,
      saved.revision,
    );

    await deleteScenario(projectId, scenarioId);

    expect((await getExecutionHistory()).content).toEqual([]);
    expect(await getScenarioDeletions(projectId)).toEqual([
      { id: Number(scenarioId), name: "Running when deleted", error: null },
    ]);
    await vi.waitFor(
      async () => expect(await getScenarioDeletions(projectId)).toEqual([]),
      { timeout: 180_000, interval: 2000 },
    );
    await expect(
      getExecutionDetail(projectId, scenarioId, runId),
    ).rejects.toMatchObject({ status: 404 });
    const left = await getAllScenarios(projectId);
    expect(left.map((scenario) => scenario.id)).toEqual([
      Number(keptId),
    ]);
  });

  it("stops the active execution of a deactivated account and records the administrative cause", async () => {
    await signUp("deactivated");
    const owner = await getCurrentUser();
    projectId = await create("Deactivation lab");
    scenarioId = await createScenario(projectId, "Running when deactivated");
    const saved = await saveGraph(projectId, scenarioId, {
      revision: 1,
      components: [
        {
          key: crypto.randomUUID(),
          templateKey: "http-service",
          name: "orders-api",
          position: { x: 0, y: 0 },
          profile: "STATELESS",
          parameters: HTTP_COMMON,
        },
      ],
      connections: [],
      workload: null,
    });
    current = await runScenario(projectId, scenarioId, saved.revision);
    const runId = current.id;
    const ownerCookies = new Map(cookies);

    clearCookies();
    await login("admin@example.com", "A secure initial admin 2026!");
    const deactivated = await deactivateAdminUser(owner.id);
    expect(deactivated).toMatchObject({
      active: false,
      activeExecution: {
        stopCause: "ACCOUNT_DEACTIVATED",
        cleanupRetryNeeded: false,
      },
    });
    const adminCookies = new Map(cookies);

    restoreCookies(ownerCookies);
    await expect(
      getCurrentExecution(projectId, scenarioId),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      stopExecution(projectId, scenarioId, runId),
    ).rejects.toMatchObject({ status: 401 });

    restoreCookies(adminCookies);
    let cleaned = deactivated;
    for (
      let attempt = 0;
      attempt < 90 && cleaned.activeExecution !== null;
      attempt++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      cleaned = await getAdminUser(owner.id);
    }
    expect(cleaned).toMatchObject({ active: false, activeExecution: null });
    await reactivateAdminUser(owner.id);

    clearCookies();
    await login(account("deactivated").email, account("deactivated").password);
    current = await getExecutionDetail(projectId, scenarioId, runId);
    expect(current).toMatchObject({
      phase: "RELEASED",
      stopCause: "ACCOUNT_DEACTIVATED",
      outcome: "INTERRUPTED",
    });
    const history = await getExecutionHistory({
      scenarioId: Number(scenarioId),
      sort: "recent",
    });
    expect(history.content[0]).toMatchObject({
      id: runId,
      stopCause: "ACCOUNT_DEACTIVATED",
      outcome: "INTERRUPTED",
    });
  }, 240_000);

  it("applies and ends a component fault through the real API and receives FAULT events over SSE", async () => {
    const finishedDetail = await getExecutionDetail(
      projectId,
      scenarioId,
      current!.id,
    );
    expect(finishedDetail.faults).toEqual([]);
    expect(finishedDetail.recoverySecondsLeft).toBeNull();
    const componentKey = finishedDetail.components[0].key;
    // Injecting on a finished execution is rejected with 409 Conflict; unknown fault returns 404.
    await expect(
      requestComponentFault(projectId, scenarioId, finishedDetail.id, componentKey),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      endExecutionFault(projectId, scenarioId, finishedDetail.id, 999999),
    ).rejects.toMatchObject({ status: 404 });

    // Switch the integration-test harness engine to RUNNING mode and exercise the full real fault lifecycle.
    const csrf = cookies.get("XSRF-TOKEN") ?? "";
    const enableRes = await fetch(
      "/api/v1/test-harness/runtime-mode?mode=running",
      { method: "POST", headers: { "X-XSRF-TOKEN": csrf } },
    );
    expect(enableRes.status).toBe(200);
    try {
      const graph = await getGraph(projectId, scenarioId);
      current = await runScenario(projectId, scenarioId, graph.revision);
      const runId = current.id;

      // Wait until the reconciler brings the run to RUNNING.
      let running = current;
      for (let i = 0; i < 30 && running.phase !== "RUNNING"; i++) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        running = await getExecutionDetail(projectId, scenarioId, runId);
      }
      expect(running.phase).toBe("RUNNING");
      const targetKey = running.components[0].key;

      // Request fault -> reconciler applies it -> ACTIVE.
      const requested = await requestComponentFault(
        projectId,
        scenarioId,
        runId,
        targetKey,
      );
      expect(requested.status).toBe("PENDING");
      let afterApply = running;
      for (let i = 0; i < 30; i++) {
        afterApply = await getExecutionDetail(projectId, scenarioId, runId);
        if (afterApply.faults?.some((f) => f.id === requested.id && f.status === "ACTIVE")) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      expect(afterApply.faults?.find((f) => f.id === requested.id)?.status).toBe(
        "ACTIVE",
      );

      // End fault -> reconciler starts component -> ENDED and recovers to HEALTHY.
      const ending = await endExecutionFault(
        projectId,
        scenarioId,
        runId,
        requested.id,
      );
      expect(["REVERTING", "ENDED"]).toContain(ending.status);
      let afterEnd = afterApply;
      for (let i = 0; i < 30; i++) {
        afterEnd = await getExecutionDetail(projectId, scenarioId, runId);
        if (
          afterEnd.faults?.some((f) => f.id === requested.id && f.status === "ENDED") &&
          afterEnd.recoverySecondsLeft === null
        ) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      expect(afterEnd.faults?.find((f) => f.id === requested.id)?.status).toBe(
        "ENDED",
      );
      expect(afterEnd.phase).toBe("RUNNING");

      // Stop the run cleanly and verify FAULT events travelled in the SSE stream with kind="EVENT".
      await stopExecution(projectId, scenarioId, runId);
      const releasedRun = await released();
      expect(releasedRun.outcome).toBe("COMPLETED");

      const streamEvents = await events(
        executionEventsUrl(projectId, scenarioId, runId),
      );
      const faultStatuses = streamEvents
        .filter((m) => m.data.type === "FAULT")
        .map((m) => {
          expect(m.data.kind).toBe("EVENT");
          expect(m.data.faultKind).toBe("STOP");
          return m.data.faultStatus;
        });
      expect(faultStatuses).toEqual(
        expect.arrayContaining(["PENDING", "ACTIVE", "REVERTING", "ENDED"]),
      );
    } finally {
      const latestCsrf = cookies.get("XSRF-TOKEN") ?? csrf;
      await fetch("/api/v1/test-harness/runtime-mode?mode=waiting", {
        method: "POST",
        headers: { "X-XSRF-TOKEN": latestCsrf },
      }).catch(() => null);
    }
  }, 60_000);
});

function clearCookies() {
  cookies.clear();
  document.cookie = "XSRF-TOKEN=; Max-Age=0; Path=/";
}

function restoreCookies(snapshot: Map<string, string>) {
  clearCookies();
  for (const [name, value] of snapshot) {
    cookies.set(name, value);
    if (name === "XSRF-TOKEN") {
      document.cookie = `XSRF-TOKEN=${value}; Path=/`;
    }
  }
}
