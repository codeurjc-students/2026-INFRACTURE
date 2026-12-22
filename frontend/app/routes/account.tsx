import type { Route } from "./+types/account";
import { CircleCheckIcon, SettingsIcon, ShieldIcon } from "lucide-react";
import { useState } from "react";
import {
  Link,
  useRouteLoaderData,
  type ClientActionFunctionArgs,
} from "react-router";
import { buttonVariants } from "~/components/ui/button";
import { accountAction } from "~/features/auth/account-action";
import EditProfileDialog from "~/features/auth/components/edit-profile-dialog";
import { getExecutionHistory } from "~/features/execution-history/api/execution-history-service";
import ExecutionHistoryRow from "~/features/execution-history/components/execution-history-row";
import { getOwnActivity } from "~/features/profile/api/activity-service";
import ActivityMap from "~/features/profile/components/activity-map";
import PinProjectsDialog, {
  PIN_PROJECTS,
  savePinnedProjects,
} from "~/features/profile/components/pin-projects-dialog";
import PinnedProjects from "~/features/profile/components/pinned-projects";
import ProfilePage, {
  ProfileSection,
  Unavailable,
} from "~/features/profile/components/profile-page";
import {
  getAllProjects,
  getPinnedProjects,
} from "~/features/projects/api/project-service";
import { formatDate } from "~/features/projects/details-form-data";
import type { clientLoader as privateLoader } from "./private-layout";

const SHOWN_RUNS = 3;

export function meta() {
  return [{ title: "Your profile | Infracture" }];
}

// The profile still opens, and can be edited, when one of its lists is unavailable. The layout loader is
// the one that sends an expired session to the login.
export async function clientLoader() {
  const [projects, pinned, activity, runs] = await Promise.all([
    getAllProjects().catch(() => null),
    getPinnedProjects().catch(() => null),
    getOwnActivity().catch(() => null),
    getExecutionHistory({}, 0, SHOWN_RUNS).catch(() => null),
  ]);
  return { projects, pinned, activity, runs };
}

export async function clientAction({
  request,
}: Pick<ClientActionFunctionArgs, "request">) {
  const form = await request.clone().formData();
  return form.get("intent") === PIN_PROJECTS
    ? savePinnedProjects(form)
    : accountAction({ request });
}

function Fact({
  to,
  total,
  noun,
}: Readonly<{ to: string; total: number; noun: string }>) {
  return (
    <Link
      to={to}
      className="rounded-sm py-1 text-muted-foreground no-underline outline-offset-4 hover:text-foreground motion-safe:transition-colors"
    >
      <strong className="font-semibold text-foreground tabular-nums">
        {total}
      </strong>{" "}
      {total === 1 ? noun : `${noun}s`}
    </Link>
  );
}

const quietLink =
  "rounded-sm type-body text-muted-foreground underline-offset-4 hover:text-foreground hover:underline";

const action = buttonVariants({
  variant: "outline",
  size: "lg",
  className: "h-11 px-4 sm:h-10",
});

export default function AccountRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { projects, pinned, activity, runs } = loaderData;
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
      facts={
        <>
          {projects && (
            <Fact to="/projects" total={projects.length} noun="project" />
          )}
          {runs && (
            <Fact to="/history" total={runs.page.totalElements} noun="run" />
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

      {(!runs || runs.content.length > 0) && (
        <ProfileSection
          id="profile-runs"
          title="Latest runs"
          aside={
            runs &&
            runs.page.totalElements > SHOWN_RUNS && (
              <Link to="/history" className={quietLink}>
                See all {runs.page.totalElements}
              </Link>
            )
          }
        >
          {runs ? (
            <ul>
              {runs.content.map((execution, _, shown) => (
                <li key={execution.id}>
                  <ExecutionHistoryRow
                    execution={execution}
                    longestSeconds={Math.max(
                      1,
                      ...shown.map((run) => run.durationSeconds ?? 0),
                    )}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <Unavailable what="Your runs" />
          )}
        </ProfileSection>
      )}
    </ProfilePage>
  );
}
