// TASK_PRODUCER: POST /tasks with {"sequence": n} at a fixed rate; only HTTP 202 counts as success.
// RANDOM_SEED is kept in the workload snapshot for contract uniformity, like CONSTANT_HTTP.
import http from "k6/http";
import exec from "k6/execution";
import { arrivalRateOptions, baseUrl, summary } from "./lib/load.js";
import { ACCEPTED_STATUS, TASK_PATH, buildTaskPayload } from "./lib/task.js";

const target = baseUrl();
const jsonHeaders = { "Content-Type": "application/json" };

// Only 202 Accepted counts as a published task; 200, 4xx, 503 or network errors count as failed.
http.setResponseCallback(http.expectedStatuses(ACCEPTED_STATUS));

export const options = arrivalRateOptions();

export default function () {
  const payload = buildTaskPayload(exec.scenario.iterationInTest);
  http.post(`${target}${TASK_PATH}`, JSON.stringify(payload), {
    timeout: "10s",
    headers: jsonHeaders,
    tags: { name: "POST /tasks" },
  });
}

export function handleSummary(data) {
  return summary(data);
}
