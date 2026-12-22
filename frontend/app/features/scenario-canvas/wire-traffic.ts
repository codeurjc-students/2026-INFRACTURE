import { backendReadings, counterReadings } from "./execution-counters";
import type { ExecutionMetricsSeries } from "./use-execution-metrics";

// The counters of the source component that count what leaves through each port.
const PORT_COUNTERS: Record<string, string[]> = {
  cache: ["cache_hits", "cache_misses"],
  database: ["database_queries"],
  downstream: ["downstream_calls"],
  // An HTTP Service publishes to its queue and a worker takes messages from it.
  queue: ["tasks_published", "tasks_completed", "tasks_failed"],
  result: ["results_written"],
};

// Requests per second going through one wire, from the source's own counters, or null without a reading.
export function wireRate(
  sourceKey: string,
  port: string,
  targetKey: string,
  { metrics, samples }: Pick<ExecutionMetricsSeries, "metrics" | "samples">,
): number | null {
  const component = metrics?.components.find(({ key }) => key === sourceKey);
  if (!component) return null;
  if (port === "backends") {
    return (
      backendReadings(component, samples).find(({ key }) => key === targetKey)
        ?.ratePerSecond ?? null
    );
  }
  const names = Object.hasOwn(PORT_COUNTERS, port) ? PORT_COUNTERS[port] : [];
  const rates = counterReadings(component, samples).flatMap((reading) =>
    names.includes(reading.name) && reading.ratePerSecond !== null
      ? [reading.ratePerSecond]
      : [],
  );
  return rates.length > 0 ? rates.reduce((sum, rate) => sum + rate, 0) : null;
}

// Messages waiting in a queue in its latest reading, or null when it has none.
export function messagesWaiting(
  key: string,
  { metrics, samples }: Pick<ExecutionMetricsSeries, "metrics" | "samples">,
): number | null {
  const component = metrics?.components.find((one) => one.key === key);
  return (
    counterReadings(component, samples).find(
      ({ name }) => name === "messages_ready",
    )?.total ?? null
  );
}
