import type { Route } from "./+types/scenario-runs";
import { Link, replace } from "react-router";
import { buttonVariants } from "~/components/ui/button";
import { getFinishedRuns } from "~/features/execution-history/api/execution-history-service";
import {
  livePath,
  runPath,
} from "~/features/execution-history/components/run-list";
import { getProject } from "~/features/projects/api/project-service";
import { getScenario } from "~/features/projects/api/scenario-service";
import {
  DetailsError,
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import ScenarioSwitcher from "~/features/projects/components/scenario-switcher";
import ScenarioBar from "~/features/scenario-canvas/components/scenario-bar";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `${loaderData?.scenario.name ?? "Scenario"} runs | Infracture` },
  ];
}

// The runs of a scenario open at the last one that ended.
export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [project, scenario, runs] = await loadOrNotFound(
    Promise.all([
      getProject(params.projectId),
      getScenario(params.projectId, params.scenarioId),
      getFinishedRuns({ scenarioId: Number(params.scenarioId) }, 1),
    ]),
  );
  const last = runs.page.content.at(0);
  if (last) throw replace(runPath(last));
  if (runs.live) throw replace(livePath(project.id, scenario.id));
  return { project, scenario };
}

export function ErrorBoundary() {
  return <DetailsError subject="Scenario" />;
}

export default function ScenarioRunsRoute({
  loaderData: { project, scenario },
}: Pick<Route.ComponentProps, "loaderData">) {
  return (
    <div className="flex min-h-svh flex-col">
      <ScenarioBar
        project={project}
        scenario={scenario}
        view="runs"
        switcher={
          <ScenarioSwitcher
            projectId={project.id}
            scenarioId={scenario.id}
            view="executions"
          />
        }
      />
      <main className="grid flex-1 place-content-center justify-items-center gap-4 p-6 text-center">
        <h2 className="type-page-title">This scenario has not run yet</h2>
        <p className="max-w-[44ch] type-body text-muted-foreground">
          Press Run in its design. What goes through every component stays here.
        </p>
        <Link
          to={`/projects/${project.id}/scenarios/${scenario.id}`}
          className={buttonVariants({ variant: "outline" })}
        >
          Open the design
        </Link>
      </main>
    </div>
  );
}
