import type { StatusView } from "~/features/scenario-canvas/execution-status";
import type { ExecutionSummaryDTO } from "./model/ExecutionSummaryDTO";

type ExecutionStateFields = Pick<
  ExecutionSummaryDTO,
  "phase" | "outcome" | "stopCause" | "interruptedPhase"
>;

// Labels every outcome by its real stop cause so stopped, timed-out, failed, or interrupted runs
// are never misread as an unconditional success.
export function executionOutcomeView(exec: ExecutionStateFields): StatusView {
  if (exec.phase === "RELEASED") {
    if (exec.outcome === "FAILED") {
      return { label: "Failed", tone: "failed" };
    }
    if (exec.stopCause === "ACCOUNT_DEACTIVATED") {
      return { label: "Interrupted by account deactivation", tone: "degraded" };
    }
    if (exec.outcome === "INTERRUPTED") {
      return { label: "Interrupted by restart", tone: "degraded" };
    }
    if (exec.stopCause === "TIME_LIMIT") {
      return { label: "Time limit reached", tone: "paused" };
    }
    return { label: "Stopped by you", tone: "paused" };
  }
  if (exec.stopCause === "FAILURE") {
    return { label: "Failed, cleaning up", tone: "failed" };
  }
  if (exec.stopCause === "INTERRUPTION") {
    return { label: "Interrupted, cleaning up", tone: "degraded" };
  }
  if (exec.stopCause === "ACCOUNT_DEACTIVATED") {
    return { label: "Account deactivated, stopping", tone: "degraded" };
  }
  if (exec.stopCause === "STOP_REQUESTED") {
    return { label: "Stopping", tone: "paused" };
  }
  if (exec.stopCause === "TIME_LIMIT") {
    return { label: "Time limit reached, stopping", tone: "paused" };
  }
  if (exec.phase === "RUNNING") {
    return { label: "Running", tone: "healthy" };
  }
  return {
    label: exec.phase === "RESERVED" ? "Reserved" : "Starting",
    tone: "recovering",
  };
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null) return "In progress";
  if (seconds < 1) return "< 1 s";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) {
    return `${hours} h ${String(minutes).padStart(2, "0")} m`;
  }
  if (minutes > 0) {
    return `${minutes} m ${String(rest).padStart(2, "0")} s`;
  }
  return `${rest} s`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

// Turns YYYY-MM-DD local date inputs into an exclusive [from, to) UTC ISO window covering full local days.
export function localDateRangeToIso(
  fromDate: string,
  toDate: string,
): { from?: string; to?: string; invalid?: boolean } {
  const parseLocalDay = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const date = new Date(year, month, day, 0, 0, 0, 0);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  };

  const start = fromDate ? parseLocalDay(fromDate) : null;
  const endDay = toDate ? parseLocalDay(toDate) : null;
  if ((fromDate && !start) || (toDate && !endDay)) {
    return { invalid: true };
  }
  const endExclusive = endDay
    ? new Date(
        endDay.getFullYear(),
        endDay.getMonth(),
        endDay.getDate() + 1,
        0,
        0,
        0,
        0,
      )
    : null;
  if (start && endExclusive && start >= endExclusive) {
    return { invalid: true };
  }
  return {
    from: start?.toISOString(),
    to: endExclusive?.toISOString(),
  };
}
