import { apiFetch } from "~/shared/api/api-fetch";
import type { PublicProfileDTO } from "../model/PublicProfileDTO";

const PUBLIC_USERS_API_PATH = "/api/v1/public/users";

export function getPublicProfile(username: string): Promise<PublicProfileDTO> {
  return apiFetch<PublicProfileDTO>(
    `${PUBLIC_USERS_API_PATH}/${encodeURIComponent(username)}`,
  );
}
