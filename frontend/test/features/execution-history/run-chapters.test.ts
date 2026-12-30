import { describe, expect, it } from "vitest";
import {
  chaptersOf,
  marksOf,
  spanFor,
} from "~/features/execution-history/run-chapters";
import { toRunRecord } from "~/features/execution-history/run-record";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import type { ExecutionEventDTO } from "~/features/scenario-canvas/model/ExecutionEventDTO";

const START = Date.parse("2026-12-14T12:00:00Z");
const at = (second: number) => new Date(START + second * 1000).toISOString();

function record(
  events: Partial<ExecutionEventDTO>[],
  overrides: Partial<ExecutionDTO> = {},
) {
  return toRunRecord(
    {
      id: 1,
      phase: "RELEASED",
      stopCause: "STOP_REQUESTED",
      createdAt: at(0),
      durationSeconds: 100,
      components: [
        { key: "a", name: "api-1" },
        { key: "b", name: "api-2" },
      ],
      connections: [],
      workload: { targetKey: "a", summaryCollectedAt: at(70) },
      ...overrides,
    } as unknown as ExecutionDTO,
    events.map((event, i) => ({ id: i + 1, ...event }) as ExecutionEventDTO),
    { components: [], samples: [] },
  );
}

const RUNNING = { type: "PHASE", phase: "RUNNING", at: at(10) } as const;
const STOP = { type: "STOP", cause: "STOP_REQUESTED", at: at(95) } as const;
const state = (second: number, componentKey: string, status: string) =>
  ({ kind: "STATE", componentKey, status, at: at(second) }) as never;

describe("chapters of a run", () => {
  it("names each part, from the start to the clean up", () => {
    expect(chaptersOf(record([RUNNING, STOP]))).toEqual([
      { name: "Starting", from: 0, to: 10 },
      { name: "Under load", from: 10, to: 70 },
      { name: "Load ended", from: 70, to: 95 },
      { name: "Stopping", from: 95, to: 100 },
    ]);
  });

  it("does not talk about a load that was not there", () => {
    expect(
      chaptersOf(record([RUNNING], { workload: null })).map(({ name }) => name),
    ).toEqual(["Starting", "Running, no load"]);
  });

  it("does not make them up when the events are gone", () => {
    expect(chaptersOf(record([]))).toEqual([]);
  });
});

describe("marks of a run", () => {
  it("keeps each fall until that component was healthy again", () => {
    const run = record([
      RUNNING,
      state(20, "a", "UNHEALTHY"),
      state(22, "a", "EXITED"),
      state(40, "a", "HEALTHY"),
      state(50, "b", "EXITED"),
      STOP,
      state(96, "a", "EXITED"),
    ]);
    expect(marksOf(run)).toEqual([
      {
        t: 20,
        end: 40,
        key: "a",
        what: "Not healthy",
        text: "api-1 is not healthy",
      },
      {
        t: 50,
        end: null,
        key: "b",
        what: "Stopped",
        text: "api-2 stopped",
      },
    ]);
  });

  it("knows which falls someone asked for, also when the events are gone", () => {
    const faults = [
      {
        target: { kind: "COMPONENT", key: "b" },
        startedAt: at(49),
        endedAt: at(60),
      },
    ] as ExecutionDTO["faults"];
    const asked = {
      key: "b",
      what: "Stopped by you",
      text: "You stopped api-2",
    };
    const seen = record(
      [RUNNING, state(50, "b", "EXITED"), state(64, "b", "HEALTHY"), STOP],
      { faults },
    );
    expect(marksOf(seen)).toEqual([{ t: 49, end: 64, ...asked }]);
    expect(marksOf(record([], { faults }))).toEqual([
      { t: 49, end: 60, ...asked },
    ]);
  });

  it("says when it was stopped by its time limit", () => {
    const run = record([RUNNING, { ...STOP, cause: "TIME_LIMIT" }]);
    expect(marksOf(run)).toHaveLength(1);
    expect(marksOf(run)[0].t).toBe(95);
  });
});

describe("spanFor", () => {
  it("leaves room for what comes next, in steps", () => {
    expect(spanFor(0)).toBe(60);
    expect(spanFor(57)).toBe(60);
    expect(spanFor(59)).toBe(90);
    expect(spanFor(4000)).toBe(4200);
  });
});
