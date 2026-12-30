import { describe, expect, it } from "vitest";
import { findingsOf } from "~/features/execution-history/run-findings";
import {
  toRunRecord,
  type RunRecord,
} from "~/features/execution-history/run-record";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import type { ExecutionEventDTO } from "~/features/scenario-canvas/model/ExecutionEventDTO";

const START = Date.parse("2026-12-14T12:00:00Z");
const at = (second: number) => new Date(START + second * 1000).toISOString();

interface Told {
  requests?: number;
  errors?: number;
  waiting?: number;
  memory?: number;
}

// An API that fills a queue, read every five seconds for a minute.
function record(
  read: (second: number) => Told,
  overrides: Partial<ExecutionDTO> = {},
  events: Partial<ExecutionEventDTO>[] = [],
) {
  const execution = {
    id: 1,
    phase: "RELEASED",
    stopCause: "STOP_REQUESTED",
    outcome: "COMPLETED",
    failureReason: null,
    createdAt: at(0),
    durationSeconds: 60,
    components: [
      { key: "api", name: "tasks-api", type: "HTTP_SERVICE" },
      { key: "queue", name: "tasks-queue", type: "RABBITMQ" },
    ],
    connections: [{ sourceKey: "api", port: "queue", targetKey: "queue" }],
    workload: { targetKey: "api", parameters: {}, summary: null },
    ...overrides,
  } as unknown as ExecutionDTO;
  const seconds = Array.from({ length: 12 }, (_, i) => (i + 1) * 5);
  return toRunRecord(
    execution,
    events.map((event, i) => ({ id: i + 1, ...event }) as ExecutionEventDTO),
    {
      components: [
        {
          key: "api",
          name: "tasks-api",
          cpuLimitPercent: 50,
          memoryLimitBytes: 100,
          counters: [{ name: "requests", kind: "COUNTER", unit: null }],
        },
        {
          key: "queue",
          name: "tasks-queue",
          cpuLimitPercent: 50,
          memoryLimitBytes: 100,
          counters: [{ name: "messages_ready", kind: "GAUGE", unit: null }],
        },
      ] as never,
      samples: seconds.flatMap((second) => {
        const told = read(second);
        return [
          {
            id: second * 10,
            componentKey: "api",
            at: at(second),
            cpuPercent: 5,
            memoryBytes: told.memory ?? 40,
            counters: {
              requests: told.requests ?? second * 10,
              errors: told.errors ?? 0,
            } as Record<string, number>,
          },
          {
            id: second * 10 + 1,
            componentKey: "queue",
            at: at(second),
            cpuPercent: 5,
            memoryBytes: 40,
            counters: { messages_ready: told.waiting ?? 0 } as Record<
              string,
              number
            >,
          },
        ];
      }),
    },
  );
}

const texts = (run: RunRecord) => findingsOf(run).map(({ text }) => text);

const RUNNING = { type: "PHASE", phase: "RUNNING", at: at(4) } as const;

const load = (rest: object = {}) =>
  ({ targetKey: "api", parameters: {}, summary: null, ...rest }) as never;

describe("run findings", () => {
  it("says that all went well, and not only that there is nothing to say", () => {
    expect(findingsOf(record(() => ({}), { workload: null }))).toEqual([
      { text: "Nothing failed in this run", tone: "good" },
    ]);
    expect(
      texts(
        record(() => ({}), {
          workload: load({
            summary: {
              requests: 600,
              failedRequests: 0,
              droppedIterations: 0,
              averageLatencyMs: 7,
            },
          }),
        }),
      ),
    ).toEqual(["All 600 requests were answered, in 7 ms on average"]);
  });

  it("says how much failed and who stopped", () => {
    const run = record(
      (second) => ({ errors: Math.max(0, second - 40) }),
      {
        workload: load({
          summary: { requests: 600, failedRequests: 3, droppedIterations: 4 },
        }),
      },
      [
        RUNNING,
        { kind: "STATE", componentKey: "queue", status: "EXITED", at: at(50) },
      ],
    );

    expect(texts(run)).toEqual([
      "tasks-queue stopped and the rest went on",
      "3 of 600 requests failed (less than 1%)",
      "4 requests could not be sent in time",
    ]);
  });

  it("says how long a component was down", () => {
    const run = record(() => ({}), {}, [
      RUNNING,
      { kind: "STATE", componentKey: "queue", status: "EXITED", at: at(20) },
      { kind: "STATE", componentKey: "queue", status: "HEALTHY", at: at(32) },
    ]);

    expect(texts(run)).toContain(
      "tasks-queue stopped for 12 s and the rest went on",
    );
  });

  it("begins with the reason when a component ended the run", () => {
    const run = record(
      () => ({}),
      {
        stopCause: "FAILURE",
        outcome: "FAILED",
        failureReason: "tasks-api stopped",
      } as never,
      [
        RUNNING,
        { kind: "STATE", componentKey: "api", status: "EXITED", at: at(50) },
        { type: "STOP", cause: "FAILURE", at: at(51) },
      ],
    );
    expect(texts(run)[0]).toBe("tasks-api stopped");
    expect(texts(run).filter((text) => text.includes("stopped"))).toHaveLength(
      1,
    );
  });

  it("counts the falls of one component in one sentence, and says when another was not healthy", () => {
    const run = record(() => ({}), {}, [
      { kind: "STATE", componentKey: "queue", status: "EXITED", at: at(10) },
      { kind: "STATE", componentKey: "queue", status: "HEALTHY", at: at(20) },
      { kind: "STATE", componentKey: "queue", status: "EXITED", at: at(30) },
      { kind: "STATE", componentKey: "api", status: "UNHEALTHY", at: at(35) },
    ]);
    expect(texts(run).slice(0, 2)).toEqual([
      "tasks-queue stopped 2 times and the rest went on",
      "tasks-api is not healthy and the rest went on",
    ]);
  });

  it("warns about a component near its limit and about work that piles up", () => {
    const run = record(
      (second) => ({
        memory: second >= 25 ? 92 : 40,
        waiting: second <= 40 ? second : 40 - (second - 40),
      }),
      {},
      [RUNNING],
    );

    expect(findingsOf(run).slice(0, 2)).toEqual([
      {
        text: "tasks-api reached 92% of its memory",
        tone: "warning",
      },
      {
        text: "Work piled up in tasks-queue: up to 40 tasks waiting",
        tone: "warning",
      },
    ]);
  });

  it("does not take the effort of starting for a component near its limit", () => {
    const run = record((second) => ({ memory: second === 5 ? 98 : 40 }));
    expect(texts(run).join()).not.toContain("98%");
  });
});
