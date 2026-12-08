import type { ComponentConfigurationDTO } from "~/features/component-catalogue/model/ComponentConfigurationDTO";

export interface AdminComponentTemplateDTO {
  key: string;
  name: string;
  type: string;
  enabled: boolean;
  initialConfiguration: ComponentConfigurationDTO;
}
