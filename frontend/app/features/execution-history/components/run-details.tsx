import { ArrowLeftIcon } from "lucide-react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { Button } from "~/components/ui/button";
import ComponentIcon, {
  formatComponentType,
  formatProfile,
} from "~/features/scenario-canvas/components/component-icon";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import {
  loadView,
  nodeView,
  toneText,
  type StatusView,
} from "~/features/scenario-canvas/execution-status";
import { figureOf, measuresOf, problemsOf, readingOf } from "../run-measures";
import type { RunRecord } from "../run-record";
import {
  formatCount,
  isLive,
  LOAD,
  missesCounters,
  statusAt,
} from "../run-series";
import {
  canInjectFaults,
  FaultActionButton,
  latestFailedFaultFor,
  openFaultFor,
  type FaultControls,
} from "./fault-controls";
import { useMoment } from "./run-chart";
import RunEvents, { type RunLogs } from "./run-events";
import { LoadIcon, type Shown } from "./run-table";

const BYTES_PER_MIB = 1024 * 1024;

function Status({ label, tone }: StatusView) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1 type-small",
        toneText[tone],
      )}
    >
      <StatusIcon tone={tone} />
      {label}
    </span>
  );
}

function ComponentStatus({ run, id }: { run: RunRecord; id: string }) {
  const { t } = useMoment();
  const status = statusAt(run, id, t);
  if (status) return <Status {...nodeView(status)} />;
  return (
    <span className="shrink-0 type-small text-muted-foreground">
      {run.execution.evidence?.events.expiredAt
        ? "Status expired"
        : "Not observed"}
    </span>
  );
}

const inMs = (value: number | null) =>
  value === null ? "No reading" : `${formatCount(value)} ms`;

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

function Figures({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="run-figures">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-display text-[15px] font-semibold">{title}</h3>
      {children}
    </section>
  );
}

// Everything it measured, also what stayed at zero. Each one can go to the chart.
function Measured({
  run,
  id,
  shown,
  onShow,
}: {
  run: RunRecord;
  id: string;
  shown: Shown;
  onShow: (shown: Shown) => void;
}) {
  const { t } = useMoment();
  const problems = problemsOf(run, id, t);
  const uncounted = missesCounters(run);
  const measures = measuresOf(run, id).filter(
    ({ name }) => !uncounted || name === "cpu" || name === "memory",
  );
  return (
    <Block title="What it measured">
      <ul className="run-measures">
        {measures.map((measure) => {
          const { name, label, bad } = measure;
          const failed = problems.find((one) => one.measure.name === name);
          const { value, most } = readingOf(measure, t);
          return (
            <li key={name}>
              <button
                type="button"
                aria-pressed={shown.id === id && shown.name === name}
                onClick={() => onShow({ id, name })}
              >
                <span>{label}</span>{" "}
                <strong
                  className={cn(
                    failed && "is-failed",
                    !failed && !value && "is-quiet",
                  )}
                >
                  {most && "up to "}
                  {bad && value !== null
                    ? formatCount(failed?.count ?? 0)
                    : figureOf(measure, t)}
                </strong>
              </button>
            </li>
          );
        })}
      </ul>
    </Block>
  );
}

// What it ran with. It stays as it was even if the scenario changes later.
function ComponentSetup({ run, id }: { run: RunRecord; id: string }) {
  const component = run.execution.components.find(({ key }) => key === id)!;
  const plan = run.execution.plan?.nodes.find(({ key }) => key === id);
  const rows: [string, ReactNode][] = Object.entries(
    component.parameters ?? {},
  );
  if (component.profile)
    rows.unshift(["Profile", formatProfile(component.profile)]);
  if (plan) {
    rows.push(
      ["CPU limit", `${formatCount(plan.limits.cpus * 100)}% of one core`],
      [
        "Memory limit",
        `${formatCount(plan.limits.memoryBytes / BYTES_PER_MIB)} MiB`,
      ],
      ["Image", plan.container.image],
    );
  }
  rows.push(["Contract", `v${component.contractVersion ?? 1}`]);
  if (component.response) rows.push(["Last answer", component.response]);
  return <Figures rows={rows} />;
}

function LoadDetail({ run }: { run: RunRecord }) {
  const { targetKey, profile, contractVersion, parameters, seed, ...workload } =
    run.execution.workload!;
  const { summary } = workload;
  const target = run.execution.components.find(({ key }) => key === targetKey);
  const total = (value: number | null) =>
    value === null ? "No reading" : formatCount(value);
  return (
    <>
      <div className="flex flex-col gap-4">
        <Block title="What it measured">
          {workload.completed === false && (
            <p className="type-small text-degraded-text">
              It stopped before its full duration.
            </p>
          )}
          {summary ? (
            <Figures
              rows={[
                ["Requests", total(summary.requests)],
                ["Failed", total(summary.failedRequests)],
                ["Not sent in time", total(summary.droppedIterations)],
                ["Average answer", inMs(summary.averageLatencyMs)],
                ["95% within", inMs(summary.p95LatencyMs)],
              ]}
            />
          ) : (
            <p className="type-small text-muted-foreground">
              {isLive(run)
                ? "How long the answers take comes when the load ends."
                : "No summary was collected in this run."}
            </p>
          )}
          <Operations run={run} />
        </Block>
      </div>
      <Block title="How it was set">
        <Figures
          rows={[
            ["Profile", formatProfile(profile)],
            ["Sent to", target?.name ?? targetKey],
            ...Object.entries(parameters),
            ["Seed", seed],
            ["Contract", `v${contractVersion}`],
          ]}
        />
      </Block>
    </>
  );
}

// One piece of the design, in full.
export function PieceDetail({
  run,
  id,
  onBack,
  shown,
  onShow,
  faultControls,
  ...events
}: {
  run: RunRecord;
  id: string;
  shown: Shown;
  onShow: (shown: Shown) => void;
  onBack: () => void;
  logs: RunLogs;
  withLogs: boolean;
  onLogs: (shown: boolean) => void;
  faultControls?: FaultControls;
}) {
  const component = run.execution.components.find(({ key }) => key === id);
  const load = loadView(run.execution);
  const openFault = component ? openFaultFor(run.execution, id) : undefined;
  const failedFault =
    component && !openFault ? latestFailedFaultFor(run.execution, id) : undefined;
  const showFallbackAction = Boolean(
    component && faultControls && canInjectFaults(run),
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="All components"
          title="All components"
          onClick={onBack}
        >
          <ArrowLeftIcon />
        </Button>
        {component ? <ComponentIcon type={component.type} /> : <LoadIcon />}
        <div className="min-w-0">
          <h2 className="truncate font-display text-[15px] font-semibold">
            {component?.name ?? "Load"}
          </h2>
          <p className="type-small text-muted-foreground">
            {component ? formatComponentType(component.type) : "k6"}
          </p>
        </div>
        {component ? (
          <ComponentStatus run={run} id={id} />
        ) : (
          load && <Status {...load} />
        )}
        {showFallbackAction && component && faultControls && (
          <div className="ml-auto">
            <FaultActionButton
              componentKey={id}
              componentName={component.name}
              fault={openFault}
              busy={faultControls.busyKeys.has(id)}
              onStop={faultControls.stopComponent}
              onStart={faultControls.startComponent}
            />
          </div>
        )}
      </div>
      {failedFault && (
        <p className="type-small text-failed-text" role="alert">
          Last fault failed:{" "}
          {failedFault.failureReason ?? "Docker could not apply it."}
        </p>
      )}
      <div className="run-piece">
        {id === LOAD ? (
          <LoadDetail run={run} />
        ) : (
          <>
            {run.samples.size > 0 && (
              <Measured run={run} id={id} shown={shown} onShow={onShow} />
            )}
            <Block title="How it was set">
              <ComponentSetup run={run} id={id} />
            </Block>
          </>
        )}
        <RunEvents run={run} only={id} {...events} />
      </div>
    </div>
  );
}
