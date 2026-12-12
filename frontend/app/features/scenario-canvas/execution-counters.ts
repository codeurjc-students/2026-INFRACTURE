import type {
  MetricComponentDTO,
  MetricDescriptorDTO,
  MetricKind,
  MetricSampleDTO,
} from "./model/ExecutionMetricsDTO";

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
  "requests_rejected",
  "active_backends",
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

export interface BackendReading {
  key: string;
  label: string;
  state: "UP" | "DOWN" | null;
  requests: number | null;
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

function summarizeSeries(
  descriptor: MetricDescriptorDTO,
  own: MetricSampleDTO[],
) {
  const present = own.filter(
    (sample) =>
      sample.counters != null &&
      Object.hasOwn(sample.counters, descriptor.name) &&
      Number.isFinite(sample.counters[descriptor.name]),
  );
  const latest = present.at(-1);
  if (!latest) {
    return { total: null, ratePerSecond: null, at: null };
  }
  const total = latest.counters[descriptor.name];
  let ratePerSecond: number | null = null;
  if (descriptor.kind === "COUNTER") {
    const previous = present.at(-2);
    if (previous) {
      const delta = total - previous.counters[descriptor.name];
      const seconds =
        (Date.parse(latest.at) - Date.parse(previous.at)) / 1000;
      if (delta >= 0 && seconds > 0) {
        ratePerSecond = delta / seconds;
      }
    }
  }
  return { total, ratePerSecond, at: latest.at };
}

// Summarizes each top-level metric declared by the component (per-subject metrics are handled by backendReadings):
// - COUNTER: latest cumulative total and rate per second between the two latest readings (omitted on drop).
// - GAUGE: latest instantaneous level only, never a per-second rate.
export function counterReadings(
  component: MetricComponentDTO | undefined,
  samples: MetricSampleDTO[],
): CounterReading[] {
  if (!component || component.counters.length === 0) return [];
  const topLevel = component.counters.filter(
    (descriptor) => descriptor.subject == null,
  );
  if (topLevel.length === 0) return [];
  const own = samples.filter((sample) => sample.componentKey === component.key);
  return orderedDescriptors(topLevel).map((descriptor) => {
    const { total, ratePerSecond, at } = summarizeSeries(descriptor, own);
    return {
      name: descriptor.name,
      label: counterLabel(descriptor.name),
      kind: descriptor.kind,
      unit: descriptor.unit,
      total,
      ratePerSecond,
      at,
    };
  });
}

// Summarizes per-backend traffic and UP/DOWN state reported by a Load Balancer, grouped by subject UUID and
// sorted deterministically by backend name (because JSONB does not preserve key order).
export function backendReadings(
  component: MetricComponentDTO | undefined,
  samples: MetricSampleDTO[],
): BackendReading[] {
  if (!component || component.counters.length === 0) return [];
  const bySubject = new Map<
    string,
    { label: string; descriptors: MetricDescriptorDTO[] }
  >();
  for (const descriptor of component.counters) {
    if (!descriptor.subject) continue;
    const entry = bySubject.get(descriptor.subject) ?? {
      label: descriptor.subjectLabel ?? descriptor.subject,
      descriptors: [],
    };
    if (descriptor.subjectLabel) {
      entry.label = descriptor.subjectLabel;
    }
    entry.descriptors.push(descriptor);
    bySubject.set(descriptor.subject, entry);
  }
  if (bySubject.size === 0) return [];
  const own = samples.filter((sample) => sample.componentKey === component.key);
  const readings: BackendReading[] = [];
  for (const [key, { label, descriptors }] of bySubject.entries()) {
    const stateDescriptor = descriptors.find(
      (descriptor) => descriptor.kind === "GAUGE" && descriptor.unit === "state",
    );
    const trafficDescriptor = descriptors.find(
      (descriptor) => descriptor.kind === "COUNTER",
    );
    const stateSummary = stateDescriptor
      ? summarizeSeries(stateDescriptor, own)
      : { total: null, ratePerSecond: null, at: null };
    const trafficSummary = trafficDescriptor
      ? summarizeSeries(trafficDescriptor, own)
      : { total: null, ratePerSecond: null, at: null };
    let state: "UP" | "DOWN" | null = null;
    if (stateSummary.total !== null) {
      state = stateSummary.total >= 1 ? "UP" : "DOWN";
    }
    const at = latestTimestamp([stateSummary.at, trafficSummary.at]);
    readings.push({
      key,
      label,
      state,
      requests: trafficSummary.total,
      ratePerSecond: trafficSummary.ratePerSecond,
      at,
    });
  }
  return readings.sort(
    (left, right) =>
      left.label.localeCompare(right.label) || left.key.localeCompare(right.key),
  );
}

function latestTimestamp(timestamps: (string | null)[]): string | null {
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const at of timestamps) {
    if (!at) continue;
    const ms = Date.parse(at);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latest = at;
    }
  }
  return latest;
}

export function latestCounterAt(
  readings: CounterReading[],
  backends: BackendReading[] = [],
): string | null {
  return latestTimestamp([
    ...readings.map((reading) => reading.at),
    ...backends.map((backend) => backend.at),
  ]);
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

export function formatBackendTraffic(backend: BackendReading) {
  if (backend.requests === null) return "No reading";
  const value = totalFormat.format(backend.requests);
  if (backend.ratePerSecond === null) return value;
  return `${value} · ${rateFormat.format(backend.ratePerSecond)}/s`;
}
