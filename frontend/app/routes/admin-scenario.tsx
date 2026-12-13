import type { Route } from "./+types/admin-scenario";
import { loadAsAdmin } from "~/features/admin/admin-loader";
import {
  getAdminProject,
  getAdminProjectScenario,
  getAdminProjectScenarioGraph,
} from "~/features/admin/api/admin-project-service";
import {
  AdminDetailsError,
  AdminForbiddenSection,
} from "~/features/admin/components/admin-project-error";
import {
  getComponentContracts,
  getComponentTemplates,
} from "~/features/component-catalogue/api/component-template-service";
import { loadOrNotFound } from "~/features/projects/components/details-page";
import PublicScenarioViewer from "~/features/scenario-canvas/components/public-scenario-viewer";

export function meta({ loaderData }: Route.MetaArgs) {
  const title =
    loaderData && !loaderData.forbidden
      ? `${loaderData.scenario.name} | Project administration | Infracture`
      : "Scenario administration | Infracture";
  return [{ title }];
}

export async function clientLoader({ request, params }: Route.ClientLoaderArgs) {
  return loadAsAdmin(request, async () => {
    const [project, scenario, graph, templates, contracts] =
      await loadOrNotFound(
        Promise.all([
          getAdminProject(params.projectId),
          getAdminProjectScenario(params.projectId, params.scenarioId),
          getAdminProjectScenarioGraph(params.projectId, params.scenarioId),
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
  });
}

export function ErrorBoundary() {
  return <AdminDetailsError subject="Scenario" />;
}

export default function AdminScenarioRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  if (loaderData.forbidden) {
    return (
      <AdminForbiddenSection
        title="Project administration"
        description="Inspect public and private projects across accounts."
        message="You do not have permission to inspect scenarios in administration."
      />
    );
  }

  const { project, scenario, graph, templates, contracts } = loaderData;
  const isPrivate = project.visibility === "PRIVATE";

  return (
    <PublicScenarioViewer
      key={`${project.id}-${scenario.id}`}
      project={project}
      scenario={scenario}
      graph={graph}
      templates={templates}
      contracts={contracts}
      context={{
        rootLabel: "Projects",
        rootTo: "/admin/projects",
        projectTo: `/admin/projects/${project.id}`,
        badgeLabel: isPrivate ? "Private · Read-only" : "Public · Read-only",
        isPrivate,
        ownerLabel: "Owner",
        ownerDisplayName: project.owner.displayName,
        ownerUsername: project.owner.username,
        ownerProfileTo: project.owner.active
          ? `/users/${encodeURIComponent(project.owner.username)}`
          : null,
        ownerInactive: !project.owner.active,
        emptyMessage: "This scenario does not contain any components.",
        noticeMessage:
          "Administrative view is read-only. Editing, Run, Stop and execution history are not available here.",
      }}
    />
  );
}
