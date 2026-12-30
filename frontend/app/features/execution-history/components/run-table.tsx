import { cn } from "cn";
import ComponentIcon from "~/features/scenario-canvas/components/component-icon";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import {
  nodeView,
  toneText,
} from "~/features/scenario-canvas/execution-status";
import { formatDuration } from "../history-format";
import { marksOf } from "../run-chapters";
import {
  figureOf,
  ownOf,
  problemsOf,
  readingOf,
  trafficOf,
  usageOf,
  wordsFor,
  type Measure,
} from "../run-measures";
import type { RunRecord } from "../run-record";
import { formatCount, missesCounters, statusAt } from "../run-series";

// A value of the whole run and what it counts.
function Total({ measure }: { measure: Measure }) {
  const figure = figureOf(measure, null);
  const { most } = readingOf(measure, null);
  return (
    <span className="run-total">
      <strong>{most ? `up to ${figure}` : figure}</strong>{" "}
      {wordsFor(measure.words, figure)}
    </span>
  );
}

function Problems({ run, id }: { run: RunRecord; id: string }) {
  const falls = marksOf(run).filter(({ key }) => key === id);
  const counted = !missesCounters(run);
  const problems = counted ? problemsOf(run, id, null) : [];
  if (falls.length + problems.length === 0) return counted ? "None" : null;
  return (
    <>
      {falls.map(({ t, end, what }) => (
        <span key={t} className="run-total is-failed">
          <strong>{what}</strong>
          {end !== null && ` for ${formatDuration(Math.round(end - t))}`}
        </span>
      ))}
      {problems.map(({ measure, count }) => (
        <span key={measure.name} className="run-total is-failed">
          <strong>{formatCount(count)}</strong>{" "}
          {wordsFor(measure.words, formatCount(count))}
        </span>
      ))}
    </>
  );
}

// How the component ended.
export function LastStatus({ run, id }: { run: RunRecord; id: string }) {
  const status = statusAt(run, id, null);
  if (!status)
    return (
      <span className="run-status text-muted-foreground">
        {run.execution.evidence?.events.expiredAt
          ? "Status expired"
          : "Not observed"}
      </span>
    );
  const { label, tone } = nodeView(status);
  return (
    <span className={cn("run-status", toneText[tone])}>
      <StatusIcon tone={tone} />
      {label}
    </span>
  );
}

// Every component against the same questions, in the whole run, so they can be compared.
export default function RunTable({ run }: { run: RunRecord }) {
  const counted = !missesCounters(run);
  return (
    <table className="run-table" aria-label="Components">
      <thead>
        <tr>
          <th scope="col">Component</th>
          <th scope="col">Traffic</th>
          <th scope="col">Problems</th>
          <th scope="col">Highest CPU</th>
          <th scope="col">Highest memory</th>
          <th scope="col">Its own measures</th>
        </tr>
      </thead>
      <tbody>
        {run.execution.components.map(({ key, name, type }) => (
          <tr key={key}>
            <th scope="row">
              <span className="run-who">
                <ComponentIcon type={type} />
                <span className="truncate" title={name}>
                  {name}
                </span>
              </span>
            </th>
            <td data-label="Traffic">
              {counted && <Total measure={trafficOf(run, key)} />}
            </td>
            <td data-label="Problems">
              <Problems run={run} id={key} />
            </td>
            <td data-label="Highest CPU">
              {figureOf(usageOf(run, key, "cpu"), null)}
            </td>
            <td data-label="Highest memory">
              {figureOf(usageOf(run, key, "memory"), null)}
            </td>
            <td className="is-own">
              {counted &&
                ownOf(run, key).map((measure) => (
                  <Total key={measure.name} measure={measure} />
                ))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
