import type { Route } from "./+types/project";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LockIcon,
  PlusIcon,
} from "lucide-react";
import { Link, useFetcher } from "react-router";
import PagedList from "~/components/paged-list";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button, buttonVariants } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import {
  changeProjectVisibility,
  getProject,
  updateProject,
} from "~/features/projects/api/project-service";
import { getScenarios } from "~/features/projects/api/scenario-service";
import DetailsPage, {
  DetailsError,
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import EditableDetails from "~/features/projects/components/editable-details";
import ProjectsBreadcrumb from "~/features/projects/components/projects-breadcrumb";
import ScenarioCard from "~/features/projects/components/scenario-card";
import {
  detailsErrorMessage,
  formatDate,
  formatDateTime,
  readDetailsForm,
} from "~/features/projects/details-form-data";
import type { ProjectVisibility } from "~/features/projects/model/ProjectDTO";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.project.name ?? "Project"} | Infracture` }];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [project, scenarios] = await loadOrNotFound(
    Promise.all([getProject(params.projectId), getScenarios(params.projectId)]),
  );
  return { project, scenarios };
}

type VisibilityActionResult =
  | { visibilityChanged: ProjectVisibility }
  | { visibilityError: string };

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
  const { project, scenarios } = loaderData;
  const visibilityFetcher = useFetcher<VisibilityActionResult>();
  const newScenarioPath = `/projects/${project.id}/scenarios/new`;
  const isPublic = project.visibility === "PUBLIC";
  const nextVisibility: ProjectVisibility = isPublic ? "PRIVATE" : "PUBLIC";
  const changingVisibility = visibilityFetcher.state !== "idle";
  const visibilityData = visibilityFetcher.data;

  return (
    <DetailsPage breadcrumb={<ProjectsBreadcrumb current={project.name} />}>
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
        className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
      >
        <div className="flex flex-col gap-1">
          <h2 className="type-body font-medium text-foreground">
            {isPublic ? "This project is public" : "This project is private"}
          </h2>
          <p className="max-w-[58ch] type-small text-muted-foreground">
            {isPublic
              ? "Visitors can discover its public details read-only. Only you can edit or run its scenarios."
              : "Only you can see this project. Publish it to share its name, description and author in Discover."}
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
          <h2 id="scenarios-heading" className="type-page-title">
            Scenarios
          </h2>
          {scenarios.page.totalElements > 0 && (
            <Link to={newScenarioPath} className={newScenarioLink}>
              <PlusIcon data-icon="inline-start" />
              New scenario
            </Link>
          )}
        </div>
        {scenarios.page.totalElements === 0 ? (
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
            key={project.id}
            initialPage={scenarios}
            loadPage={(page) => getScenarios(String(project.id), page)}
            noun="scenarios"
            renderItem={(scenario) => (
              <ScenarioCard projectId={project.id} scenario={scenario} />
            )}
          />
        )}
      </section>
    </DetailsPage>
  );
}
