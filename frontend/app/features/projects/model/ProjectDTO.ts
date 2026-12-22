export type ProjectVisibility = "PRIVATE" | "PUBLIC";
export type PublicProjectSort = "recent" | "name" | "load";

export interface ProjectAuthorDTO {
  username: string;
  displayName: string;
}

export interface ProjectDTO {
  id: number;
  name: string;
  description: string | null;
  visibility: ProjectVisibility;
  publishedAt: string | null;
  coverScenarioId: number | null;
  coverUrl: string | null;
  author: ProjectAuthorDTO;
  createdAt: string;
  updatedAt: string;
}
