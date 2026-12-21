import type { Route } from "./+types/project";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LockIcon,
  PlusIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { Link, redirect, useFetcher } from "react-router";
import PagedList from "~/components/paged-list";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button, buttonVariants } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import {
  changeProjectVisibility,
  deleteProject,
  getProject,
  selectProjectCoverScenario,
  updateProject,
} from "~/features/projects/api/project-service";
import {
  deleteScenario,
  getScenarioDeletions,
  getScenarios,
} from "~/features/projects/api/scenario-service";
import ConfirmDeletion from "~/features/projects/components/confirm-deletion";
import DetailsPage, {
  DetailsError,
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import EditableDetails from "~/features/projects/components/editable-details";
import PendingDeletions from "~/features/projects/components/pending-deletions";
import ProjectCover from "~/features/projects/components/project-cover";
import ProjectsBreadcrumb from "~/features/projects/components/projects-breadcrumb";
import ScenarioCard from "~/features/projects/components/scenario-card";
import {
  detailsErrorMessage,
  formatDate,
  formatDateTime,
  readDetailsForm,
} from "~/features/projects/details-form-data";
import type {
  ProjectDTO,
  ProjectVisibility,
} from "~/features/projects/model/ProjectDTO";
import { HttpError } from "~/shared/api/api-fetch";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.project.name ?? "Project"} | Infracture` }];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [project, scenarios, deletions] = await loadOrNotFound(
    Promise.all([
      getProject(params.projectId),
      getScenarios(params.projectId),
      getScenarioDeletions(params.projectId),
    ]),
  );
  return { project, scenarios, deletions };
}

type VisibilityActionResult =
  { visibilityChanged: ProjectVisibility } | { visibilityError: string };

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

type CoverActionResult = { coverUpdated: ProjectDTO } | { coverError: string };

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

const newScenarioLink = buttonVariants({
  size: "lg",
  className: "h-11 w-full px-4 sm:h-10 sm:w-auto",
});

export default function ProjectRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { project, scenarios, deletions } = loaderData;
  const visibilityFetcher = useFetcher<VisibilityActionResult>();
  const coverFetcher = useFetcher<CoverActionResult>();
  const newScenarioPath = `/projects/${project.id}/scenarios/new`;
  const isPublic = project.visibility === "PUBLIC";
  const nextVisibility: ProjectVisibility = isPublic ? "PRIVATE" : "PUBLIC";
  const changingVisibility = visibilityFetcher.state !== "idle";
  const visibilityData = visibilityFetcher.data;
  const changingCover = coverFetcher.state !== "idle";
  const pendingCoverScenarioId = changingCover
    ? Number(coverFetcher.formData?.get("scenarioId"))
    : null;
  const coverData = coverFetcher.data;
  const total = scenarios.page.totalElements;
  const previousTotal = useRef(total);
  const scenariosHeading = useRef<HTMLHeadingElement>(null);

  // The confirmed button leaves with its card, so the keyboard continues from the list.
  useEffect(() => {
    if (
      total < previousTotal.current &&
      document.activeElement === document.body
    ) {
      scenariosHeading.current?.focus();
    }
    previousTotal.current = total;
  }, [total]);

  function coverDescription() {
    if (project.coverScenarioId === null) {
      return "No scenarios yet. Showing the Infracture logo until you add and save a scenario.";
    }
    if (project.coverUrl !== null) {
      return "Updates automatically whenever the selected scenario is saved.";
    }
    return "Showing the Infracture logo until the selected scenario has saved components and storage is available.";
  }

  return (
    <DetailsPage breadcrumb={<ProjectsBreadcrumb current={project.name} />}>
      <div className="grid items-start gap-x-14 gap-y-8 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-8">
          <EditableDetails
            name={project.name}
            description={project.description}
            namePlaceholder="Cache lab"
            meta={
              <>
                <span className="inline-flex items-center gap-1.5">
                  {isPublic ? (
                    <>
                      <GlobeIcon aria-hidden="true" className="size-3.5" />
                      Public
                    </>
                  ) : (
                    <>
                      <LockIcon aria-hidden="true" className="size-3.5" />
                      Private
                    </>
                  )}
                </span>
                {isPublic && project.publishedAt && (
                  <span>Published {formatDate(project.publishedAt)}</span>
                )}
                <span>Created {formatDate(project.createdAt)}</span>
                <span>Last edited {formatDateTime(project.updatedAt)}</span>
              </>
            }
          />
          <section
            aria-label="Project visibility"
            className="flex flex-col items-start gap-4 border-t pt-6"
          >
            <div className="flex flex-col gap-1">
              <h2 className="type-body font-medium text-foreground">
                {isPublic
                  ? "This project is public"
                  : "This project is private"}
              </h2>
              <p className="max-w-[58ch] type-small text-muted-foreground">
                {isPublic
                  ? "Visitors can discover its public details read-only. Only you can edit or run its scenarios."
                  : "Only you and the administrator can see this project. Publish it to share its name, description and author in Discover."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isPublic && (
                <Link
                  to={`/discover/${project.id}`}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  View public page
                  <ExternalLinkIcon data-icon="inline-end" />
                </Link>
              )}
              <visibilityFetcher.Form method="post">
                <input type="hidden" name="intent" value="visibility" />
                <input type="hidden" name="visibility" value={nextVisibility} />
                <Button
                  type="submit"
                  variant={isPublic ? "outline" : "default"}
                  size="sm"
                  disabled={changingVisibility}
                >
                  {changingVisibility && <Spinner data-icon="inline-start" />}
                  {changingVisibility
                    ? isPublic
                      ? "Making private…"
                      : "Publishing…"
                    : isPublic
                      ? "Make private"
                      : "Publish project"}
                </Button>
              </visibilityFetcher.Form>
            </div>
          </section>
        </div>
        <section
          aria-label="Project cover"
          className="flex min-w-0 flex-col gap-3"
        >
          <ProjectCover
            coverUrl={project.coverUrl}
            className="aspect-2/1 w-full rounded-xl"
          />
          <p className="type-small text-muted-foreground">
            {coverDescription()}
          </p>
        </section>
      </div>

      {coverData && "coverUpdated" in coverData && (
        <Alert role="status" className="enter-soft max-w-3xl">
          <CircleCheckIcon className="text-healthy-text" />
          <AlertTitle>Project cover updated</AlertTitle>
        </Alert>
      )}

      {coverData && "coverError" in coverData && (
        <Alert variant="destructive" className="enter-soft max-w-3xl">
          <CircleAlertIcon />
          <AlertTitle>Could not update project cover</AlertTitle>
          <AlertDescription>{coverData.coverError}</AlertDescription>
        </Alert>
      )}

      {visibilityData && "visibilityChanged" in visibilityData && (
        <Alert role="status" className="enter-soft max-w-3xl">
          <CircleCheckIcon className="text-healthy-text" />
          <AlertTitle>
            {visibilityData.visibilityChanged === "PUBLIC"
              ? "Project published"
              : "Project is now private"}
          </AlertTitle>
          <AlertDescription>
            {visibilityData.visibilityChanged === "PUBLIC"
              ? "Visitors can now find this project in Discover."
              : "This project is hidden from Discover and public links."}
          </AlertDescription>
        </Alert>
      )}

      {visibilityData && "visibilityError" in visibilityData && (
        <Alert variant="destructive" className="enter-soft max-w-3xl">
          <CircleAlertIcon />
          <AlertTitle>Could not change project visibility</AlertTitle>
          <AlertDescription>{visibilityData.visibilityError}</AlertDescription>
        </Alert>
      )}

      <section aria-labelledby="scenarios-heading" className="pt-6">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4">
          <h2
            ref={scenariosHeading}
            id="scenarios-heading"
            tabIndex={-1}
            className="type-page-title outline-none"
          >
            Scenarios
          </h2>
          {total > 0 && (
            <Link to={newScenarioPath} className={newScenarioLink}>
              <PlusIcon data-icon="inline-start" />
              New scenario
            </Link>
          )}
        </div>
        <PendingDeletions
          key={project.id}
          deletions={deletions}
          projectId={project.id}
        />
        {total === 0 ? (
          <div className="flex flex-col items-start gap-3.5 rounded-xl border bg-card p-5 sm:p-8">
            <h3 className="type-title">No scenarios yet</h3>
            <p className="max-w-[52ch] type-body text-muted-foreground">
              Each scenario is an independent experiment. Start with an empty
              one and design its graph.
            </p>
            <Link to={newScenarioPath} className={newScenarioLink}>
              <PlusIcon data-icon="inline-start" />
              Create your first scenario
            </Link>
          </div>
        ) : (
          <PagedList
            // A deletion changes the total, so the list starts again without the deleted scenario.
            key={`${project.id}-${total}`}
            initialPage={scenarios}
            loadPage={(page) => getScenarios(String(project.id), page)}
            noun="scenarios"
            renderItem={(scenario) => (
              <ScenarioCard
                projectId={project.id}
                scenario={scenario}
                coverControl={{
                  isCover: project.coverScenarioId === scenario.id,
                  selecting: pendingCoverScenarioId === scenario.id,
                  disabled: changingCover,
                  onSelect: () => {
                    void coverFetcher.submit(
                      { intent: "cover", scenarioId: String(scenario.id) },
                      { method: "post" },
                    );
                  },
                }}
              />
            )}
          />
        )}
      </section>

      <section
        aria-labelledby="delete-project-heading"
        className="flex flex-wrap items-center justify-between gap-3 border-t pt-6"
      >
        <h2
          id="delete-project-heading"
          className="type-body font-medium text-foreground"
        >
          Delete this project
        </h2>
        <ConfirmDeletion
          name={project.name}
          warning="Delete this project? All its scenarios and their run history are lost for good, and its experiment stops if one is running."
          fields={{ intent: "delete-project" }}
        />
      </section>
    </DetailsPage>
  );
}
