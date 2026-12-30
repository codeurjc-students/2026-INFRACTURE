import { XIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { describe } from "~/features/scenario-canvas/event-text";
import { Button } from "~/components/ui/button";
import {
  figureOf,
  inSentence,
  problemsOf,
  readingOf,
  type Measure,
} from "../run-measures";
import type { RunRecord } from "../run-record";
import {
  failureOf,
  fallsOf,
  formatCount,
  formatRate,
  LOAD,
  peak,
  perSecond,
  roundUp,
} from "../run-series";
import { FaultSpans } from "./fault-controls";
import { RunChart, useMoment, type Mark } from "./run-chart";

// The moments that changed the run.
function marksOf(run: RunRecord): Mark[] {
  const nameOf = (id: string | null) =>
    run.execution.components.find(({ key }) => key === id)?.name;
  const failure = failureOf(run);
  const marks: Mark[] = [];
  for (const event of run.events) {
    if (event.phase === "RUNNING")
      marks.push({ t: event.t, text: "All healthy" });
    if (event.type === "STOP" && event.cause !== "FAILURE")
      marks.push({ t: event.t, text: describe(event) });
  }
  if (failure) {
    if (failure.firstError !== null)
      marks.push({ t: failure.firstError, text: "First errors" });
    marks.push({
      t: failure.down,
      text: `${nameOf(failure.key)} stopped`,
      failed: true,
    });
  }
  // A run goes on without one of the services behind a balancer. Its name needs room before the failure.
  const [lost] = fallsOf(run);
  if (lost && (failure?.down ?? Infinity) - lost.t > run.length * 0.4) {
    marks.push({
      t: lost.t,
      text: `${nameOf(lost.componentKey)} stopped`,
      failed: true,
    });
  }
  return marks;
}

const SUFFIX = { "%": "%", ms: " ms" };

// The only chart of the page: one measure along the run. It moves everything else.
export default function RunTimeline({
  run,
  id,
  measure,
  onClear,
  onJump,
  children,
}: {
  run: RunRecord;
  id: string;
  measure: Measure;
  // Back to the first measure.
  onClear?: () => void;
  onJump?: (second: number) => void;
  // The controls of the player.
  children: ReactNode;
}) {
  const { t } = useMoment();
  const { kind, label, unit, points, failed } = measure;
  const grows = kind === "COUNTER";
  const shown = grows ? perSecond(points) : points;
  const highest = peak(shown);
  const top = unit === "%" ? Math.max(100, highest ?? 0) : roundUp(highest);
  const name =
    id === LOAD
      ? "Load"
      : run.execution.components.find(({ key }) => key === id)?.name;
  const { value, most } = readingOf(measure, t);
  const errors = failed
    ? problemsOf(run, id, t).find(
        ({ measure: { name } }) => name === "errors" || name === "tasks_failed",
      )
    : undefined;
  const back = run.execution.workload
    ? "Back to the load"
    : "Back to the first chart";
  const marks = useMemo(() => marksOf(run), [run]);
  return (
    <section aria-label="Along the run" className="run-timeline">
      <div className="run-timeline-head">
        {children}
        {run.samples.size > 0 && (
          <p className="run-timeline-title">
            <span>
              {name}: {inSentence(label)}
              {grows && " per second"}
            </span>{" "}
            <strong>
              {value === null
                ? "No reading"
                : `${most ? "up to " : ""}${figureOf(measure, t)}${grows && t === null ? " in total" : ""}`}
            </strong>{" "}
            {errors && (
              <strong className="is-failed">
                {formatCount(errors.count)} failed
              </strong>
            )}
          </p>
        )}
        {onClear && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={back}
            title={back}
            onClick={onClear}
          >
            <XIcon />
          </Button>
        )}
      </div>
      <RunChart
        points={shown}
        failed={failed}
        top={top}
        topLabel={
          highest === null
            ? ""
            : `${formatRate(top)}${unit ? SUFFIX[unit] : ""}`
        }
        marks={marks}
      />
      <FaultSpans run={run} onJump={onJump} />
    </section>
  );
}
