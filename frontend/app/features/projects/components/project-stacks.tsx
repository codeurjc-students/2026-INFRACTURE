import { GlobeIcon, PlusIcon } from "lucide-react";
import { useId, useState, type CSSProperties } from "react";
import { Link } from "react-router";
import { buttonVariants } from "~/components/ui/button";
import { byLastUse, type ProjectOverview } from "../project-overview";
import ProjectMenu from "./project-menu";
import { LastRun, wentWrong } from "./scenario-runs";
import "./project-stacks.css";

// Few enough projects to see at a glance need no search field.
const FILTER_FROM = 7;
// Sheets with a name when the pile opens, and how many edges it shows at most.
const NAMED = 3;
const MOST_SHEETS = 6;
const LABEL_HEIGHT = 32;
const EDGE = 6;

const contains = (text: string | null, query: string) =>
  (text ?? "").toLowerCase().includes(query.trim().toLowerCase());

const matches = ({ project, scenarios }: ProjectOverview, query: string) =>
  contains(project.name, query) ||
  contains(project.description, query) ||
  scenarios.some(({ scenario }) => contains(scenario.name, query));

// The sheets of the project being opened travel to their rows on its page, and back. Only one project
// can use these names at a time, so the list remembers the last one opened.
let opened: number | null = null;

export const TITLE_TRANSITION = "project-title";
export const sheetTransition = (scenarioId: number) =>
  `scenario-sheet-${scenarioId}`;

export default function ProjectStacks({
  projects,
}: {
  projects: ProjectOverview[];
}) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const shown = projects.filter((item) => matches(item, query));

  return (
    <>
      <div className="project-gutter flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <h1 className="type-headline">Projects</h1>
        <div className="flex items-center gap-2 max-sm:w-full">
          {projects.length >= FILTER_FROM && (
            <label htmlFor={searchId} className="block min-w-0 flex-1 sm:w-64">
              <span className="sr-only">Find a project or scenario</span>
              <input
                id={searchId}
                type="search"
                value={query}
                placeholder="Find a project or scenario"
                autoComplete="off"
                onChange={(event) => setQuery(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-11 pointer-coarse:text-base"
              />
            </label>
          )}
          <Link
            to="/projects/new"
            className={buttonVariants({
              className: "px-3 pointer-coarse:h-11",
            })}
          >
            <PlusIcon data-icon="inline-start" />
            New project
          </Link>
        </div>
      </div>
      {shown.length > 0 ? (
        <StackList projects={shown} query={query} />
      ) : (
        <p className="project-gutter pt-16 type-title text-muted-foreground">
          No project or scenario matches “{query}”.
        </p>
      )}
    </>
  );
}

// The piles on their board: across the whole window, or as wide as the section they are in.
export function StackList({
  projects,
  query = "",
  inSection = false,
}: {
  projects: ProjectOverview[];
  query?: string;
  inSection?: boolean;
}) {
  return (
    <ul
      aria-label="Your projects"
      data-in-section={inSection}
      className="project-stacks"
    >
      {projects.map((item) => (
        <Stack
          key={item.project.id}
          item={item}
          query={query}
          Heading={inSection ? "h3" : "h2"}
        />
      ))}
    </ul>
  );
}

// A project is a pile of sheets and every sheet is one of its scenarios. Pointing at the pile opens it,
// so any of the last ones is one click away.
function Stack({
  item,
  query,
  Heading,
}: {
  item: ProjectOverview;
  query: string;
  Heading: "h2" | "h3";
}) {
  const { project, scenarios } = item;
  const [travels, setTravels] = useState(opened === project.id);
  // A search that finds scenarios opens the pile on them.
  const found = query.trim()
    ? scenarios.filter(({ scenario }) => contains(scenario.name, query))
    : [];
  const named = (found.length > 0 ? found : scenarios).slice(0, NAMED);
  const plain = Math.min(scenarios.length, MOST_SHEETS) - named.length;
  const lastRun = scenarios
    .flatMap(({ runs }) => runs.slice(0, 1))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .at(0);

  return (
    <li>
      <article
        aria-label={project.name}
        data-open={found.length > 0}
        className="project-stack"
      >
        <div className="project-front">
          <div className="flex items-start gap-2">
            <Heading
              className="min-w-0 flex-1 font-display text-[1.375rem] leading-[1.12] font-[640] tracking-[-0.03em]"
              style={
                travels ? { viewTransitionName: TITLE_TRANSITION } : undefined
              }
            >
              <Link
                to={`/projects/${project.id}`}
                viewTransition
                onClick={() => {
                  opened = project.id;
                  setTravels(true);
                }}
                className="project-link"
              >
                <span className="line-clamp-2 [overflow-wrap:anywhere]">
                  {project.name}
                </span>
              </Link>
            </Heading>
            <ProjectMenu project={project} className="relative -mt-1 -mr-2" />
          </div>
          <div className="flex h-5 items-center justify-between gap-3 type-small text-muted-foreground">
            <span className="flex min-w-0 items-center gap-3.5">
              <span className="whitespace-nowrap">
                {scenarios.length === 0
                  ? "No scenarios yet"
                  : scenarios.length === 1
                    ? "1 scenario"
                    : `${scenarios.length} scenarios`}
              </span>
              {lastRun && wentWrong(lastRun) && (
                <LastRun run={lastRun} compact />
              )}
            </span>
            {project.visibility === "PUBLIC" && (
              <span title="Public">
                <GlobeIcon aria-hidden="true" className="size-4" />
                <span className="sr-only">Public</span>
              </span>
            )}
          </div>
        </div>
        {named.map(({ scenario, runs }, i) => (
          <Link
            key={scenario.id}
            to={`/projects/${project.id}/scenarios/${scenario.id}`}
            draggable={false}
            className="project-sheet"
            style={
              {
                "--n": i + 1,
                "--open": `${(i + 1) * LABEL_HEIGHT}px`,
                viewTransitionName: travels
                  ? sheetTransition(scenario.id)
                  : undefined,
              } as CSSProperties
            }
          >
            <span className="project-sheet-label">
              <span className="truncate">{scenario.name}</span>
              {wentWrong(runs[0]) && <LastRun run={runs[0]} compact />}
            </span>
          </Link>
        ))}
        {Array.from({ length: plain }, (_, i) => (
          <span
            key={i}
            aria-hidden="true"
            className="project-sheet"
            style={
              {
                "--n": named.length + i + 1,
                "--open": `${named.length * LABEL_HEIGHT + (i + 1) * EDGE}px`,
              } as CSSProperties
            }
          />
        ))}
      </article>
    </li>
  );
}

// The scenarios that have a named sheet in the list.
export function namedSheets(scenarios: Parameters<typeof byLastUse>[0]) {
  return new Set(
    byLastUse(scenarios)
      .slice(0, NAMED)
      .map(({ scenario }) => scenario.id),
  );
}
