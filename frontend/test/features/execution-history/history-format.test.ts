import { describe, expect, it } from "vitest";
import {
  executionOutcomeView,
  formatDuration,
  formatTimestamp,
} from "~/features/execution-history/history-format";

describe("history format", () => {
  it("labels stop causes accurately without false success", () => {
    expect(
      executionOutcomeView({
        phase: "RELEASED",
        outcome: "COMPLETED",
        stopCause: "STOP_REQUESTED",
        interruptedPhase: null,
      }).label,
    ).toBe("Stopped by you");
    expect(
      executionOutcomeView({
        phase: "RELEASED",
        outcome: "COMPLETED",
        stopCause: "TIME_LIMIT",
        interruptedPhase: null,
      }).label,
    ).toBe("Time limit reached");
    expect(
      executionOutcomeView({
        phase: "RELEASED",
        outcome: "FAILED",
        stopCause: "FAILURE",
        interruptedPhase: null,
      }).label,
    ).toBe("Failed");
    expect(
      executionOutcomeView({
        phase: "RELEASED",
        outcome: "INTERRUPTED",
        stopCause: "INTERRUPTION",
        interruptedPhase: "RUNNING",
      }).label,
    ).toBe("Interrupted by restart");
    expect(
      executionOutcomeView({
        phase: "RELEASED",
        outcome: "INTERRUPTED",
        stopCause: "ACCOUNT_DEACTIVATED",
        interruptedPhase: null,
      }).label,
    ).toBe("Interrupted by account deactivation");
    expect(
      executionOutcomeView({
        phase: "STOPPING",
        outcome: null,
        stopCause: "ACCOUNT_DEACTIVATED",
        interruptedPhase: null,
      }).label,
    ).toBe("Account deactivated, stopping");
    expect(
      executionOutcomeView({
        phase: "STOPPING",
        outcome: null,
        stopCause: "FAILURE",
        interruptedPhase: null,
      }).label,
    ).toBe("Failed, cleaning up");
    expect(
      executionOutcomeView({
        phase: "STOPPING",
        outcome: null,
        stopCause: "INTERRUPTION",
        interruptedPhase: "STARTING",
      }).label,
    ).toBe("Interrupted, cleaning up");
    expect(
      executionOutcomeView({
        phase: "STOPPING",
        outcome: null,
        stopCause: "STOP_REQUESTED",
        interruptedPhase: null,
      }).label,
    ).toBe("Stopping");
    expect(
      executionOutcomeView({
        phase: "STOPPING",
        outcome: null,
        stopCause: "TIME_LIMIT",
        interruptedPhase: null,
      }).label,
    ).toBe("Time limit reached, stopping");
    expect(
      executionOutcomeView({
        phase: "RUNNING",
        outcome: null,
        stopCause: null,
        interruptedPhase: null,
      }).label,
    ).toBe("Running");
    expect(
      executionOutcomeView({
        phase: "RESERVED",
        outcome: null,
        stopCause: null,
        interruptedPhase: null,
      }).label,
    ).toBe("Reserved");
    expect(
      executionOutcomeView({
        phase: "STARTING",
        outcome: null,
        stopCause: null,
        interruptedPhase: null,
      }).label,
    ).toBe("Starting");
  });

  it("formats durations and timestamps", () => {
    expect(formatDuration(null)).toBe("In progress");
    expect(formatDuration(0)).toBe("< 1 s");
    expect(formatDuration(45)).toBe("45 s");
    expect(formatDuration(125)).toBe("2 m 05 s");
    expect(formatDuration(3720)).toBe("1 h 02 m");
    expect(formatTimestamp(null)).toBe("—");
    expect(formatTimestamp("2026-11-21T10:00:00Z")).toContain("2026");
  });
});
