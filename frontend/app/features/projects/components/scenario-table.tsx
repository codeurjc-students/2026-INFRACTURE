import { Link } from "react-router";
import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import { runPath } from "~/features/execution-history/components/run-list";
import type { ProjectDTO } from "../model/ProjectDTO";
import type { ScenarioDetail } from "../project-overview";
import {
  PublicScenarioTable,
  ScenarioRow,
  ScenarioTableFrame,
} from "./public-scenario-table";
import ScenarioMenu from "./scenario-menu";
import { LastRun, RunColumns } from "./scenario-runs";

export { PublicScenarioTable };

const COLUMNS = "lg:grid-cols-[13rem_minmax(0,5fr)_minmax(0,4fr)_11rem_2rem]";

// The scenarios in the order they were created, and what each one is made of.
export default function ScenarioTable({
  project,
  scenarios,
  templates = null,
}: {
  project: ProjectDTO;
  scenarios: ScenarioDetail[];
  templates?: ComponentTemplateDTO[] | null;
}) {
  return (
    <ScenarioTableFrame
      scenarios={scenarios}
      columns={COLUMNS}
      lastColumn="Last runs"
    >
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
            graph={detail.graph}
            templates={templates}
            className="relative col-start-3 row-start-1 justify-self-end lg:col-start-5"
          />
        </ScenarioRow>
      ))}
    </ScenarioTableFrame>
  );
}
