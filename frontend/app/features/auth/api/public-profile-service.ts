import { apiFetch } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";
import type {
  FollowProfileDTO,
  FollowProfileItem,
  UserFollowDTO,
} from "../model/FollowDTO";
import type { PublicProfileDTO } from "../model/PublicProfileDTO";

const PUBLIC_USERS_API_PATH = "/api/v1/public/users";
const USERS_API_PATH = "/api/v1/users";

export function getPublicProfile(username: string): Promise<PublicProfileDTO> {
  return apiFetch<PublicProfileDTO>(
    `${PUBLIC_USERS_API_PATH}/${encodeURIComponent(username)}`,
  );
}

export function getUserFollow(username: string): Promise<UserFollowDTO> {
  return apiFetch<UserFollowDTO>(
    `${USERS_API_PATH}/${encodeURIComponent(username)}/follow`,
  );
}

export function followUser(username: string): Promise<UserFollowDTO> {
  return apiFetch<UserFollowDTO>(
    `${USERS_API_PATH}/${encodeURIComponent(username)}/follow`,
    { method: "PUT" },
  );
}

export function unfollowUser(username: string): Promise<UserFollowDTO> {
  return apiFetch<UserFollowDTO>(
    `${USERS_API_PATH}/${encodeURIComponent(username)}/follow`,
    { method: "DELETE" },
  );
}

function withUsernameId(
  page: PageDTO<FollowProfileDTO>,
): PageDTO<FollowProfileItem> {
  return {
    ...page,
    content: page.content.map((item) => ({ ...item, id: item.username })),
  };
}

export async function getPublicFollowers(
  username: string,
  page = 0,
  size = 20,
): Promise<PageDTO<FollowProfileItem>> {
  const data = await apiFetch<PageDTO<FollowProfileDTO>>(
    `${PUBLIC_USERS_API_PATH}/${encodeURIComponent(username)}/followers?page=${page}&size=${size}`,
  );
  return withUsernameId(data);
}

export async function getPublicFollowing(
  username: string,
  page = 0,
  size = 20,
): Promise<PageDTO<FollowProfileItem>> {
  const data = await apiFetch<PageDTO<FollowProfileDTO>>(
    `${PUBLIC_USERS_API_PATH}/${encodeURIComponent(username)}/following?page=${page}&size=${size}`,
  );
  return withUsernameId(data);
}
