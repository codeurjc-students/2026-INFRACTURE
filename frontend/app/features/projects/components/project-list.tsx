import { GlobeIcon, PlusIcon } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Link } from "react-router";
import { buttonVariants } from "~/components/ui/button";
import { getGraph } from "~/features/scenario-canvas/api/graph-service";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import { formatUpdated } from "../details-form-data";
import type { ProjectOverview } from "../project-overview";
import ProjectBlock, { lastRunFailed, MOST_BUILDINGS } from "./project-block";
import ProjectMenu from "./project-menu";
import "./project-list.css";

// Few enough projects to see at a glance need no search field.
const FILTER_FROM = 7;
// A pointer crossing the list on its way somewhere else does not change the drawing.
const REST_MS = 80;

// The name of the project being opened travels to its page, and back. Only one project can use it at a time,
// so the list remembers the last one opened.
export const TITLE_TRANSITION = "project-title";
let opened: number | null = null;

const contains = (text: string | null, query: string) =>
  (text ?? "").toLowerCase().includes(query);

interface Found {
  item: ProjectOverview;
  // The scenario that made the search find this project.
  scenario?: string;
}

type Designs = (PublicScenarioGraphDTO | null)[];

// The designs of a project are read the first time its block is shown.
function useDesigns(item: ProjectOverview | undefined) {
  const [loaded, setLoaded] = useState<Record<string, Designs>>({});
  const projectId = String(item?.project.id);
  const ids = (item?.scenarios ?? [])
    .slice(0, MOST_BUILDINGS)
    .map(({ scenario }) => String(scenario.id));
  const key = [projectId, ...ids].join();
  const missing = ids.length > 0 && !loaded[key];
  useEffect(() => {
    if (!missing) return;
    void Promise.all(
      ids.map((id) => getGraph(projectId, id).catch(() => null)),
    ).then((designs) => setLoaded((all) => ({ ...all, [key]: designs })));
  }, [key, missing]);
  return loaded[key];
}

export default function ProjectList({
  projects,
}: {
  projects: ProjectOverview[];
}) {
  const searchId = useId();
  const [search, setSearch] = useState("");
  const [chosenId, setChosenId] = useState<number | null>(null);
  const [travelling, setTravelling] = useState(opened);
  // Someone going through the list with the keyboard gets each drawing at once.
  const [still, setStill] = useState(false);
  const rest = useRef<number>(undefined);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => () => window.clearTimeout(rest.current), []);

  const query = search.trim().toLowerCase();
  const shown = projects.flatMap((item): Found[] => {
    const { name, description } = item.project;
    if (contains(name, query) || contains(description, query)) {
      return [{ item }];
    }
    const match = item.scenarios.find(({ scenario }) =>
      contains(scenario.name, query),
    );
    return match ? [{ item, scenario: match.scenario.name }] : [];
  });
  const chosen = (
    shown.find(({ item }) => item.project.id === chosenId) ?? shown.at(0)
  )?.item;
  const designs = useDesigns(chosen);
  const failed = chosen?.scenarios.filter(lastRunFailed) ?? [];

  function choose(id: number, atOnce: boolean) {
    window.clearTimeout(rest.current);
    setStill(atOnce);
    setChosenId(id);
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const links = [
      ...(list.current?.querySelectorAll<HTMLElement>(".project-link") ?? []),
    ];
    const index = links.indexOf(event.target as HTMLElement);
    if (!step || index < 0) return;
    event.preventDefault();
    links[index + step]?.focus();
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <h1 className="type-headline">Projects</h1>
        <div className="flex items-center gap-2 max-sm:w-full">
          {projects.length >= FILTER_FROM && (
            <label htmlFor={searchId} className="block min-w-0 flex-1 sm:w-64">
              <span className="sr-only">Find a project or scenario</span>
              <input
                id={searchId}
                type="search"
                value={search}
                placeholder="Find a project or scenario"
                autoComplete="off"
                onChange={(event) => setSearch(event.target.value)}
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
      {chosen ? (
        <div className="project-list">
          <ul ref={list} aria-label="Your projects" onKeyDown={onKeyDown}>
            {shown.map(({ item, scenario }) => (
              <Row
                key={item.project.id}
                item={item}
                found={scenario}
                chosen={item === chosen}
                travels={item.project.id === travelling}
                onOpen={() => {
                  opened = item.project.id;
                  setTravelling(opened);
                }}
                onRest={() => {
                  window.clearTimeout(rest.current);
                  rest.current = window.setTimeout(
                    () => choose(item.project.id, false),
                    REST_MS,
                  );
                }}
                onLeave={() => window.clearTimeout(rest.current)}
                onFocus={() => choose(item.project.id, true)}
              />
            ))}
          </ul>
          <div className="project-stage">
            {/* The row already opens the project for a keyboard or a screen reader. */}
            <Link
              key={chosen.project.id}
              to={`/projects/${chosen.project.id}`}
              tabIndex={-1}
              aria-hidden="true"
              draggable={false}
              data-still={still}
              className="project-block"
            >
              <ProjectBlock scenarios={chosen.scenarios} designs={designs} />
            </Link>
            <p className="project-about">
              {chosen.project.description ??
                chosen.scenarios.map(({ scenario }) => scenario.name).join(", ")}
            </p>
            {chosen.scenarios.length > MOST_BUILDINGS && (
              <p className="project-note">
                {`The ${MOST_BUILDINGS} scenarios used last, of ${chosen.scenarios.length}`}
              </p>
            )}
            {failed.length > 0 && (
              <p className="project-note project-failed">
                {failed.length === 1
                  ? `The last run of ${failed[0].scenario.name} failed`
                  : `The last run of ${failed.length} scenarios failed`}
              </p>
            )}
          </div>
        </div>
      ) : (
        <p className="pt-16 type-title text-muted-foreground">
          No project or scenario matches “{search}”.
        </p>
      )}
    </>
  );
}

function Row({
  item: { project, scenarios, lastUsed },
  found,
  chosen,
  travels,
  onOpen,
  onRest,
  onLeave,
  onFocus,
}: {
  item: ProjectOverview;
  found: string | undefined;
  chosen: boolean;
  travels: boolean;
  onOpen: () => void;
  onRest: () => void;
  onLeave: () => void;
  onFocus: () => void;
}) {
  const total = scenarios.length;

  return (
    <li
      data-chosen={chosen}
      className="project-row"
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") onRest();
      }}
      onPointerLeave={onLeave}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <h2
          className="min-w-0 truncate text-[1.125rem] leading-[1.35] font-[600] tracking-[-0.015em]"
          style={travels ? { viewTransitionName: TITLE_TRANSITION } : undefined}
        >
          <Link
            to={`/projects/${project.id}`}
            viewTransition
            className="project-link"
            onFocus={onFocus}
            onClick={onOpen}
          >
            {project.name}
          </Link>
        </h2>
        {project.visibility === "PUBLIC" && (
          <span title="Public" className="text-muted-foreground">
            <GlobeIcon aria-hidden="true" className="size-4" />
            <span className="sr-only">Public</span>
          </span>
        )}
      </div>
      <span className="project-count">
        {found ??
          (total === 0
            ? "No scenarios yet"
            : `${total} ${total === 1 ? "scenario" : "scenarios"}`)}
      </span>
      <time dateTime={lastUsed} className="project-used">
        {formatUpdated(lastUsed)}
      </time>
      <ProjectMenu project={project} className="project-more relative" />
    </li>
  );
}
