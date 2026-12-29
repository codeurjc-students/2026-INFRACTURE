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

export interface AdminUserDTO extends Omit<
  UserDTO,
  "bio" | "emailVerified" | "followListsPublic"
> {
  activeExecution: AdminActiveExecutionDTO | null;
}

export interface PendingAccountDeletionDTO {
  id: number;
  username: string;
  displayName: string;
  requestedAt: string;
  remainingProjects: number;
  error: string | null;
  activeExecution: AdminActiveExecutionDTO | null;
}
