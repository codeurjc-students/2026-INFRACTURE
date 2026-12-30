import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRunLogs } from "~/features/execution-history/components/run-events";
import { toRunRecord } from "~/features/execution-history/run-record";
import { useLiveRun } from "~/features/execution-history/use-live-run";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import type { ExecutionEventDTO } from "~/features/scenario-canvas/model/ExecutionEventDTO";
import type { ExecutionMetricsDTO } from "~/features/scenario-canvas/model/ExecutionMetricsDTO";
import { FakeEventSource } from "../../event-source-mock";

const revalidate = vi.fn().mockResolvedValue(undefined);
vi.mock("react-router", () => ({
  useRevalidator: () => ({ revalidate }),
}));

const getExecutionDetail = vi.fn();
const getExecutionEventPage = vi.fn();
vi.mock(
  "~/features/execution-history/api/execution-history-service",
  () => ({
    getExecutionDetail: (...args: unknown[]) => getExecutionDetail(...args),
    getExecutionEventPage: (...args: unknown[]) =>
      getExecutionEventPage(...args),
  }),
);

const getExecutionMetrics = vi.fn();
const stopExecution = vi.fn();
const requestComponentFault = vi.fn();
const endExecutionFault = vi.fn();
vi.mock("~/features/scenario-canvas/api/execution-service", async () => {
  const actual = await vi.importActual<
    typeof import("~/features/scenario-canvas/api/execution-service")
  >("~/features/scenario-canvas/api/execution-service");
  return {
    ...actual,
    getExecutionMetrics: (...args: unknown[]) => getExecutionMetrics(...args),
    stopExecution: (...args: unknown[]) => stopExecution(...args),
    requestComponentFault: (...args: unknown[]) =>
      requestComponentFault(...args),
    endExecutionFault: (...args: unknown[]) => endExecutionFault(...args),
  };
});

const renewSession = vi.fn();
vi.mock("~/shared/api/api-fetch", async () => {
  const actual = await vi.importActual<typeof import("~/shared/api/api-fetch")>(
    "~/shared/api/api-fetch",
  );
  return {
    ...actual,
    renewSession: (...args: unknown[]) => renewSession(...args),
  };
});

function makeExecution(overrides: Partial<ExecutionDTO> = {}): ExecutionDTO {
  return {
    id: 12,
    scenarioId: 2,
    scenarioRevision: 1,
    phase: "RUNNING",
    stopCause: null,
    outcome: null,
    failureReason: null,
    interruptedAt: null,
    interruptedPhase: null,
    cleanupFailures: 0,
    cleanupError: null,
    cleanupRetryNeeded: false,
    createdAt: "2026-12-27T10:00:00Z",
    deadlineAt: "2026-12-27T10:30:00Z",
    secondsLeft: 1800,
    releasedAt: null,
    components: [
      {
        key: "comp-1",
        name: "orders-api",
        type: "HTTP_SERVICE",
        profile: "STATELESS",
        parameters: {},
        contractVersion: 2,
        status: "HEALTHY",
        response: null,
      },
    ],
    workload: null,
    ...overrides,
  };
}

function makeMetricsPage(
  samples: ExecutionMetricsDTO["samples"],
): ExecutionMetricsDTO {
  return {
    source: "DOCKER_STATS",
    cpuUnit: "PERCENT_OF_ONE_CORE",
    memoryUnit: "BYTES",
    intervalSeconds: 5,
    capturing: true,
    hasMore: false,
    nextAfter: samples.at(-1)?.id ?? 0,
    components: [
      {
        key: "comp-1",
        name: "orders-api",
        cpuLimitPercent: 50,
        memoryLimitBytes: 402653184,
        counters: [],
      },
    ],
    samples,
  };
}

function emptyPage(nextAfter = 0) {
  return {
    items: [],
    hasMore: false,
    nextAfter,
    expiredAt: null,
    retentionDays: 30,
  };
}

describe("useLiveRun (SSE events + 5 s incremental metrics)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    revalidate.mockClear();
    getExecutionDetail.mockReset();
    getExecutionEventPage.mockReset();
    getExecutionMetrics.mockReset();
    stopExecution.mockReset();
    renewSession.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens SSE from the last loaded event cursor and appends events in real time without polling event-page", async () => {
    const initialEvents: ExecutionEventDTO[] = [
      {
        id: 5,
        executionId: 12,
        componentKey: null,
        kind: "EVENT",
        at: "2026-12-27T10:00:02Z",
        type: "PHASE",
        phase: "RUNNING",
      },
    ];
    const loaded = toRunRecord(makeExecution(), initialEvents, {
      components: makeMetricsPage([]).components,
      samples: [],
    });
    getExecutionDetail.mockResolvedValue(makeExecution());

    const { result } = renderHook(() =>
      useLiveRun(loaded, { projectId: "1", scenarioId: "2" }),
    );

    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.latest().url).toBe(
      "/api/v1/projects/1/scenarios/2/executions/12/events?after=5",
    );

    await act(async () => {
      FakeEventSource.latest().emit("state", {
        id: 6,
        executionId: 12,
        componentKey: "comp-1",
        kind: "STATE",
        at: "2026-12-27T10:00:06Z",
        status: "HEALTHY",
      });
      await Promise.resolve();
    });

    expect(result.current.run.events.map((e) => e.id)).toEqual([5, 6]);
    expect(getExecutionDetail).toHaveBeenCalledTimes(1);
    expect(getExecutionEventPage).not.toHaveBeenCalled();
  });

  it("recovers when a phase change committed between loader snapshot and SSE open", async () => {
    const loaded = toRunRecord(
      makeExecution({ phase: "STARTING", deadlineAt: null, secondsLeft: null }),
      [
        {
          id: 5,
          executionId: 12,
          componentKey: null,
          kind: "EVENT",
          at: "2026-12-27T10:00:02Z",
          type: "PHASE",
          phase: "RUNNING",
        },
      ],
      { components: makeMetricsPage([]).components, samples: [] },
    );
    getExecutionDetail.mockResolvedValue(makeExecution({ phase: "RUNNING" }));

    const { result } = renderHook(() =>
      useLiveRun(loaded, { projectId: "1", scenarioId: "2" }),
    );

    await act(async () => {
      FakeEventSource.latest().open();
      await Promise.resolve();
    });

    expect(result.current.run.execution.phase).toBe("RUNNING");
    expect(getExecutionDetail).toHaveBeenCalledTimes(1);
  });

  it("redirects immediately when RELEASED was already in loaded.events before SSE opened", async () => {
    const loaded = toRunRecord(
      makeExecution({ phase: "STOPPING", stopCause: "STOP_REQUESTED" }),
      [
        {
          id: 9,
          executionId: 12,
          componentKey: null,
          kind: "EVENT",
          at: "2026-12-27T10:00:20Z",
          type: "PHASE",
          phase: "RELEASED",
        },
      ],
      { components: makeMetricsPage([]).components, samples: [] },
    );
    getExecutionDetail.mockResolvedValue(
      makeExecution({
        phase: "RELEASED",
        stopCause: "STOP_REQUESTED",
        outcome: "COMPLETED",
        releasedAt: "2026-12-27T10:00:20Z",
      }),
    );

    renderHook(() => useLiveRun(loaded, { projectId: "1", scenarioId: "2" }));

    await act(async () => {
      FakeEventSource.latest().open();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(revalidate).toHaveBeenCalledTimes(1);
  });

  it("revalidates instead of freezing when Stop responds with RELEASED", async () => {
    const loaded = toRunRecord(makeExecution(), [], {
      components: makeMetricsPage([]).components,
      samples: [],
    });
    stopExecution.mockResolvedValue(
      makeExecution({
        phase: "RELEASED",
        stopCause: "STOP_REQUESTED",
        outcome: "COMPLETED",
        releasedAt: "2026-12-27T10:00:30Z",
      }),
    );

    const { result } = renderHook(() =>
      useLiveRun(loaded, { projectId: "1", scenarioId: "2" }),
    );

    await act(async () => {
      await result.current.stop();
    });

    expect(revalidate).toHaveBeenCalledTimes(1);
  });

  it("coalesces bursts of state events into one in-flight detail read plus one follow-up", async () => {
    const loaded = toRunRecord(makeExecution(), [], {
      components: makeMetricsPage([]).components,
      samples: [],
    });
    let resolveFirst!: (value: ExecutionDTO) => void;
    getExecutionDetail
      .mockImplementationOnce(
        () =>
          new Promise<ExecutionDTO>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(makeExecution());

    renderHook(() => useLiveRun(loaded, { projectId: "1", scenarioId: "2" }));

    await act(async () => {
      for (const id of [1, 2, 3, 4]) {
        FakeEventSource.latest().emit("state", {
          id,
          executionId: 12,
          componentKey: "comp-1",
          kind: "STATE",
          at: `2026-12-27T10:00:0${id}Z`,
          status: "HEALTHY",
        });
      }
      resolveFirst(makeExecution());
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getExecutionDetail).toHaveBeenCalledTimes(2);
  });

  it("increments logPulse on SSE LOG events without adding logs to run.events or calling detail", async () => {
    const loaded = toRunRecord(makeExecution(), [], {
      components: makeMetricsPage([]).components,
      samples: [],
    });

    const { result } = renderHook(() =>
      useLiveRun(loaded, { projectId: "1", scenarioId: "2" }),
    );

    await act(async () => {
      FakeEventSource.latest().emit("log", {
        id: 10,
        executionId: 12,
        componentKey: "comp-1",
        kind: "LOG",
        at: "2026-12-27T10:00:07Z",
        line: "GET / 200",
      });
    });

    expect(result.current.logPulse).toBe(1);
    expect(result.current.run.events).toHaveLength(0);
    expect(getExecutionDetail).not.toHaveBeenCalled();
  });

  it("polls only metrics every 5 s and catches up immediately on visibilitychange", async () => {
    const loaded = toRunRecord(makeExecution(), [], {
      components: makeMetricsPage([]).components,
      samples: [
        {
          id: 20,
          componentKey: "comp-1",
          at: "2026-12-27T10:00:05Z",
          cpuPercent: 5,
          memoryBytes: 1000,
          counters: {},
        },
      ],
    });
    getExecutionMetrics
      .mockResolvedValueOnce(
        makeMetricsPage([
          {
            id: 21,
            componentKey: "comp-1",
            at: "2026-12-27T10:00:10Z",
            cpuPercent: 9,
            memoryBytes: 2000,
            counters: {},
          },
        ]),
      )
      .mockResolvedValueOnce(
        makeMetricsPage([
          {
            id: 22,
            componentKey: "comp-1",
            at: "2026-12-27T10:00:15Z",
            cpuPercent: 11,
            memoryBytes: 2100,
            counters: {},
          },
        ]),
      );

    const { result } = renderHook(() =>
      useLiveRun(loaded, { projectId: "1", scenarioId: "2" }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_999);
    });
    expect(getExecutionMetrics).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(getExecutionMetrics).toHaveBeenCalledWith("1", "2", 12, 20);
    expect(getExecutionEventPage).not.toHaveBeenCalled();

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(getExecutionMetrics).toHaveBeenLastCalledWith("1", "2", 12, 21);
    expect(result.current.run.samples.get("comp-1")?.map((s) => s.id)).toEqual([
      20, 21, 22,
    ]);
  });

  it("revalidates on SSE PHASE RELEASED and falls back to 5 s sync if that detail read fails", async () => {
    const loaded = toRunRecord(makeExecution(), [], {
      components: makeMetricsPage([]).components,
      samples: [],
    });
    getExecutionDetail
      .mockRejectedValueOnce(new Error("temporary"))
      .mockResolvedValueOnce(
        makeExecution({
          phase: "RELEASED",
          stopCause: "STOP_REQUESTED",
          outcome: "COMPLETED",
          releasedAt: "2026-12-27T10:00:30Z",
        }),
      );
    getExecutionEventPage.mockResolvedValue(emptyPage());
    getExecutionMetrics.mockResolvedValue(makeMetricsPage([]));

    renderHook(() => useLiveRun(loaded, { projectId: "1", scenarioId: "2" }));

    await act(async () => {
      FakeEventSource.latest().emit("event", {
        id: 15,
        executionId: 12,
        componentKey: null,
        kind: "EVENT",
        at: "2026-12-27T10:00:30Z",
        type: "PHASE",
        phase: "RELEASED",
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(FakeEventSource.latest().readyState).toBe(FakeEventSource.CLOSED);
    expect(revalidate).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
      await Promise.resolve();
    });

    expect(revalidate).toHaveBeenCalledTimes(1);
  });

  it("renews and reopens on renew, and queues a reset sync if a metrics read is already in flight", async () => {
    const loaded = toRunRecord(makeExecution(), [], {
      components: makeMetricsPage([]).components,
      samples: [],
    });
    renewSession.mockResolvedValue(true);
    let resolveMetrics!: (value: ExecutionMetricsDTO) => void;
    getExecutionMetrics
      .mockImplementationOnce(
        () =>
          new Promise<ExecutionMetricsDTO>((resolve) => {
            resolveMetrics = resolve;
          }),
      )
      .mockResolvedValue(makeMetricsPage([]));
    getExecutionDetail.mockResolvedValue(makeExecution());
    getExecutionEventPage.mockResolvedValue(emptyPage(20));

    renderHook(() => useLiveRun(loaded, { projectId: "1", scenarioId: "2" }));

    await act(async () => {
      FakeEventSource.latest().emit("renew", { after: 18 });
      await Promise.resolve();
    });
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.latest().url).toContain("?after=18");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
      FakeEventSource.latest().emit("reset", makeExecution());
      resolveMetrics(makeMetricsPage([]));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getExecutionEventPage).toHaveBeenCalledTimes(1);
  });

  it("goes to Runs without reopening the stream when a finished run only sends its final state", async () => {
    const loaded = toRunRecord(makeExecution(), [], {
      components: makeMetricsPage([]).components,
      samples: [],
    });
    const finished = makeExecution({
      phase: "RELEASED",
      outcome: "COMPLETED",
      releasedAt: "2026-12-27T10:01:00Z",
    });
    getExecutionDetail.mockResolvedValue(finished);
    getExecutionEventPage.mockResolvedValue(emptyPage());
    getExecutionMetrics.mockResolvedValue(makeMetricsPage([]));

    renderHook(() => useLiveRun(loaded, { projectId: "1", scenarioId: "2" }));

    await act(async () => {
      FakeEventSource.latest().emit("reset", finished);
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.latest().readyState).toBe(FakeEventSource.CLOSED);
    expect(renewSession).not.toHaveBeenCalled();
    expect(revalidate).toHaveBeenCalledTimes(1);
  });

  it("falls back to full sync after two stream refusals (429) and makes no requests after unmount", async () => {
    const loaded = toRunRecord(makeExecution(), [], {
      components: makeMetricsPage([]).components,
      samples: [],
    });
    renewSession.mockResolvedValueOnce(true);
    getExecutionDetail.mockResolvedValue(makeExecution());
    getExecutionEventPage.mockResolvedValue(emptyPage());
    getExecutionMetrics.mockResolvedValue(makeMetricsPage([]));

    const { unmount } = renderHook(() =>
      useLiveRun(loaded, { projectId: "1", scenarioId: "2" }),
    );

    await act(async () => {
      FakeEventSource.latest().fail(true);
      await Promise.resolve();
    });
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(getExecutionEventPage).not.toHaveBeenCalled();

    await act(async () => {
      FakeEventSource.latest().fail(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getExecutionEventPage).toHaveBeenCalledTimes(1);

    // Unmounting while a session renewal is in flight must not trigger fallback requests.
    let resolveRenew!: (ok: boolean) => void;
    renewSession.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveRenew = resolve;
        }),
    );
    unmount();
    const second = renderHook(() =>
      useLiveRun(loaded, { projectId: "1", scenarioId: "2" }),
    );
    act(() => {
      FakeEventSource.latest().fail(true);
      second.unmount();
    });
    const callsBefore = getExecutionDetail.mock.calls.length;
    await act(async () => {
      resolveRenew(false);
      await Promise.resolve();
    });
    expect(getExecutionDetail).toHaveBeenCalledTimes(callsBefore);
  });

  it("handles fault stop/start requests, ignores stale responses, reports errors and announces SSE fault events", async () => {
    requestComponentFault.mockReset();
    endExecutionFault.mockReset();
    let resolveStop!: (value: unknown) => void;
    requestComponentFault.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStop = resolve;
        }),
    );
    const loaded = toRunRecord(
      makeExecution({
        faults: [],
      }),
      [],
      { components: makeMetricsPage([]).components, samples: [] },
    );

    const { result } = renderHook(() =>
      useLiveRun(loaded, { projectId: "1", scenarioId: "2" }),
    );

    // Start stopComponent; before its HTTP response resolves, SSE delivers ACTIVE via detail refresh.
    act(() => {
      result.current.faultControls.stopComponent("comp-1");
    });
    expect(result.current.announcement).toBe("Stopping orders-api.");

    const activeFault = {
      id: 77,
      kind: "STOP" as const,
      target: { kind: "COMPONENT" as const, key: "comp-1" },
      status: "ACTIVE" as const,
      requestedAt: "2026-12-27T10:00:05Z",
      startedAt: "2026-12-27T10:00:06Z",
      endedAt: null,
      failureReason: null,
    };
    getExecutionDetail.mockResolvedValueOnce(
      makeExecution({ faults: [activeFault] }),
    );
    await act(async () => {
      FakeEventSource.latest().emit("event", {
        id: 50,
        executionId: 12,
        componentKey: "comp-1",
        kind: "EVENT",
        at: "2026-12-27T10:00:06Z",
        type: "FAULT",
        faultId: 77,
        faultKind: "STOP",
        faultStatus: "ACTIVE",
        targetKind: "COMPONENT",
        targetKey: "comp-1",
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.announcement).toBe("orders-api stopped.");
    expect(result.current.run.execution.faults?.[0]?.status).toBe("ACTIVE");

    // Late PENDING HTTP response must NOT regress ACTIVE back to PENDING.
    await act(async () => {
      resolveStop({ ...activeFault, status: "PENDING", startedAt: null });
      await Promise.resolve();
    });
    expect(result.current.run.execution.faults?.[0]?.status).toBe("ACTIVE");

    // Error on startComponent surfaces via faultControls.error and announcement.
    endExecutionFault.mockRejectedValueOnce(new Error("network down"));
    await act(async () => {
      result.current.faultControls.startComponent(77, "comp-1");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.faultControls.error).toContain(
      "Could not start orders-api",
    );
    expect(result.current.announcement).toContain("Could not start orders-api");
  });
});

describe("useRunLogs coalescing and closing", () => {
  beforeEach(() => {
    getExecutionEventPage.mockReset();
  });

  it("coalesces a burst of live log pulses and stops requesting once logs are closed", async () => {
    let resolveFirst!: (value: ReturnType<typeof emptyPage>) => void;
    getExecutionEventPage
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue(emptyPage(50));

    const { rerender } = renderHook(
      ({ wanted, growth }) =>
        useRunLogs({ projectId: "1", scenarioId: "2" }, 12, wanted, growth),
      { initialProps: { wanted: true, growth: 0 } },
    );

    for (let pulse = 1; pulse <= 20; pulse += 1) {
      rerender({ wanted: true, growth: pulse });
    }

    await act(async () => {
      resolveFirst(emptyPage(10));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getExecutionEventPage).toHaveBeenCalledTimes(2);

    rerender({ wanted: false, growth: 20 });
    for (let pulse = 21; pulse <= 30; pulse += 1) {
      rerender({ wanted: false, growth: pulse });
    }
    expect(getExecutionEventPage).toHaveBeenCalledTimes(2);
  });
});
