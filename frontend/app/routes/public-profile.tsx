import type { Route } from "./+types/public-profile";
import { ChevronRightIcon, GlobeIcon } from "lucide-react";
import {
  isRouteErrorResponse,
  Link,
  useRevalidator,
  useRouteError,
} from "react-router";
import AppHeader from "~/components/app-header";
import { Button, buttonVariants } from "~/components/ui/button";
import UserAvatar from "~/components/user-avatar";
import { getPublicProfile } from "~/features/auth/api/public-profile-service";
import { getPublicProjects } from "~/features/projects/api/project-service";
import { loadOrNotFound } from "~/features/projects/components/details-page";
import PublicProjectBrowser, {
  parsePublicProjectSort,
} from "~/features/projects/components/public-project-browser";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    {
      title: `${loaderData?.profile.displayName ?? "Public profile"} | Infracture`,
    },
  ];
}

export async function clientLoader({ params, request }: Route.ClientLoaderArgs) {
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const sort = parsePublicProjectSort(url.searchParams.get("sort"));
  const [profile, projects] = await Promise.all([
    loadOrNotFound(getPublicProfile(params.username)),
    getPublicProjects({ author: params.username, page: 0, q, sort }),
  ]);
  return { profile, projects, q, sort };
}

function PublicProfileShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main className="pt-8 sm:pt-12">{children}</main>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const revalidator = useRevalidator();

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <PublicProfileShell>
        <div className="flex max-w-3xl flex-col items-start gap-6">
          <h1 className="type-headline">Profile not found</h1>
          <p className="type-title text-muted-foreground">
            This profile does not exist or its account is no longer active.
          </p>
          <Link
            to="/discover"
            className={buttonVariants({ size: "lg", className: "px-4" })}
          >
            Back to Discover
          </Link>
        </div>
      </PublicProfileShell>
    );
  }

  return (
    <PublicProfileShell>
      <section className="flex max-w-3xl flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
        <h1 className="type-page-title">Profile unavailable</h1>
        <p role="alert" className="type-body text-muted-foreground">
          This public profile could not be loaded. Try again in a moment.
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
    </PublicProfileShell>
  );
}

export default function PublicProfileRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { profile, projects, q, sort } = loaderData;
  const basePath = `/users/${encodeURIComponent(profile.username)}`;

  return (
    <PublicProfileShell>
      <nav
        aria-label="Breadcrumb"
        className="mb-6 flex flex-wrap items-center gap-1.5 type-small text-muted-foreground"
      >
        <Link
          to="/discover"
          className="text-muted-foreground no-underline hover:text-foreground"
        >
          Discover
        </Link>
        <ChevronRightIcon aria-hidden="true" className="size-3.5" />
        <span aria-current="page" className="text-foreground">
          @{profile.username}
        </span>
      </nav>

      <header className="mb-10 flex flex-col gap-5 rounded-xl border bg-card p-5 sm:flex-row sm:items-center sm:p-7">
        <UserAvatar
          user={profile}
          className="size-16 text-xl sm:size-20 sm:text-2xl"
        />
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="type-headline [overflow-wrap:anywhere]">
            {profile.displayName}
          </h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 type-small text-muted-foreground">
            <span>@{profile.username}</span>
            <span className="inline-flex items-center gap-1.5">
              <GlobeIcon aria-hidden="true" className="size-3.5" />
              Public profile
            </span>
          </div>
        </div>
      </header>

      <section aria-labelledby="published-projects-heading">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="published-projects-heading" className="type-page-title">
            Published projects
          </h2>
        </div>

        <PublicProjectBrowser
          basePath={basePath}
          q={q}
          sort={sort}
          projects={projects}
          loadPage={(page) =>
            getPublicProjects({ author: profile.username, page, q, sort })
          }
          searchId="profile-projects-search"
          searchLabel="Search published projects"
          emptyDescription="This account has not published any projects yet."
          emptyHeadingLevel="h3"
        />
      </section>
    </PublicProfileShell>
  );
}
