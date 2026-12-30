export type ProjectVisibility = "PRIVATE" | "PUBLIC";
export type PublicProjectSort = "recent" | "trending" | "name" | "load" | "stars";
export type StarredProjectSort = "starred" | "stars" | "name";

export interface ProjectStarDTO {
  starCount: number;
  starred: boolean;
}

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
  starCount: number;
  createdAt: string;
  updatedAt: string;
}
