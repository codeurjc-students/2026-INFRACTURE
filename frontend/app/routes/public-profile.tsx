import type { Route } from "./+types/public-profile";
import { ChevronRightIcon, GlobeIcon } from "lucide-react";
import { Link } from "react-router";
import AppHeader from "~/components/app-header";
import RouteErrorPage from "~/features/error-page/route-error-page";
import { getPublicProfile } from "~/features/auth/api/public-profile-service";
import ProfileHeader from "~/features/auth/components/profile-header";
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

export async function clientLoader({
  params,
  request,
}: Route.ClientLoaderArgs) {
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
  return (
    <RouteErrorPage
      title="Profile unavailable"
      description="This public profile could not be loaded. Try again in a moment."
      notFound={{
        title: "Profile not found",
        description:
          "This profile does not exist or its account is no longer active.",
        exit: { label: "Back to Discover", href: "/discover" },
      }}
    />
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

      <ProfileHeader
        user={profile}
        facts={
          <span className="inline-flex items-center gap-1.5">
            <GlobeIcon aria-hidden="true" className="size-4" />
            Public profile
          </span>
        }
      />

      <section
        aria-labelledby="published-projects-heading"
        className="pt-14 sm:pt-20"
      >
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
