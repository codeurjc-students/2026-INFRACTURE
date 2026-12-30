import { describe } from "~/features/scenario-canvas/event-text";
import { appliedFaults } from "./run-faults";
import { secondsSince, type RunRecord } from "./run-record";
import { failureOf, fallsOf, isLive } from "./run-series";

// A stretch of the run with a name, as the chapters of a video.
export interface Chapter {
  name: string;
  from: number;
  to: number;
}

// Docker is asked every second or two, so it may see a fall a little before or after it is written down.
const SAME_FALL = 2;

// Something that went wrong, and until when.
export interface Mark {
  t: number;
  // Null while it lasts, or when nobody saw it end.
  end: number | null;
  text: string;
  // The component it happened to, and in a word.
  key?: string;
  what?: string;
}

// When the load sent requests. Null before every component is healthy, or without a load.
export function loadSpanOf(run: RunRecord): [from: number, to: number] | null {
  const { workload } = run.execution;
  const start = run.events.find(({ phase }) => phase === "RUNNING")?.t;
  if (!workload || start === undefined) return null;
  const stop = run.events.find(({ type }) => type === "STOP")?.t ?? run.length;
  const collected = workload.summaryCollectedAt
    ? secondsSince(run.execution, workload.summaryCollectedAt)
    : stop;
  return [start, Math.max(start, Math.min(collected, stop))];
}

export function chaptersOf(run: RunRecord): Chapter[] {
  // Without events nobody knows when each part began.
  if (run.events.length === 0 && !isLive(run)) return [];
  const at = (found: (event: RunRecord["events"][number]) => boolean) =>
    run.events.find(found)?.t;
  const healthy = at(({ phase }) => phase === "RUNNING");
  const stop = at(({ type }) => type === "STOP");
  const load = loadSpanOf(run);
  const chapters: Chapter[] = [
    { name: "Starting", from: 0, to: healthy ?? stop ?? run.length },
  ];
  if (healthy !== undefined) {
    const end = stop ?? run.length;
    if (load) {
      chapters.push({ name: "Under load", from: load[0], to: load[1] });
      chapters.push({ name: "Load ended", from: load[1], to: end });
    } else {
      chapters.push({ name: "Running, no load", from: healthy, to: end });
    }
  }
  if (stop !== undefined)
    chapters.push({ name: "Stopping", from: stop, to: run.length });
  return chapters.filter(({ from, to }) => to - from > 0.5);
}

// Every fall before the run was told to stop, until that component was healthy again.
export function marksOf(run: RunRecord): Mark[] {
  const nameOf = (key: string | null) =>
    run.execution.components.find((one) => one.key === key)?.name;
  const failure = failureOf(run);
  const marks: Mark[] = [];
  const until = new Map<string, number>();
  for (const { componentKey: key, status, t } of fallsOf(run)) {
    // An unhealthy component that then stops is the same fall.
    if (!key || t < (until.get(key) ?? 0)) continue;
    const back = run.events.find(
      (event) =>
        event.componentKey === key && event.status === "HEALTHY" && event.t > t,
    );
    until.set(key, back?.t ?? Infinity);
    marks.push({
      t,
      end: back?.t ?? null,
      key,
      what: status === "UNHEALTHY" ? "Not healthy" : "Stopped",
      text: `${nameOf(key)} ${status === "UNHEALTHY" ? "is not healthy" : "stopped"}`,
    });
  }
  for (const { key, from, to } of appliedFaults(run)) {
    const asked = {
      what: "Stopped by you",
      text: `You stopped ${nameOf(key)}`,
    };
    const own = marks.filter((mark) => mark.key === key);
    const fall = own.find(
      ({ t }) => t >= from - SAME_FALL && t <= (to ?? Infinity),
    );
    if (fall) Object.assign(fall, asked, { t: Math.min(fall.t, from) });
    // It was down already, and stopping it is the way to start it again.
    else if (!own.some(({ t, end }) => t < from && (end ?? Infinity) > from))
      marks.push({ t: from, end: to, key, ...asked });
  }
  marks.sort((a, b) => a.t - b.t);
  if (
    failure?.firstError != null &&
    !marks.some(({ t }) => t <= failure.firstError!)
  )
    marks.unshift({
      t: failure.firstError,
      end: failure.firstError,
      text: "First errors",
    });
  const cause = run.events.find(
    ({ type, cause }) => type === "STOP" && cause === "TIME_LIMIT",
  );
  if (cause) marks.push({ t: cause.t, end: cause.t, text: describe(cause) });
  return marks;
}

const SPANS = [
  60, 90, 120, 180, 240, 300, 420, 600, 900, 1200, 1800, 2400, 3600,
];

// A run that goes on leaves room for what comes next, so its line moves forward instead of shrinking with
// every reading.
export const spanFor = (length: number) =>
  SPANS.find((span) => span >= length + 2) ?? Math.ceil(length / 600) * 600;
