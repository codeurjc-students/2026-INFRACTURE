import type { Route } from "./+types/public-project";
import { useState } from "react";
import { Link, useRouteLoaderData } from "react-router";
import { getComponentTemplates } from "~/features/component-catalogue/api/component-template-service";
import DetailsPage, {
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import { PublicScenarioTable } from "~/features/projects/components/public-scenario-table";
import StarButton, {
  useProjectStarState,
} from "~/features/projects/components/star-button";
import StarHistorySection, {
  ProjectViewTabs,
  type ProjectTab,
} from "~/features/projects/components/star-history";
import RouteErrorPage from "~/features/error-page/route-error-page";
import { getPublicProject } from "~/features/projects/api/project-service";
import { getAllPublicScenarios } from "~/features/projects/api/scenario-service";
import { formatDate } from "~/features/projects/details-form-data";
import { loadPublicScenarioDetails } from "~/features/projects/project-overview";
import type { clientLoader as publicLayoutLoader } from "./public-layout";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `${loaderData?.project.name ?? "Public project"} | Infracture` },
  ];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [project, scenarios, templates] = await loadOrNotFound(
    Promise.all([
      getPublicProject(params.projectId),
      getAllPublicScenarios(params.projectId),
      // Keep the page working if the catalogue fails transiently; the server stays authoritative on clone.
      getComponentTemplates(0, 100)
        .then((page) => page.content)
        .catch(() => null),
    ]),
  );
  return {
    project,
    scenarios: await loadPublicScenarioDetails(params.projectId, scenarios),
    templates,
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
  const { project, scenarios, templates } = loaderData;
  const layoutData = useRouteLoaderData<typeof publicLayoutLoader>(
    "routes/public-layout",
  );
  const viewerUsername = layoutData?.user?.username ?? null;

  return (
    <PublicProjectContent
      key={project.id}
      project={project}
      scenarios={scenarios}
      templates={templates}
      viewerUsername={viewerUsername}
    />
  );
}

function PublicProjectContent({
  project,
  scenarios,
  templates,
  viewerUsername,
}: Pick<Route.ComponentProps["loaderData"], "project" | "scenarios" | "templates"> & {
  viewerUsername: string | null;
}) {
  const signedIn = viewerUsername !== null;
  const isOwner = signedIn && viewerUsername === project.author.username;
  const canStar = signedIn && !isOwner;
  const [tab, setTab] = useState<ProjectTab>("scenarios");
  const starState = useProjectStarState({
    projectId: project.id,
    initialCount: project.starCount,
    enabled: canStar,
  });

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
      <header className="-mt-3 flex flex-wrap items-start justify-between gap-x-10 gap-y-5">
        <div className="flex min-w-0 flex-col gap-3">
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
        </div>
        <div className="pt-1">
          <StarButton
            projectId={project.id}
            projectName={project.name}
            initialCount={project.starCount}
            signedIn={signedIn}
            canStar={canStar}
            state={starState}
          />
        </div>
      </header>

      <ProjectViewTabs tab={tab} onChange={setTab} />

      <div
        role="tabpanel"
        id={`project-panel-${tab}`}
        aria-labelledby={`project-tab-${tab}`}
      >
        {tab === "scenarios" ? (
          <section aria-labelledby="public-scenarios-heading" className="pt-2">
            <h2 id="public-scenarios-heading" className="sr-only">
              Scenarios
            </h2>
            {scenarios.length > 0 ? (
              <PublicScenarioTable
                project={project}
                scenarios={scenarios}
                templates={templates}
                signedIn={signedIn}
              />
            ) : (
              <div className="flex flex-col gap-2 pt-4">
                <h3 className="type-page-title">No scenarios yet</h3>
                <p className="type-body text-muted-foreground">
                  This public project does not have any scenarios yet.
                </p>
              </div>
            )}
          </section>
        ) : (
          <StarHistorySection
            projectId={project.id}
            owner={isOwner}
            signedIn={signedIn}
            starState={starState}
          />
        )}
      </div>
    </DetailsPage>
  );
}
