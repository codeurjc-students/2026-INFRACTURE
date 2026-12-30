import { loadView } from "~/features/scenario-canvas/execution-status";
import { measuresOf, problemsOf, trafficOf, usageOf } from "./run-measures";
import type { RunRecord } from "./run-record";
import {
  failureOf,
  fallsOf,
  formatCount,
  grown,
  isLive,
  LOAD,
  missesCounters,
  peak,
  valueAt,
  within,
  type Point,
} from "./run-series";

export interface Finding {
  text: string;
  tone: "good" | "warning" | "failed";
  // The component and the measure that show it.
  id?: string;
  measure?: string;
}

const NEAR_LIMIT = 80;
// Fewer tasks than these wait in any queue that works.
const MANY_WAITING = 10;
const GROWING_FOR = 15;

function queueFinding(name: string, points: Point[], t: number | null) {
  const most = peak(points) ?? 0;
  if (t === null)
    return most >= MANY_WAITING
      ? `Work piled up in ${name}: up to ${formatCount(most)} tasks waiting`
      : null;
  const now = valueAt(points, t) ?? 0;
  if (now < MANY_WAITING) return null;
  return now > (valueAt(points, t - GROWING_FOR) ?? 0)
    ? `Work is piling up in ${name}: ${formatCount(now)} tasks waiting`
    : `${name} is catching up: ${formatCount(now)} tasks waiting`;
}

// What someone should know before looking at any number, up to one moment or in the whole run.
export function findingsOf(run: RunRecord, t: number | null): Finding[] {
  const { components, workload } = run.execution;
  const end = t ?? run.length;
  const found: Finding[] = [];
  const nameOf = (id: string | null) =>
    components.find(({ key }) => key === id)?.name;

  const failure = failureOf(run);
  // Keep one finding per component so stopping the same component twice never duplicates lines or React keys.
  const fallByComponent = new Map<string, (typeof run.events)[number]>();
  for (const fall of fallsOf(run)) {
    if (fall.t > end || !fall.componentKey) continue;
    fallByComponent.set(fall.componentKey, fall);
  }
  for (const [componentKey, fall] of fallByComponent) {
    const ended = failure?.key === componentKey;
    // The title already says why the run ended.
    if (ended && t === null) continue;
    const verb = fall.status === "UNHEALTHY" ? "became unhealthy" : "stopped";
    found.push({
      text: `${nameOf(componentKey)} ${verb}${ended ? "" : " and the rest went on"}`,
      tone: "failed",
      id: componentKey,
    });
  }

  if (!missesCounters(run) && workload) {
    const sent =
      (t === null ? workload.summary?.requests : null) ??
      grown(trafficOf(run, LOAD).points, [0, end]);
    for (const { measure, count } of problemsOf(run, LOAD, t)) {
      const unsent = measure.name === "dropped";
      const share = sent ? (count / sent) * 100 : null;
      found.push({
        text: unsent
          ? `${formatCount(count)} requests could not be sent in time`
          : `${formatCount(count)} of ${formatCount(sent)} requests failed${share === null ? "" : ` (${share < 1 ? "less than 1" : formatCount(share)}%)`}`,
        tone: unsent ? "warning" : "failed",
        id: LOAD,
        measure: "traffic",
      });
    }
  }

  for (const { key, name } of components) {
    for (const of of ["cpu", "memory"] as const) {
      const { points } = usageOf(run, key, of);
      const used = t === null ? peak(points) : valueAt(points, t);
      if (used === null || used < NEAR_LIMIT) continue;
      found.push({
        text: `${name} ${t === null ? "reached" : "is at"} ${formatCount(used)}% of its ${of === "cpu" ? "CPU" : "memory"}`,
        tone: "warning",
        id: key,
        measure: of,
      });
    }
    const waiting = measuresOf(run, key).find(
      (one) => one.name === "messages_ready",
    );
    const text =
      waiting && queueFinding(name, within(waiting.points, [0, end]), t);
    if (text)
      found.push({ text, tone: "warning", id: key, measure: "messages_ready" });
  }

  if (found.length === 0 && run.samples.size > 0 && !missesCounters(run))
    found.push({
      text: "Nothing has failed and no component is near its limits",
      tone: "good",
    });
  if (
    isLive(run) &&
    run.execution.stopCause === null &&
    loadView(run.execution)?.label === "Finished"
  )
    found.push({
      text: "The load has ended. Stop the run to keep it in Runs",
      tone: "good",
    });
  return found;
}
