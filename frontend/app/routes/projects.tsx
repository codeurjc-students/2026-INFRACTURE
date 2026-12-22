import type { Route } from "./+types/projects";
import { PlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useRouteError } from "react-router";
import AppHeader from "~/components/app-header";
import RouteErrorView from "~/components/route-error-view";
import { buttonVariants } from "~/components/ui/button";
import {
  isUnauthorizedError,
  SessionExpiredPage,
} from "~/features/error-page/route-error-page";
import { getProjectDeletions } from "~/features/projects/api/project-service";
import PendingDeletions from "~/features/projects/components/pending-deletions";
import ProjectStacks from "~/features/projects/components/project-stacks";
import { loadProjectOverviews } from "~/features/projects/project-overview";

export function meta() {
  return [{ title: "Projects | Infracture" }];
}

export async function clientLoader() {
  const [projects, deletions] = await Promise.all([
    loadProjectOverviews(),
    getProjectDeletions(),
  ]);
  return { projects, deletions };
}

function ProjectsPage({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-svh">
      <AppHeader />
      <main className="overflow-x-clip pt-8 pb-20 sm:pt-12">{children}</main>
    </div>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();

  if (isUnauthorizedError(error)) {
    return <SessionExpiredPage />;
  }

  return (
    <ProjectsPage>
      <div className="project-gutter flex flex-col gap-8">
        <h1 className="type-headline">Projects</h1>
        <RouteErrorView title="Your projects could not be loaded" />
      </div>
    </ProjectsPage>
  );
}

export default function ProjectsRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { projects, deletions } = loaderData;

  return (
    <ProjectsPage>
      <div className="project-gutter">
        <PendingDeletions deletions={deletions} />
      </div>
      {projects.length > 0 ? (
        <ProjectStacks projects={projects} />
      ) : (
        <div className="project-gutter flex flex-col items-start gap-4">
          <h1 className="type-headline">Projects</h1>
          <h2 className="pt-6 type-page-title">Nothing here to break yet</h2>
          <p className="max-w-[52ch] type-body text-muted-foreground">
            A project keeps together the designs you want to compare. Only you
            and the administrator can see it until you publish it.
          </p>
          <Link
            to="/projects/new"
            className={buttonVariants({ size: "lg", className: "px-4" })}
          >
            <PlusIcon data-icon="inline-start" />
            Create your first project
          </Link>
        </div>
      )}
    </ProjectsPage>
  );
}
