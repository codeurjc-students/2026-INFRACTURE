import { ChevronLeftIcon, ChevronRightIcon, PanelLeftIcon } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { cn } from "cn";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import ScenarioSwitcher from "~/features/projects/components/scenario-switcher";
import ScenarioBar from "~/features/scenario-canvas/components/scenario-bar";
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
import { LOAD } from "../run-series";
import RunDashboard from "./run-dashboard";
import { FullScreenButton, IconButton, useFullScreen } from "./run-frame";
import RunList, { runPath } from "./run-list";
import RunNotices from "./run-notices";
import RunReport from "./run-report";
import "./run-stage.css";

const VIEWS = { replay: "Replay", report: "Report" } as const;
type ViewName = keyof typeof VIEWS;

function Result({ run }: { run: RunRecord }) {
  const { execution } = run;
  const { label, tone } = executionOutcomeView(execution);
  return (
    <p className="run-result">
      <span className={toneText[tone]}>
        <StatusIcon tone={tone} />
        {label}
      </span>
      {execution.durationSeconds != null && (
        // The bar has one line, and the clock below also says it.
        <span className="lg:max-xl:hidden">
          {`after ${formatDuration(execution.durationSeconds)}`}
        </span>
      )}
    </p>
  );
}

// One finished run of a scenario: the same film as when it was live, or a report with everything it left.
export default function RunStage({
  run,
  runs,
  older,
  newer,
  route,
  project,
  scenario,
}: {
  run: RunRecord;
  runs: FinishedRuns | null;
  older?: ExecutionSummaryDTO;
  newer?: ExecutionSummaryDTO;
  route: { projectId: string; scenarioId: string };
  project: Pick<ProjectDTO, "id" | "name">;
  scenario: Pick<ScenarioDTO, "id" | "name">;
}) {
  const { execution } = run;
  const { stage, full, toggle } = useFullScreen();
  const [listed, setListed] = useState(false);
  const [view, setView] = useState<ViewName>("replay");
  // Where the report sent the replay.
  const [startAt, setStartAt] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const navigate = useNavigate();
  // The same component stays open from one run to the next, if both have it.
  const kept =
    (selected === LOAD && execution.workload !== null) ||
    execution.components.some(({ key }) => key === selected);

  function show(name: ViewName, second: number | null = null) {
    setStartAt(second);
    setView(name);
  }

  return (
    <div ref={stage} className={cn("run-stage", full && "is-full")}>
      <ScenarioBar
        project={project}
        scenario={scenario}
        view="runs"
        live={runs?.live != null}
        switcher={
          <ScenarioSwitcher
            projectId={project.id}
            scenarioId={scenario.id}
            view="executions"
          />
        }
      >
        <div className="run-bar">
          <Result run={run} />
          <div className="flex items-center">
            <IconButton
              label="Older run"
              disabled={!older}
              onClick={() => older && void navigate(runPath(older))}
            >
              <ChevronLeftIcon />
            </IconButton>
            <h2 title={formatTimestamp(execution.createdAt)}>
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
          <div
            role="group"
            aria-label="How to see the run"
            className="run-tabs"
          >
            {(Object.keys(VIEWS) as ViewName[]).map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={view === name}
                onClick={() => show(name)}
              >
                {VIEWS[name]}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <IconButton
              label={listed ? "Hide the runs" : "Show the runs"}
              aria-expanded={listed}
              onClick={() => setListed(!listed)}
            >
              <PanelLeftIcon />
            </IconButton>
            <FullScreenButton
              full={full}
              onToggle={() => {
                if (!full) setListed(false);
                toggle();
              }}
            />
          </div>
        </div>
      </ScenarioBar>
      <div className="run-stage-body">
        {listed && (
          <RunList
            key={route.scenarioId}
            scenarioId={Number(route.scenarioId)}
            runs={runs}
            current={execution.id}
          />
        )}
        <main>
          <RunNotices run={run} scenarioName={scenario.name} />
          {view === "report" ? (
            <RunReport
              key={execution.id}
              run={run}
              route={route}
              onGo={(second) => show("replay", second)}
            />
          ) : (
            <RunDashboard
              key={execution.id}
              run={run}
              route={route}
              selected={kept ? selected : null}
              onSelect={setSelected}
              startAt={startAt}
            />
          )}
        </main>
      </div>
    </div>
  );
}
