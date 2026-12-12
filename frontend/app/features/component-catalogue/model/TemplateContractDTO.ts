export interface ParameterContractDTO {
  name: string;
  label: string;
  unit: string | null;
  description: string;
  min: number;
  max: number;
  defaultValue: number;
}

// What a node type accepts: its profiles, each with parameters, outgoing ports and offered capabilities.
export interface TemplateContractDTO {
  version: number;
  profiles: {
    name: string;
    parameters: ParameterContractDTO[];
    // A port connects to nodes that offer one of the capabilities it accepts.
    ports: {
      name: string;
      label: string;
      accepts: string[];
      min: number;
      max: number;
      forwardsCapabilities: boolean;
    }[];
    capabilities: string[];
  }[];
}
