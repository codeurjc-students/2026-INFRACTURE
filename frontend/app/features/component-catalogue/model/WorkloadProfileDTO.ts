import type { ParameterContractDTO } from "./TemplateContractDTO";

// A load profile from GET /workload-profiles: its contract version, integer parameters with limits,
// the seed's range, the capabilities its target must offer, the values a new load starts with, and any
// cross-field sum rules (ADR 0016).
export interface WorkloadProfileDTO {
  name: string;
  version: number;
  parameters: ParameterContractDTO[];
  seed: ParameterContractDTO;
  requires: string[];
  initialParameters: Record<string, number>;
  parameterSums: { fields: string[]; target: number }[];
}
