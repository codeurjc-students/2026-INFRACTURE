import type { Route } from "./+types/account";
import { CircleCheckIcon, PlusIcon, SettingsIcon, ShieldIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useRevalidator, useRouteLoaderData } from "react-router";
import AppHeader from "~/components/app-header";
import { Button, buttonVariants } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { accountAction } from "~/features/auth/account-action";
import EditProfileDialog from "~/features/auth/components/edit-profile-dialog";
import ProfileHeader from "~/features/auth/components/profile-header";
import { getExecutionHistory } from "~/features/execution-history/api/execution-history-service";
import ExecutionHistoryRow from "~/features/execution-history/components/execution-history-row";
import { getProjects } from "~/features/projects/api/project-service";
import { StackList } from "~/features/projects/components/project-stacks";
import { formatDate } from "~/features/projects/details-form-data";
import { loadProjectOverviews } from "~/features/projects/project-overview";
import type { clientLoader as privateLoader } from "./private-layout";

const SHOWN_PROJECTS = 6;
const SHOWN_RUNS = 3;

export function meta() {
  return [{ title: "Your profile | Infracture" }];
}

async function loadProjects() {
  const firstPage = getProjects();
  const [{ page }, latest] = await Promise.all([
    firstPage,
    loadProjectOverviews(async () =>
      (await firstPage).content.slice(0, SHOWN_PROJECTS),
    ),
  ]);
  return { page, latest };
}

// The profile still opens, and can be edited, when one of its lists is unavailable. The layout loader is
// the one that sends an expired session to the login.
export async function clientLoader() {
  const [projects, runs] = await Promise.all([
    loadProjects().catch(() => null),
    getExecutionHistory({}, 0, SHOWN_RUNS).catch(() => null),
  ]);
  return { projects, runs };
}

export const clientAction = accountAction;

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

function ProfileSection({
  id,
  title,
  more,
  children,
}: Readonly<{
  id: string;
  title: string;
  more?: ReactNode;
  children: ReactNode;
}>) {
  return (
    <section aria-labelledby={id} className="pt-14 sm:pt-20">
      <div className="flex items-baseline justify-between gap-4 pb-5">
        <h2 id={id} className="type-page-title">
          {title}
        </h2>
        {more}
      </div>
      {children}
    </section>
  );
}

function Unavailable({ what }: Readonly<{ what: string }>) {
  const revalidator = useRevalidator();
  const retrying = revalidator.state === "loading";

  return (
    <div role="alert" className="flex flex-col items-start gap-4">
      <p className="type-body text-muted-foreground">
        Your {what} could not be loaded. Try again in a moment.
      </p>
      <Button
        variant="outline"
        disabled={retrying}
        onClick={() => revalidator.revalidate()}
      >
        {retrying && <Spinner data-icon="inline-start" />}
        Try again
      </Button>
    </div>
  );
}

const moreLink =
  "rounded-sm type-body text-muted-foreground underline-offset-4 hover:text-foreground hover:underline";

export default function AccountRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { projects, runs } = loaderData;
  const { user } = useRouteLoaderData<typeof privateLoader>(
    "routes/private-layout",
  )!;
  const [saved, setSaved] = useState(false);

  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main className="pt-8 sm:pt-14">
          <ProfileHeader
            user={user}
            facts={
              <>
                {projects && (
                  <Fact
                    to="/projects"
                    total={projects.page.totalElements}
                    noun="project"
                  />
                )}
                {runs && (
                  <Fact
                    to="/history"
                    total={runs.page.totalElements}
                    noun="run"
                  />
                )}
                <span className="py-1">
                  Joined {formatDate(user.createdAt)}
                </span>
              </>
            }
            actions={
              <>
                <EditProfileDialog user={user} onSaved={setSaved} />
                <Link
                  to="/account/settings"
                  className={buttonVariants({
                    variant: "outline",
                    size: "lg",
                    className: "h-11 px-4 sm:h-10",
                  })}
                >
                  <SettingsIcon data-icon="inline-start" />
                  Settings
                </Link>
                {user.role === "ADMIN" && (
                  <Link
                    to="/admin/accounts"
                    className={buttonVariants({
                      variant: "outline",
                      size: "lg",
                      className: "h-11 px-4 sm:h-10",
                    })}
                  >
                    <ShieldIcon data-icon="inline-start" />
                    Admin panel
                  </Link>
                )}
              </>
            }
          />
          <p role="status" className="type-body">
            {saved && (
              <span className="enter-soft flex items-center gap-1.5 pt-5">
                <CircleCheckIcon
                  aria-hidden="true"
                  className="size-4 text-healthy-text"
                />
                Profile saved
              </span>
            )}
          </p>

          <ProfileSection
            id="profile-projects"
            title="Projects"
            more={
              projects &&
              projects.page.totalElements > SHOWN_PROJECTS && (
                <Link to="/projects" className={moreLink}>
                  See all {projects.page.totalElements}
                </Link>
              )
            }
          >
            {!projects ? (
              <Unavailable what="projects" />
            ) : projects.latest.length === 0 ? (
              <div className="flex flex-col items-start gap-5">
                <p className="max-w-[52ch] type-title text-muted-foreground">
                  What you build shows up here. Start with one service and break
                  it.
                </p>
                <Link
                  to="/projects/new"
                  className={buttonVariants({
                    size: "lg",
                    className: "h-11 px-4 sm:h-10",
                  })}
                >
                  <PlusIcon data-icon="inline-start" />
                  Create your first project
                </Link>
              </div>
            ) : (
              <StackList projects={projects.latest} inSection />
            )}
          </ProfileSection>

          {(!runs || runs.content.length > 0) && (
            <ProfileSection
              id="profile-runs"
              title="Latest runs"
              more={
                runs &&
                runs.page.totalElements > SHOWN_RUNS && (
                  <Link to="/history" className={moreLink}>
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
                <Unavailable what="runs" />
              )}
            </ProfileSection>
          )}
        </main>
      </div>
    </div>
  );
}
