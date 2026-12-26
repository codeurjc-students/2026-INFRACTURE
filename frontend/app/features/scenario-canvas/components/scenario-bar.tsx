import type { ReactNode } from "react";
import { Link } from "react-router";
import Logo from "~/components/logo";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";

// Style of the links in the canvas breadcrumb.
export const CRUMB_LINK =
  "active:text-foreground pointer-fine:hover:text-foreground motion-safe:transition-colors";

const VIEW_LINK =
  "rounded-md px-2.5 py-1 type-body text-muted-foreground no-underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-accent aria-[current=page]:text-foreground pointer-coarse:py-2 pointer-fine:hover:text-foreground";

// The top bar of a scenario: where it is, its views, and what can be done in the one on screen.
export default function ScenarioBar({
  project,
  scenario,
  switcher,
  view,
  live = false,
  note,
  children,
}: {
  project: Pick<ProjectDTO, "id" | "name">;
  scenario: Pick<ScenarioDTO, "id" | "name">;
  switcher?: ReactNode;
  view: "design" | "live" | "runs";
  // A run is going on, and it has a view of its own while it lasts.
  live?: boolean;
  note?: ReactNode;
  children?: ReactNode;
}) {
  const path = `/projects/${project.id}/scenarios/${scenario.id}`;
  return (
    <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-2 py-2 sm:gap-x-3 sm:px-3 lg:h-14 lg:flex-nowrap lg:py-0">
      <Link
        to="/"
        aria-label="Infracture home"
        className="grid size-9 shrink-0 place-items-center rounded-md text-foreground active:scale-[0.96] pointer-fine:hover:bg-accent motion-safe:transition-[background-color,scale] motion-safe:duration-150"
      >
        <Logo part="mark" className="h-[18px] w-auto" />
      </Link>
      <nav
        aria-label="Breadcrumb"
        className="flex min-w-0 items-center gap-3 max-sm:basis-40 max-sm:grow"
      >
        <ol className="flex min-w-0 items-center gap-1.5 text-sm max-sm:flex-col max-sm:items-start max-sm:gap-0">
          <li className="max-w-full min-w-12 truncate text-muted-foreground max-sm:text-xs">
            <Link to={`/projects/${project.id}`} className={CRUMB_LINK}>
              {project.name}
            </Link>
          </li>
          <li
            aria-hidden="true"
            className="text-muted-foreground/60 max-sm:hidden"
          >
            /
          </li>
          <li
            aria-current="page"
            className="flex max-w-full min-w-0 shrink-[0.1] items-center gap-0.5"
          >
            <h1
              title={scenario.name}
              className="truncate font-display text-[15px] leading-5 font-semibold"
            >
              {scenario.name}
            </h1>
            {switcher}
          </li>
        </ol>
      </nav>
      <nav aria-label="Scenario views" className="flex shrink-0 gap-1">
        <Link
          to={path}
          aria-current={view === "design" ? "page" : undefined}
          className={VIEW_LINK}
        >
          Design
        </Link>
        {live && (
          <Link
            to={`${path}/live`}
            aria-current={view === "live" ? "page" : undefined}
            className={VIEW_LINK}
          >
            <span aria-hidden="true" className="live-dot" />
            Live
          </Link>
        )}
        <Link
          to={`${path}/executions`}
          aria-current={view === "runs" ? "page" : undefined}
          className={VIEW_LINK}
        >
          Runs
        </Link>
      </nav>
      {note}
      {children}
    </header>
  );
}
