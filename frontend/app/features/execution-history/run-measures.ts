import { counterLabel } from "~/features/scenario-canvas/execution-counters";
import type { MetricKind } from "~/features/scenario-canvas/model/ExecutionMetricsDTO";
import { loadSpanOf } from "./run-chapters";
import type { RunRecord } from "./run-record";
import {
  addUp,
  errorsOf,
  flowsOf,
  formatCount,
  formatRate,
  grown,
  incoming,
  LOAD,
  missesCounters,
  peak,
  perSecond,
  readings,
  shareOfLimit,
  valueAt,
  type Point,
} from "./run-series";

export interface Measure {
  name: string;
  label: string;
  // What goes after its value: "60 misses".
  words: string;
  kind: MetricKind;
  unit?: "ms" | "%";
  // Something went wrong whenever it is not zero.
  bad: boolean;
  points: Point[];
  // The part of the measure that went wrong.
  failed?: Point[];
  // What it was in the whole run, when the readings do not say it: the load knows everything it sent, and
  // the last value of an average is worth more than its highest one.
  overall?: number | null;
  // From this second on, that is how much there was in all.
  settled?: number;
  // What the load was told to send, on the same scale as the chart.
  asked?: number;
  // The component each reading belongs to, when the measure follows the busiest one.
  who?: string[];
  // It is only known for the whole run, so there is nothing to draw.
  fixed?: boolean;
  // What a percentage of memory is taken from.
  limitBytes?: number;
  // Whether the balancer was sending to this service: 1 or 0.
  up?: Point[];
}

// In the order they are shown.
const WORDS: Record<string, string> = {
  errors: "failed",
  requests_rejected: "rejected",
  database_queries: "queries",
  cache_hits: "hits",
  cache_misses: "misses",
  cache_errors: "cache errors",
  tasks_published: "tasks sent",
  tasks_publish_failed: "tasks not queued",
  downstream_calls: "calls onward",
  downstream_failures: "calls failed",
  downstream_timeouts: "calls timed out",
  messages_ready: "waiting",
  messages_unacked: "in progress",
  messages_published: "received",
  messages_delivered: "handed out",
  tasks_completed: "done",
  tasks_retried: "retried",
  tasks_failed: "given up",
  results_written: "results saved",
  results_write_failed: "results not saved",
  processing_time_avg_ms: "per task",
  active_backends: "services up",
};

const BAD = new Set([
  "errors",
  "requests_rejected",
  "cache_errors",
  "downstream_failures",
  "downstream_timeouts",
  "tasks_publish_failed",
  "tasks_retried",
  "tasks_failed",
  "results_write_failed",
]);

// Levels whose last reading says more than their highest one.
const LASTING = new Set(["processing_time_avg_ms", "active_backends"]);

// These come first: they tell how that type of component is doing.
const MAIN = ["hit_share", "messages_ready", "processing_time_avg_ms"];

// The same work the traffic already counts.
const IN_TRAFFIC = new Set([
  "requests",
  "errors",
  "messages_published",
  "tasks_completed",
]);

const lastOf = (points: Point[]) => {
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].v !== null) return points[i].v;
  }
  return null;
};

interface MeasuresCache {
  traffic: Map<string, Measure>;
  usage: Map<string, Measure>;
  measures: Map<string, Measure[]>;
  own: Map<string, Measure[]>;
}

const runMeasuresCache = new WeakMap<RunRecord, MeasuresCache>();

function measuresCacheOf(run: RunRecord): MeasuresCache {
  let entry = runMeasuresCache.get(run);
  if (!entry) {
    entry = {
      traffic: new Map(),
      usage: new Map(),
      measures: new Map(),
      own: new Map(),
    };
    runMeasuresCache.set(run, entry);
  }
  return entry;
}

const measure = (
  name: string,
  points: Point[],
  rest: Partial<Measure> = {},
): Measure => ({
  name,
  label: counterLabel(name),
  words: WORDS[name] ?? counterLabel(name).toLowerCase(),
  kind: "COUNTER",
  bad: BAD.has(name),
  points,
  ...(LASTING.has(name) && { overall: lastOf(points) }),
  ...rest,
});

const capital = (word: string) => word[0].toUpperCase() + word.slice(1);

// "Tasks failed" goes on as "tasks failed", but "CPU used" stays.
export const inSentence = (label: string) =>
  /^[A-Z]{2}/.test(label) ? label : label[0].toLowerCase() + label.slice(1);

const nameOf = (run: RunRecord, id: string) =>
  run.execution.components.find(({ key }) => key === id)?.name ?? "a service";

// What came into a component, and how much of it went wrong.
export function trafficOf(run: RunRecord, id: string): Measure {
  const cache = measuresCacheOf(run);
  const cached = cache.traffic.get(id);
  if (cached) return cached;
  const front = run.execution.workload?.targetKey;
  const { unit, totals } =
    id === LOAD
      ? {
          unit: "requests",
          totals: front ? readings(run, front, ["requests"]) : [],
        }
      : incoming(run, id);
  const receiver = id === LOAD ? front : id;
  const result = measure("traffic", totals, {
    label: capital(unit),
    words: unit,
    failed: receiver ? perSecond(errorsOf(run, receiver)) : [],
    ...(id === LOAD && {
      overall: run.execution.workload?.summary?.requests,
      settled: loadSpanOf(run)?.[1],
      asked: run.execution.workload?.parameters.requestsPerSecond,
    }),
  });
  cache.traffic.set(id, result);
  return result;
}

export function usageOf(
  run: RunRecord,
  id: string,
  of: "cpu" | "memory",
): Measure {
  const cache = measuresCacheOf(run);
  const cacheKey = `${id}\0${of}`;
  const cached = cache.usage.get(cacheKey);
  if (cached) return cached;
  const result = measure(of, shareOfLimit(run, id, of), {
    label: of === "cpu" ? "CPU used" : "Memory used",
    words: of === "cpu" ? "CPU" : "memory",
    kind: "GAUGE",
    unit: "%",
    ...(of === "memory" && {
      limitBytes: run.components.get(id)?.memoryLimitBytes,
    }),
  });
  cache.usage.set(cacheKey, result);
  return result;
}

// A cache counts nothing. The services that ask it do.
function cacheMeasures(run: RunRecord, id: string): Measure[] {
  const askers = (run.execution.connections ?? []).filter(
    ({ port, targetKey }) => port === "cache" && targetKey === id,
  );
  if (askers.length === 0) return [];
  const [hits, misses, errors] = [
    "cache_hits",
    "cache_misses",
    "cache_errors",
  ].map((name) =>
    measure(
      name,
      addUp(askers.map(({ sourceKey }) => readings(run, sourceKey, [name]))),
    ),
  );
  const share = (hit: number | null, missed: number | null) =>
    hit === null || missed === null || hit + missed === 0
      ? null
      : (hit / (hit + missed)) * 100;
  const missed = perSecond(misses.points);
  return [
    measure(
      "hit_share",
      perSecond(hits.points).map(({ t, v }, i) => ({
        t,
        v: share(v, missed[i]?.v ?? null),
      })),
      {
        label: "Answered by the cache",
        words: "hits",
        kind: "GAUGE",
        unit: "%",
        overall: share(lastOf(hits.points), lastOf(misses.points)),
      },
    ),
    hits,
    misses,
    errors,
  ];
}

// Who asks a shared database or cache for more.
function sourceMeasures(run: RunRecord, id: string): Measure[] {
  const sources = flowsOf(run).filter(({ to }) => to === id);
  if (sources.length < 2) return [];
  return sources.map(({ id: flow, from, unit, totals }) =>
    measure(flow, totals, {
      label: `${capital(unit)} from ${nameOf(run, from)}`,
      words: `from ${nameOf(run, from)}`,
    }),
  );
}

// Everything known about a component, whoever counted it: its traffic, what is its own, and what it used.
export function measuresOf(run: RunRecord, id: string): Measure[] {
  const cache = measuresCacheOf(run);
  const cached = cache.measures.get(id);
  if (cached) return cached;
  if (id === LOAD) {
    const result = [trafficOf(run, id)];
    cache.measures.set(id, result);
    return result;
  }
  const counters = (run.components.get(id)?.counters ?? []).filter(
    ({ name, unit }) => name !== "requests" && unit !== "state",
  );
  const counted = counters.map(({ name, kind, unit, subject }) =>
    measure(
      name,
      readings(run, id, [name]),
      subject
        ? {
            label: `Sent to ${nameOf(run, subject)}`,
            words: `to ${nameOf(run, subject)}`,
            up: readings(run, id, [`backend:${subject}:up`]),
          }
        : { kind, unit: unit === "ms" ? "ms" : undefined },
    ),
  );
  const own = [
    ...counted,
    ...cacheMeasures(run, id),
    ...(counters.length === 0 ? sourceMeasures(run, id) : []),
  ];
  const rank = ({ name, bad }: Measure) => {
    if (MAIN.includes(name)) return 0;
    return bad ? 2 : 1;
  };
  const known = Object.keys(WORDS);
  // Those of one service each come after the ones everybody has.
  const place = ({ name }: Measure) =>
    known.includes(name) ? known.indexOf(name) : known.length;
  const result = [
    trafficOf(run, id),
    ...own.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        place(a) - place(b) ||
        a.label.localeCompare(b.label),
    ),
    usageOf(run, id, "cpu"),
    usageOf(run, id, "memory"),
  ];
  cache.measures.set(id, result);
  return result;
}

export const isMain = ({ name }: Measure) => MAIN.includes(name);

// What a component says that the traffic, the processor and the memory do not.
export function ownOf(run: RunRecord, id: string): Measure[] {
  const cache = measuresCacheOf(run);
  const cached = cache.own.get(id);
  if (cached) return cached;
  const result = measuresOf(run, id)
    .slice(1, -2)
    .filter(({ name, bad }) => !bad && !IN_TRAFFIC.has(name));
  cache.own.set(id, result);
  return result;
}

// The balancer had taken that service out at that moment.
export const isOut = ({ up }: Measure, t: number | null) =>
  t !== null && up !== undefined && valueAt(up, t) === 0;

export interface Reading {
  value: number | null;
  // The highest it reached, and not what it was.
  most: boolean;
}

// A measure at one moment, or in the whole run up to its end.
export function readingOf(
  { kind, points, overall, fixed }: Measure,
  t: number | null,
): Reading {
  if (fixed) return { value: overall ?? null, most: false };
  if (t !== null)
    return {
      value: valueAt(kind === "COUNTER" ? perSecond(points) : points, t),
      most: false,
    };
  if (overall !== undefined) return { value: overall, most: false };
  if (kind === "COUNTER") return { value: lastOf(points), most: false };
  const value = peak(points);
  return { value, most: (value ?? 0) > 0 };
}

// "20/s", "36%" or "302 ms".
export function figureOf(one: Measure, t: number | null) {
  const { value } = readingOf(one, t);
  if (value === null) return "–";
  if (one.kind === "COUNTER" && t !== null) return `${formatRate(value)}/s`;
  const unit = one.unit === "ms" ? " ms" : (one.unit ?? "");
  return `${formatCount(value)}${unit}`;
}

const ONE: Record<string, string> = {
  requests: "request",
  queries: "query",
  lookups: "lookup",
  calls: "call",
  tasks: "task",
  results: "result",
  hits: "hit",
  misses: "miss",
  services: "service",
};

// "1 miss", "60 misses".
export const wordsFor = (words: string, figure: string) =>
  figure === "1" ? words.replace(/^\w+/, (word) => ONE[word] ?? word) : words;

export interface Problem {
  measure: Measure;
  count: number;
}

// What went wrong in a component up to one moment.
export function problemsOf(
  run: RunRecord,
  id: string,
  t: number | null,
): Problem[] {
  const upTo = (points: Point[]) => grown(points, [0, t ?? run.length]) ?? 0;
  if (id === LOAD) {
    const summary = t === null ? run.execution.workload?.summary : null;
    const front = run.execution.workload?.targetKey;
    const failed = measure("errors", front ? errorsOf(run, front) : []);
    const unsent = measure("dropped", [], { words: "not sent in time" });
    return [
      {
        measure: failed,
        count: summary?.failedRequests ?? upTo(failed.points),
      },
      { measure: unsent, count: summary?.droppedIterations ?? 0 },
    ].filter(({ count }) => count > 0);
  }
  const all = measuresOf(run, id).filter(({ bad }) => bad);
  // A balancer of an older run does not count them, and a worker calls them tasks given up.
  if (!all.some(({ name }) => name === "tasks_failed" || name === "errors"))
    all.unshift(measure("errors", errorsOf(run, id)));
  return all
    .map((one) => ({ measure: one, count: upTo(one.points) }))
    .filter(({ count }) => count > 0);
}

// Requests that went wrong, for whoever counts them.
function failedOf(run: RunRecord, id: string): Measure {
  const load = id === LOAD;
  const front = run.execution.workload?.targetKey;
  const summary = run.execution.workload?.summary;
  return measure("errors", errorsOf(run, load ? (front ?? "") : id), {
    label: "Failed",
    ...(load &&
      summary && {
        overall: summary.failedRequests,
        settled: loadSpanOf(run)?.[1],
      }),
  });
}

// How long the answers took. k6 only tells it once the load ends.
function answerTimes(run: RunRecord): Measure[] {
  const summary = run.execution.workload?.summary;
  if (!summary) return [];
  return [
    { label: "Average answer", value: summary.averageLatencyMs },
    { label: "95% within", value: summary.p95LatencyMs },
  ]
    .filter(({ value }) => value !== null)
    .map(({ label, value }) =>
      measure(label, [], {
        label,
        kind: "GAUGE",
        unit: "ms",
        overall: value,
        fixed: true,
      }),
    );
}

// The component that uses the largest part of its limit at each reading.
function busiest(run: RunRecord, of: "cpu" | "memory"): Measure {
  const all = run.execution.components.map(({ key, name }) => ({
    name,
    points: shareOfLimit(run, key, of),
  }));
  const longest = all.reduce<Point[]>(
    (most, { points }) => (points.length > most.length ? points : most),
    [],
  );
  const who: string[] = [];
  const points = longest.map(({ t }, i) => {
    let top: number | null = null;
    who.push("");
    for (const one of all) {
      const v = one.points[i]?.v ?? null;
      if (v === null || (top !== null && v <= top)) continue;
      top = v;
      who[i] = one.name;
    }
    return { t, v: top };
  });
  return measure(of, points, {
    label: of === "cpu" ? "Highest CPU" : "Highest memory",
    words: of === "cpu" ? "CPU" : "memory",
    kind: "GAUGE",
    unit: "%",
    who,
  });
}

const figuresCache = new WeakMap<RunRecord, Map<string, Measure[]>>();

// What tells how the work of the whole system goes, whoever does it.
function workOf(run: RunRecord): Measure[] {
  const { components } = run.execution;
  const named = (name: string, says: string) =>
    components.flatMap(({ key, name: who }) =>
      measuresOf(run, key)
        .filter((one) => one.name === name)
        .map((one) => ({
          ...one,
          name: `${name}:${key}`,
          label: `${says} ${who}`,
        })),
    );
  const workers = components.filter(({ type }) => type === "WORKER");
  return [
    ...named("messages_ready", "Waiting in"),
    ...(workers.length > 0
      ? [
          measure(
            "tasks_completed",
            addUp(
              workers.map(({ key }) => readings(run, key, ["tasks_completed"])),
            ),
          ),
        ]
      : []),
    ...named("hit_share", "Answered by"),
  ];
}

// Everything measured in one piece, also what stayed at zero, or what sums up the whole system.
export function figuresOf(run: RunRecord, id: string | null): Measure[] {
  let cache = figuresCache.get(run);
  if (!cache) figuresCache.set(run, (cache = new Map()));
  const cached = cache.get(id ?? "");
  if (cached) return cached;
  const counted = !missesCounters(run);
  const load =
    counted && run.execution.workload
      ? [trafficOf(run, LOAD), failedOf(run, LOAD), ...answerTimes(run)]
      : [];
  let result: Measure[];
  if (id === LOAD) result = load;
  else if (id === null) {
    result = [
      ...load,
      ...(counted ? workOf(run) : []),
      busiest(run, "cpu"),
      busiest(run, "memory"),
    ];
  } else {
    const usage = [
      { ...usageOf(run, id, "cpu"), label: "CPU" },
      { ...usageOf(run, id, "memory"), label: "Memory" },
    ];
    const own = run.components.get(id)?.counters ?? [];
    const has = (wanted: string) => own.some(({ name }) => name === wanted);
    // A balancer of an older run does not count them, and a worker calls them tasks failed.
    const countsErrors =
      has("errors") ||
      (!has("tasks_failed") && errorsOf(run, id).some(({ v }) => v !== null));
    result = counted
      ? [
          trafficOf(run, id),
          ...(countsErrors ? [failedOf(run, id)] : []),
          ...measuresOf(run, id)
            .slice(1, -2)
            .filter(({ name }) => !IN_TRAFFIC.has(name)),
          ...usage,
        ]
      : usage;
  }
  cache.set(id ?? "", result);
  return result;
}

// The one figure that says how a piece is doing.
export const mainOf = (run: RunRecord, id: string) =>
  measuresOf(run, id).find(isMain);

// Who a "busiest" measure talks about, at one moment or at its highest.
export function whoAt({ who, points }: Measure, t: number | null) {
  if (!who) return undefined;
  let found = -1;
  points.forEach(({ t: at, v }, i) => {
    if (v === null) return;
    if (t === null ? found < 0 || v > points[found].v! : at <= t) found = i;
  });
  return found < 0 ? undefined : who[found];
}
