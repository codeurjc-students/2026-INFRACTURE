// The counters of the source component that count what leaves through each port.
export const PORT_COUNTERS: Record<string, string[]> = {
  cache: ["cache_hits", "cache_misses"],
  database: ["database_queries"],
  downstream: ["downstream_calls"],
  // An HTTP Service publishes to its queue and a worker takes messages from it.
  queue: ["tasks_published", "tasks_completed", "tasks_failed"],
  result: ["results_written"],
};
