import type {
  AdminUserDTO,
  PendingAccountDeletionDTO,
} from "~/features/admin/model/AdminUserDTO";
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
} = {}): Promise<PageDTO<AdminUserDTO>> {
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
  return apiFetch<PageDTO<AdminUserDTO>>(`/api/v1/admin/users?${params}`);
}

export function getAdminUser(userId: number): Promise<AdminUserDTO> {
  return apiFetch<AdminUserDTO>(`/api/v1/admin/users/${userId}`);
}

export function updateAdminUserDisplayName(
  userId: number,
  displayName: string,
): Promise<AdminUserDTO> {
  return apiFetch<AdminUserDTO>(`/api/v1/admin/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({ displayName }),
  });
}

export function removeAdminUserAvatar(userId: number): Promise<AdminUserDTO> {
  return apiFetch<AdminUserDTO>(`/api/v1/admin/users/${userId}/avatar`, {
    method: "DELETE",
  });
}

export function deactivateAdminUser(userId: number): Promise<AdminUserDTO> {
  return apiFetch<AdminUserDTO>(`/api/v1/admin/users/${userId}/deactivate`, {
    method: "POST",
  });
}

export function reactivateAdminUser(userId: number): Promise<AdminUserDTO> {
  return apiFetch<AdminUserDTO>(`/api/v1/admin/users/${userId}/reactivate`, {
    method: "POST",
  });
}

export function deleteAdminUser(userId: number): Promise<void> {
  return apiFetch<void>(`/api/v1/admin/users/${userId}`, {
    method: "DELETE",
  });
}

export function getAdminUserDeletions(): Promise<PendingAccountDeletionDTO[]> {
  return apiFetch<PendingAccountDeletionDTO[]>("/api/v1/admin/users/deletions");
}
