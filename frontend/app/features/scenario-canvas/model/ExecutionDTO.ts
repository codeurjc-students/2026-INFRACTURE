import type { ExecutedComponentDTO } from "./ExecutedComponentDTO";
import type { ExecutedWorkloadDTO } from "./ExecutedWorkloadDTO";

export type FaultTargetKind = "COMPONENT";
export type FaultKind = "STOP";
export type FaultStatus =
  | "PENDING"
  | "ACTIVE"
  | "REVERTING"
  | "ENDED"
  | "FAILED";

export interface FaultTargetDTO {
  kind: FaultTargetKind;
  key: string;
}

export interface FaultActionDTO {
  id: number;
  kind: FaultKind;
  target: FaultTargetDTO;
  status: FaultStatus;
  requestedAt: string;
  startedAt: string | null;
  endedAt: string | null;
  failureReason: string | null;
}

export interface ExecutedConnectionDTO {
  sourceKey: string;
  port: string;
  targetKey: string;
}

export interface EvidenceCategoryDTO {
  retentionDays: number;
  expiredAt: string | null;
}

export interface ExecutionEvidenceDTO {
  logs: EvidenceCategoryDTO;
  events: EvidenceCategoryDTO;
  metrics: EvidenceCategoryDTO;
}

export interface ExecutionPlanNodeDTO {
  key: string;
  host: string;
  container: {
    image: string;
  };
  limits: {
    cpus: number;
    memoryBytes: number;
    pids: number;
  };
}

export interface ExecutionPlanDTO {
  project: string;
  nodes: ExecutionPlanNodeDTO[];
}

// One run of an exact scenario revision. The phase says what the engine is doing, the stop cause
// why it stops, and the outcome how it ended once released.
export interface ExecutionDTO {
  id: number;
  scenarioId: number;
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
  // When a backend restart found the execution open, and what it was doing; null when none did.
  interruptedAt: string | null;
  interruptedPhase: "RESERVED" | "STARTING" | "RUNNING" | "STOPPING" | null;
  // Failed cleanups in a row since the last Stop and the last error. They never change the outcome.
  cleanupFailures: number;
  cleanupError: string | null;
  // The automatic attempts are spent: the cleanup waits until the owner presses Stop again.
  cleanupRetryNeeded: boolean;
  createdAt: string;
  // Fixed when every node is healthy; the server ends the experiment at this time.
  deadlineAt: string | null;
  // Whole seconds until the deadline by the server's clock, or null when no countdown applies.
  secondsLeft: number | null;
  // Whole seconds remaining in the post-fault recovery window, or null when no window applies.
  recoverySecondsLeft?: number | null;
  releasedAt: string | null;
  components: ExecutedComponentDTO[];
  // null when the scenario had no load.
  workload: ExecutedWorkloadDTO | null;
  // Frozen execution plan (no secrets), connections, names and retention metadata.
  plan?: ExecutionPlanDTO | null;
  projectId?: number;
  scenarioName?: string;
  durationSeconds?: number | null;
  connections?: ExecutedConnectionDTO[];
  faults?: FaultActionDTO[];
  evidence?: ExecutionEvidenceDTO;
}
