import { describe, expect, it } from "vitest";
import {
  figureOf,
  isMain,
  measuresOf,
  ownOf,
  problemsOf,
  readingOf,
  wordsFor,
} from "~/features/execution-history/run-measures";
import { toRunRecord } from "~/features/execution-history/run-record";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import type { MetricKind } from "~/features/scenario-canvas/model/ExecutionMetricsDTO";

const START = Date.parse("2026-12-14T12:00:00Z");
const at = (second: number) => new Date(START + second * 1000).toISOString();

type Descriptor = [
  name: string,
  kind?: MetricKind,
  unit?: string,
  subject?: string,
];

interface Piece {
  type: string;
  counters?: Descriptor[];
  // Its readings at 5, 10, 15 and 20 seconds.
  series?: Record<string, number[]>;
}

function record(
  pieces: Record<string, Piece>,
  connections: [source: string, port: string, target: string][] = [],
) {
  const entries = Object.entries(pieces);
  const execution = {
    id: 1,
    phase: "RELEASED",
    createdAt: at(0),
    durationSeconds: 20,
    components: entries.map(([key, { type }]) => ({ key, name: key, type })),
    connections: connections.map(([sourceKey, port, targetKey]) => ({
      sourceKey,
      port,
      targetKey,
    })),
    workload: null,
  } as unknown as ExecutionDTO;
  return toRunRecord(execution, [], {
    components: entries.map(([key, { counters = [] }]) => ({
      key,
      name: key,
      cpuLimitPercent: 50,
      memoryLimitBytes: 100,
      counters: counters.map(([name, kind = "COUNTER", unit, subject]) => ({
        name,
        kind,
        unit: unit ?? null,
        subject,
        subjectLabel: subject,
      })),
    })) as never,
    samples: [5, 10, 15, 20].flatMap((second, i) =>
      entries.map(([key, { series = {} }], j) => ({
        id: second * 10 + j,
        componentKey: key,
        at: at(second),
        cpuPercent: 1,
        memoryBytes: 1,
        counters: Object.fromEntries(
          Object.entries(series).map(([name, values]) => [name, values[i]]),
        ),
      })),
    ),
  });
}

type Run = ReturnType<typeof record>;

// Between the traffic, which comes first, and the processor and the memory, which close the list.
const labels = (run: Run, id: string) =>
  measuresOf(run, id)
    .slice(1, -2)
    .map(({ label }) => label);

const named = (run: Run, id: string, name: string) =>
  measuresOf(run, id).find((one) => one.name === name)!;

describe("run measures", () => {
  it("gives a cache the hits and misses counted by every service that asks it", () => {
    const run = record(
      {
        a: {
          type: "HTTP_SERVICE",
          series: {
            cache_hits: [0, 30, 60, 90],
            cache_misses: [0, 10, 20, 30],
          },
        },
        b: {
          type: "HTTP_SERVICE",
          series: { cache_hits: [0, 0, 0, 0], cache_misses: [0, 20, 40, 60] },
        },
        cache: { type: "REDIS" },
      },
      [
        ["a", "cache", "cache"],
        ["b", "cache", "cache"],
      ],
    );

    const hits = measuresOf(run, "cache").find(
      ({ name }) => name === "cache_hits",
    )!;
    expect(hits.points.at(-1)).toEqual({ t: 20, v: 90 });
    expect(labels(run, "cache")).toEqual([
      "Answered by the cache",
      "Cache hits",
      "Cache misses",
      "Lookups from a",
      "Lookups from b",
      "Cache errors",
    ]);
    const share = named(run, "cache", "hit_share");
    expect(figureOf(share, null)).toBe("50%");
    expect(figureOf(share, 20)).toBe("50%");
    expect(measuresOf(run, "a").some(isMain)).toBe(false);
  });

  it("has no share of hits while nobody asks the cache", () => {
    const run = record(
      {
        api: {
          type: "HTTP_SERVICE",
          series: { cache_hits: [5, 5, 5, 5], cache_misses: [1, 1, 1, 1] },
        },
        cache: { type: "REDIS" },
      },
      [["api", "cache", "cache"]],
    );
    expect(figureOf(named(run, "cache", "hit_share"), 20)).toBe("–");
  });

  it("puts what went well before what went wrong, and marks it", () => {
    const run = record({
      worker: {
        type: "WORKER",
        counters: [
          ["tasks_failed"],
          ["tasks_retried"],
          ["results_written"],
          ["tasks_completed"],
          ["processing_time_avg_ms", "GAUGE", "ms"],
        ],
        series: { processing_time_avg_ms: [400, 320, 305, 300] },
      },
    });

    expect(labels(run, "worker")).toEqual([
      "Average time per task",
      "Tasks completed",
      "Results written",
      "Tasks retried",
      "Tasks failed",
    ]);
    expect(
      measuresOf(run, "worker")
        .filter(({ bad }) => bad)
        .map(({ name }) => name),
    ).toEqual(["tasks_retried", "tasks_failed"]);
    // An average is worth its last value, not its highest.
    const time = measuresOf(run, "worker").find(isMain)!;
    expect(readingOf(time, null)).toEqual({ value: 300, most: false });
    expect(figureOf(time, 10)).toBe("320 ms");
  });

  it("sums up a queue with the most it had waiting", () => {
    const run = record({
      queue: {
        type: "RABBITMQ",
        counters: [["messages_ready", "GAUGE"]],
        series: { messages_ready: [0, 12, 40, 3] },
      },
      api: { type: "HTTP_SERVICE" },
    });
    const waiting = measuresOf(run, "queue").find(isMain)!;
    expect(readingOf(waiting, null)).toEqual({ value: 40, most: true });
    expect(readingOf(waiting, 20)).toEqual({ value: 3, most: false });
  });

  it("names the services a balancer sends to and leaves out their state", () => {
    const run = record({
      door: {
        type: "LOAD_BALANCER",
        counters: [
          ["backend:a:up", "GAUGE", "state", "a"],
          ["backend:a:requests", "COUNTER", undefined, "a"],
          ["active_backends", "GAUGE"],
        ],
        series: { "backend:a:requests": [1, 2, 3, 4] },
      },
      a: { type: "HTTP_SERVICE" },
    });
    expect(labels(run, "door")).toEqual(["Active backends", "Sent to a"]);
  });

  it("splits a shared database by who asks it", () => {
    const run = record(
      {
        a: { type: "HTTP_SERVICE", series: { database_queries: [1, 2, 3, 4] } },
        b: { type: "HTTP_SERVICE", series: { database_queries: [2, 4, 6, 8] } },
        db: { type: "POSTGRESQL" },
      },
      [
        ["a", "database", "db"],
        ["b", "database", "db"],
      ],
    );
    expect(labels(run, "db")).toEqual(["Queries from a", "Queries from b"]);
    expect(measuresOf(run, "db")[2].points.at(-1)!.v).toBe(8);
  });

  it("keeps apart what is wrong, counted up to each moment, and what the traffic already says", () => {
    const run = record({
      worker: {
        type: "WORKER",
        counters: [["tasks_completed"], ["tasks_failed"], ["results_written"]],
        series: {
          tasks_completed: [1, 2, 3, 4],
          tasks_failed: [0, 0, 1, 3],
          results_written: [1, 2, 3, 4],
        },
      },
    });

    expect(ownOf(run, "worker").map(({ name }) => name)).toEqual([
      "results_written",
    ]);
    const failed = (t: number | null) =>
      problemsOf(run, "worker", t).map(({ measure, count }) => [
        measure.words,
        count,
      ]);
    expect(failed(10)).toEqual([]);
    expect(failed(15)).toEqual([["given up", 1]]);
    expect(failed(null)).toEqual([["given up", 3]]);
    expect(wordsFor("misses", "1")).toBe("miss");
    expect(wordsFor("misses", "60")).toBe("misses");
  });
});
