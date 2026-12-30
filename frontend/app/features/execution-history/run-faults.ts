import type {
  ExecutionDTO,
  FaultActionDTO,
} from "~/features/scenario-canvas/model/ExecutionDTO";
import { secondsSince, type RunRecord } from "./run-record";

const OPEN = new Set<FaultActionDTO["status"]>([
  "PENDING",
  "ACTIVE",
  "REVERTING",
]);

export const openFaultFor = ({ faults }: ExecutionDTO, key: string) =>
  faults?.find(({ target, status }) => target.key === key && OPEN.has(status));

// An error stays long enough to be read.
const STAYS = 30;

// What was asked for just now and could not be done, and why.
export function failedFaults({ execution, length }: RunRecord) {
  return execution.components.flatMap(({ key, name }) => {
    const last = execution.faults
      ?.filter(({ target }) => target.key === key)
      .at(-1);
    if (last?.status !== "FAILED" || last.endedAt === null) return [];
    if (length - secondsSince(execution, last.endedAt) > STAYS) return [];
    return {
      id: last.id,
      title: `${name} could not be ${last.startedAt ? "started" : "stopped"}`,
      reason: last.failureReason,
    };
  });
}

export const canInjectFaults = ({ execution }: RunRecord) =>
  execution.phase === "RUNNING" && execution.stopCause === null;

export interface AppliedFault {
  key: string;
  from: number;
  // Null until its container starts again.
  to: number | null;
}

export const appliedFaults = ({ execution }: RunRecord): AppliedFault[] =>
  (execution.faults ?? []).flatMap(({ target, startedAt, endedAt }) =>
    startedAt === null
      ? []
      : {
          key: target.key,
          from: secondsSince(execution, startedAt),
          to: endedAt === null ? null : secondsSince(execution, endedAt),
        },
  );
