import { ChevronLeftIcon, ChevronRightIcon, PanelLeftIcon } from "lucide-react";
import { useState } from "react";
import { useNavigate, useRevalidator } from "react-router";
import { cn } from "cn";
import Notice, { NoticeAction } from "~/components/notice";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import { toneText } from "~/features/scenario-canvas/execution-status";
import type { FinishedRuns } from "../api/execution-history-service";
import {
  dayLabel,
  executionOutcomeView,
  formatDuration,
  formatTimestamp,
  timeLabel,
} from "../history-format";
import type { ExecutionSummaryDTO } from "../model/ExecutionSummaryDTO";
import type { RunRecord } from "../run-record";
import { formatCount, LOAD } from "../run-series";
import RunDashboard from "./run-dashboard";
import {
  FullScreenButton,
  Headline,
  IconButton,
  useFullScreen,
} from "./run-frame";
import RunList, { runPath } from "./run-list";
import "./run-stage.css";

function Result({ run }: { run: RunRecord }) {
  const { execution } = run;
  const { label, tone } = executionOutcomeView(execution);
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 type-body">
      <span
        className={cn("flex items-center gap-1.5 font-[620]", toneText[tone])}
      >
        <StatusIcon tone={tone} />
        {label}
      </span>
      {execution.durationSeconds != null && (
        <span className="tabular-nums">
          after {formatDuration(execution.durationSeconds)}
        </span>
      )}
      <span className="text-muted-foreground">
        {`revision ${execution.scenarioRevision}`}
      </span>
      {execution.failureReason && (
        <span className="basis-full text-destructive [overflow-wrap:anywhere]">
          {execution.failureReason}
        </span>
      )}
    </p>
  );
}

function LoadFigures({ run }: { run: RunRecord }) {
  const summary = run.execution.workload?.summary;
  if (!summary) return null;
  const ms = (value: number | null) =>
    value === null ? "–" : `${formatCount(value)} ms`;
  return (
    <Headline
      figures={[
        ["Requests", formatCount(summary.requests)],
        [
          "Failed",
          formatCount(summary.failedRequests),
          !!summary.failedRequests,
        ],
        ["Average answer", ms(summary.averageLatencyMs)],
        ["95% within", ms(summary.p95LatencyMs)],
      ]}
    />
  );
}

// What the numbers do not say about this run.
export function Notices({
  run,
  scenarioName,
}: {
  run: RunRecord;
  scenarioName: string;
}) {
  const revalidator = useRevalidator();
  const { execution } = run;
  return (
    <>
      {execution.scenarioName && execution.scenarioName !== scenarioName && (
        <p className="type-small text-muted-foreground">
          {`The scenario was called ${execution.scenarioName} then.`}
        </p>
      )}
      {execution.interruptedAt && (
        <p className="type-small text-degraded-text">
          {`The backend restarted on ${formatTimestamp(execution.interruptedAt)} while it was ${(execution.interruptedPhase ?? "active").toLowerCase()}.`}
        </p>
      )}
      {execution.cleanupFailures > 0 && execution.cleanupError && (
        <Notice
          title={`The cleanup failed ${execution.cleanupFailures === 1 ? "once" : `${execution.cleanupFailures} times`}`}
          detail={execution.cleanupError}
        />
      )}
      {run.incomplete && (
        <Notice
          title="Some readings or events could not be loaded"
          actions={
            <NoticeAction
              disabled={revalidator.state === "loading"}
              onClick={() => void revalidator.revalidate()}
            >
              Try again
            </NoticeAction>
          }
        />
      )}
    </>
  );
}

// One finished run of a scenario, the way to its other runs, and the whole screen for it when asked.
export default function RunStage({
  run,
  runs,
  older,
  newer,
  route,
  scenarioName,
}: {
  run: RunRecord;
  runs: FinishedRuns | null;
  older?: ExecutionSummaryDTO;
  newer?: ExecutionSummaryDTO;
  route: { projectId: string; scenarioId: string };
  scenarioName: string;
}) {
  const { execution } = run;
  const { stage, full, toggle } = useFullScreen();
  const [listed, setListed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const navigate = useNavigate();
  // The same component stays open from one run to the next, if both have it.
  const kept =
    (selected === LOAD && execution.workload !== null) ||
    execution.components.some(({ key }) => key === selected);

  return (
    <div ref={stage} className={cn("run-stage", full && "is-full")}>
      {listed && (
        <RunList
          key={route.scenarioId}
          scenarioId={Number(route.scenarioId)}
          runs={runs}
          current={execution.id}
        />
      )}
      <main className="run-stage-main">
        <header>
          <div className="flex items-center gap-1">
            <IconButton
              label={listed ? "Hide the runs" : "Show the runs"}
              aria-expanded={listed}
              onClick={() => setListed(!listed)}
            >
              <PanelLeftIcon />
            </IconButton>
            <IconButton
              label="Older run"
              disabled={!older}
              onClick={() => older && void navigate(runPath(older))}
            >
              <ChevronLeftIcon />
            </IconButton>
            <h2
              className="type-page-title"
              title={formatTimestamp(execution.createdAt)}
            >
              {`${dayLabel(execution.createdAt)} at ${timeLabel(execution.createdAt)}`}
            </h2>
            <IconButton
              label="Newer run"
              disabled={!newer}
              onClick={() => newer && void navigate(runPath(newer))}
            >
              <ChevronRightIcon />
            </IconButton>
          </div>
          <Result run={run} />
          <div className="ml-auto flex items-center gap-4">
            <LoadFigures run={run} />
            <FullScreenButton
              full={full}
              onToggle={() => {
                if (!full) setListed(false);
                toggle();
              }}
            />
          </div>
        </header>
        <Notices run={run} scenarioName={scenarioName} />
        <RunDashboard
          key={execution.id}
          run={run}
          route={route}
          selected={kept ? selected : null}
          onSelect={setSelected}
        />
      </main>
    </div>
  );
}
