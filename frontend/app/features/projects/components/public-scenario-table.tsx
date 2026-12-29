import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import { formatComponentType } from "~/features/scenario-canvas/components/component-icon";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import { disabledTemplateNames } from "../clone-scenario";
import type { ProjectDTO } from "../model/ProjectDTO";
import type { PublicScenarioDetail } from "../project-overview";
import ArchitectureSketch, { LoadMeter } from "./architecture-sketch";
import CloneScenarioTrigger from "./clone-scenario-trigger";
import EmptyCanvas from "./empty-canvas";

const PUBLIC_COLUMNS =
  "lg:grid-cols-[13rem_minmax(0,5fr)_minmax(0,4fr)_5.5rem]";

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

// What anyone sees of a published project: no runs and nothing to change, plus quick cloning per scenario.
export function PublicScenarioTable({
  project,
  scenarios,
  templates = null,
  signedIn = false,
}: {
  project: Pick<ProjectDTO, "id" | "name"> & {
    visibility?: ProjectDTO["visibility"];
  };
  scenarios: PublicScenarioDetail[];
  templates?: ComponentTemplateDTO[] | null;
  signedIn?: boolean;
}) {
  return (
    <ScenarioTableFrame scenarios={scenarios} columns={PUBLIC_COLUMNS}>
      {scenarios.map((detail) => (
        <ScenarioRow
          key={detail.scenario.id}
          detail={detail}
          to={`/discover/${project.id}/scenarios/${detail.scenario.id}`}
          columns={PUBLIC_COLUMNS}
        >
          <CloneScenarioTrigger
            mode="clone"
            sourceProject={project}
            sourceScenario={detail.scenario}
            sourceComponentCount={detail.graph?.components.length ?? 0}
            disabledTemplates={disabledTemplateNames(detail.graph, templates)}
            signedIn={signedIn}
            returnTo={`/discover/${project.id}`}
            compact
            className="relative z-10 col-start-3 row-start-1 justify-self-end lg:col-start-4"
          />
        </ScenarioRow>
      ))}
    </ScenarioTableFrame>
  );
}

export function ScenarioTableFrame({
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

export function ScenarioRow({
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
