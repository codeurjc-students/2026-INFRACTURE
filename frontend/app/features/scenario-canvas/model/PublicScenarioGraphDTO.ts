import type { ComponentDTO } from "./ComponentDTO";
import type { ConnectionDTO } from "./ConnectionDTO";
import type { WorkloadDTO } from "./WorkloadDTO";

// Public read-only projection of a scenario graph, excluding private and execution data.
export interface PublicScenarioGraphDTO {
  revision: number;
  components: ComponentDTO[];
  connections: ConnectionDTO[];
  workload: WorkloadDTO | null;
}
