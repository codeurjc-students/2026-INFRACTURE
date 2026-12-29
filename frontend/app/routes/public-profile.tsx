import type { Route } from "./+types/public-profile";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { Link, useRouteLoaderData } from "react-router";
import RouteErrorPage from "~/features/error-page/route-error-page";
import { getPublicProfile } from "~/features/auth/api/public-profile-service";
import { getPublicActivity } from "~/features/profile/api/activity-service";
import ActivityMap from "~/features/profile/components/activity-map";
import FollowButton from "~/features/profile/components/follow-button";
import FollowCounts from "~/features/profile/components/follow-counts";
import PinnedProjects from "~/features/profile/components/pinned-projects";
import ProfilePage, {
  ProfileSection,
  Unavailable,
} from "~/features/profile/components/profile-page";
import {
  getPublicPinnedProjects,
  getPublicProjects,
} from "~/features/projects/api/project-service";
import { loadOrNotFound } from "~/features/projects/components/details-page";
import PublicProjectBrowser, {
  parsePublicProjectSort,
} from "~/features/projects/components/public-project-browser";
import { formatDate } from "~/features/projects/details-form-data";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { PublicProjectDTO } from "~/features/projects/model/PublicProjectDTO";
import type { PageDTO } from "~/shared/model/PageDTO";
import type { clientLoader as publicLayoutLoader } from "./public-layout";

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
  const author = params.username;
  const [profile, projects, everything, pinned, activity] = await Promise.all([
    loadOrNotFound(getPublicProfile(author)),
    getPublicProjects({ author, page: 0, q, sort }),
    // A search only finds some of them, and the profile says how many there are.
    q ? getPublicProjects({ author, page: 0 }) : null,
    getPublicPinnedProjects(author).catch(() => null),
    getPublicActivity(author).catch(() => null),
  ]);
  const published = (everything ?? projects).page.totalElements;
  return { profile, projects, published, pinned, activity, q, sort };
}

function without(
  { content, page }: PageDTO<PublicProjectDTO>,
  pinned: ProjectDTO[],
): PageDTO<PublicProjectDTO> {
  return {
    content: content.filter(({ id }) => !pinned.some((own) => own.id === id)),
    page: { ...page, totalElements: page.totalElements - pinned.length },
  };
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
  const { profile, projects, published, pinned, activity, q, sort } =
    loaderData;
  const layoutData = useRouteLoaderData<typeof publicLayoutLoader>(
    "routes/public-layout",
  );
  const viewerUsername = layoutData?.user?.username ?? null;
  const signedIn = viewerUsername !== null;
  const isOwnProfile = signedIn && viewerUsername === profile.username;
  const basePath = `/users/${encodeURIComponent(profile.username)}`;

  const [followersCount, setFollowersCount] = useState(profile.followersCount);
  const [syncedFrom, setSyncedFrom] = useState(
    `${profile.username}|${profile.followersCount}`,
  );
  const nextSync = `${profile.username}|${profile.followersCount}`;
  if (nextSync !== syncedFrom) {
    setSyncedFrom(nextSync);
    setFollowersCount(profile.followersCount);
  }

  // The list does not repeat the projects pinned above, but a search finds them too.
  const above = q ? [] : (pinned ?? []);
  const listed = without(projects, above);

  return (
    <ProfilePage
      user={profile}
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
            @{profile.username}
          </span>
        </nav>
      }
      followStats={
        <FollowCounts
          key={profile.username}
          username={profile.username}
          followersCount={followersCount}
          followingCount={profile.followingCount}
          canOpenLists={isOwnProfile || profile.followListsPublic}
        />
      }
      actions={
        !isOwnProfile ? (
          <FollowButton
            key={profile.username}
            username={profile.username}
            displayName={profile.displayName}
            signedIn={signedIn}
            isSelf={false}
            returnTo={basePath}
            onChanged={(next) => setFollowersCount(next.followersCount)}
          />
        ) : undefined
      }
      facts={
        <>
          <span>
            <strong className="font-semibold text-foreground tabular-nums">
              {published}
            </strong>{" "}
            public {published === 1 ? "project" : "projects"}
          </span>
          {profile.createdAt && (
            <span>Joined {formatDate(profile.createdAt)}</span>
          )}
        </>
      }
    >
      {!!pinned?.length && (
        <ProfileSection id="profile-pinned" title="Pinned projects">
          <PinnedProjects projects={pinned} />
        </ProfileSection>
      )}

      <ProfileSection id="profile-activity" title="Activity">
        {activity ? (
          <ActivityMap activity={activity} />
        ) : (
          <Unavailable what="This activity" />
        )}
      </ProfileSection>

      {(above.length === 0 || listed.page.totalElements > 0) && (
        <ProfileSection
          id="published-projects-heading"
          title={above.length > 0 ? "More projects" : "Published projects"}
        >
          <PublicProjectBrowser
            basePath={basePath}
            q={q}
            sort={sort}
            sorts={["recent", "stars", "name"]}
            projects={listed}
            loadPage={async (page) =>
              without(
                await getPublicProjects({
                  author: profile.username,
                  page,
                  q,
                  sort,
                }),
                above,
              )
            }
            searchId="profile-projects-search"
            searchLabel="Search published projects"
            emptyDescription="This account has not published any projects yet."
            emptyHeadingLevel="h3"
          />
        </ProfileSection>
      )}
    </ProfilePage>
  );
}
