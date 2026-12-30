import { useEffect, useState } from "react";
import { cn } from "cn";
import Notice from "~/components/notice";
import { ExecutionBadge } from "~/features/scenario-canvas/components/execution-badge";
import { RunButton } from "~/features/scenario-canvas/components/run-button";
import { problemsOf, trafficOf } from "../run-measures";
import type { RunRecord } from "../run-record";
import { clock, formatCount, grown, LOAD, secondsNow } from "../run-series";
import { useLiveRun } from "../use-live-run";
import RunDashboard from "./run-dashboard";
import { FullScreenButton, Headline, useFullScreen } from "./run-frame";
import { Notices } from "./run-stage";
import "./run-stage.css";

// How long it has been going on, second by second.
function Elapsed({ run }: { run: RunRecord }) {
  const [seconds, setSeconds] = useState(() => secondsNow(run));
  useEffect(() => {
    const timer = setInterval(() => setSeconds(secondsNow(run)), 1_000);
    return () => clearInterval(timer);
  }, [run]);
  return <span className="tabular-nums">{clock(seconds)}</span>;
}

// The run that is going on. It goes to Runs by itself when it ends.
export default function LiveStage({
  loaded,
  route,
  scenarioName,
}: {
  loaded: RunRecord;
  route: { projectId: string; scenarioId: string };
  scenarioName: string;
}) {
  const { run, logPulse, stop, stopping, error, announcement, faultControls } =
    useLiveRun(loaded, route);
  const { stage, full, toggle } = useFullScreen();
  const [selected, setSelected] = useState<string | null>(null);
  const { execution } = run;
  const failed = problemsOf(run, LOAD, run.length).at(0)?.count ?? 0;

  return (
    <div ref={stage} className={cn("run-stage", full && "is-full")}>
      <main className="run-stage-main">
        <header>
          <h2 className="ml-1.5 type-page-title">
            <span className="sr-only">Running for </span>
            <Elapsed run={run} />
          </h2>
          <div className="flex items-center gap-3">
            <ExecutionBadge execution={execution} />
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-4">
            {run.samples.size > 0 && execution.workload && (
              <Headline
                figures={[
                  [
                    "Requests so far",
                    formatCount(
                      grown(trafficOf(run, LOAD).points, [0, run.length]),
                    ),
                  ],
                  ["Failed so far", formatCount(failed), failed > 0],
                ]}
              />
            )}
            <RunButton
              active
              stopping={
                execution.stopCause !== null && !execution.cleanupRetryNeeded
              }
              retryCleanup={execution.cleanupRetryNeeded}
              pending={stopping}
              blockedBy={null}
              unsaved={false}
              stopLabel="Stop run"
              onRun={() => undefined}
              onStop={() => void stop()}
            />
            <FullScreenButton full={full} onToggle={toggle} />
          </div>
        </header>
        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
        {error && <Notice title={error} />}
        <Notices run={run} scenarioName={scenarioName} />
        <RunDashboard
          run={run}
          route={route}
          selected={selected}
          onSelect={setSelected}
          logPulse={logPulse}
          faultControls={faultControls}
        />
      </main>
    </div>
  );
}
