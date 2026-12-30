import { nodeView } from "./execution-status";
import type { ExecutionEventDTO } from "./model/ExecutionEventDTO";

const PHASES: Record<NonNullable<ExecutionEventDTO["phase"]>, string> = {
  RESERVED: "Run reserved the scenario",
  STARTING: "Starting the components",
  RUNNING: "Every component is healthy",
  STOPPING: "Removing the containers",
  RELEASED: "Cleanup finished",
};

const CAUSES: Record<NonNullable<ExecutionEventDTO["cause"]>, string> = {
  STOP_REQUESTED: "Stop requested",
  TIME_LIMIT: "Time limit reached",
  ACCOUNT_DEACTIVATED: "Account deactivated",
  FAILURE: "Failed",
  INTERRUPTION: "Interrupted by a backend restart",
};

// What one event says, in words.
export function describe(event: ExecutionEventDTO): string {
  if (event.kind === "LOG") return event.line ?? "";
  if (event.kind === "STATE")
    return event.status ? nodeView(event.status).label : "";
  switch (event.type) {
    case "PHASE":
      return event.phase ? PHASES[event.phase] : "";
    case "STOP": {
      const cause = event.cause ? CAUSES[event.cause] : "Stopping";
      return event.reason ? `${cause}: ${event.reason}` : cause;
    }
    case "CLEANUP_FAILED":
      return `Cleanup failed (attempt ${event.attempt}): ${event.error}`;
    case "RESPONSE":
      return `Answered ${event.response}`;
    case "LOGS_OMITTED":
      return `${event.count} more log lines left out`;
    case "FAULT":
      return describeFault(event);
    default:
      return "";
  }
}

function describeFault(event: ExecutionEventDTO): string {
  switch (event.faultStatus) {
    case "PENDING":
      return "Stop requested";
    case "ACTIVE":
      return "Stopped (fault)";
    case "REVERTING":
      return "Starting again";
    case "ENDED":
      return event.startedAt ? "Fault ended" : "Stop cancelled";
    case "FAILED":
      return event.reason ? `Fault failed: ${event.reason}` : "Fault failed";
    default:
      return "Fault updated";
  }
}
