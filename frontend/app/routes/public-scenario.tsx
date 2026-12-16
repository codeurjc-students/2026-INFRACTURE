import type { Route } from "./+types/public-scenario";
import {
  isRouteErrorResponse,
  Link,
  useRevalidator,
  useRouteError,
} from "react-router";
import RouteErrorView from "~/components/route-error-view";
import { buttonVariants } from "~/components/ui/button";
import {
  getComponentContracts,
  getComponentTemplates,
} from "~/features/component-catalogue/api/component-template-service";
import { getPublicProject } from "~/features/projects/api/project-service";
import { getPublicScenario } from "~/features/projects/api/scenario-service";
import DetailsPage, {
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import { getPublicGraph } from "~/features/scenario-canvas/api/graph-service";
import PublicScenarioViewer from "~/features/scenario-canvas/components/public-scenario-viewer";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    {
      title: `${loaderData?.scenario.name ?? "Public scenario"} | Infracture`,
    },
  ];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [project, scenario, graph, templates, contracts] = await loadOrNotFound(
    Promise.all([
      getPublicProject(params.projectId),
      getPublicScenario(params.projectId, params.scenarioId),
      getPublicGraph(params.projectId, params.scenarioId),
      getComponentTemplates(0, 100),
      getComponentContracts(),
    ]),
  );
  return {
    project,
    scenario,
    graph,
    templates: templates.content,
    contracts,
  };
}

export function ErrorBoundary() {
  const error = useRouteError();
  const revalidator = useRevalidator();

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <DetailsPage>
        <RouteErrorView
          status="404"
          title="Scenario not found"
          description="It does not exist, was made private, or its author account is no longer active."
          actions={
            <Link
              to="/discover"
              className={buttonVariants({ size: "lg", className: "px-4" })}
            >
              Back to Discover
            </Link>
          }
        />
      </DetailsPage>
    );
  }

  return (
    <DetailsPage>
      <RouteErrorView
        title="Scenario unavailable"
        description="This public scenario could not be loaded. Try again in a moment."
        alert
        onRetry={() => revalidator.revalidate()}
        retrying={revalidator.state === "loading"}
        actions={
          <Link
            to="/discover"
            className={buttonVariants({
              variant: "outline",
              size: "lg",
              className: "px-4",
            })}
          >
            Back to Discover
          </Link>
        }
      />
    </DetailsPage>
  );
}

export default function PublicScenarioRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { project, scenario, graph, templates, contracts } = loaderData;

  return (
    <PublicScenarioViewer
      key={`${project.id}-${scenario.id}`}
      project={project}
      scenario={scenario}
      graph={graph}
      templates={templates}
      contracts={contracts}
    />
  );
}
