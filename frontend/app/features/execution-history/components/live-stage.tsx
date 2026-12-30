import { cn } from "cn";
import { useState } from "react";
import Notice from "~/components/notice";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import ScenarioSwitcher from "~/features/projects/components/scenario-switcher";
import { ExecutionBadge } from "~/features/scenario-canvas/components/execution-badge";
import { RunButton } from "~/features/scenario-canvas/components/run-button";
import ScenarioBar from "~/features/scenario-canvas/components/scenario-bar";
import { failedFaults } from "../run-faults";
import type { RunRecord } from "../run-record";
import { useLiveRun } from "../use-live-run";
import RunDashboard from "./run-dashboard";
import { FullScreenButton, useFullScreen } from "./run-frame";
import RunNotices from "./run-notices";
import "./run-stage.css";

// The run that is going on. It goes to Runs by itself when it ends.
export default function LiveStage({
  loaded,
  route,
  project,
  scenario,
}: {
  loaded: RunRecord;
  route: { projectId: string; scenarioId: string };
  project: Pick<ProjectDTO, "id" | "name">;
  scenario: Pick<ScenarioDTO, "id" | "name">;
}) {
  const { run, logPulse, stop, stopping, error, announcement, faultControls } =
    useLiveRun(loaded, route);
  const { stage, full, toggle } = useFullScreen();
  const [selected, setSelected] = useState<string | null>(null);
  const { execution } = run;

  return (
    <div ref={stage} className={cn("run-stage", full && "is-full")}>
      <ScenarioBar
        project={project}
        scenario={scenario}
        view="live"
        live
        switcher={
          <ScenarioSwitcher
            projectId={project.id}
            scenarioId={scenario.id}
            view="executions"
          />
        }
      >
        <div className="run-bar">
          <ExecutionBadge execution={execution} />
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
      </ScenarioBar>
      <div className="run-stage-body">
        <main>
          <h2 className="sr-only">Live run</h2>
          <p role="status" className="sr-only">
            {announcement}
          </p>
          <RunNotices run={run} scenarioName={scenario.name}>
            {error && <Notice title={error} />}
            {faultControls.error && (
              <Notice
                title={faultControls.error}
                onDismiss={faultControls.dismissError}
              />
            )}
            {failedFaults(run).map(({ id, title, reason }) => (
              <Notice key={id} title={title} detail={reason} />
            ))}
          </RunNotices>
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
    </div>
  );
}
