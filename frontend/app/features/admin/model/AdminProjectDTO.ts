import type { ProjectVisibility } from "~/features/projects/model/ProjectDTO";

export interface AdminProjectOwnerDTO {
  id: number;
  username: string;
  displayName: string;
  active: boolean;
}

export interface AdminProjectDTO {
  id: number;
  name: string;
  description: string | null;
  visibility: ProjectVisibility;
  publishedAt: string | null;
  coverScenarioId: number | null;
  coverUrl: string | null;
  owner: AdminProjectOwnerDTO;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPendingProjectDeletionDTO {
  id: number;
  name: string;
  ownerUsername: string;
  error: string | null;
}
