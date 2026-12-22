import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { runPath } from "~/features/execution-history/components/run-list";
import { formatComponentType } from "~/features/scenario-canvas/components/component-icon";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import type { ProjectDTO } from "../model/ProjectDTO";
import type { PublicScenarioDetail, ScenarioDetail } from "../project-overview";
import ArchitectureSketch, { LoadMeter } from "./architecture-sketch";
import EmptyCanvas from "./empty-canvas";
import ScenarioMenu from "./scenario-menu";
import { LastRun, RunColumns } from "./scenario-runs";

const COLUMNS = "lg:grid-cols-[13rem_minmax(0,5fr)_minmax(0,4fr)_11rem_2rem]";
const PUBLIC_COLUMNS = "lg:grid-cols-[13rem_minmax(0,5fr)_minmax(0,4fr)]";

// The components of a design, such as "2 × HTTP Service, Redis".
function composition({ components }: PublicScenarioGraphDTO) {
  if (components.length === 0) return "Empty canvas";
  const counts = new Map<string, number>();
  for (const { type } of components)
    counts.set(type, (counts.get(type) ?? 0) + 1);
  return [...counts]
    .map(([type, count]) =>
      count === 1
        ? formatComponentType(type)
        : `${count}\u00a0×\u00a0${formatComponentType(type)}`,
    )
    .join(", ");
}

// The scenarios in the order they were created, and what each one is made of.
export default function ScenarioTable({
  project,
  scenarios,
}: {
  project: ProjectDTO;
  scenarios: ScenarioDetail[];
}) {
  return (
    <Table scenarios={scenarios} columns={COLUMNS} lastColumn="Last runs">
      {scenarios.map((detail) => (
        <ScenarioRow
          key={detail.scenario.id}
          detail={detail}
          to={`/projects/${project.id}/scenarios/${detail.scenario.id}`}
          columns={COLUMNS}
        >
          <div className="col-start-2 flex flex-col gap-2 lg:col-start-4">
            {detail.runs?.[0] ? (
              <Link
                to={runPath(detail.runs[0])}
                className="relative -m-1.5 flex w-fit flex-col gap-2 rounded-md p-1.5 no-underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-fine:hover:bg-accent"
              >
                <RunColumns runs={detail.runs} />
                <LastRun run={detail.runs[0]} />
              </Link>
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
      {scenarios.map((detail) => (
        <ScenarioRow
          key={detail.scenario.id}
          detail={detail}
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
        <span>Made of</span>
        {lastColumn && <span>{lastColumn}</span>}
      </div>
      <ul aria-label="Scenarios">{children}</ul>
    </>
  );
}

function ScenarioRow({
  detail: { scenario, graph },
  to,
  columns,
  children,
}: {
  detail: PublicScenarioDetail;
  to: string;
  columns: string;
  // The cells only the owner has.
  children?: ReactNode;
}) {
  const [live, setLive] = useState(false);

  return (
    <li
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
      <p className="col-start-2 min-w-0 type-body text-pretty text-muted-foreground lg:col-start-3">
        {graph ? composition(graph) : "Design unavailable"}
      </p>
      {children}
    </li>
  );
}
