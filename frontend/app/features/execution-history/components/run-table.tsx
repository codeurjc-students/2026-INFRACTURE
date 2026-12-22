import { ChevronRightIcon, GaugeIcon } from "lucide-react";
import { cn } from "cn";
import type { ReactNode } from "react";
import ComponentIcon from "~/features/scenario-canvas/components/component-icon";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import {
  nodeView,
  toneText,
} from "~/features/scenario-canvas/execution-status";
import { formatDuration } from "../history-format";
import {
  figureOf,
  inSentence,
  isMain,
  ownOf,
  problemsOf,
  readingOf,
  trafficOf,
  usageOf,
  wordsFor,
  type Measure,
} from "../run-measures";
import type { RunRecord } from "../run-record";
import { formatCount, LOAD, missesCounters, statusAt } from "../run-series";
import { useMoment } from "./run-chart";

const NEAR_LIMIT = 80;

// One measure of one component, by name.
export interface Shown {
  id: string;
  name: string;
}

interface RowProps {
  run: RunRecord;
  id: string;
  shown: Shown;
  onShow: (shown: Shown) => void;
}

// A value that the chart can draw.
function Figure({
  measure,
  value,
  id,
  shown,
  onShow,
  children,
  opens = measure.name,
}: Omit<RowProps, "run"> & {
  measure: Measure;
  // When it is not the one of the moment.
  value?: string;
  children?: ReactNode;
  // The measure that draws it, when it is part of another one.
  opens?: string;
}) {
  const { t } = useMoment();
  const figure = value ?? figureOf(measure, t);
  return (
    <button
      type="button"
      className={cn("run-figure", isMain(measure) && "is-main")}
      title={`See ${inSentence(measure.label)} along the run`}
      aria-pressed={shown.id === id && shown.name === measure.name}
      onClick={() => onShow({ id, name: opens })}
    >
      {children}
      <strong>{figure}</strong> <span>{wordsFor(measure.words, figure)}</span>
    </button>
  );
}

function Problems({ run, id, shown, onShow }: RowProps) {
  const { t } = useMoment();
  const problems = problemsOf(run, id, t);
  if (problems.length === 0)
    return <span className="text-muted-foreground">None</span>;
  return problems.map(({ measure, count }) =>
    // The load only tells it at the end, so there is nothing to draw.
    measure.points.length === 0 ? (
      <span key={measure.name} className="run-figure is-failed">
        <strong>{formatCount(count)}</strong>{" "}
        <span>{wordsFor(measure.words, formatCount(count))}</span>
      </span>
    ) : (
      <span key={measure.name} className="is-failed">
        <Figure
          measure={measure}
          opens={measure.name === "errors" ? "traffic" : undefined}
          value={formatCount(count)}
          id={id}
          shown={shown}
          onShow={onShow}
        />
      </span>
    ),
  );
}

function Usage({ of, ...row }: RowProps & { of: "cpu" | "memory" }) {
  const { t } = useMoment();
  const measure = usageOf(row.run, row.id, of);
  const { value } = readingOf(measure, t);
  return (
    <Figure
      measure={{ ...measure, words: "" }}
      id={row.id}
      shown={row.shown}
      onShow={row.onShow}
    >
      <span
        aria-hidden="true"
        className={cn("run-meter", (value ?? 0) >= NEAR_LIMIT && "is-near")}
      >
        <span style={{ scale: `${Math.min(1, (value ?? 0) / 100)} 1` }} />
      </span>
    </Figure>
  );
}

function ComponentRow(row: RowProps & { onOpen: () => void }) {
  const { run, id, shown, onShow, onOpen } = row;
  const { t } = useMoment();
  const { name, type } = run.execution.components.find(
    ({ key }) => key === id,
  )!;
  const status = statusAt(run, id, t);
  const view = status && nodeView(status);
  const measured = run.samples.size > 0;
  const counted = measured && !missesCounters(run);
  return (
    <tr>
      <th scope="row">
        <button type="button" className="run-open" onClick={onOpen}>
          <ComponentIcon type={type} />
          <span className="truncate">{name}</span>
          {view && (
            <span
              className={cn("run-status", toneText[view.tone])}
              title={view.label}
            >
              <StatusIcon tone={view.tone} />
              <span className={cn(view.tone === "healthy" && "sr-only")}>
                {view.label}
              </span>
            </span>
          )}
          <ChevronRightIcon aria-hidden="true" className="run-open-arrow" />
        </button>
      </th>
      <td data-label="Traffic">
        {counted && (
          <Figure
            measure={trafficOf(run, id)}
            id={id}
            shown={shown}
            onShow={onShow}
          />
        )}
      </td>
      <td data-label="Problems">{counted && <Problems {...row} />}</td>
      <td data-label="CPU">{measured && <Usage {...row} of="cpu" />}</td>
      <td data-label="Memory">{measured && <Usage {...row} of="memory" />}</td>
      <td className="is-own">
        {counted &&
          ownOf(run, id).map((measure) => (
            <Figure
              key={measure.name}
              measure={measure}
              value={
                readingOf(measure, t).most
                  ? `up to ${figureOf(measure, t)}`
                  : undefined
              }
              id={id}
              shown={shown}
              onShow={onShow}
            />
          ))}
      </td>
    </tr>
  );
}

function LoadRow(row: Omit<RowProps, "id"> & { onOpen: () => void }) {
  const { run, shown, onShow, onOpen } = row;
  const { parameters } = run.execution.workload!;
  const { requestsPerSecond, durationSeconds, virtualUsers } = parameters;
  const counted = run.samples.size > 0 && !missesCounters(run);
  const said: [value: string, words: string][] = [
    [`${requestsPerSecond}/s`, `asked for ${formatDuration(durationSeconds)}`],
    [`${virtualUsers}`, "at once at most"],
  ];
  return (
    <tr>
      <th scope="row">
        <button type="button" className="run-open" onClick={onOpen}>
          <LoadIcon />
          <span className="truncate">Load</span>
          <ChevronRightIcon aria-hidden="true" className="run-open-arrow" />
        </button>
      </th>
      <td data-label="Traffic">
        {counted && (
          <Figure
            measure={trafficOf(run, LOAD)}
            id={LOAD}
            shown={shown}
            onShow={onShow}
          />
        )}
      </td>
      <td data-label="Problems">
        {counted && <Problems {...row} id={LOAD} />}
      </td>
      <td className="is-empty" />
      <td className="is-empty" />
      <td className="is-own">
        {said.map(([value, words]) => (
          <span key={words} className="run-figure">
            <strong>{value}</strong> <span>{words}</span>
          </span>
        ))}
      </td>
    </tr>
  );
}

export const LoadIcon = () => (
  <span
    aria-hidden="true"
    className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent"
  >
    <GaugeIcon className="size-4" strokeWidth={1.6} />
  </span>
);

// Every component against the same questions, so they can be compared. Each value can go to the chart.
export default function RunTable({
  run,
  shown,
  onShow,
  onOpen,
}: {
  run: RunRecord;
  shown: Shown;
  onShow: (shown: Shown) => void;
  onOpen: (id: string) => void;
}) {
  const { t } = useMoment();
  return (
    <table className="run-table" aria-label="Components">
      <thead>
        <tr>
          <th scope="col">Component</th>
          <th scope="col">Traffic</th>
          <th scope="col">Problems</th>
          <th scope="col">{t === null ? "Highest CPU" : "CPU"}</th>
          <th scope="col">{t === null ? "Highest memory" : "Memory"}</th>
          <th scope="col">Its own measures</th>
        </tr>
      </thead>
      <tbody>
        {run.execution.workload && (
          <LoadRow
            run={run}
            shown={shown}
            onShow={onShow}
            onOpen={() => onOpen(LOAD)}
          />
        )}
        {run.execution.components.map(({ key }) => (
          <ComponentRow
            key={key}
            run={run}
            id={key}
            shown={shown}
            onShow={onShow}
            onOpen={() => onOpen(key)}
          />
        ))}
      </tbody>
    </table>
  );
}
