import type { ProjectDTO } from "./ProjectDTO";

export interface ShownScenarioDTO {
  id: number;
  name: string;
}

// A published project as a search finds it, with the scenario to draw. It may not be its cover.
export interface PublicProjectDTO extends ProjectDTO {
  shownScenario: ShownScenarioDTO | null;
  recentStarCount: number;
}
