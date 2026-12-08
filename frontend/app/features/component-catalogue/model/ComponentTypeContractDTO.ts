import type { TemplateContractDTO } from "./TemplateContractDTO";

export interface ComponentTypeContractDTO {
  type: string;
  version: number;
  profiles: TemplateContractDTO["profiles"];
}
