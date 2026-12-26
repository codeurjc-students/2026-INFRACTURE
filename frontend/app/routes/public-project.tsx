import type { Route } from "./+types/public-project";
import { Link } from "react-router";
import DetailsPage, {
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import { PublicScenarioTable } from "~/features/projects/components/public-scenario-table";
import RouteErrorPage from "~/features/error-page/route-error-page";
import { getPublicProject } from "~/features/projects/api/project-service";
import { getAllPublicScenarios } from "~/features/projects/api/scenario-service";
import { formatDate } from "~/features/projects/details-form-data";
import { loadPublicScenarioDetails } from "~/features/projects/project-overview";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `${loaderData?.project.name ?? "Public project"} | Infracture` },
  ];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [project, scenarios] = await loadOrNotFound(
    Promise.all([
      getPublicProject(params.projectId),
      getAllPublicScenarios(params.projectId),
    ]),
  );
  return {
    project,
    scenarios: await loadPublicScenarioDetails(params.projectId, scenarios),
  };
}

export function ErrorBoundary() {
  return (
    <RouteErrorPage
      title="Project unavailable"
      description="This public project could not be loaded. Try again in a moment."
      notFound={{
        title: "Project not found",
        description:
          "It does not exist, was made private, or its author account is no longer active.",
        exit: { label: "Back to Discover", href: "/discover" },
      }}
    />
  );
}

export default function PublicProjectRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { project, scenarios } = loaderData;

  return (
    <DetailsPage
      breadcrumb={
        <nav aria-label="Breadcrumb">
          <Link
            to="/discover"
            className="rounded-sm type-small text-muted-foreground no-underline pointer-fine:hover:text-foreground"
          >
            Discover
          </Link>
        </nav>
      }
    >
      <header className="-mt-3 flex min-w-0 flex-col gap-3">
        <h1 className="font-display text-[clamp(1.625rem,1.1rem+1.7vw,2.5rem)] leading-[1.08] font-[660] tracking-[-0.035em] [overflow-wrap:anywhere]">
          {project.name}
        </h1>
        {project.description && (
          <p className="max-w-[62ch] type-title text-pretty text-muted-foreground">
            {project.description}
          </p>
        )}
        <p className="flex flex-wrap gap-x-5 gap-y-1 type-small text-muted-foreground">
          <Link
            to={`/users/${encodeURIComponent(project.author.username)}`}
            className="text-foreground no-underline underline-offset-4 hover:underline"
          >
            {project.author.displayName} (@{project.author.username})
          </Link>
          {project.publishedAt && (
            <span>Published {formatDate(project.publishedAt)}</span>
          )}
          <span>Read-only</span>
        </p>
      </header>

      <section aria-labelledby="public-scenarios-heading" className="pt-4">
        <h2 id="public-scenarios-heading" className="sr-only">
          Scenarios
        </h2>
        {scenarios.length > 0 ? (
          <PublicScenarioTable projectId={project.id} scenarios={scenarios} />
        ) : (
          <div className="flex flex-col gap-2 pt-4">
            <h3 className="type-page-title">No scenarios yet</h3>
            <p className="type-body text-muted-foreground">
              This public project does not have any scenarios yet.
            </p>
          </div>
        )}
      </section>
    </DetailsPage>
  );
}
