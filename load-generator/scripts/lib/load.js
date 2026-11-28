// Shared helpers for Infracture k6 load scripts (no k6/* imports so Node can unit-test them).
export function integer(name, env = __ENV) {
  const value = Number(env[name]);
  if (!Number.isInteger(value)) {
    throw new Error(`${name} must be an integer`);
  }
  return value;
}

// Strips trailing slashes so `${base}/items/${id}` never produces double slashes.
export function baseUrl(url = __ENV.TARGET_URL) {
  if (!url) {
    throw new Error("TARGET_URL is required");
  }
  return String(url).replace(/\/+$/, "");
}

export function arrivalRateOptions({ discardResponseBodies = true, env = __ENV } = {}) {
  const virtualUsers = integer("VIRTUAL_USERS", env);
  return {
    discardResponseBodies,
    summaryTrendStats: ["avg", "p(95)", "max"],
    scenarios: {
      load: {
        executor: "constant-arrival-rate",
        rate: integer("REQUESTS_PER_SECOND", env),
        timeUnit: "1s",
        duration: `${integer("DURATION_SECONDS", env)}s`,
        preAllocatedVUs: virtualUsers,
        maxVUs: virtualUsers,
        // Stop waits at most this long for requests in flight.
        gracefulStop: "5s",
      },
    },
  };
}

// One line the backend can find in the logs. A metric k6 never recorded stays null instead of 0.
// Profiles with per-operation metrics pass their operation names to include an `operations` breakdown.
export function summary(data, operationNames = null) {
  const value = (metric, stat) => data.metrics[metric]?.values[stat] ?? null;
  const report = {
    requests: value("http_reqs", "count") ?? 0,
    failedRequests: value("http_req_failed", "passes") ?? 0,
    droppedIterations: value("dropped_iterations", "count") ?? 0,
    averageLatencyMs: value("http_req_duration", "avg"),
    p95LatencyMs: value("http_req_duration", "p(95)"),
  };
  if (Array.isArray(operationNames) && operationNames.length > 0) {
    const operations = {};
    for (const op of operationNames) {
      const failed = value(`op_${op}_failed`, "passes") ?? 0;
      const succeeded = value(`op_${op}_failed`, "fails") ?? 0;
      operations[op] = {
        requests: failed + succeeded,
        failedRequests: failed,
        averageLatencyMs: value(`op_${op}_duration`, "avg"),
        p95LatencyMs: value(`op_${op}_duration`, "p(95)"),
      };
    }
    report.operations = operations;
  }
  return { stdout: `INFRACTURE_SUMMARY ${JSON.stringify(report)}\n` };
}
