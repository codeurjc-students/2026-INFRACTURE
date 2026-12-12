export type ExecutionResultFilter =
  | "COMPLETED"
  | "FAILED"
  | "INTERRUPTED"
  | "ACTIVE";

export type ExecutionHistorySort =
  | "recent"
  | "oldest"
  | "longest"
  | "shortest";

export interface ExecutionSummaryDTO {
  id: number;
  projectId: number;
  projectName: string;
  scenarioId: number;
  scenarioName: string;
  scenarioRevision: number;
  phase: "RESERVED" | "STARTING" | "RUNNING" | "STOPPING" | "RELEASED";
  stopCause:
    | "STOP_REQUESTED"
    | "TIME_LIMIT"
    | "ACCOUNT_DEACTIVATED"
    | "FAILURE"
    | "INTERRUPTION"
    | null;
  outcome: "COMPLETED" | "FAILED" | "INTERRUPTED" | null;
  failureReason: string | null;
  interruptedAt: string | null;
  interruptedPhase: "RESERVED" | "STARTING" | "RUNNING" | "STOPPING" | null;
  createdAt: string;
  releasedAt: string | null;
  durationSeconds: number | null;
}
