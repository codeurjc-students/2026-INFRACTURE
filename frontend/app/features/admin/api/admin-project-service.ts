import type {
  AdminPendingProjectDeletionDTO,
  AdminProjectDTO,
} from "~/features/admin/model/AdminProjectDTO";
import type { PendingDeletionDTO } from "~/features/projects/model/PendingDeletionDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import { apiFetch } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

export type AdminProjectSort = "recent" | "name";
export type AdminProjectVisibilityFilter = "ALL" | "PRIVATE" | "PUBLIC";

export function getAdminProjects(
  options: {
    page?: number;
    size?: number;
    q?: string;
    visibility?: AdminProjectVisibilityFilter;
    sort?: AdminProjectSort;
  } = {},
): Promise<PageDTO<AdminProjectDTO>> {
  const params = new URLSearchParams({
    page: String(options.page ?? 0),
    size: String(options.size ?? 10),
  });
  const trimmed = options.q?.trim();
  if (trimmed) {
    params.set("q", trimmed);
  }
  if (options.visibility && options.visibility !== "ALL") {
    params.set("visibility", options.visibility);
  }
  if (options.sort && options.sort !== "recent") {
    params.set("sort", options.sort);
  }
  return apiFetch<PageDTO<AdminProjectDTO>>(
    `/api/v1/admin/projects?${params}`,
  );
}

export function getAdminProject(projectId: string): Promise<AdminProjectDTO> {
  return apiFetch<AdminProjectDTO>(`/api/v1/admin/projects/${projectId}`);
}

export function unpublishAdminProject(
  projectId: string,
): Promise<AdminProjectDTO> {
  return apiFetch<AdminProjectDTO>(
    `/api/v1/admin/projects/${projectId}/unpublish`,
    { method: "POST" },
  );
}

export function deleteAdminProject(projectId: string): Promise<void> {
  return apiFetch<void>(`/api/v1/admin/projects/${projectId}`, {
    method: "DELETE",
  });
}

export function getAdminProjectDeletions(): Promise<
  AdminPendingProjectDeletionDTO[]
> {
  return apiFetch<AdminPendingProjectDeletionDTO[]>(
    "/api/v1/admin/projects/deletions",
  );
}

export function getAdminProjectScenarios(
  projectId: string,
  page = 0,
  size = 10,
): Promise<PageDTO<ScenarioDTO>> {
  return apiFetch<PageDTO<ScenarioDTO>>(
    `/api/v1/admin/projects/${projectId}/scenarios?page=${page}&size=${size}`,
  );
}

export function getAdminProjectScenario(
  projectId: string,
  scenarioId: string,
): Promise<ScenarioDTO> {
  return apiFetch<ScenarioDTO>(
    `/api/v1/admin/projects/${projectId}/scenarios/${scenarioId}`,
  );
}

export function getAdminProjectScenarioGraph(
  projectId: string,
  scenarioId: string,
): Promise<PublicScenarioGraphDTO> {
  return apiFetch<PublicScenarioGraphDTO>(
    `/api/v1/admin/projects/${projectId}/scenarios/${scenarioId}/graph`,
  );
}

export function deleteAdminProjectScenario(
  projectId: string,
  scenarioId: string,
): Promise<void> {
  return apiFetch<void>(
    `/api/v1/admin/projects/${projectId}/scenarios/${scenarioId}`,
    { method: "DELETE" },
  );
}

export function getAdminProjectScenarioDeletions(
  projectId: string,
): Promise<PendingDeletionDTO[]> {
  return apiFetch<PendingDeletionDTO[]>(
    `/api/v1/admin/projects/${projectId}/scenarios/deletions`,
  );
}
