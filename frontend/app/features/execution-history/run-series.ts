import { readsFromTarget } from "~/features/scenario-canvas/canvas-pieces";
import type { NodeStatus } from "~/features/scenario-canvas/execution-status";
import { PORT_COUNTERS } from "~/features/scenario-canvas/wire-traffic";
import type { RunRecord } from "./run-record";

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

// One counter, or the sum of several, as it was read.
export function readings(
  run: RunRecord,
  key: string,
  names: string[],
): Point[] {
  return (run.samples.get(key) ?? []).map(({ t, counters }) => {
    const values = names.flatMap((name) =>
      Object.hasOwn(counters, name) ? [counters[name]] : [],
    );
    return { t, v: sum(values) };
  });
}

function sum(values: number[]) {
  return values.length > 0
    ? values.reduce((total, value) => total + value, 0)
    : null;
}

// How much a counter grew per second between two readings.
export function perSecond(points: Point[]): Point[] {
  return points.slice(1).map((point, i) => {
    const before = points[i];
    const known = point.v !== null && before.v !== null && point.t > before.t;
    return {
      t: point.t,
      v: known
        ? Math.max(0, (point.v! - before.v!) / (point.t - before.t))
        : null,
    };
  });
}

// Every component is read at the same moments, so the points match one by one.
export function addUp(series: Point[][]): Point[] {
  return (series[0] ?? []).map(({ t }, i) => ({
    t,
    v: sum(series.flatMap((points) => points[i]?.v ?? [])),
  }));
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
  if (!workload) return flows;
  const front = workload.targetKey;
  return [
    {
      id: LOAD,
      from: LOAD,
      to: front,
      unit: "requests",
      totals: readings(run, front, ["requests"]),
    },
    ...flows,
  ];
}

// What a component received. Databases and caches count nothing: whoever calls them does.
export function incoming(run: RunRecord, key: string) {
  const flows = flowsOf(run).filter(({ to }) => to === key);
  return {
    unit: flows[0]?.unit ?? "requests",
    totals: addUp(flows.map(({ totals }) => totals)),
  };
}

// A balancer does not count errors: those of the services behind it are its own.
export function errorsOf(run: RunRecord, key: string): Point[] {
  const behind = (run.execution.connections ?? []).filter(
    ({ sourceKey, port }) => sourceKey === key && port === "backends",
  );
  return behind.length > 0
    ? addUp(behind.map(({ targetKey }) => readings(run, targetKey, ["errors"])))
    : readings(run, key, ["errors", "tasks_failed"]);
}

// CPU or memory as a percentage of what the component may use.
export function shareOfLimit(
  run: RunRecord,
  key: string,
  of: "cpu" | "memory",
): Point[] {
  const own = run.components.get(key);
  if (!own) return [];
  return (run.samples.get(key) ?? []).map(({ t, cpuPercent, memoryBytes }) => {
    const [used, limit] =
      of === "cpu"
        ? [cpuPercent, own.cpuLimitPercent]
        : [memoryBytes, own.memoryLimitBytes];
    return { t, v: used === null ? null : (used / limit) * 100 };
  });
}

export const within = (points: Point[], [from, to]: Stretch) =>
  points.filter(({ t }) => t >= from && t <= to);

export function peak(points: Point[]) {
  return points.reduce<number | null>(
    (top, { v }) => (v === null ? top : Math.max(top ?? 0, v)),
    null,
  );
}

export function valueAt(points: Point[], t: number): number | null {
  const last = points.filter((point) => point.t <= t).at(-1);
  return last && t - last.t <= STALE_SECONDS ? last.v : null;
}

// How much a counter grew in a stretch.
export function grown(points: Point[], [from, to]: Stretch) {
  const known = points.filter(({ v }) => v !== null);
  const end = known.filter(({ t }) => t <= to).at(-1);
  if (!end) return null;
  const start = known.filter(({ t }) => t <= from).at(-1);
  return Math.max(0, end.v! - (start?.v ?? 0));
}

const isDownStatus = (status: NodeStatus | null | undefined) =>
  status === "EXITED" || status === "UNHEALTHY";

export function statusAt(
  run: RunRecord,
  key: string,
  t: number | null,
): NodeStatus | null {
  if (t === null) {
    const own = run.execution.components.find((one) => one.key === key);
    return own?.status ?? null;
  }
  if (run.events.length === 0) return null;
  const last = run.events
    .filter(
      (event) =>
        event.kind === "STATE" && event.componentKey === key && event.t <= t,
    )
    .at(-1);
  return last?.status ?? "STARTING";
}

export const isDown = (run: RunRecord, key: string, t: number | null) =>
  isDownStatus(statusAt(run, key, t));

export interface RunFailure {
  key: string;
  // When the component went down.
  down: number;
  firstError: number | null;
  // When the trouble before it began.
  began: number;
}

const STRAINED = 80;

// Since when a sign has been there without a break, up to the last reading before the fall.
function lastingSince(
  points: Point[],
  down: number,
  isSign: (v: number) => boolean,
) {
  const before = points.filter(({ t, v }) => t <= down && v !== null);
  const calm = before.map(({ v }) => isSign(v!)).lastIndexOf(false);
  return before[calm + 1]?.t ?? down;
}

// The falls before the run was told to stop. After that, everything goes down.
export function fallsOf({ events }: RunRecord) {
  const stop = events.findIndex(({ type }) => type === "STOP");
  return (stop < 0 ? events : events.slice(0, stop)).filter(
    ({ kind, status }) => kind === "STATE" && isDownStatus(status),
  );
}

export function failureOf(run: RunRecord): RunFailure | null {
  const { stopCause, failureReason, components } = run.execution;
  if (stopCause !== "FAILURE") return null;
  // Another service may have fallen before without ending the run.
  const falls = fallsOf(run);
  const named = components.find(({ name }) =>
    failureReason?.startsWith(`${name} `),
  );
  const event =
    falls.filter(({ componentKey }) => componentKey === named?.key).at(-1) ??
    falls.at(-1);
  if (!event?.componentKey) return null;
  const { componentKey: key, t: down } = event;
  const errors = components.map((component) =>
    perSecond(readings(run, component.key, ["errors"])),
  );
  const failing = errors.flat().filter(({ t, v }) => t <= down && (v ?? 0) > 0);
  const firstError = failing.length
    ? Math.min(...failing.map(({ t }) => t))
    : null;
  const signs = [
    down - 20,
    ...errors.map((points) => lastingSince(points, down, (v) => v > 0)),
    ...(["memory", "cpu"] as const).map((of) =>
      lastingSince(shareOfLimit(run, key, of), down, (v) => v >= STRAINED),
    ),
  ];
  return {
    key,
    down,
    firstError,
    began: Math.max(0, Math.min(...signs) - 10),
  };
}

export const secondsNow = ({ execution }: RunRecord) =>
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
export function missesCounters({ components, samples }: RunRecord) {
  return (
    samples.size > 0 &&
    [...components.values()].some(({ counters }) => counters.length > 0) &&
    ![...samples.values()].some((own) =>
      own.some(({ counters }) =>
        Object.values(counters ?? {}).some((value) => value !== null),
      ),
    )
  );
}
