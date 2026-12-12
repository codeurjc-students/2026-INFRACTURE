import type { UserDTO } from "~/features/auth/model/UserDTO";

export interface AdminActiveExecutionDTO {
  phase: "RESERVED" | "STARTING" | "RUNNING" | "STOPPING" | "RELEASED";
  stopCause:
    | "STOP_REQUESTED"
    | "TIME_LIMIT"
    | "ACCOUNT_DEACTIVATED"
    | "FAILURE"
    | "INTERRUPTION"
    | null;
  cleanupFailures: number;
  cleanupError: string | null;
  cleanupRetryNeeded: boolean;
}

export interface AdminUserDTO extends UserDTO {
  activeExecution: AdminActiveExecutionDTO | null;
}
