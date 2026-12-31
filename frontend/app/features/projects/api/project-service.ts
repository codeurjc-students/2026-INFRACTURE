import { allPages, MAX_PAGE_SIZE } from "~/shared/api/all-pages";
import { apiFetch } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";
import type { PendingDeletionDTO } from "../model/PendingDeletionDTO";
import type {
  ProjectDTO,
  ProjectStarDTO,
  ProjectVisibility,
  PublicProjectSort,
  StarredProjectSort,
} from "../model/ProjectDTO";
import type { PublicProjectDTO } from "../model/PublicProjectDTO";
import type { SaveProjectDTO } from "../model/SaveProjectDTO";
import type { StarHistoryDTO } from "../model/StarHistoryDTO";

const API_PATH = "/api/v1/projects";
const PUBLIC_API_PATH = "/api/v1/public/projects";

export function getAllProjects(): Promise<ProjectDTO[]> {
  return allPages((page) =>
    apiFetch<PageDTO<ProjectDTO>>(
      `${API_PATH}?page=${page}&size=${MAX_PAGE_SIZE}`,
    ),
  );
}

export function getProject(id: string): Promise<ProjectDTO> {
  return apiFetch<ProjectDTO>(`${API_PATH}/${encodeURIComponent(id)}`);
}

export function createProject(project: SaveProjectDTO): Promise<ProjectDTO> {
  return apiFetch<ProjectDTO>(API_PATH, {
    method: "POST",
    body: JSON.stringify(project),
  });
}

export function updateProject(
  id: string,
  project: SaveProjectDTO,
): Promise<ProjectDTO> {
  return apiFetch<ProjectDTO>(`${API_PATH}/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(project),
  });
}

export function deleteProject(id: string): Promise<void> {
  return apiFetch<void>(`${API_PATH}/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function getProjectDeletions(): Promise<PendingDeletionDTO[]> {
  return apiFetch<PendingDeletionDTO[]>(`${API_PATH}/deletions`);
}

export function changeProjectVisibility(
  id: string,
  visibility: ProjectVisibility,
): Promise<ProjectDTO> {
  return apiFetch<ProjectDTO>(
    `${API_PATH}/${encodeURIComponent(id)}/visibility`,
    {
      method: "PUT",
      body: JSON.stringify({ visibility }),
    },
  );
}

export function selectProjectCoverScenario(
  id: string,
  scenarioId: number,
): Promise<ProjectDTO> {
  return apiFetch<ProjectDTO>(
    `${API_PATH}/${encodeURIComponent(id)}/cover-scenario`,
    {
      method: "PUT",
      body: JSON.stringify({ scenarioId }),
    },
  );
}

export function getPublicProjects(
  options: {
    page?: number;
    q?: string;
    author?: string;
    sort?: PublicProjectSort;
    blocks?: string[];
    following?: boolean;
  } = {},
): Promise<PageDTO<PublicProjectDTO>> {
  const params = new URLSearchParams();
  params.set("page", String(options.page ?? 0));
  const query = options.q?.trim();
  if (query) {
    params.set("q", query);
  }
  const author = options.author?.trim();
  if (author) {
    params.set("author", author);
  }
  if (options.sort) {
    params.set("sort", options.sort);
  }
  if (options.following) {
    params.set("following", "true");
  }
  options.blocks?.forEach((type) => params.append("blocks", type));
  return apiFetch<PageDTO<PublicProjectDTO>>(
    `${PUBLIC_API_PATH}?${params.toString()}`,
  );
}

// The projects an account shows first on its profile, in the order it chose.
export function getPinnedProjects(): Promise<ProjectDTO[]> {
  return apiFetch<ProjectDTO[]>(`${API_PATH}/pinned`);
}

export function pinProjects(projectIds: number[]): Promise<ProjectDTO[]> {
  return apiFetch<ProjectDTO[]>(`${API_PATH}/pinned`, {
    method: "PUT",
    body: JSON.stringify({ projectIds }),
  });
}

export function getPublicPinnedProjects(
  username: string,
): Promise<ProjectDTO[]> {
  return apiFetch<ProjectDTO[]>(
    `/api/v1/public/users/${encodeURIComponent(username)}/pinned-projects`,
  );
}

export function getPublicProject(id: string): Promise<ProjectDTO> {
  return apiFetch<ProjectDTO>(`${PUBLIC_API_PATH}/${encodeURIComponent(id)}`);
}

export function getPublicProjectStarHistory(
  id: string,
): Promise<StarHistoryDTO> {
  return apiFetch<StarHistoryDTO>(
    `${PUBLIC_API_PATH}/${encodeURIComponent(id)}/star-history`,
  );
}

export function getProjectStar(id: string): Promise<ProjectStarDTO> {
  return apiFetch<ProjectStarDTO>(`${API_PATH}/${encodeURIComponent(id)}/star`);
}

export function starProject(id: string): Promise<ProjectStarDTO> {
  return apiFetch<ProjectStarDTO>(
    `${API_PATH}/${encodeURIComponent(id)}/star`,
    { method: "PUT" },
  );
}

export function unstarProject(id: string): Promise<ProjectStarDTO> {
  return apiFetch<ProjectStarDTO>(
    `${API_PATH}/${encodeURIComponent(id)}/star`,
    { method: "DELETE" },
  );
}

export function getStarredProjects(
  options: {
    page?: number;
    q?: string;
    sort?: StarredProjectSort;
  } = {},
): Promise<PageDTO<PublicProjectDTO>> {
  const params = new URLSearchParams();
  params.set("page", String(options.page ?? 0));
  const query = options.q?.trim();
  if (query) {
    params.set("q", query);
  }
  if (options.sort) {
    params.set("sort", options.sort);
  }
  return apiFetch<PageDTO<PublicProjectDTO>>(
    `${API_PATH}/starred?${params.toString()}`,
  );
}
