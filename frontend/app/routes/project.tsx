import type { Route } from "./+types/project";
import { PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, redirect } from "react-router";
import { buttonVariants } from "~/components/ui/button";
import { getComponentTemplates } from "~/features/component-catalogue/api/component-template-service";
import {
  changeProjectVisibility,
  deleteProject,
  getProject,
  selectProjectCoverScenario,
  updateProject,
} from "~/features/projects/api/project-service";
import {
  deleteScenario,
  getAllScenarios,
  getScenarioDeletions,
} from "~/features/projects/api/scenario-service";
import DetailsPage, {
  DetailsError,
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import EmptyCanvas from "~/features/projects/components/empty-canvas";
import PendingDeletions from "~/features/projects/components/pending-deletions";
import ProjectMenu from "~/features/projects/components/project-menu";
import { TITLE_TRANSITION } from "~/features/projects/components/project-list";
import ScenarioTable from "~/features/projects/components/scenario-table";
import { StarCount } from "~/features/projects/components/star-button";
import StarHistorySection, {
  ProjectViewTabs,
  type ProjectTab,
} from "~/features/projects/components/star-history";
import VisibilityMenu from "~/features/projects/components/visibility-menu";
import {
  detailsErrorMessage,
  formatDate,
  formatUpdated,
  readDetailsForm,
} from "~/features/projects/details-form-data";
import { loadScenarioDetails } from "~/features/projects/project-overview";
import { HttpError } from "~/shared/api/api-fetch";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.project.name ?? "Project"} | Infracture` }];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [project, scenarios, deletions, templates] = await loadOrNotFound(
    Promise.all([
      getProject(params.projectId),
      getAllScenarios(params.projectId),
      getScenarioDeletions(params.projectId),
      // Keep the page working if the catalogue fails transiently; the server stays authoritative on clone.
      getComponentTemplates(0, 100)
        .then((page) => page.content)
        .catch(() => null),
    ]),
  );
  return {
    project,
    scenarios: await loadScenarioDetails(params.projectId, scenarios),
    deletions,
    templates,
  };
}

// Returns why the server did not accept the deletion. A 404 means an earlier request already finished it.
async function deletionError(deletion: Promise<void>) {
  try {
    await deletion;
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 404)) {
      return { deletionError: detailsErrorMessage(error) };
    }
  }
  return null;
}

export async function clientAction({
  request,
  params,
}: Route.ClientActionArgs) {
  const formData = await request.formData();
  if (formData.get("intent") === "visibility") {
    const rawVisibility = formData.get("visibility");
    if (rawVisibility !== "PUBLIC" && rawVisibility !== "PRIVATE") {
      return { visibilityError: "Invalid project visibility." };
    }
    try {
      await changeProjectVisibility(params.projectId, rawVisibility);
      return { visibilityChanged: rawVisibility };
    } catch (error) {
      return { visibilityError: detailsErrorMessage(error) };
    }
  }

  if (formData.get("intent") === "cover") {
    try {
      const updated = await selectProjectCoverScenario(
        params.projectId,
        Number(formData.get("scenarioId")),
      );
      return { coverUpdated: updated };
    } catch (error) {
      return { coverError: detailsErrorMessage(error) };
    }
  }

  if (formData.get("intent") === "delete-scenario") {
    return deletionError(
      deleteScenario(params.projectId, String(formData.get("scenarioId"))),
    );
  }

  if (formData.get("intent") === "delete-project") {
    return (
      (await deletionError(deleteProject(params.projectId))) ??
      redirect("/projects")
    );
  }

  const { details, nameError } = readDetailsForm(formData, "project");
  if (nameError) {
    return { nameError };
  }
  try {
    await updateProject(params.projectId, details);
    return { saved: true as const };
  } catch (error) {
    return { error: detailsErrorMessage(error) };
  }
}

export function ErrorBoundary() {
  return <DetailsError subject="Project" />;
}

export default function ProjectRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { project, scenarios, deletions, templates } = loaderData;
  const newScenarioPath = `/projects/${project.id}/scenarios/new`;
  const total = scenarios.length;
  const previousTotal = useRef(total);
  const scenariosHeading = useRef<HTMLHeadingElement>(null);
  const isPublic = project.visibility === "PUBLIC";
  const [tab, setTab] = useState<ProjectTab>("scenarios");
  const [tabKey, setTabKey] = useState(`${project.id}:${project.visibility}`);
  const nextTabKey = `${project.id}:${project.visibility}`;
  if (nextTabKey !== tabKey) {
    setTabKey(nextTabKey);
    if (!isPublic || !tabKey.startsWith(`${project.id}:`)) {
      setTab("scenarios");
    }
  }
  const activeTab: ProjectTab = isPublic ? tab : "scenarios";

  // The confirmed button leaves with its row, so the keyboard continues from the list.
  useEffect(() => {
    if (total < previousTotal.current) scenariosHeading.current?.focus();
    previousTotal.current = total;
  }, [total]);

  return (
    <DetailsPage
      breadcrumb={
        <nav aria-label="Breadcrumb">
          <Link
            to="/projects"
            viewTransition
            className="rounded-sm type-small text-muted-foreground no-underline pointer-fine:hover:text-foreground"
          >
            Projects
          </Link>
        </nav>
      }
    >
      <header className="-mt-3 flex flex-wrap items-start justify-between gap-x-10 gap-y-5">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <h1
              style={{ viewTransitionName: TITLE_TRANSITION }}
              className="font-display text-[clamp(1.625rem,1.1rem+1.7vw,2.5rem)] leading-[1.08] font-[660] tracking-[-0.035em] [overflow-wrap:anywhere]"
            >
              {project.name}
            </h1>
            <VisibilityMenu key={project.id} project={project} />
            {project.visibility === "PUBLIC" && (
              <StarCount count={project.starCount} />
            )}
          </div>
          {project.description && (
            <p className="max-w-[62ch] type-title text-pretty text-muted-foreground">
              {project.description}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 pt-1">
          {total > 0 && (
            <Link
              to={newScenarioPath}
              className={buttonVariants({
                className: "px-3 pointer-coarse:h-11",
              })}
            >
              <PlusIcon data-icon="inline-start" />
              New scenario
            </Link>
          )}
          <ProjectMenu project={project} />
        </div>
      </header>

      {isPublic && <ProjectViewTabs tab={activeTab} onChange={setTab} />}

      <div
        role={isPublic ? "tabpanel" : undefined}
        id={isPublic ? `project-panel-${activeTab}` : undefined}
        aria-labelledby={isPublic ? `project-tab-${activeTab}` : undefined}
      >
        {activeTab === "scenarios" ? (
          <section
            aria-labelledby="scenarios-heading"
            className={isPublic ? "pt-2" : "pt-4"}
          >
            <h2
              ref={scenariosHeading}
              id="scenarios-heading"
              tabIndex={-1}
              className="sr-only"
            >
              Scenarios
            </h2>
            <PendingDeletions
              key={project.id}
              deletions={deletions}
              projectId={project.id}
            />
            {total > 0 ? (
              <ScenarioTable
                project={project}
                scenarios={scenarios}
                templates={templates}
              />
            ) : (
              <div className="flex flex-wrap items-center gap-8 pt-4">
                <EmptyCanvas className="w-40" />
                <div className="flex max-w-[44ch] flex-col items-start gap-2">
                  <h3 className="type-page-title">No scenarios yet</h3>
                  <p className="type-body text-muted-foreground">
                    Each scenario is one design with its own load. Add a second
                    one with a single change and this page tells you what is
                    different.
                  </p>
                  <Link
                    to={newScenarioPath}
                    className={buttonVariants({
                      size: "lg",
                      className: "mt-2 px-4",
                    })}
                  >
                    <PlusIcon data-icon="inline-start" />
                    Create your first scenario
                  </Link>
                </div>
              </div>
            )}
          </section>
        ) : (
          <StarHistorySection key={project.id} projectId={project.id} owner />
        )}
      </div>
      <p className="type-small text-muted-foreground">
        Created {formatDate(project.createdAt)}, last edited{" "}
        {formatUpdated(project.updatedAt)}
      </p>
    </DetailsPage>
  );
}
