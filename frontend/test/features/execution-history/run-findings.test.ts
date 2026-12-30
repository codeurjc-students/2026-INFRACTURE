import { describe, expect, it } from "vitest";
import { findingsOf } from "~/features/execution-history/run-findings";
import { toRunRecord } from "~/features/execution-history/run-record";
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

const texts = (...args: Parameters<typeof findingsOf>) =>
  findingsOf(...args).map(({ text }) => text);

describe("run findings", () => {
  it("says that all went well, and not only that there is nothing to say", () => {
    expect(
      findingsOf(
        record(() => ({})),
        null,
      ),
    ).toEqual([
      {
        text: "Nothing has failed and no component is near its limits",
        tone: "good",
      },
    ]);
  });

  it("says how much failed and who stopped, only from the moment it happened", () => {
    const run = record(
      (second) => ({ errors: Math.max(0, second - 40) }),
      {
        workload: {
          targetKey: "api",
          parameters: {},
          summary: { requests: 600, failedRequests: 3, droppedIterations: 4 },
        } as never,
      },
      [
        {
          kind: "STATE",
          componentKey: "queue",
          status: "EXITED",
          at: at(50),
        },
      ],
    );

    expect(texts(run, 30)).toEqual([
      "Nothing has failed and no component is near its limits",
    ]);
    expect(texts(run, 55)).toEqual([
      "tasks-queue stopped and the rest went on",
      "15 of 550 requests failed (3%)",
    ]);
    expect(texts(run, null)).toEqual([
      "tasks-queue stopped and the rest went on",
      "3 of 600 requests failed (less than 1%)",
      "4 requests could not be sent in time",
    ]);
  });

  it("does not repeat what the title says about the end of the run", () => {
    const run = record(
      () => ({}),
      {
        stopCause: "FAILURE",
        outcome: "FAILED",
        failureReason: "tasks-queue stopped",
      } as never,
      [
        {
          kind: "STATE",
          componentKey: "queue",
          status: "EXITED",
          at: at(50),
        },
      ],
    );
    expect(texts(run, null)).not.toContain("tasks-queue stopped");
    expect(texts(run, 55)).toContain("tasks-queue stopped");
  });

  it("deduplicates repeated stops of the same component and names UNHEALTHY as became unhealthy", () => {
    const run = record(
      () => ({}),
      {},
      [
        { kind: "STATE", componentKey: "queue", status: "EXITED", at: at(10) },
        { kind: "STATE", componentKey: "queue", status: "HEALTHY", at: at(20) },
        { kind: "STATE", componentKey: "queue", status: "EXITED", at: at(30) },
        { kind: "STATE", componentKey: "api", status: "UNHEALTHY", at: at(35) },
      ],
    );
    expect(texts(run, null)).toEqual([
      "tasks-queue stopped and the rest went on",
      "tasks-api became unhealthy and the rest went on",
    ]);
  });

  it("warns about a component near its limit and about work that piles up", () => {
    const run = record((second) => ({
      memory: second >= 30 ? 92 : 40,
      waiting: second <= 40 ? second : 40 - (second - 40),
    }));

    expect(texts(run, 30)).toEqual([
      "tasks-api is at 92% of its memory",
      "Work is piling up in tasks-queue: 30 tasks waiting",
    ]);
    expect(texts(run, 60)).toContain(
      "tasks-queue is catching up: 20 tasks waiting",
    );
    expect(findingsOf(run, null)).toEqual([
      {
        text: "tasks-api reached 92% of its memory",
        tone: "warning",
        id: "api",
        measure: "memory",
      },
      {
        text: "Work piled up in tasks-queue: up to 40 tasks waiting",
        tone: "warning",
        id: "queue",
        measure: "messages_ready",
      },
    ]);
  });

  it("says when the load of a live run has ended, until it is stopped", () => {
    const ended = {
      phase: "RUNNING",
      stopCause: null,
      outcome: null,
      workload: {
        targetKey: "api",
        parameters: {},
        summaryCollectedAt: at(50),
        completed: true,
        summary: { requests: 600, failedRequests: 0, droppedIterations: 0 },
      } as never,
    } as Partial<ExecutionDTO>;
    const hint = "The load has ended. Stop the run to keep it in Runs";
    expect(
      texts(
        record(() => ({}), ended),
        60,
      ),
    ).toContain(hint);
    expect(
      texts(
        record(() => ({}), { ...ended, stopCause: "STOP_REQUESTED" } as never),
        60,
      ),
    ).not.toContain(hint);
  });
});
