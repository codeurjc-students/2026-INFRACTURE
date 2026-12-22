import type { Route } from "./+types/live-run";
import { replace } from "react-router";
import LiveStage from "~/features/execution-history/components/live-stage";
import { loadRunRecord } from "~/features/execution-history/run-record";
import { getProject } from "~/features/projects/api/project-service";
import { getScenario } from "~/features/projects/api/scenario-service";
import {
  DetailsError,
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import ScenarioSwitcher from "~/features/projects/components/scenario-switcher";
import { getCurrentExecution } from "~/features/scenario-canvas/api/execution-service";
import ScenarioBar from "~/features/scenario-canvas/components/scenario-bar";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `${loaderData?.scenario.name ?? "Scenario"} live | Infracture` },
  ];
}

// The run that is going on. Once it ends, this same address leads to it among the finished ones.
export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const { projectId, scenarioId } = params;
  const [project, scenario, execution] = await loadOrNotFound(
    Promise.all([
      getProject(projectId),
      getScenario(projectId, scenarioId),
      getCurrentExecution(projectId, scenarioId),
    ]),
  );
  const design = `/projects/${projectId}/scenarios/${scenarioId}`;
  if (!execution) throw replace(design);
  if (execution.phase === "RELEASED")
    throw replace(`${design}/executions/${execution.id}`);
  return {
    project,
    scenario,
    run: await loadRunRecord({ projectId, scenarioId }, execution),
    route: { projectId, scenarioId },
  };
}

export function ErrorBoundary() {
  return <DetailsError subject="Scenario" />;
}

export default function LiveRunRoute({
  loaderData: { project, scenario, run, route },
}: Pick<Route.ComponentProps, "loaderData">) {
  return (
    <div className="flex min-h-svh flex-col lg:h-svh">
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
      />
      <LiveStage
        key={run.execution.id}
        loaded={run}
        route={route}
        scenarioName={scenario.name}
      />
    </div>
  );
}
