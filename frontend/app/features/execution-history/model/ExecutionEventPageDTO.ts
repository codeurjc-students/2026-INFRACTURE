import type { ExecutionEventDTO } from "~/features/scenario-canvas/model/ExecutionEventDTO";

export type ExecutionEventCategory = "EVENTS" | "LOGS";

export interface ExecutionEventPageDTO {
  items: ExecutionEventDTO[];
  hasMore: boolean;
  nextAfter: number;
  expiredAt: string | null;
  retentionDays: number;
}
