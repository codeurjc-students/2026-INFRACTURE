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
import { getCurrentExecution } from "~/features/scenario-canvas/api/execution-service";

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
    <LiveStage
      key={run.execution.id}
      loaded={run}
      route={route}
      project={project}
      scenario={scenario}
    />
  );
}
