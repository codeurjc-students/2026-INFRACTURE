import { useMemo, useState, type ReactNode } from "react";
import ComponentIcon, {
  formatComponentType,
  formatProfile,
} from "~/features/scenario-canvas/components/component-icon";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import {
  toneText,
  type Tone,
} from "~/features/scenario-canvas/execution-status";
import { formatTimestamp } from "../history-format";
import { findingsOf, type Finding } from "../run-findings";
import { figureOf, measuresOf, problemsOf, readingOf } from "../run-measures";
import type { RunRecord } from "../run-record";
import { formatCount, LOAD, missesCounters } from "../run-series";
import RunEvents, { useRunLogs } from "./run-events";
import { Facts, setupOf, type Row } from "./run-setup";
import RunTable, { LastStatus } from "./run-table";

const TONES: Record<Finding["tone"], Tone> = {
  good: "healthy",
  warning: "degraded",
  failed: "failed",
};

const inMs = (value: number | null) =>
  value === null ? "No reading" : `${formatCount(value)} ms`;
const total = (value: number | null) =>
  value === null ? "No reading" : formatCount(value);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

// A load that mixes operations says how each one went.
function Operations({ run }: { run: RunRecord }) {
  const operations = Object.entries(
    run.execution.workload?.summary?.operations ?? {},
  );
  if (operations.length === 0) return null;
  return (
    <table className="run-operations">
      <thead>
        <tr>
          <th scope="col">Operation</th>
          <th scope="col">Requests</th>
          <th scope="col">Failed</th>
          <th scope="col">Average</th>
          <th scope="col">95% within</th>
        </tr>
      </thead>
      <tbody>
        {operations.map(([name, own]) => (
          <tr key={name}>
            <th scope="row">{formatProfile(name)}</th>
            <td>{formatCount(own.requests)}</td>
            <td className={own.failedRequests ? "is-failed" : "is-quiet"}>
              {formatCount(own.failedRequests)}
            </td>
            <td>{inMs(own.averageLatencyMs)}</td>
            <td>{inMs(own.p95LatencyMs)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LoadReport({ run }: { run: RunRecord }) {
  const { completed, summary } = run.execution.workload!;
  return (
    <Section title="Load">
      {completed === false && (
        <p className="text-degraded-text">
          It stopped before its full duration.
        </p>
      )}
      <div className="run-load">
        <div>
          <h4>What it measured</h4>
          {summary ? (
            <Facts
              rows={[
                ["Requests", total(summary.requests)],
                [
                  "Failed",
                  total(summary.failedRequests),
                  summary.failedRequests ? "failed" : undefined,
                ],
                ["Not sent in time", total(summary.droppedIterations)],
                ["Average answer", inMs(summary.averageLatencyMs)],
                ["95% within", inMs(summary.p95LatencyMs)],
              ]}
            />
          ) : (
            <p className="text-muted-foreground">
              No summary was collected in this run.
            </p>
          )}
        </div>
        <div>
          <h4>How it was set</h4>
          <Facts rows={setupOf(run, LOAD)} />
        </div>
        <Operations run={run} />
      </div>
    </Section>
  );
}

// Everything it measured, also what stayed at zero.
function measuredRows(run: RunRecord, id: string): Row[] {
  const problems = problemsOf(run, id, null);
  const uncounted = missesCounters(run);
  return measuresOf(run, id)
    .filter(({ name }) => !uncounted || name === "cpu" || name === "memory")
    .map((measure): Row => {
      const { name, label, bad } = measure;
      const { value, most } = readingOf(measure, null);
      const failed = problems.find((one) => one.measure.name === name);
      const figure =
        bad && value !== null
          ? formatCount(failed?.count ?? 0)
          : figureOf(measure, null);
      return [
        label,
        most ? `up to ${figure}` : figure,
        failed ? "failed" : value ? undefined : "quiet",
      ];
    });
}

// A finished run as a document: everything that was measured and how it was set, without moving in time.
export default function RunReport({
  run,
  route,
  onGo,
}: {
  run: RunRecord;
  route: { projectId: string; scenarioId: string };
  // To the replay, at that second.
  onGo: (second: number) => void;
}) {
  const { execution } = run;
  const [withLogs, setWithLogs] = useState(false);
  const logs = useRunLogs(route, execution.id, withLogs, null);
  const findings = useMemo(() => findingsOf(run), [run]);
  const measured = run.samples.size > 0;
  return (
    <div className="run-report">
      <Section title="In short">
        <ul aria-label="What stands out" className="run-short">
          {findings.map(({ text, tone }) => (
            <li key={text}>
              <span className={toneText[TONES[tone]]}>
                <StatusIcon tone={TONES[tone]} />
              </span>
              {text}
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          {`Started on ${formatTimestamp(execution.createdAt)} with revision ${execution.scenarioRevision} of the scenario.`}
        </p>
      </Section>
      {execution.workload && <LoadReport run={run} />}
      {measured && (
        <Section title="Components, side by side">
          <RunTable run={run} />
        </Section>
      )}
      <Section title="Each component in full">
        <div className="run-pieces">
          {execution.components.map(({ key, name, type }) => (
            <article key={key} aria-label={name}>
              <header>
                <ComponentIcon type={type} />
                <h4 title={name}>{name}</h4>
                <p>{formatComponentType(type)}</p>
                <LastStatus run={run} id={key} />
              </header>
              {measured && (
                <>
                  <h5>What it measured</h5>
                  <Facts rows={measuredRows(run, key)} />
                </>
              )}
              <h5>How it was set</h5>
              <Facts rows={setupOf(run, key)} />
            </article>
          ))}
        </div>
      </Section>
      <RunEvents
        run={run}
        logs={logs}
        withLogs={withLogs}
        onLogs={setWithLogs}
        now={null}
        onGo={onGo}
      />
    </div>
  );
}
