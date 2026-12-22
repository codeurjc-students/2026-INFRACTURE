const LABELS: Record<string, string> = {
  requests: "Requests",
  errors: "Errors",
  requests_rejected: "Rejected (503)",
  active_backends: "Active backends",
  tasks_published: "Tasks published",
  tasks_publish_failed: "Publish failures",
  tasks_completed: "Tasks completed",
  tasks_retried: "Tasks retried",
  tasks_failed: "Tasks failed",
  results_written: "Results written",
  results_write_failed: "Result write failures",
  processing_time_avg_ms: "Average time per task",
  messages_ready: "Messages waiting",
  messages_unacked: "Messages in progress",
  messages_published: "Messages published",
  messages_delivered: "Messages delivered",
  cache_hits: "Cache hits",
  cache_misses: "Cache misses",
  cache_errors: "Cache errors",
  database_queries: "Database queries",
  downstream_calls: "Downstream calls",
  downstream_failures: "Downstream failures",
  downstream_timeouts: "Downstream timeouts",
};

// A counter in words, also one this version does not know yet.
export function counterLabel(name: string) {
  if (Object.hasOwn(LABELS, name)) return LABELS[name];
  const spaced = name.replaceAll("_", " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
