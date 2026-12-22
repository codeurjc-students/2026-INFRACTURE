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

const startOfDay = (at: Date) =>
  new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();

// "Today", "Yesterday" or "Monday 14 December", by the browser's clock.
export function dayLabel(iso: string) {
  const at = new Date(iso);
  const now = new Date();
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return at.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: at.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}

export function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
