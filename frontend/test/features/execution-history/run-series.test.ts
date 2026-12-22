import { describe, expect, it } from "vitest";
import { toRunRecord } from "~/features/execution-history/run-record";
import {
  clock,
  errorsOf,
  failureOf,
  flowsOf,
  grown,
  incoming,
  isDown,
  perSecond,
  roundUp,
  shareOfLimit,
  statusAt,
  ticksOf,
  valueAt,
} from "~/features/execution-history/run-series";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import type { ExecutionEventDTO } from "~/features/scenario-canvas/model/ExecutionEventDTO";

const START = Date.parse("2026-12-14T12:00:00Z");
const at = (second: number) => new Date(START + second * 1000).toISOString();

const component = (key: string, type: string) => ({
  key,
  name: key,
  type,
  status: "HEALTHY" as const,
  response: null,
});

function execution(overrides: Partial<ExecutionDTO> = {}): ExecutionDTO {
  return {
    id: 1,
    scenarioId: 2,
    scenarioRevision: 1,
    phase: "RELEASED",
    stopCause: "STOP_REQUESTED",
    outcome: "COMPLETED",
    failureReason: null,
    interruptedAt: null,
    interruptedPhase: null,
    cleanupFailures: 0,
    cleanupError: null,
    cleanupRetryNeeded: false,
    createdAt: at(0),
    deadlineAt: null,
    secondsLeft: null,
    releasedAt: at(100),
    durationSeconds: 100,
    components: [
      component("api", "HTTP_SERVICE"),
      component("queue", "RABBITMQ"),
      component("worker", "WORKER"),
    ],
    connections: [
      { sourceKey: "api", port: "queue", targetKey: "queue" },
      { sourceKey: "worker", port: "queue", targetKey: "queue" },
    ],
    workload: {
      targetKey: "api",
      profile: "CONSTANT_HTTP",
      contractVersion: 1,
      parameters: {},
      seed: 1,
      summaryCollectedAt: null,
      completed: null,
      summary: null,
    },
    ...overrides,
  };
}

const state = (
  id: number,
  second: number,
  componentKey: string,
  status: ExecutionEventDTO["status"],
): ExecutionEventDTO => ({
  id,
  executionId: 1,
  componentKey,
  kind: "STATE",
  at: at(second),
  status,
});

type Counters = Record<string, number>;

// One reading every five seconds of each component.
function record({
  series,
  events = [],
  memory = () => 50,
  ...overrides
}: {
  series: Record<string, (second: number) => Counters>;
  events?: ExecutionEventDTO[];
  memory?: (second: number) => number;
} & Partial<ExecutionDTO>) {
  const run = execution(overrides);
  const seconds = Array.from(
    { length: Math.floor(run.durationSeconds! / 5) },
    (_, i) => (i + 1) * 5,
  );
  return toRunRecord(run, events, {
    components: Object.keys(series).map((key) => ({
      key,
      name: key,
      cpuLimitPercent: 50,
      memoryLimitBytes: 100,
      counters: [],
    })),
    samples: seconds.flatMap((second) =>
      Object.entries(series).map(([key, countersAt], i) => ({
        id: second * 10 + i,
        componentKey: key,
        at: at(second),
        cpuPercent: 25,
        memoryBytes: memory(second),
        counters: countersAt(second),
      })),
    ),
  });
}

describe("run series", () => {
  const steady = record({
    series: {
      api: (second) => ({
        requests: second * 10,
        errors: 0,
        tasks_published: second * 4,
      }),
      queue: () => ({ messages_ready: 3 }),
      worker: (second) => ({ tasks_completed: second * 2, tasks_failed: 0 }),
    },
  });

  it("follows the work: the load comes in first, and a worker takes from its queue", () => {
    expect(
      flowsOf(steady).map(({ from, to, unit }) => [from, to, unit]),
    ).toEqual([
      ["load", "api", "requests"],
      ["api", "queue", "tasks"],
      ["queue", "worker", "tasks"],
    ]);
    const { unit, totals } = incoming(steady, "worker");
    expect(unit).toBe("tasks");
    expect(valueAt(perSecond(totals), 50)).toBe(2);
  });

  it("knows nothing before the first reading or long after the last one", () => {
    const { totals } = incoming(steady, "api");
    expect(valueAt(totals, 2)).toBeNull();
    expect(valueAt(totals, 100)).toBe(1000);
    expect(valueAt(totals, 130)).toBeNull();
  });

  it("counts what grew in a stretch, and leaves a gap where a reading is missing", () => {
    const points = [
      { t: 5, v: 10 },
      { t: 10, v: null },
      { t: 15, v: 30 },
      { t: 20, v: 45 },
    ];
    expect(grown(points, [0, 20])).toBe(45);
    expect(grown(points, [15, 20])).toBe(15);
    expect(grown([], [0, 20])).toBeNull();
    expect(perSecond(points).map(({ v }) => v)).toEqual([null, null, 3]);
  });

  it("gives CPU and memory as a share of the limit", () => {
    expect(shareOfLimit(steady, "api", "cpu")[0].v).toBe(50);
    expect(shareOfLimit(steady, "api", "memory")[0].v).toBe(50);
    expect(shareOfLimit(steady, "missing", "cpu")).toEqual([]);
  });

  it("takes the errors of a balancer from the services behind it", () => {
    const balanced = record({
      components: [
        component("door", "LOAD_BALANCER"),
        component("a", "HTTP_SERVICE"),
        component("b", "HTTP_SERVICE"),
      ],
      connections: [
        { sourceKey: "door", port: "backends", targetKey: "a" },
        { sourceKey: "door", port: "backends", targetKey: "b" },
      ],
      series: {
        door: () => ({ requests: 1, "backend:a:requests": 7 }),
        a: () => ({ errors: 2 }),
        b: () => ({ errors: 3 }),
      },
    });
    expect(errorsOf(balanced, "door")[0].v).toBe(5);
    expect(incoming(balanced, "a").totals[0].v).toBe(7);
  });

  const failing = record({
    durationSeconds: 300,
    stopCause: "FAILURE",
    outcome: "FAILED",
    series: {
      api: (second) => ({
        requests: second * 10,
        errors: Math.max(0, second - 250),
      }),
      queue: () => ({}),
      worker: () => ({}),
    },
    memory: (second) => (second >= 230 ? 90 : 40),
    events: [
      state(1, 4, "worker", "HEALTHY"),
      state(2, 290, "worker", "EXITED"),
    ],
  });

  it("finds what failed, when, and where the trouble began", () => {
    expect(failureOf(failing)).toEqual({
      key: "worker",
      down: 290,
      firstError: 255,
      began: 220,
    });
    expect(failureOf(steady)).toBeNull();
  });

  it("blames what ended the run and not a spare that fell before", () => {
    const spare = record({
      durationSeconds: 300,
      stopCause: "FAILURE",
      outcome: "FAILED",
      failureReason: "queue stopped",
      series: {
        api: (second) => ({ requests: second, errors: 0 }),
        queue: () => ({}),
        worker: () => ({}),
      },
      // Busy for a while at the start, which has nothing to do with the end.
      memory: (second) => (second < 30 ? 95 : 40),
      events: [
        state(1, 60, "worker", "EXITED"),
        state(2, 290, "queue", "EXITED"),
        { ...state(3, 291, "queue", undefined), kind: "EVENT", type: "STOP" },
        state(4, 292, "api", "EXITED"),
      ],
    });
    expect(failureOf(spare)).toEqual({
      key: "queue",
      down: 290,
      firstError: null,
      began: 260,
    });
  });

  it("tells the state of a component at each moment", () => {
    expect(statusAt(failing, "worker", 2)).toBe("STARTING");
    expect(statusAt(failing, "worker", 100)).toBe("HEALTHY");
    expect(isDown(failing, "worker", 295)).toBe(true);
    expect(statusAt(failing, "worker", null)).toBe("HEALTHY");
    expect(statusAt(steady, "api", 10)).toBeNull();
  });

  it("gives charts round scales and times", () => {
    expect([null, 0.2, 14, 21, 980].map(roundUp)).toEqual([1, 1, 15, 25, 1000]);
    expect(ticksOf([0, 72], 3)).toEqual([0, 30, 60]);
    expect(ticksOf([488, 564], 6)).toEqual([495, 510, 525, 540, 555]);
    expect(clock(125.9)).toBe("2:05");
  });
});
