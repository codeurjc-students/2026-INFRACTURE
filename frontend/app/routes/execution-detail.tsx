import type { Route } from "./+types/execution-detail";
import { replace } from "react-router";
import {
  getExecutionDetail,
  getFinishedRuns,
  getNeighbourRuns,
} from "~/features/execution-history/api/execution-history-service";
import { livePath } from "~/features/execution-history/components/run-list";
import RunStage from "~/features/execution-history/components/run-stage";
import { loadRunRecord } from "~/features/execution-history/run-record";
import { getProject } from "~/features/projects/api/project-service";
import { getScenario } from "~/features/projects/api/scenario-service";
import {
  DetailsError,
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import ScenarioSwitcher from "~/features/projects/components/scenario-switcher";
import ScenarioBar from "~/features/scenario-canvas/components/scenario-bar";

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData
    ? `${loaderData.scenario.name} run ${loaderData.run.execution.id}`
    : "Run";
  return [{ title: `${title} | Infracture` }];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const { projectId, scenarioId, executionId } = params;
  // Fetch the execution alongside the static route metadata to cut one sequential round-trip.
  const projectPromise = getProject(projectId);
  const scenarioPromise = getScenario(projectId, scenarioId);
  const runsPromise = getFinishedRuns({ scenarioId: Number(scenarioId) }).catch(
    () => null,
  );
  // Prevent unhandled rejections if the execution lookup redirects or fails first.
  void projectPromise.catch(() => null);
  void scenarioPromise.catch(() => null);

  const execution = await loadOrNotFound(
    getExecutionDetail(projectId, scenarioId, executionId),
  );
  // It is not history until it ends.
  if (execution.phase !== "RELEASED")
    throw replace(livePath(Number(projectId), Number(scenarioId)));
  const [project, scenario, runs, neighbours, run] = await loadOrNotFound(
    Promise.all([
      projectPromise,
      scenarioPromise,
      runsPromise,
      getNeighbourRuns(Number(scenarioId), execution).catch(() => ({
        older: undefined,
        newer: undefined,
      })),
      loadRunRecord({ projectId, scenarioId }, execution),
    ]),
  );
  return {
    project,
    scenario,
    runs,
    neighbours,
    run,
    route: { projectId, scenarioId },
  };
}

export function ErrorBoundary() {
  return <DetailsError subject="Execution" />;
}

export default function ExecutionDetailRoute({
  loaderData: { project, scenario, runs, neighbours, run, route },
}: Pick<Route.ComponentProps, "loaderData">) {
  return (
    <div className="flex min-h-svh flex-col lg:h-svh">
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
      />
      <RunStage
        run={run}
        runs={runs}
        {...neighbours}
        route={route}
        scenarioName={scenario.name}
      />
    </div>
  );
}
