import { marksOf } from "./run-chapters";
import { formatDuration } from "./history-format";
import { measuresOf, problemsOf, trafficOf, usageOf } from "./run-measures";
import type { RunRecord } from "./run-record";
import {
  failureOf,
  formatCount,
  grown,
  LOAD,
  missesCounters,
  peak,
  type Point,
} from "./run-series";

export interface Finding {
  text: string;
  tone: "good" | "warning" | "failed";
}

const NEAR_LIMIT = 80;
// Fewer tasks than these wait in any queue that works.
const MANY_WAITING = 10;

const shareText = (share: number) =>
  share < 1 ? "Less than 1%" : `${formatCount(share)}%`;

// The highest value that lasted two readings in a row. A component always works hard for an instant when it
// starts, and that says nothing.
export function held(points: Point[]) {
  let most: number | null = null;
  for (let i = 1; i < points.length; i++) {
    const [before, now] = [points[i - 1].v, points[i].v];
    if (before === null || now === null) continue;
    most = Math.max(most ?? 0, Math.min(before, now));
  }
  return most;
}

function limitFindings(run: RunRecord): Finding[] {
  return run.execution.components.flatMap(({ key, name }) =>
    (["cpu", "memory"] as const).flatMap((of) => {
      const { points } = usageOf(run, key, of);
      const used = held(points);
      if (used === null || used < NEAR_LIMIT) return [];
      // The same figure the board shows.
      return {
        text: `${name} reached ${formatCount(peak(points) ?? used)}% of its ${of === "cpu" ? "CPU" : "memory"}`,
        tone: "warning" as const,
      };
    }),
  );
}

function trafficFindings(run: RunRecord): Finding[] {
  const { workload } = run.execution;
  if (!workload) return [];
  const { summary } = workload;
  const sent =
    summary?.requests ?? grown(trafficOf(run, LOAD).points, [0, run.length]);
  if (!sent) return [];
  const problems = problemsOf(run, LOAD, null);
  const found = problems.map(({ measure, count }): Finding => {
    if (measure.name === "dropped")
      return {
        text: `${formatCount(count)} requests could not be sent in time`,
        tone: "warning",
      };
    const share = shareText((count / sent) * 100).toLowerCase();
    return {
      text: `${formatCount(count)} of ${formatCount(sent)} requests failed (${share})`,
      tone: "failed",
    };
  });
  if (!problems.some(({ measure }) => measure.name === "errors"))
    found.push({
      text: `All ${formatCount(sent)} requests were answered${
        summary?.averageLatencyMs == null
          ? ""
          : `, in ${formatCount(summary.averageLatencyMs)} ms on average`
      }`,
      tone: "good",
    });
  return found;
}

function fallFindings(run: RunRecord): Finding[] {
  const failure = failureOf(run);
  const { failureReason } = run.execution;
  const found: Finding[] = failureReason
    ? [{ text: failureReason, tone: "failed" }]
    : [];
  const falls = marksOf(run).filter(({ key }) => key !== undefined);
  for (const key of new Set(falls.map((fall) => fall.key))) {
    const own = falls.filter((fall) => fall.key === key);
    const { t: at, end, text } = own.at(-1)!;
    if (failure?.key === key && end === null) continue;
    const much =
      own.length > 1
        ? ` ${own.length} times`
        : end === null
          ? ""
          : ` for ${formatDuration(Math.round(end - at))}`;
    found.push({
      text: `${text}${much} and the rest went on`,
      tone: "failed",
    });
  }
  return found;
}

const WEIGHT = { failed: 0, warning: 1, good: 2 };

// What someone should know of a finished run before looking at any number. The first one is the most
// important.
export function findingsOf(run: RunRecord): Finding[] {
  const counted = !missesCounters(run);
  const found = [
    ...fallFindings(run),
    ...(counted ? trafficFindings(run) : []),
    ...limitFindings(run),
  ];
  for (const { key, name } of counted ? run.execution.components : []) {
    const waiting = measuresOf(run, key).find(
      (one) => one.name === "messages_ready",
    );
    const most = waiting ? (peak(waiting.points) ?? 0) : 0;
    if (most >= MANY_WAITING)
      found.push({
        text: `Work piled up in ${name}: up to ${formatCount(most)} tasks waiting`,
        tone: "warning",
      });
  }
  if (found.length === 0)
    found.push({ text: "Nothing failed in this run", tone: "good" });
  return found.sort((a, b) => WEIGHT[a.tone] - WEIGHT[b.tone]);
}
