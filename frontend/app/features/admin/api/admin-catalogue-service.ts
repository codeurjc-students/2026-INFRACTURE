import { apiFetch } from "~/shared/api/api-fetch";
import type { AdminComponentTemplateDTO } from "../model/AdminComponentTemplateDTO";

export interface UpdateAdminTemplateInput {
  name?: string;
  enabled?: boolean;
}

export function getAdminComponentTemplates(): Promise<
  AdminComponentTemplateDTO[]
> {
  return apiFetch<AdminComponentTemplateDTO[]>(
    "/api/v1/admin/component-templates",
  );
}

export function updateAdminComponentTemplate(
  key: string,
  input: UpdateAdminTemplateInput,
): Promise<AdminComponentTemplateDTO> {
  return apiFetch<AdminComponentTemplateDTO>(
    `/api/v1/admin/component-templates/${encodeURIComponent(key)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}
