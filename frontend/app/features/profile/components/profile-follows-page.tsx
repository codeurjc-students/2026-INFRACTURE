import { ChevronRightIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router";
import AppHeader from "~/components/app-header";
import PagedList from "~/components/paged-list";
import { buttonVariants } from "~/components/ui/button";
import UserAvatar from "~/components/user-avatar";
import { getCurrentUser } from "~/features/auth/api/auth-service";
import {
  getPublicFollowers,
  getPublicFollowing,
  getPublicProfile,
} from "~/features/auth/api/public-profile-service";
import type { FollowProfileItem } from "~/features/auth/model/FollowDTO";
import type { PublicProfileDTO } from "~/features/auth/model/PublicProfileDTO";
import RouteErrorPage from "~/features/error-page/route-error-page";
import { loadOrNotFound } from "~/features/projects/components/details-page";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";
import FollowButton from "./follow-button";

export type FollowListTab = "followers" | "following";

export type ProfileFollowsLoaderData = {
  profile: PublicProfileDTO;
  viewerUsername: string | null;
  tab: FollowListTab;
  isPrivate: boolean;
  people: PageDTO<FollowProfileItem> | null;
};

const numberFormat = new Intl.NumberFormat("en-GB");

// Refresh an expired access token before reading a permitAll follow list, so owners do not get a false 403
// and signed-in viewers see accurate per-row following states.
async function refreshViewerSession() {
  return getCurrentUser().catch(() => null);
}

export async function loadProfileFollows(
  username: string,
  tab: FollowListTab,
): Promise<ProfileFollowsLoaderData> {
  const viewer = await refreshViewerSession();
  const profile = await loadOrNotFound(getPublicProfile(username));
  try {
    const people =
      tab === "followers"
        ? await getPublicFollowers(profile.username, 0)
        : await getPublicFollowing(profile.username, 0);
    return {
      profile,
      viewerUsername: viewer?.username ?? null,
      tab,
      isPrivate: false,
      people,
    };
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) {
      return {
        profile,
        viewerUsername: viewer?.username ?? null,
        tab,
        isPrivate: true,
        people: null,
      };
    }
    throw error;
  }
}

export function ProfileFollowsErrorBoundary() {
  return (
    <RouteErrorPage
      title="Follow list unavailable"
      description="This follow list could not be loaded. Try again in a moment."
      notFound={{
        title: "Profile not found",
        description:
          "This profile does not exist or its account is no longer active.",
        exit: { label: "Back to Discover", href: "/discover" },
      }}
    />
  );
}

export default function ProfileFollowsPage({
  data,
}: Readonly<{ data: ProfileFollowsLoaderData }>) {
  const { profile, viewerUsername, tab, isPrivate, people } = data;
  const isOwner = viewerUsername !== null && viewerUsername === profile.username;
  const signedIn = viewerUsername !== null;
  const profilePath = `/users/${encodeURIComponent(profile.username)}`;
  const currentPath = `${profilePath}/${tab}`;

  const [followingCount, setFollowingCount] = useState(profile.followingCount);
  const unfollowedRef = useRef<Set<string>>(new Set());

  async function loadPage(page: number): Promise<PageDTO<FollowProfileItem>> {
    if (signedIn) {
      await refreshViewerSession();
    }
    if (tab === "followers") {
      return getPublicFollowers(profile.username, page);
    }
    // Unfollowing rows on your own Following list shifts later offset pages backward; fetch all affected
    // earlier pages alongside the requested page and let usePagedItems deduplicate by username.
    if (isOwner && page > 0 && unfollowedRef.current.size > 0) {
      const startPage = Math.max(
        0,
        page - Math.ceil(unfollowedRef.current.size / 20),
      );
      const pages = await Promise.all(
        Array.from({ length: page - startPage + 1 }, (_, index) =>
          getPublicFollowing(profile.username, startPage + index),
        ),
      );
      const lastPage = pages[pages.length - 1];
      return {
        content: pages.flatMap((entry) => entry.content),
        page: {
          ...lastPage.page,
          totalElements:
            lastPage.page.totalElements + unfollowedRef.current.size,
        },
      };
    }
    return getPublicFollowing(profile.username, page);
  }

  const tabLinkBase =
    "inline-flex min-h-11 items-baseline gap-2 rounded-sm type-page-title no-underline outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors sm:min-h-0";

  return (
    <div className="min-h-svh">
      <AppHeader />
      <main className="mx-auto max-w-3xl px-4 pt-8 pb-20 sm:px-6 sm:pt-12">
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 type-small text-muted-foreground"
        >
          {isOwner ? (
            <Link
              to="/account"
              className="text-muted-foreground no-underline pointer-fine:hover:text-foreground"
            >
              Your profile
            </Link>
          ) : (
            <>
              <Link
                to="/discover"
                className="text-muted-foreground no-underline pointer-fine:hover:text-foreground"
              >
                Discover
              </Link>
              <ChevronRightIcon aria-hidden="true" className="size-3.5" />
              <Link
                to={profilePath}
                className="text-muted-foreground no-underline pointer-fine:hover:text-foreground"
              >
                @{profile.username}
              </Link>
            </>
          )}
          <ChevronRightIcon aria-hidden="true" className="size-3.5" />
          <span aria-current="page" className="text-foreground">
            {tab === "followers" ? "Followers" : "Following"}
          </span>
        </nav>

        <header className="pt-5 pb-8">
          <p className="type-body text-muted-foreground [overflow-wrap:anywhere]">
            {profile.displayName} (@{profile.username})
          </p>
          <nav
            aria-label="Follow lists"
            className="flex flex-wrap items-baseline gap-x-8 gap-y-2 pt-3"
          >
            <Link
              to={`${profilePath}/followers`}
              aria-current={tab === "followers" ? "page" : undefined}
              className={`${tabLinkBase} ${
                tab === "followers"
                  ? "text-foreground"
                  : "text-muted-foreground pointer-fine:hover:text-foreground"
              }`}
            >
              <span>Followers</span>{" "}
              <span className="type-title font-normal text-muted-foreground tabular-nums">
                {numberFormat.format(profile.followersCount)}
              </span>
            </Link>
            <Link
              to={`${profilePath}/following`}
              aria-current={tab === "following" ? "page" : undefined}
              className={`${tabLinkBase} ${
                tab === "following"
                  ? "text-foreground"
                  : "text-muted-foreground pointer-fine:hover:text-foreground"
              }`}
            >
              <span>Following</span>{" "}
              <span className="type-title font-normal text-muted-foreground tabular-nums">
                {numberFormat.format(followingCount)}
              </span>
            </Link>
          </nav>
        </header>

        {isPrivate ? (
          <section className="flex flex-col items-start gap-4 pt-2">
            <h1 className="type-title">This list is private</h1>
            <p className="max-w-[52ch] type-body text-muted-foreground">
              @{profile.username} keeps their followers and following lists
              private.
            </p>
            <Link
              to={profilePath}
              className={buttonVariants({ variant: "outline" })}
            >
              Back to profile
            </Link>
          </section>
        ) : !people || people.content.length === 0 ? (
          <section className="flex flex-col items-start gap-4 pt-2">
            <h1 className="type-title">
              {tab === "followers"
                ? "No followers yet"
                : isOwner
                  ? "Not following anyone yet"
                  : "Not following anyone"}
            </h1>
            <p className="max-w-[52ch] type-body text-muted-foreground">
              {tab === "followers"
                ? isOwner
                  ? "People who follow your profile will appear here."
                  : `@${profile.username} does not have any followers yet.`
                : isOwner
                  ? "Found a project you like? Follow its author and they will appear here."
                  : `@${profile.username} is not following anyone yet.`}
            </p>
            {tab === "following" && isOwner && (
              <Link
                to="/discover"
                className={buttonVariants({ variant: "outline" })}
              >
                Explore Discover
              </Link>
            )}
          </section>
        ) : (
          <>
            <h1 className="sr-only">
              {tab === "followers" ? "Followers" : "Following"} of{" "}
              {profile.displayName}
            </h1>
            <PagedList
              key={`${profile.username}|${tab}`}
              initialPage={people}
              loadPage={loadPage}
              noun="accounts"
              listClassName="flex flex-col gap-5"
              renderItem={(person) => (
                <div className="flex items-center justify-between gap-4">
                  <Link
                    to={`/users/${encodeURIComponent(person.username)}`}
                    className="group flex min-w-0 flex-1 items-center gap-3.5 text-foreground no-underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-md"
                  >
                    <UserAvatar
                      user={person}
                      className="size-11 shrink-0 text-sm"
                    />
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate type-body font-semibold text-foreground">
                        {person.displayName}
                      </span>
                      <span className="truncate type-small text-muted-foreground pointer-fine:group-hover:text-foreground motion-safe:transition-colors">
                        @{person.username}
                      </span>
                    </div>
                  </Link>
                  <FollowButton
                    key={person.username}
                    username={person.username}
                    displayName={person.displayName}
                    initialFollowing={person.following}
                    signedIn={signedIn}
                    isSelf={viewerUsername === person.username}
                    returnTo={currentPath}
                    size="sm"
                    onChanged={(next) => {
                      if (isOwner) {
                        if (next.following) {
                          unfollowedRef.current.delete(person.username);
                          setFollowingCount((c) => c + 1);
                        } else {
                          unfollowedRef.current.add(person.username);
                          setFollowingCount((c) => Math.max(0, c - 1));
                        }
                      }
                    }}
                  />
                </div>
              )}
            />
          </>
        )}
      </main>
    </div>
  );
}
