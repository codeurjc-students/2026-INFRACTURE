import type { ProjectDTO } from "../model/ProjectDTO";
import type { ShownScenarioDTO } from "../model/PublicProjectDTO";

// Says which scenario is drawn when it is not the cover, so a result explains why it is there.
export default function FoundScenario({
  project,
  scenario,
}: {
  project: ProjectDTO;
  scenario: ShownScenarioDTO | null | undefined;
}) {
  if (!scenario || scenario.id === project.coverScenarioId) return null;
  return (
    <span className="truncate type-small text-muted-foreground">
      Scenario · <span className="text-foreground">{scenario.name}</span>
    </span>
  );
}
