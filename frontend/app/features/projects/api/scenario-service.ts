import { allPages, MAX_PAGE_SIZE } from "~/shared/api/all-pages";
import { apiFetch } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";
import type {
  ClonedScenarioDTO,
  CloneScenarioRequestDTO,
} from "../model/CloneScenarioDTO";
import type { PendingDeletionDTO } from "../model/PendingDeletionDTO";
import type { SaveScenarioDTO } from "../model/SaveScenarioDTO";
import type { ScenarioDTO } from "../model/ScenarioDTO";

function scenariosPath(projectId: string) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/scenarios`;
}

function publicScenariosPath(projectId: string) {
  return `/api/v1/public/projects/${encodeURIComponent(projectId)}/scenarios`;
}

export function getAllScenarios(projectId: string): Promise<ScenarioDTO[]> {
  return allPages((page) =>
    apiFetch<PageDTO<ScenarioDTO>>(
      `${scenariosPath(projectId)}?page=${page}&size=${MAX_PAGE_SIZE}`,
    ),
  );
}

export function getScenario(
  projectId: string,
  id: string,
): Promise<ScenarioDTO> {
  return apiFetch<ScenarioDTO>(
    `${scenariosPath(projectId)}/${encodeURIComponent(id)}`,
  );
}

export function createScenario(
  projectId: string,
  scenario: SaveScenarioDTO,
): Promise<ScenarioDTO> {
  return apiFetch<ScenarioDTO>(scenariosPath(projectId), {
    method: "POST",
    body: JSON.stringify(scenario),
  });
}

export function updateScenario(
  projectId: string,
  id: string,
  scenario: SaveScenarioDTO,
): Promise<ScenarioDTO> {
  return apiFetch<ScenarioDTO>(
    `${scenariosPath(projectId)}/${encodeURIComponent(id)}`,
    { method: "PUT", body: JSON.stringify(scenario) },
  );
}

export function deleteScenario(projectId: string, id: string): Promise<void> {
  return apiFetch<void>(
    `${scenariosPath(projectId)}/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

export function getScenarioDeletions(
  projectId: string,
): Promise<PendingDeletionDTO[]> {
  return apiFetch<PendingDeletionDTO[]>(
    `${scenariosPath(projectId)}/deletions`,
  );
}

export function getPublicScenarios(
  projectId: string,
  page = 0,
): Promise<PageDTO<ScenarioDTO>> {
  return apiFetch<PageDTO<ScenarioDTO>>(
    `${publicScenariosPath(projectId)}?page=${page}`,
  );
}

export function getAllPublicScenarios(
  projectId: string,
): Promise<ScenarioDTO[]> {
  return allPages((page) =>
    apiFetch<PageDTO<ScenarioDTO>>(
      `${publicScenariosPath(projectId)}?page=${page}&size=${MAX_PAGE_SIZE}`,
    ),
  );
}

export function getPublicScenario(
  projectId: string,
  id: string,
): Promise<ScenarioDTO> {
  return apiFetch<ScenarioDTO>(
    `${publicScenariosPath(projectId)}/${encodeURIComponent(id)}`,
  );
}

export function cloneScenario(
  projectId: string,
  id: string,
  payload: CloneScenarioRequestDTO,
): Promise<ClonedScenarioDTO> {
  return apiFetch<ClonedScenarioDTO>(
    `${scenariosPath(projectId)}/${encodeURIComponent(id)}/clone`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}
