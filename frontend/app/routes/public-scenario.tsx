import type { Route } from "./+types/public-scenario";
import { useRouteLoaderData } from "react-router";
import RouteErrorPage from "~/features/error-page/route-error-page";
import {
  getComponentContracts,
  getComponentTemplates,
} from "~/features/component-catalogue/api/component-template-service";
import { getPublicProject } from "~/features/projects/api/project-service";
import { getPublicScenario } from "~/features/projects/api/scenario-service";
import { disabledTemplateNames } from "~/features/projects/clone-scenario";
import CloneScenarioTrigger from "~/features/projects/components/clone-scenario-trigger";
import { loadOrNotFound } from "~/features/projects/components/details-page";
import { getPublicGraph } from "~/features/scenario-canvas/api/graph-service";
import PublicScenarioViewer from "~/features/scenario-canvas/components/public-scenario-viewer";
import type { clientLoader as publicLayoutLoader } from "./public-layout";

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
  return (
    <RouteErrorPage
      title="Scenario unavailable"
      description="This public scenario could not be loaded. Try again in a moment."
      notFound={{
        title: "Scenario not found",
        description:
          "It does not exist, was made private, or its author account is no longer active.",
        exit: { label: "Back to Discover", href: "/discover" },
      }}
    />
  );
}

export default function PublicScenarioRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { project, scenario, graph, templates, contracts } = loaderData;
  const layoutData = useRouteLoaderData<typeof publicLayoutLoader>(
    "routes/public-layout",
  );
  const signedIn = layoutData?.user != null;

  return (
    <PublicScenarioViewer
      key={`${project.id}-${scenario.id}`}
      project={project}
      scenario={scenario}
      graph={graph}
      templates={templates}
      contracts={contracts}
      headerAction={
        <CloneScenarioTrigger
          mode="clone"
          sourceProject={project}
          sourceScenario={scenario}
          sourceComponentCount={graph.components.length}
          disabledTemplates={disabledTemplateNames(graph, templates)}
          signedIn={signedIn}
          returnTo={`/discover/${project.id}/scenarios/${scenario.id}`}
        />
      }
    />
  );
}
