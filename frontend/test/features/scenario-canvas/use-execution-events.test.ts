import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import { useExecutionEvents } from "~/features/scenario-canvas/use-execution-events";
import { useExecution } from "~/features/scenario-canvas/use-execution";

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

  emit(type: string, data: unknown) {
    const payload = typeof data === "string" ? data : JSON.stringify(data);
    for (const cb of this.listeners.get(type) ?? []) {
      cb({ data: payload } as MessageEvent<string>);
    }
  }

  close() {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }
}

describe("useExecutionEvents and expired retention handling", () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("explains unavailable updates on reset and stops reconnecting when released events expired", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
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
    expect(result.current.resetNotice).toContain("Earlier updates are no longer kept");
    expect(result.current.state).toBe("closed");
    expect(source.closed).toBe(true);
  });

  it("also closes the stream on reset when a released execution only had its logs expire", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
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
    expect(result.current.resetNotice).toContain("Earlier updates are no longer kept");
    expect(result.current.state).toBe("closed");
    expect(source.closed).toBe(true);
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

    const { result } = renderHook(() =>
      useExecution("1", "2", expiredExecution),
    );

    expect(FakeEventSource.instances).toHaveLength(0);
    expect(result.current.stream).toBe("closed");
  });
});
