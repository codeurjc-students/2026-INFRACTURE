import { apiFetch } from "~/shared/api/api-fetch";
import type { ActivityDTO } from "../model/ActivityDTO";

// The days are those of the person looking at their own profile.
export function getOwnActivity() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return apiFetch<ActivityDTO>(
    `/api/v1/users/me/activity?${new URLSearchParams({ zone })}`,
  );
}

export function getPublicActivity(username: string) {
  return apiFetch<ActivityDTO>(
    `/api/v1/public/users/${encodeURIComponent(username)}/activity`,
  );
}
