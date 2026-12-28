import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutionDTO } from "~/features/scenario-canvas/model/ExecutionDTO";
import { useExecution } from "~/features/scenario-canvas/use-execution";
import { HttpError } from "~/shared/api/api-fetch";

const getCurrentExecution = vi.fn();
const runScenario = vi.fn();
const stopExecution = vi.fn();

vi.mock("~/features/scenario-canvas/api/execution-service", () => ({
  getCurrentExecution: (...args: unknown[]) => getCurrentExecution(...args),
  runScenario: (...args: unknown[]) => runScenario(...args),
  stopExecution: (...args: unknown[]) => stopExecution(...args),
}));

let onStreamEvent: (() => void) | null = null;
vi.mock("~/features/scenario-canvas/use-execution-events", () => ({
  useExecutionEvents: (
    _projectId: string,
    _scenarioId: string,
    executionId: number | null,
    onEvent: () => void,
  ) => {
    onStreamEvent = executionId === null ? null : onEvent;
  },
}));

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
    components: [],
    workload: null,
    ...overrides,
  };
}

describe("useExecution action pending and finished states", () => {
  beforeEach(() => {
    getCurrentExecution.mockReset();
    runScenario.mockReset();
    stopExecution.mockReset();
    onStreamEvent = null;
  });

  it("tracks pending while Run is in flight and transitions to active then released on SSE updates", async () => {
    let resolveRun!: (execution: ExecutionDTO) => void;
    runScenario.mockImplementationOnce(
      () =>
        new Promise<ExecutionDTO>((resolve) => {
          resolveRun = resolve;
        }),
    );

    const { result } = renderHook(() => useExecution("1", "2", null));
    expect(result.current.active).toBe(false);
    expect(result.current.pending).toBe(false);

    let runPromise!: Promise<unknown>;
    act(() => {
      runPromise = result.current.run(1);
    });
    expect(result.current.pending).toBe(true);

    await act(async () => {
      await result.current.run(1);
    });
    expect(runScenario).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRun(makeExecution({ phase: "RESERVED" }));
      await runPromise;
    });
    expect(result.current.pending).toBe(false);
    expect(result.current.active).toBe(true);
    expect(result.current.execution?.phase).toBe("RESERVED");

    getCurrentExecution.mockResolvedValueOnce(
      makeExecution({
        phase: "RELEASED",
        outcome: "COMPLETED",
        stopCause: "STOP_REQUESTED",
        releasedAt: "2026-12-27T10:01:00Z",
      }),
    );
    await act(async () => {
      onStreamEvent?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.active).toBe(false);
    expect(result.current.execution?.phase).toBe("RELEASED");
    expect(result.current.stopping).toBe(false);
  });

  it("tracks pending, stopping, retryCleanup and error states during Stop", async () => {
    let resolveStop!: (execution: ExecutionDTO) => void;
    stopExecution.mockImplementationOnce(
      () =>
        new Promise<ExecutionDTO>((resolve) => {
          resolveStop = resolve;
        }),
    );

    const { result } = renderHook(() =>
      useExecution("1", "2", makeExecution({ phase: "RUNNING" })),
    );
    expect(result.current.stopping).toBe(false);
    expect(result.current.retryCleanup).toBe(false);

    act(() => {
      result.current.stop();
    });
    expect(result.current.pending).toBe(true);

    await act(async () => {
      resolveStop(
        makeExecution({ phase: "STOPPING", stopCause: "STOP_REQUESTED" }),
      );
      await Promise.resolve();
    });
    expect(result.current.pending).toBe(false);
    expect(result.current.stopping).toBe(true);
    expect(result.current.retryCleanup).toBe(false);

    getCurrentExecution.mockResolvedValueOnce(
      makeExecution({
        phase: "STOPPING",
        stopCause: "STOP_REQUESTED",
        cleanupFailures: 3,
        cleanupError: "volume busy",
        cleanupRetryNeeded: true,
      }),
    );
    await act(async () => {
      onStreamEvent?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.stopping).toBe(false);
    expect(result.current.retryCleanup).toBe(true);

    stopExecution.mockRejectedValueOnce(new HttpError(503, "Try again soon."));
    await act(async () => {
      result.current.stop();
      await Promise.resolve();
    });
    expect(result.current.pending).toBe(false);
    expect(result.current.error).toBe("Try again soon.");
  });
});
