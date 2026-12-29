export interface PublicProfileDTO {
  username: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  createdAt: string;
  followersCount: number;
  followingCount: number;
  followListsPublic: boolean;
}
