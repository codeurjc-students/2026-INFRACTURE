import { readsFromTarget } from "~/features/scenario-canvas/canvas-pieces";
import type { NodeStatus } from "~/features/scenario-canvas/execution-status";
import { PORT_COUNTERS } from "~/features/scenario-canvas/wire-traffic";
import { appliedFaults, openFaultFor } from "./run-faults";
import type { RunEvent, RunRecord } from "./run-record";

export interface Point {
  t: number;
  v: number | null;
}

// A part of the run, in seconds.
export type Stretch = [from: number, to: number];

export const LOAD = "load";

const PORT_UNITS: Record<string, string> = {
  cache: "lookups",
  database: "queries",
  downstream: "calls",
  queue: "tasks",
  result: "results",
};

// Readings come every five seconds. After this long without one, nothing is known.
const STALE_SECONDS = 12;

interface SeriesCache {
  readings: Map<string, Point[]>;
  errors: Map<string, Point[]>;
  share: Map<string, Point[]>;
  flows?: Flow[];
  flowsByTarget?: Map<string, Flow[]>;
  incoming: Map<string, { unit: string; totals: Point[] }>;
  falls?: RunEvent[];
  failure?: RunFailure | null;
  missesCounters?: boolean;
  componentStatus?: Map<string, NodeStatus | null>;
  stateEvents?: Map<string, RunEvent[]>;
}

const runSeriesCache = new WeakMap<RunRecord, SeriesCache>();
const perSecondCache = new WeakMap<Point[], Point[]>();
const knownPointsCache = new WeakMap<Point[], Point[]>();
const peakCache = new WeakMap<Point[], number | null>();

function cacheOf(run: RunRecord): SeriesCache {
  let entry = runSeriesCache.get(run);
  if (!entry) {
    entry = {
      readings: new Map(),
      errors: new Map(),
      share: new Map(),
      incoming: new Map(),
    };
    runSeriesCache.set(run, entry);
  }
  return entry;
}

function lastAtOrBefore<T extends { t: number }>(
  items: T[],
  t: number,
): T | undefined {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (items[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 ? items[lo - 1] : undefined;
}

function knownPointsOf(points: Point[]): Point[] {
  let known = knownPointsCache.get(points);
  if (!known) {
    known = points.filter(({ v }) => v !== null);
    knownPointsCache.set(points, known);
  }
  return known;
}

// One counter, or the sum of several, as it was read. Restarting a component resets Prometheus
// counters to zero, so each COUNTER series carries its prior total forward before summing.
export function readings(
  run: RunRecord,
  key: string,
  names: string[],
): Point[] {
  const cache = cacheOf(run);
  const cacheKey = `${key}\0${names.join("\0")}`;
  const cached = cache.readings.get(cacheKey);
  if (cached) return cached;
  const descriptors = new Map(
    (run.components.get(key)?.counters ?? []).map((descriptor) => [
      descriptor.name,
      descriptor.kind,
    ]),
  );
  const offsets = new Map<string, number>();
  const lastRaw = new Map<string, number>();
  const result = (run.samples.get(key) ?? []).map(({ t, counters }) => {
    let total = 0;
    let found = false;
    for (const name of names) {
      if (Object.hasOwn(counters, name)) {
        const raw = counters[name];
        const isGauge = descriptors.get(name) === "GAUGE";
        if (isGauge) {
          total += raw;
        } else {
          const previous = lastRaw.get(name);
          let offset = offsets.get(name) ?? 0;
          if (previous !== undefined && raw < previous) {
            offset += previous;
            offsets.set(name, offset);
          }
          lastRaw.set(name, raw);
          total += offset + raw;
        }
        found = true;
      }
    }
    return { t, v: found ? total : null };
  });
  cache.readings.set(cacheKey, result);
  return result;
}

function sum(values: number[]) {
  return values.length > 0
    ? values.reduce((total, value) => total + value, 0)
    : null;
}

// How much a counter grew per second between two readings.
export function perSecond(points: Point[]): Point[] {
  const cached = perSecondCache.get(points);
  if (cached) return cached;
  const result = points.slice(1).map((point, i) => {
    const before = points[i];
    const known = point.v !== null && before.v !== null && point.t > before.t;
    return {
      t: point.t,
      v: known
        ? Math.max(0, (point.v! - before.v!) / (point.t - before.t))
        : null,
    };
  });
  perSecondCache.set(points, result);
  return result;
}

// Every component is read at the same moments, so the points match one by one.
// When one source is down (null) while peers keep reporting, carry its last known total forward so
// shared totals do not dip and spike on restart. Return null only when every source is null.
export function addUp(series: Point[][]): Point[] {
  if (series.length === 0) return [];
  if (series.length === 1) return series[0];
  const lastKnown: (number | undefined)[] = series.map(() => undefined);
  return series[0].map(({ t }, i) => {
    let anyCurrent = false;
    const values: number[] = [];
    for (let s = 0; s < series.length; s++) {
      const value = series[s][i]?.v;
      if (value !== null && value !== undefined) {
        lastKnown[s] = value;
        anyCurrent = true;
        values.push(value);
      } else if (lastKnown[s] !== undefined) {
        values.push(lastKnown[s]!);
      }
    }
    return { t, v: anyCurrent ? sum(values) : null };
  });
}

export interface Flow {
  id: string;
  from: string;
  to: string;
  unit: string;
  totals: Point[];
}

// Every connection in the direction the work travels, with what went through it.
export function flowsOf(run: RunRecord): Flow[] {
  const cache = cacheOf(run);
  if (cache.flows) return cache.flows;
  const { components, connections, workload } = run.execution;
  const types = new Map(components.map(({ key, type }) => [key, type]));
  const flows = (connections ?? []).map(({ sourceKey, port, targetKey }) => {
    const back = readsFromTarget(types.get(sourceKey), port);
    const counters =
      port === "backends"
        ? [`backend:${targetKey}:requests`]
        : (PORT_COUNTERS[port] ?? []);
    return {
      id: `${sourceKey}:${port}:${targetKey}`,
      from: back ? targetKey : sourceKey,
      to: back ? sourceKey : targetKey,
      unit: PORT_UNITS[port] ?? "requests",
      totals: readings(run, sourceKey, counters),
    };
  });
  const result = workload
    ? [
        {
          id: LOAD,
          from: LOAD,
          to: workload.targetKey,
          unit: "requests",
          totals: readings(run, workload.targetKey, ["requests"]),
        },
        ...flows,
      ]
    : flows;
  cache.flows = result;
  return result;
}

function flowsTo(run: RunRecord, key: string): Flow[] {
  const cache = cacheOf(run);
  if (!cache.flowsByTarget) {
    const byTarget = new Map<string, Flow[]>();
    for (const flow of flowsOf(run)) {
      const list = byTarget.get(flow.to);
      if (list) list.push(flow);
      else byTarget.set(flow.to, [flow]);
    }
    cache.flowsByTarget = byTarget;
  }
  return cache.flowsByTarget.get(key) ?? [];
}

// What a component received. Databases and caches count nothing: whoever calls them does.
export function incoming(run: RunRecord, key: string) {
  const cache = cacheOf(run);
  const cached = cache.incoming.get(key);
  if (cached) return cached;
  const flows = flowsTo(run, key);
  const result = {
    unit: flows[0]?.unit ?? "requests",
    totals: addUp(flows.map(({ totals }) => totals)),
  };
  cache.incoming.set(key, result);
  return result;
}

// Older runs have no count of the balancer itself, only those of the services behind it.
export function errorsOf(run: RunRecord, key: string): Point[] {
  const cache = cacheOf(run);
  const cached = cache.errors.get(key);
  if (cached) return cached;
  const behind = (run.execution.connections ?? []).filter(
    ({ sourceKey, port }) => sourceKey === key && port === "backends",
  );
  const own = readings(run, key, ["errors", "tasks_failed"]);
  const result =
    behind.length > 0 && !own.some(({ v }) => v !== null)
      ? addUp(
          behind.map(({ targetKey }) => readings(run, targetKey, ["errors"])),
        )
      : own;
  cache.errors.set(key, result);
  return result;
}

// CPU or memory as a percentage of what the component may use.
export function shareOfLimit(
  run: RunRecord,
  key: string,
  of: "cpu" | "memory",
): Point[] {
  const cache = cacheOf(run);
  const cacheKey = `${key}\0${of}`;
  const cached = cache.share.get(cacheKey);
  if (cached) return cached;
  const own = run.components.get(key);
  if (!own) return [];
  const result = (run.samples.get(key) ?? []).map(
    ({ t, cpuPercent, memoryBytes }) => {
      const [used, limit] =
        of === "cpu"
          ? [cpuPercent, own.cpuLimitPercent]
          : [memoryBytes, own.memoryLimitBytes];
      return { t, v: used === null ? null : (used / limit) * 100 };
    },
  );
  cache.share.set(cacheKey, result);
  return result;
}

export function within(points: Point[], [from, to]: Stretch): Point[] {
  if (points.length === 0) return [];
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].t < from) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;
  hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].t <= to) lo = mid + 1;
    else hi = mid;
  }
  return points.slice(start, lo);
}

export function peak(points: Point[]) {
  const cached = peakCache.get(points);
  if (cached !== undefined) return cached;
  let top: number | null = null;
  for (const { v } of points) {
    if (v !== null) top = top === null ? v : Math.max(top, v);
  }
  peakCache.set(points, top);
  return top;
}

export function valueAt(points: Point[], t: number): number | null {
  const last = lastAtOrBefore(points, t);
  return last && t - last.t <= STALE_SECONDS ? last.v : null;
}

// How much a counter grew in a stretch.
export function grown(points: Point[], [from, to]: Stretch) {
  const known = knownPointsOf(points);
  const end = lastAtOrBefore(known, to);
  if (!end) return null;
  const start = lastAtOrBefore(known, from);
  return Math.max(0, end.v! - (start?.v ?? 0));
}

const isDownStatus = (status: NodeStatus | null | undefined) =>
  status === "EXITED" || status === "UNHEALTHY";

export function statusAt(
  run: RunRecord,
  key: string,
  t: number | null,
): NodeStatus | null {
  const cache = cacheOf(run);
  if (t === null) {
    if (!cache.componentStatus) {
      cache.componentStatus = new Map(
        run.execution.components.map((one) => [one.key, one.status ?? null]),
      );
    }
    return cache.componentStatus.get(key) ?? null;
  }
  if (run.events.length === 0) return null;
  if (!cache.stateEvents) {
    const byKey = new Map<string, RunEvent[]>();
    for (const event of run.events) {
      if (event.kind !== "STATE" || !event.componentKey) continue;
      const list = byKey.get(event.componentKey);
      if (list) list.push(event);
      else byKey.set(event.componentKey, [event]);
    }
    cache.stateEvents = byKey;
  }
  const own = cache.stateEvents.get(key);
  const last = own ? lastAtOrBefore(own, t) : undefined;
  // A fault is known before Docker says that its container is gone, or that it is back.
  const fault = appliedFaults(run)
    .filter((one) => one.key === key && one.from <= t)
    .at(-1);
  if (fault && (fault.to ?? Infinity) > t)
    return isLive(run) &&
      openFaultFor(run.execution, key)?.status === "REVERTING"
      ? "STARTING"
      : "EXITED";
  if (fault && last && last.t < fault.to! && isDownStatus(last.status))
    return "STARTING";
  if (last?.status) return last.status;
  // The run only goes on once all of them are healthy, and that is known before each one says it.
  const healthy = run.events.find(({ phase }) => phase === "RUNNING")?.t;
  return healthy !== undefined && healthy <= t ? "HEALTHY" : "STARTING";
}

export const isDown = (run: RunRecord, key: string, t: number | null) =>
  isDownStatus(statusAt(run, key, t));

export interface RunFailure {
  key: string;
  // When the component went down.
  down: number;
  firstError: number | null;
}

// The falls before the run was told to stop. After that, everything goes down.
export function fallsOf(run: RunRecord) {
  const cache = cacheOf(run);
  if (cache.falls) return cache.falls;
  const { events } = run;
  const stop = events.findIndex(({ type }) => type === "STOP");
  const result = (stop < 0 ? events : events.slice(0, stop)).filter(
    ({ kind, status }) => kind === "STATE" && isDownStatus(status),
  );
  cache.falls = result;
  return result;
}

export function failureOf(run: RunRecord): RunFailure | null {
  const cache = cacheOf(run);
  if (cache.failure !== undefined) return cache.failure;
  const { stopCause, failureReason, components } = run.execution;
  if (stopCause !== "FAILURE") {
    cache.failure = null;
    return null;
  }
  // Another service may have fallen before without ending the run.
  const falls = fallsOf(run);
  const named = components.find(({ name }) =>
    failureReason?.startsWith(`${name} `),
  );
  const event =
    falls.filter(({ componentKey }) => componentKey === named?.key).at(-1) ??
    falls.at(-1);
  if (!event?.componentKey) {
    cache.failure = null;
    return null;
  }
  const { componentKey: key, t: down } = event;
  const errors = components.map((component) =>
    perSecond(readings(run, component.key, ["errors"])),
  );
  const failing = errors.flat().filter(({ t, v }) => t <= down && (v ?? 0) > 0);
  const firstError = failing.length
    ? Math.min(...failing.map(({ t }) => t))
    : null;
  const result: RunFailure = { key, down, firstError };
  cache.failure = result;
  return result;
}

export const secondsNow = (execution: RunRecord["execution"]) =>
  Math.max(0, (Date.now() - Date.parse(execution.createdAt)) / 1000);

export const isLive = ({ execution }: RunRecord) =>
  execution.phase !== "RELEASED";

const ROUND = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

// A round number at or above the highest value, for the top of a chart.
export function roundUp(value: number | null) {
  if (value === null || value <= 1) return 1;
  const size = 10 ** Math.floor(Math.log10(value));
  return (ROUND.find((step) => step * size >= value) ?? 10) * size;
}

export function ticksOf([from, to]: Stretch, most: number) {
  const steps = [5, 10, 15, 30, 60, 120, 300, 600, 900];
  const step = steps.find((one) => (to - from) / one <= most) ?? 1800;
  const first = Math.ceil(from / step) * step;
  return Array.from(
    { length: Math.max(0, Math.floor((to - first) / step) + 1) },
    (_, i) => first + i * step,
  );
}

export function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const tenth = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
export const formatCount = (value: number | null | undefined) =>
  value == null ? "–" : whole.format(value);
export const formatRate = (value: number | null) =>
  value === null ? "–" : tenth.format(value);

// The counters are read over the network of the experiment, so a backend outside Docker gets none.
export function missesCounters(run: RunRecord) {
  const cache = cacheOf(run);
  if (cache.missesCounters !== undefined) return cache.missesCounters;
  const { components, samples } = run;
  const result =
    samples.size > 0 &&
    [...components.values()].some(({ counters }) => counters.length > 0) &&
    ![...samples.values()].some((own) =>
      own.some(({ counters }) =>
        Object.values(counters ?? {}).some((value) => value !== null),
      ),
    );
  cache.missesCounters = result;
  return result;
}
