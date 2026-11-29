import type { UserDTO } from "~/features/auth/model/UserDTO";
import { apiFetch } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

export type AdminUserSort = "recent" | "name" | "username";
export type AdminUserRoleFilter = "ALL" | "USER" | "ADMIN";
export type AdminUserStatusFilter = "ALL" | "ACTIVE" | "INACTIVE";

export function getAdminUsers(options: {
  page?: number;
  size?: number;
  q?: string;
  role?: AdminUserRoleFilter;
  status?: AdminUserStatusFilter;
  sort?: AdminUserSort;
} = {}): Promise<PageDTO<UserDTO>> {
  const params = new URLSearchParams({
    page: String(options.page ?? 0),
    size: String(options.size ?? 10),
  });
  const trimmed = options.q?.trim();
  if (trimmed) {
    params.set("q", trimmed);
  }
  if (options.role && options.role !== "ALL") {
    params.set("role", options.role);
  }
  if (options.status === "ACTIVE") {
    params.set("active", "true");
  } else if (options.status === "INACTIVE") {
    params.set("active", "false");
  }
  if (options.sort && options.sort !== "recent") {
    params.set("sort", options.sort);
  }
  return apiFetch<PageDTO<UserDTO>>(`/api/v1/admin/users?${params}`);
}

export function updateAdminUserDisplayName(
  userId: number,
  displayName: string,
): Promise<UserDTO> {
  return apiFetch<UserDTO>(`/api/v1/admin/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({ displayName }),
  });
}

export function removeAdminUserAvatar(userId: number): Promise<UserDTO> {
  return apiFetch<UserDTO>(`/api/v1/admin/users/${userId}/avatar`, {
    method: "DELETE",
  });
}
