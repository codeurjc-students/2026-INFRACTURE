import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import { useExecutionEvents } from "~/features/scenario-canvas/use-execution-events";
import { useExecution } from "~/features/scenario-canvas/use-execution";

const renewSession = vi.fn();
vi.mock("~/shared/api/api-fetch", async () => ({
  ...(await vi.importActual<typeof import("~/shared/api/api-fetch")>(
    "~/shared/api/api-fetch",
  )),
  renewSession: () => renewSession(),
}));

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static readonly CLOSED = 2;
  readyState = 1;
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();

  constructor(public readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, cb: (event: MessageEvent<string>) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(cb);
    this.listeners.set(type, list);
  }

  emit(type: string, data: unknown, lastEventId = "") {
    const payload = typeof data === "string" ? data : JSON.stringify(data);
    for (const cb of this.listeners.get(type) ?? []) {
      cb({ data: payload, lastEventId } as MessageEvent<string>);
    }
  }

  close() {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }

  // The server refuses the reconnection, for example with an expired session.
  refuse() {
    this.readyState = FakeEventSource.CLOSED;
    this.onerror?.();
  }
}

describe("useExecutionEvents and expired retention handling", () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    renewSession.mockReset().mockResolvedValue(true);
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads the execution again on reset and stops reconnecting when released events expired", () => {
    const onChange = vi.fn();
    renderHook(() =>
      useExecutionEvents("1", "2", 42, onChange),
    );

    expect(FakeEventSource.instances).toHaveLength(1);
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emit("reset", {
        id: 42,
        phase: "RELEASED",
        evidence: {
          logs: { retentionDays: 7, expiredAt: "2026-11-28T00:00:00Z" },
          events: { retentionDays: 30, expiredAt: "2026-12-21T00:00:00Z" },
          metrics: { retentionDays: 30, expiredAt: null },
        },
      });
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(source.closed).toBe(true);
  });

  it("also closes the stream on reset when a released execution only had its logs expire", () => {
    const onChange = vi.fn();
    renderHook(() =>
      useExecutionEvents("1", "2", 43, onChange),
    );

    const source = FakeEventSource.instances[0];
    act(() => {
      source.emit("reset", {
        id: 43,
        phase: "RELEASED",
        evidence: {
          logs: { retentionDays: 7, expiredAt: "2026-11-28T00:00:00Z" },
          events: { retentionDays: 30, expiredAt: null },
          metrics: { retentionDays: 30, expiredAt: null },
        },
      });
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(source.closed).toBe(true);
  });

  it.each([
    { lastEventId: "40", url: /\/executions\/42\/events\?after=40$/ },
    { lastEventId: "", url: /\/executions\/42\/events$/ },
  ])(
    "reopens after the reset of an active execution with id '$lastEventId'",
    async ({ lastEventId, url }) => {
      renderHook(() =>
        useExecutionEvents("1", "2", 42, vi.fn(), { initialCursor: 99 }),
      );
      const source = FakeEventSource.instances[0];

      await act(async () => {
        source.emit("reset", { id: 42, phase: "RUNNING" }, lastEventId);
        source.refuse();
      });

      expect(FakeEventSource.instances).toHaveLength(2);
      expect(FakeEventSource.instances[1].url).toMatch(url);
    },
  );

  it("follows only what is newer than the reset of an active execution", () => {
    const onEvent = vi.fn();
    renderHook(() =>
      useExecutionEvents("1", "2", 42, vi.fn(), { onEvent }),
    );
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emit("reset", { id: 42, phase: "RUNNING" }, "40");
      source.emit("log", { id: 40, kind: "LOG", line: "already counted" });
      source.emit("log", { id: 41, kind: "LOG", line: "new" });
    });

    expect(source.closed).toBe(false);
    expect(onEvent.mock.calls.map(([event]) => event.id)).toEqual([41]);
  });

  it("shows the final state in Design and stops when a finished execution has no events to send", async () => {
    const running = { id: 42, phase: "RUNNING" } as ExecutionDTO;
    const finished = { ...running, phase: "RELEASED" as const };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(finished)),
    );
    const { result } = renderHook(() => useExecution("1", "2", running));
    const source = FakeEventSource.instances[0];

    await act(async () => {
      source.emit("reset", finished);
    });
    await waitFor(() => expect(result.current.active).toBe(false));

    expect(result.current.execution?.phase).toBe("RELEASED");
    expect(source.closed).toBe(true);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it("does not open an SSE stream for a released execution whose events have already expired", () => {
    const expiredExecution: ExecutionDTO = {
      id: 42,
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
      createdAt: "2026-11-21T10:00:00Z",
      deadlineAt: null,
      secondsLeft: null,
      releasedAt: "2026-11-21T10:01:00Z",
      components: [],
      workload: null,
      evidence: {
        logs: { retentionDays: 7, expiredAt: null },
        events: { retentionDays: 30, expiredAt: "2026-12-21T10:01:00Z" },
        metrics: { retentionDays: 30, expiredAt: null },
      },
    };

    renderHook(() =>
      useExecution("1", "2", expiredExecution),
    );

    expect(FakeEventSource.instances).toHaveLength(0);
  });
});
