import type { Route } from "./+types/public-project";
import { ChevronRightIcon, GlobeIcon, UserIcon } from "lucide-react";
import {
  isRouteErrorResponse,
  Link,
  useRevalidator,
  useRouteError,
} from "react-router";
import PagedList from "~/components/paged-list";
import RouteErrorView from "~/components/route-error-view";
import DetailsPage, {
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import ProjectCover from "~/features/projects/components/project-cover";
import ScenarioCard from "~/features/projects/components/scenario-card";
import { buttonVariants } from "~/components/ui/button";
import { getPublicProject } from "~/features/projects/api/project-service";
import { getPublicScenarios } from "~/features/projects/api/scenario-service";
import { formatDate } from "~/features/projects/details-form-data";
import { HttpError } from "~/shared/api/api-fetch";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `${loaderData?.project.name ?? "Public project"} | Infracture` },
  ];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [project, scenarios] = await loadOrNotFound(
    Promise.all([
      getPublicProject(params.projectId),
      getPublicScenarios(params.projectId),
    ]),
  );
  return { project, scenarios };
}

export function ErrorBoundary() {
  const error = useRouteError();
  const revalidator = useRevalidator();

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <DetailsPage>
        <RouteErrorView
          status="404"
          title="Project not found"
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
        title="Project unavailable"
        description="This public project could not be loaded. Try again in a moment."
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

export default function PublicProjectRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { project, scenarios } = loaderData;
  const revalidator = useRevalidator();

  return (
    <DetailsPage
      breadcrumb={
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 type-small text-muted-foreground"
        >
          <Link
            to="/discover"
            className="text-muted-foreground no-underline hover:text-foreground"
          >
            Discover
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
        <div className="flex min-w-0 flex-col gap-4">
          <h1 className="type-headline">{project.name}</h1>
          {project.description && (
            <p className="max-w-[58ch] type-title text-muted-foreground">
              {project.description}
            </p>
          )}
          <div className="flex flex-wrap gap-x-5 gap-y-2 type-small text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <GlobeIcon aria-hidden="true" className="size-3.5" />
              Public read-only
            </span>
            <Link
              to={`/users/${encodeURIComponent(project.author.username)}`}
              className="inline-flex items-center gap-1.5 text-muted-foreground no-underline hover:text-foreground"
            >
              <UserIcon aria-hidden="true" className="size-3.5" />
              {project.author.displayName} (@{project.author.username})
            </Link>
            {project.publishedAt && (
              <span>Published {formatDate(project.publishedAt)}</span>
            )}
            <span>Created {formatDate(project.createdAt)}</span>
          </div>
          <section
            aria-label="Read-only project notice"
            className="mt-4 max-w-[58ch] border-t pt-6"
          >
            <h2 className="type-body font-medium text-foreground">
              Read-only public view
            </h2>
            <p className="mt-1 type-small text-muted-foreground">
              Visitors can explore every scenario and its graph configuration
              read-only. Private account data, execution history and editing
              controls are never exposed.
            </p>
          </section>
        </div>
      </div>

      <section aria-labelledby="public-scenarios-heading" className="pt-6">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4">
          <h2 id="public-scenarios-heading" className="type-page-title">
            Scenarios
          </h2>
        </div>
        {scenarios.page.totalElements === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-xl border bg-card p-5 sm:p-8">
            <h3 className="type-title">No scenarios yet</h3>
            <p className="max-w-[52ch] type-body text-muted-foreground">
              This public project does not have any scenarios yet.
            </p>
          </div>
        ) : (
          <PagedList
            key={project.id}
            initialPage={scenarios}
            loadPage={(page) => getPublicScenarios(String(project.id), page)}
            onLoadError={(error) => {
              if (error instanceof HttpError && error.status === 404) {
                revalidator.revalidate();
                return true;
              }
            }}
            noun="scenarios"
            renderItem={(scenario) => (
              <ScenarioCard
                projectId={project.id}
                scenario={scenario}
                to={`/discover/${project.id}/scenarios/${scenario.id}`}
              />
            )}
          />
        )}
      </section>
    </DetailsPage>
  );
}
