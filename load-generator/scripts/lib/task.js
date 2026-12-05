// Pure helpers for TASK_PRODUCER (no k6/* imports so Node can unit-test them).
export const TASK_PATH = "/tasks";
export const ACCEPTED_STATUS = 202;

// Builds a reproducible task creation payload from the global iteration index.
export function buildTaskPayload(iteration) {
  if (!Number.isInteger(iteration) || iteration < 0) {
    throw new Error("iteration must be a non-negative integer");
  }
  return { sequence: iteration };
}
