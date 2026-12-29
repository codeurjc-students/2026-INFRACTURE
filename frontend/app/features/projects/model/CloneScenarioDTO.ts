import type { ScenarioDTO } from "./ScenarioDTO";

export interface CloneScenarioRequestDTO {
  targetProjectId?: number | null;
  newProjectName?: string | null;
  newProjectDescription?: string | null;
  name: string;
  description?: string | null;
}

export interface ClonedScenarioDTO {
  projectId: number;
  scenario: ScenarioDTO;
}
