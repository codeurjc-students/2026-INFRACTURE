import type { Route } from "./+types/public-project";
import { ChevronRightIcon, GlobeIcon, UserIcon } from "lucide-react";
import {
  isRouteErrorResponse,
  Link,
  useRevalidator,
  useRouteError,
} from "react-router";
import DetailsPage, {
  loadOrNotFound,
} from "~/features/projects/components/details-page";
import { Button, buttonVariants } from "~/components/ui/button";
import { getPublicProject } from "~/features/projects/api/project-service";
import { formatDate } from "~/features/projects/details-form-data";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `${loaderData?.project.name ?? "Public project"} | Infracture` },
  ];
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const project = await loadOrNotFound(getPublicProject(params.projectId));
  return { project };
}

export function ErrorBoundary() {
  const error = useRouteError();
  const revalidator = useRevalidator();

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <DetailsPage>
        <div className="flex max-w-3xl flex-col items-start gap-6">
          <h1 className="type-headline">Project not found</h1>
          <p className="type-title text-muted-foreground">
            It does not exist, was made private, or its author account is no
            longer active.
          </p>
          <Link
            to="/discover"
            className={buttonVariants({ size: "lg", className: "px-4" })}
          >
            Back to Discover
          </Link>
        </div>
      </DetailsPage>
    );
  }

  return (
    <DetailsPage>
      <section className="flex max-w-3xl flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
        <h1 className="type-page-title">Project unavailable</h1>
        <p role="alert" className="type-body text-muted-foreground">
          This public project could not be loaded. Try again in a moment.
        </p>
        <Button
          type="button"
          size="lg"
          className="px-4"
          onClick={() => revalidator.revalidate()}
          disabled={revalidator.state === "loading"}
        >
          {revalidator.state === "loading" ? "Loading…" : "Try again"}
        </Button>
      </section>
    </DetailsPage>
  );
}

export default function PublicProjectRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { project } = loaderData;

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
      <div className="flex max-w-3xl flex-col gap-4">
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
      </div>

      <section
        aria-label="Read-only project notice"
        className="max-w-3xl rounded-xl border bg-card p-5 sm:p-6"
      >
        <h2 className="type-body font-medium text-foreground">
          Read-only public view
        </h2>
        <p className="mt-1 type-small text-muted-foreground">
          Only public project details are shown here. Private account data,
          execution history and editing controls are never exposed.
        </p>
      </section>
    </DetailsPage>
  );
}
