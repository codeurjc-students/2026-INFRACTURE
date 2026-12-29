export interface UserFollowDTO {
  followersCount: number;
  following: boolean;
}

export interface FollowProfileDTO {
  username: string;
  displayName: string;
  avatarUrl: string | null;
  following: boolean;
}

export interface FollowProfileItem extends FollowProfileDTO {
  id: string;
}
