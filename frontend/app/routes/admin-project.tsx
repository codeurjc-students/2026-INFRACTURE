import type { Route } from "./+types/admin-project";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LockIcon,
  UserIcon,
} from "lucide-react";
import { Link, redirect, useFetcher, useRevalidator } from "react-router";
import PagedList from "~/components/paged-list";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button, buttonVariants } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { loadAsAdmin } from "~/features/admin/admin-loader";
import {
  deleteAdminProject,
  deleteAdminProjectScenario,
  getAdminProject,
  getAdminProjectScenarioDeletions,
  getAdminProjectScenarios,
  unpublishAdminProject,
} from "~/features/admin/api/admin-project-service";
import {
  AdminDetailsError,
  AdminForbiddenSection,
} from "~/features/admin/components/admin-project-error";
import ConfirmDeletion from "~/features/projects/components/confirm-deletion";
import DetailsPage, {
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import PendingDeletions from "~/features/projects/components/pending-deletions";
import ProjectCover from "~/features/projects/components/project-cover";
import {
  formatDate,
  formatDateTime,
  formatUpdated,
} from "~/features/projects/details-form-data";
import { HttpError } from "~/shared/api/api-fetch";

export function meta({ loaderData }: Route.MetaArgs) {
  const title =
    loaderData && !loaderData.forbidden
      ? `${loaderData.project.name} | Project administration | Infracture`
      : "Project administration | Infracture";
  return [{ title }];
}

export async function clientLoader({
  request,
  params,
}: Route.ClientLoaderArgs) {
  return loadAsAdmin(request, async () => {
    const [project, scenarios, deletions] = await loadOrNotFound(
      Promise.all([
        getAdminProject(params.projectId),
        getAdminProjectScenarios(params.projectId),
        getAdminProjectScenarioDeletions(params.projectId),
      ]),
    );
    return { project, scenarios, deletions };
  });
}

type UnpublishActionResult = { unpublished: true } | { unpublishError: string };

function adminActionError(error: unknown) {
  return error instanceof HttpError && error.status < 500
    ? error.message
    : "Something went wrong. Try again in a moment.";
}

async function deletionError(deletion: Promise<void>) {
  try {
    await deletion;
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 404)) {
      return { deletionError: adminActionError(error) };
    }
  }
  return null;
}

export async function clientAction({
  request,
  params,
}: Route.ClientActionArgs) {
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "unpublish") {
    try {
      await unpublishAdminProject(params.projectId);
      return { unpublished: true as const };
    } catch (error) {
      return { unpublishError: adminActionError(error) };
    }
  }

  if (intent === "delete-scenario") {
    return deletionError(
      deleteAdminProjectScenario(
        params.projectId,
        String(formData.get("scenarioId") ?? ""),
      ),
    );
  }

  if (intent === "delete-project") {
    return (
      (await deletionError(deleteAdminProject(params.projectId))) ??
      redirect("/admin/projects")
    );
  }

  return null;
}

export function ErrorBoundary() {
  return <AdminDetailsError subject="Project" />;
}

export default function AdminProjectRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const unpublishFetcher = useFetcher<UnpublishActionResult>();
  const revalidator = useRevalidator();

  if (loaderData.forbidden) {
    return (
      <AdminForbiddenSection
        title="Project administration"
        description="Inspect public and private projects across accounts."
        message="You do not have permission to inspect projects in administration."
      />
    );
  }

  const { currentUser, project, scenarios, deletions } = loaderData;
  const isPublic = project.visibility === "PUBLIC";
  const isOwnProject = project.owner.id === currentUser.id;
  const unpublishing = unpublishFetcher.state !== "idle";
  const unpublishData = unpublishFetcher.data;

  return (
    <DetailsPage
      breadcrumb={
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 type-small text-muted-foreground"
        >
          <Link
            to="/admin/projects"
            className="text-muted-foreground no-underline hover:text-foreground"
          >
            Projects
          </Link>
          <ChevronRightIcon aria-hidden="true" className="size-3.5" />
          <span aria-current="page" className="text-foreground">
            {project.name}
          </span>
        </nav>
      }
    >
      <div className="grid items-start gap-x-14 gap-y-8 lg:grid-cols-2">
        <ProjectCover
          coverUrl={project.coverUrl}
          className="aspect-2/1 w-full rounded-xl lg:order-last"
        />
        <div className="flex min-w-0 flex-col gap-8">
          <div className="flex min-w-0 flex-col gap-4">
            <h1 className="type-headline [overflow-wrap:anywhere]">
              {project.name}
            </h1>
            {project.description && (
              <p className="max-w-[58ch] type-title text-muted-foreground">
                {project.description}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 type-small text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                {isPublic ? (
                  <GlobeIcon aria-hidden="true" className="size-3.5" />
                ) : (
                  <LockIcon aria-hidden="true" className="size-3.5" />
                )}
                {isPublic ? "Public" : "Private"}
              </span>

              {project.owner.active ? (
                <Link
                  to={`/users/${encodeURIComponent(project.owner.username)}`}
                  className="inline-flex items-center gap-1.5 text-muted-foreground no-underline hover:text-foreground"
                >
                  <UserIcon aria-hidden="true" className="size-3.5" />
                  {project.owner.displayName} (@{project.owner.username})
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <UserIcon aria-hidden="true" className="size-3.5" />
                  {project.owner.displayName} (@{project.owner.username})
                  <span className="rounded-full border bg-muted px-2 py-0.5 type-caption text-muted-foreground">
                    Inactive
                  </span>
                </span>
              )}

              {project.publishedAt && (
                <span>Published {formatDateTime(project.publishedAt)}</span>
              )}
              <span>Created {formatDate(project.createdAt)}</span>
            </div>
          </div>

          <section
            aria-labelledby="admin-project-actions-heading"
            className="flex flex-col gap-4 border-t pt-6"
          >
            <div className="flex flex-col gap-1">
              <h2
                id="admin-project-actions-heading"
                className="type-body font-medium text-foreground"
              >
                Administrative permissions
              </h2>
              <p className="type-small text-muted-foreground">
                {isPublic
                  ? "You can inspect this project and its scenarios read-only, make it private without deactivating the owner account, or remove it permanently. Editing designs, running experiments and viewing execution history remain restricted to the owner."
                  : isOwnProject
                    ? "This project is private. Publish or edit it from My projects."
                    : "This project is private. Only the owner can publish it. Editing designs, running experiments and viewing execution history remain restricted to the owner."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {isPublic && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={unpublishing}
                    onClick={() =>
                      void unpublishFetcher.submit(
                        { intent: "unpublish" },
                        { method: "post" },
                      )
                    }
                  >
                    {unpublishing ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <LockIcon data-icon="inline-start" />
                    )}
                    {unpublishing ? "Making private…" : "Make private"}
                  </Button>
                  {project.owner.active && (
                    <Link
                      to={`/discover/${project.id}`}
                      className={buttonVariants({
                        variant: "ghost",
                        size: "sm",
                      })}
                    >
                      <ExternalLinkIcon data-icon="inline-start" />
                      Public view
                    </Link>
                  )}
                </>
              )}

              {isOwnProject && (
                <Link
                  to={`/projects/${project.id}`}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <ExternalLinkIcon data-icon="inline-start" />
                  Open in My projects
                </Link>
              )}

              <ConfirmDeletion
                name={project.name}
                warning="Delete this project? Every scenario, its cover and its run history are lost for good, and any active experiment stops. The owner account and other projects stay untouched."
                fields={{ intent: "delete-project" }}
              />
            </div>

            {unpublishData && "unpublishError" in unpublishData && (
              <Alert variant="destructive">
                <CircleAlertIcon />
                <AlertTitle>Visibility could not be updated</AlertTitle>
                <AlertDescription>
                  {unpublishData.unpublishError}
                </AlertDescription>
              </Alert>
            )}

            {unpublishData && "unpublished" in unpublishData && !isPublic && (
              <Alert>
                <CircleCheckIcon />
                <AlertTitle>Project is now private</AlertTitle>
                <AlertDescription>
                  {project.owner.active
                    ? `Removed from Discover without deactivating @${project.owner.username}.`
                    : `This project will remain private if @${project.owner.username} is reactivated.`}
                </AlertDescription>
              </Alert>
            )}
          </section>
        </div>
      </div>

      <section aria-labelledby="admin-scenarios-heading" className="pt-4">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4">
          <h2 id="admin-scenarios-heading" className="type-page-title">
            Scenarios
          </h2>
        </div>

        <PendingDeletions
          deletions={deletions}
          loadDeletions={() =>
            getAdminProjectScenarioDeletions(String(project.id))
          }
          retryTarget={(item) => ({
            action: `/admin/projects/${project.id}`,
            fields: {
              intent: "delete-scenario",
              scenarioId: String(item.id),
            },
          })}
        />

        {scenarios.page.totalElements === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-xl border bg-card p-5 sm:p-8">
            <h3 className="type-title">No scenarios yet</h3>
            <p className="max-w-[52ch] type-body text-muted-foreground">
              This project does not have any scenarios yet.
            </p>
          </div>
        ) : (
          <PagedList
            key={`${project.id}-${scenarios.page.totalElements}-${scenarios.content.map((item) => item.id).join(",")}`}
            initialPage={scenarios}
            loadPage={(page) =>
              getAdminProjectScenarios(String(project.id), page)
            }
            onLoadError={(error) => {
              if (error instanceof HttpError && error.status === 404) {
                revalidator.revalidate();
                return true;
              }
            }}
            noun="scenarios"
            renderItem={(scenario) => (
              <div className="flex h-full flex-col overflow-clip rounded-xl border bg-card text-foreground">
                <Link
                  to={`/admin/projects/${project.id}/scenarios/${scenario.id}`}
                  className="flex flex-1 flex-col gap-2 p-4 pb-3 text-foreground no-underline active:bg-accent pointer-fine:hover:bg-accent motion-safe:transition-colors motion-safe:duration-150"
                >
                  <h3 className="type-page-title [overflow-wrap:anywhere]">
                    {scenario.name}
                  </h3>
                  {scenario.description && (
                    <p className="line-clamp-2 type-body text-muted-foreground">
                      {scenario.description}
                    </p>
                  )}
                </Link>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5">
                  <span className="type-caption text-muted-foreground">
                    Updated {formatUpdated(scenario.updatedAt)}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {project.coverScenarioId === scenario.id && (
                      <span className="inline-flex items-center gap-1 type-caption font-medium text-foreground">
                        <CheckIcon
                          aria-hidden="true"
                          className="size-3.5 text-healthy-text"
                        />
                        Cover
                      </span>
                    )}
                    <ConfirmDeletion
                      name={scenario.name}
                      warning="Delete this scenario? Its design and its run history are lost for good, and its experiment stops if it is running."
                      fields={{
                        intent: "delete-scenario",
                        scenarioId: String(scenario.id),
                      }}
                    />
                  </div>
                </div>
              </div>
            )}
          />
        )}
      </section>
    </DetailsPage>
  );
}
