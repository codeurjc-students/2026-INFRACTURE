import type {
  MetricComponentDTO,
  MetricDescriptorDTO,
  MetricKind,
  MetricSampleDTO,
} from "./model/ExecutionMetricsDTO";

const LABELS: Record<string, string> = {
  requests: "Requests",
  errors: "Errors",
  tasks_published: "Tasks published",
  tasks_publish_failed: "Publish failures",
  tasks_completed: "Tasks completed",
  tasks_retried: "Tasks retried",
  tasks_failed: "Tasks failed",
  results_written: "Results written",
  results_write_failed: "Result write failures",
  processing_time_avg_ms: "Avg processing time",
  messages_ready: "Messages ready",
  messages_unacked: "Messages unacked",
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

const ORDER = [
  "requests",
  "errors",
  "tasks_published",
  "tasks_publish_failed",
  "tasks_completed",
  "tasks_retried",
  "tasks_failed",
  "results_written",
  "results_write_failed",
  "processing_time_avg_ms",
  "messages_ready",
  "messages_unacked",
  "messages_published",
  "messages_delivered",
  "cache_hits",
  "cache_misses",
  "cache_errors",
  "database_queries",
  "downstream_calls",
  "downstream_failures",
  "downstream_timeouts",
];

const totalFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const rateFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

export interface CounterReading {
  name: string;
  label: string;
  kind: MetricKind;
  unit: string | null;
  total: number | null;
  ratePerSecond: number | null;
  at: string | null;
}

export function counterLabel(name: string) {
  if (Object.hasOwn(LABELS, name)) return LABELS[name];
  const spaced = name.replaceAll("_", " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

// Orders known counters consistently because JSONB does not preserve key order.
function orderedDescriptors(descriptors: MetricDescriptorDTO[]) {
  return [...descriptors].sort((left, right) => {
    const leftIndex = ORDER.indexOf(left.name);
    const rightIndex = ORDER.indexOf(right.name);
    if (leftIndex !== -1 && rightIndex !== -1) return leftIndex - rightIndex;
    if (leftIndex !== -1) return -1;
    if (rightIndex !== -1) return 1;
    return left.name.localeCompare(right.name);
  });
}

// Summarizes each metric declared by the component:
// - COUNTER: latest cumulative total and rate per second between the two latest readings (omitted on drop).
// - GAUGE: latest instantaneous level only, never a per-second rate.
export function counterReadings(
  component: MetricComponentDTO | undefined,
  samples: MetricSampleDTO[],
): CounterReading[] {
  if (!component || component.counters.length === 0) return [];
  const own = samples.filter((sample) => sample.componentKey === component.key);
  return orderedDescriptors(component.counters).map(({ name, kind, unit }) => {
    const present = own.filter(
      (sample) =>
        sample.counters != null &&
        Object.hasOwn(sample.counters, name) &&
        Number.isFinite(sample.counters[name]),
    );
    const latest = present.at(-1);
    if (!latest) {
      return {
        name,
        label: counterLabel(name),
        kind,
        unit,
        total: null,
        ratePerSecond: null,
        at: null,
      };
    }
    const total = latest.counters[name];
    let ratePerSecond: number | null = null;
    if (kind === "COUNTER") {
      const previous = present.at(-2);
      if (previous) {
        const delta = total - previous.counters[name];
        const seconds =
          (Date.parse(latest.at) - Date.parse(previous.at)) / 1000;
        if (delta >= 0 && seconds > 0) {
          ratePerSecond = delta / seconds;
        }
      }
    }
    return {
      name,
      label: counterLabel(name),
      kind,
      unit,
      total,
      ratePerSecond,
      at: latest.at,
    };
  });
}

export function latestCounterAt(readings: CounterReading[]): string | null {
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const reading of readings) {
    if (!reading.at) continue;
    const ms = Date.parse(reading.at);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latest = reading.at;
    }
  }
  return latest;
}

export function formatCounter(reading: CounterReading) {
  if (reading.total === null) return "No reading";
  const value = totalFormat.format(reading.total);
  const withUnit = reading.unit ? `${value} ${reading.unit}` : value;
  if (reading.kind === "GAUGE" || reading.ratePerSecond === null) {
    return withUnit;
  }
  return `${withUnit} · ${rateFormat.format(reading.ratePerSecond)}/s`;
}
