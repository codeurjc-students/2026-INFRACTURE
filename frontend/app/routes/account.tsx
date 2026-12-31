import type { Route } from "./+types/account";
import {
  CircleCheckIcon,
  SettingsIcon,
  ShieldIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";
import {
  Link,
  useRouteLoaderData,
  type ClientActionFunctionArgs,
} from "react-router";
import Notice, { noticeAction } from "~/components/notice";
import { buttonVariants } from "~/components/ui/button";
import { accountAction } from "~/features/auth/account-action";
import { getCurrentUser } from "~/features/auth/api/auth-service";
import { getPublicProfile } from "~/features/auth/api/public-profile-service";
import EditProfileDialog from "~/features/auth/components/edit-profile-dialog";
import { getFinishedRuns } from "~/features/execution-history/api/execution-history-service";
import { getOwnActivity } from "~/features/profile/api/activity-service";
import ActivityMap from "~/features/profile/components/activity-map";
import FollowCounts from "~/features/profile/components/follow-counts";
import PinProjectsDialog, {
  PIN_PROJECTS,
  savePinnedProjects,
} from "~/features/profile/components/pin-projects-dialog";
import PinnedProjects from "~/features/profile/components/pinned-projects";
import ProfilePage, {
  ProfileSection,
  Unavailable,
} from "~/features/profile/components/profile-page";
import StarredProjectsSection, {
  parseStarredProjectSort,
} from "~/features/profile/components/starred-projects-section";
import {
  getAllProjects,
  getPinnedProjects,
  getStarredProjects,
} from "~/features/projects/api/project-service";
import { formatDate } from "~/features/projects/details-form-data";
import type { clientLoader as privateLoader } from "./private-layout";

export function meta() {
  return [{ title: "Your profile | Infracture" }];
}

// The profile still opens, and can be edited, when one of its lists is unavailable. The layout loader is
// the one that sends an expired session to the login.
export async function clientLoader(
  args?: Pick<Route.ClientLoaderArgs, "request">,
) {
  const url = args?.request ? new URL(args.request.url) : null;
  const q = url?.searchParams.get("q")?.trim() ?? "";
  const sort = parseStarredProjectSort(url?.searchParams.get("sort") ?? null);
  const [projects, pinned, activity, runs, starred, allStarred, followCounts] =
    await Promise.all([
      getAllProjects().catch(() => null),
      getPinnedProjects().catch(() => null),
      getOwnActivity().catch(() => null),
      getFinishedRuns({}, 1).then(
        ({ page }) => page.page.totalElements,
        () => null,
      ),
      getStarredProjects({ page: 0, q, sort }).catch(() => null),
      q ? getStarredProjects({ page: 0 }).catch(() => null) : null,
      getCurrentUser()
        .then((me) => getPublicProfile(me.username))
        .then((profile) => ({
          followersCount: profile.followersCount,
          followingCount: profile.followingCount,
        }))
        .catch(() => null),
    ]);
  const starredTotal = (q ? allStarred : starred)?.page.totalElements ?? null;
  return {
    projects,
    pinned,
    activity,
    runs,
    starred,
    starredTotal,
    followCounts,
    q,
    sort,
  };
}

export async function clientAction({
  request,
}: Pick<ClientActionFunctionArgs, "request">) {
  const form = await request.clone().formData();
  return form.get("intent") === PIN_PROJECTS
    ? savePinnedProjects(form)
    : accountAction({ request });
}

function Count({ total, noun }: Readonly<{ total: number; noun: string }>) {
  return (
    <>
      <strong className="font-semibold text-foreground tabular-nums">
        {total}
      </strong>{" "}
      {total === 1 ? noun : `${noun}s`}
    </>
  );
}

const action = buttonVariants({
  variant: "outline",
  size: "lg",
  className: "h-11 px-4 sm:h-10",
});

export default function AccountRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const {
    projects,
    pinned,
    activity,
    runs,
    starred,
    starredTotal,
    followCounts,
    q,
    sort,
  } = loaderData;
  const { user } = useRouteLoaderData<typeof privateLoader>(
    "routes/private-layout",
  )!;
  const [saved, setSaved] = useState(false);
  const published = projects?.filter(
    ({ visibility }) => visibility === "PUBLIC",
  );

  return (
    <ProfilePage
      user={user}
      followStats={
        followCounts && (
          <FollowCounts
            username={user.username}
            followersCount={followCounts.followersCount}
            followingCount={followCounts.followingCount}
            canOpenLists
          />
        )
      }
      facts={
        <>
          {projects && (
            <Link
              to="/projects"
              className="rounded-sm py-1 text-muted-foreground no-underline outline-offset-4 hover:text-foreground motion-safe:transition-colors"
            >
              <Count total={projects.length} noun="project" />
            </Link>
          )}
          {runs !== null && (
            <span className="py-1">
              <Count total={runs} noun="run" />
            </span>
          )}
          {starredTotal !== null && (
            <a
              href="#profile-starred"
              className="rounded-sm py-1 text-muted-foreground no-underline outline-offset-4 hover:text-foreground motion-safe:transition-colors"
            >
              <strong className="font-semibold text-foreground tabular-nums">
                {starredTotal}
              </strong>{" "}
              starred
            </a>
          )}
          <span className="py-1">Joined {formatDate(user.createdAt)}</span>
        </>
      }
      actions={
        <>
          <EditProfileDialog user={user} onSaved={setSaved} />
          <Link to="/account/settings" className={action}>
            <SettingsIcon data-icon="inline-start" />
            Settings
          </Link>
          {user.role === "ADMIN" && (
            <Link to="/admin/accounts" className={action}>
              <ShieldIcon data-icon="inline-start" />
              Admin panel
            </Link>
          )}
          <p role="status" className="w-full flex-none! type-body">
            {saved && (
              <span className="enter-soft flex items-center gap-1.5 pt-1">
                <CircleCheckIcon
                  aria-hidden="true"
                  className="size-4 text-healthy-text"
                />
                Profile saved
              </span>
            )}
          </p>
        </>
      }
    >
      {!user.emailVerified && (
        <Notice
          tone="warn"
          icon={TriangleAlertIcon}
          title="Email not verified"
          detail="Until you verify it, you can't reset a forgotten password."
          actions={
            <Link to="/account/verify-email" className={noticeAction}>
              Verify email
            </Link>
          }
          className="mb-8"
        />
      )}
      <ProfileSection
        id="profile-pinned"
        title="Pinned projects"
        aside={
          !!published?.length &&
          pinned && <PinProjectsDialog projects={published} pinned={pinned} />
        }
      >
        {!pinned ? (
          <Unavailable what="Your pinned projects" />
        ) : pinned.length > 0 ? (
          <PinnedProjects projects={pinned} own />
        ) : (
          <p className="type-body text-muted-foreground">
            {projects?.length === 0 ? (
              <>
                You have no projects yet.{" "}
                <Link
                  to="/projects"
                  className="rounded-sm text-foreground underline underline-offset-4"
                >
                  Create the first one
                </Link>{" "}
                and pin it here.
              </>
            ) : published?.length === 0 ? (
              <>
                Pinned projects are the first thing visitors see here.{" "}
                <Link
                  to="/projects"
                  className="rounded-sm text-foreground underline underline-offset-4"
                >
                  Publish a project
                </Link>{" "}
                to pin it.
              </>
            ) : (
              "Choose up to three public projects to show them first on your profile."
            )}
          </p>
        )}
      </ProfileSection>

      <ProfileSection
        id="profile-activity"
        title="Activity"
        aside={
          <span className="type-small text-muted-foreground">
            Visitors only see activity from public projects
          </span>
        }
      >
        {activity ? (
          <ActivityMap activity={activity} />
        ) : (
          <Unavailable what="Your activity" />
        )}
      </ProfileSection>

      <ProfileSection
        id="profile-starred"
        title="Starred projects"
        aside={
          <span className="type-small text-muted-foreground">
            Only visible to you
          </span>
        }
      >
        {starred ? (
          <StarredProjectsSection q={q} sort={sort} projects={starred} />
        ) : (
          <Unavailable what="Your starred projects" />
        )}
      </ProfileSection>
    </ProfilePage>
  );
}
