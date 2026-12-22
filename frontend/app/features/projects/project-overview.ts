import { getExecutionHistory } from "~/features/execution-history/api/execution-history-service";
import type { ExecutionSummaryDTO } from "~/features/execution-history/model/ExecutionSummaryDTO";
import {
  getGraph,
  getPublicGraph,
} from "~/features/scenario-canvas/api/graph-service";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import { MAX_PAGE_SIZE } from "~/shared/api/all-pages";
import { HttpError } from "~/shared/api/api-fetch";
import { getAllProjects } from "./api/project-service";
import { getAllScenarios } from "./api/scenario-service";
import type { ProjectDTO } from "./model/ProjectDTO";
import type { ScenarioDTO } from "./model/ScenarioDTO";

export interface ScenarioOverview {
  scenario: ScenarioDTO;
  // Newest first. In the list, only those among the account's last hundred.
  runs: ExecutionSummaryDTO[];
}

export interface ProjectOverview {
  project: ProjectDTO;
  // The last one used comes first.
  scenarios: ScenarioOverview[];
  lastUsed: string;
}

// What could not be loaded is null: the rest of the row is still useful.
export interface PublicScenarioDetail {
  scenario: ScenarioDTO;
  graph: PublicScenarioGraphDTO | null;
}

export interface ScenarioDetail extends PublicScenarioDetail {
  runs: ExecutionSummaryDTO[] | null;
}

const RUNS_SHOWN = 10;

// When someone last worked on a scenario: its last change or its last run.
function lastUsed({ scenario, runs }: ScenarioOverview) {
  const run = runs.at(0)?.createdAt ?? "";
  return run > scenario.updatedAt ? run : scenario.updatedAt;
}

// A project deleted while the list loads has no scenarios to show.
async function scenariosOf(project: ProjectDTO) {
  try {
    return await getAllScenarios(String(project.id));
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return [];
    throw error;
  }
}

// The last project used comes first.
export async function loadProjectOverviews(): Promise<ProjectOverview[]> {
  const [projects, runs] = await Promise.all([
    getAllProjects(),
    // The list works without the results of the last runs.
    getExecutionHistory({}, 0, MAX_PAGE_SIZE).then(
      ({ content }) => content,
      () => [],
    ),
  ]);
  const overviews = await Promise.all(
    projects.map(async (project) => {
      const scenarios = (await scenariosOf(project))
        .map((scenario) => ({
          scenario,
          runs: runs.filter((run) => run.scenarioId === scenario.id),
        }))
        .sort((a, b) => lastUsed(b).localeCompare(lastUsed(a)));
      const used = scenarios.length > 0 ? lastUsed(scenarios[0]) : "";
      return {
        project,
        scenarios,
        lastUsed: used > project.updatedAt ? used : project.updatedAt,
      };
    }),
  );
  return overviews.sort((a, b) => b.lastUsed.localeCompare(a.lastUsed));
}

// Oldest first, so each scenario can be compared with the one it came after.
const byCreation = (scenarios: ScenarioDTO[]) =>
  [...scenarios].sort((a, b) => a.id - b.id);

export function loadPublicScenarioDetails(
  projectId: string,
  scenarios: ScenarioDTO[],
): Promise<PublicScenarioDetail[]> {
  return Promise.all(
    byCreation(scenarios).map(async (scenario) => ({
      scenario,
      graph: await getPublicGraph(projectId, String(scenario.id)).catch(
        () => null,
      ),
    })),
  );
}

export function loadScenarioDetails(
  projectId: string,
  scenarios: ScenarioDTO[],
): Promise<ScenarioDetail[]> {
  return Promise.all(
    byCreation(scenarios).map(async (scenario) => {
      const [graph, runs] = await Promise.all([
        getGraph(projectId, String(scenario.id)).catch(() => null),
        getExecutionHistory({ scenarioId: scenario.id }, 0, RUNS_SHOWN).then(
          ({ content }) => content,
          () => null,
        ),
      ]);
      return { scenario, graph, runs };
    }),
  );
}
