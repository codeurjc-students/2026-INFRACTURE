import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import type { ProjectDTO } from "../model/ProjectDTO";
import type { PublicScenarioDetail, ScenarioDetail } from "../project-overview";
import { changesFrom, composition } from "../scenario-changes";
import ArchitectureSketch, { LoadMeter } from "./architecture-sketch";
import EmptyCanvas from "./empty-canvas";
import { namedSheets, sheetTransition } from "./project-stacks";
import ScenarioMenu from "./scenario-menu";
import { LastRun, RunColumns } from "./scenario-runs";

const COLUMNS = "lg:grid-cols-[13rem_minmax(0,5fr)_minmax(0,4fr)_11rem_2rem]";
const PUBLIC_COLUMNS = "lg:grid-cols-[13rem_minmax(0,5fr)_minmax(0,4fr)]";
// Two designs with little in common have no useful list of changes.
const MOST_CHANGES = 4;

// The scenarios in the order they were created, and what changed from each one to the next.
export default function ScenarioTable({
  project,
  scenarios,
}: {
  project: ProjectDTO;
  scenarios: ScenarioDetail[];
}) {
  const sheets = namedSheets(
    scenarios.map(({ scenario, runs }) => ({ scenario, runs: runs ?? [] })),
  );
  return (
    <Table scenarios={scenarios} columns={COLUMNS} lastColumn="Last runs">
      {scenarios.map((detail, i) => (
        <ScenarioRow
          key={detail.scenario.id}
          detail={detail}
          previous={i > 0 ? scenarios[i - 1].graph : null}
          to={`/projects/${project.id}/scenarios/${detail.scenario.id}`}
          columns={COLUMNS}
          travels={sheets.has(detail.scenario.id)}
        >
          <div className="col-start-2 flex flex-col gap-2 lg:col-start-4">
            {detail.runs && <RunColumns runs={detail.runs} />}
            {detail.runs?.[0] ? (
              <LastRun run={detail.runs[0]} />
            ) : (
              <span className="type-small text-muted-foreground">
                {detail.runs ? "Not run yet" : "Runs unavailable"}
              </span>
            )}
          </div>
          <ScenarioMenu
            project={project}
            scenario={detail.scenario}
            className="relative col-start-3 row-start-1 justify-self-end lg:col-start-5"
          />
        </ScenarioRow>
      ))}
    </Table>
  );
}

// What anyone sees of a published project: no runs and nothing to change.
export function PublicScenarioTable({
  projectId,
  scenarios,
}: {
  projectId: number;
  scenarios: PublicScenarioDetail[];
}) {
  return (
    <Table scenarios={scenarios} columns={PUBLIC_COLUMNS}>
      {scenarios.map((detail, i) => (
        <ScenarioRow
          key={detail.scenario.id}
          detail={detail}
          previous={i > 0 ? scenarios[i - 1].graph : null}
          to={`/discover/${projectId}/scenarios/${detail.scenario.id}`}
          columns={PUBLIC_COLUMNS}
        />
      ))}
    </Table>
  );
}

function Table({
  scenarios,
  columns,
  lastColumn,
  children,
}: {
  scenarios: PublicScenarioDetail[];
  columns: string;
  lastColumn?: string;
  children: ReactNode;
}) {
  return (
    <>
      <div
        aria-hidden="true"
        className={`hidden gap-x-8 border-b pb-2.5 type-small text-muted-foreground lg:grid ${columns}`}
      >
        <span className="col-span-2">
          {scenarios.length === 1
            ? "1 scenario"
            : `${scenarios.length} scenarios`}
        </span>
        <span className="truncate">
          {scenarios.length > 1 ? "Changed from the one above" : "Made of"}
        </span>
        {lastColumn && <span>{lastColumn}</span>}
      </div>
      <ul aria-label="Scenarios">{children}</ul>
    </>
  );
}

function ScenarioRow({
  detail: { scenario, graph },
  previous,
  to,
  columns,
  travels = false,
  children,
}: {
  detail: PublicScenarioDetail;
  // The design in the row above; the first row has none.
  previous: PublicScenarioGraphDTO | null;
  // It is one of the sheets of the list, which moves here when the project opens.
  travels?: boolean;
  to: string;
  columns: string;
  // The cells only the owner has.
  children?: ReactNode;
}) {
  const [live, setLive] = useState(false);

  return (
    <li
      style={
        travels
          ? { viewTransitionName: sheetTransition(scenario.id) }
          : undefined
      }
      onPointerEnter={() => setLive(true)}
      onPointerLeave={() => setLive(false)}
      onFocus={() => setLive(true)}
      onBlur={() => setLive(false)}
      className={`scenario-row relative grid grid-cols-[6.5rem_minmax(0,1fr)_2.5rem] items-center gap-x-4 gap-y-3 border-b py-4 lg:-mx-3 lg:gap-x-8 lg:px-3 ${columns} motion-safe:transition-colors pointer-fine:hover:bg-card`}
    >
      <div className="grid h-20 place-items-center lg:h-26">
        {graph && graph.components.length > 0 ? (
          <ArchitectureSketch
            graph={graph}
            compact
            live={live}
            zoom={0.55}
            className="max-h-full max-w-full"
          />
        ) : (
          graph && <EmptyCanvas className="max-h-full max-w-full" />
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="type-title font-[620] [overflow-wrap:anywhere]">
          <Link
            to={to}
            className="text-foreground no-underline outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
          >
            {scenario.name}
          </Link>
        </h3>
        {scenario.description && (
          <p className="line-clamp-2 type-body text-pretty text-muted-foreground">
            {scenario.description}
          </p>
        )}
        {graph && (
          <LoadMeter graph={graph} className="pt-1 text-muted-foreground" />
        )}
      </div>
      <div className="col-start-2 min-w-0 type-body lg:col-start-3">
        <Changes graph={graph} previous={previous} />
      </div>
      {children}
    </li>
  );
}

function Changes({
  graph,
  previous,
}: {
  graph: PublicScenarioGraphDTO | null;
  previous: PublicScenarioGraphDTO | null;
}) {
  if (!graph) {
    return <p className="text-muted-foreground">Design unavailable</p>;
  }
  const changes = previous ? changesFrom(previous, graph) : [];
  if (changes.length === 0 || changes.length > MOST_CHANGES) {
    return (
      <p className="text-pretty text-muted-foreground">{composition(graph)}</p>
    );
  }
  return (
    <ul className="flex flex-col gap-0.5">
      {changes.map((change) => (
        <li key={change}>{change}</li>
      ))}
    </ul>
  );
}
