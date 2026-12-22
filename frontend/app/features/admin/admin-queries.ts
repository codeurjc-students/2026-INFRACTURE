import type {
  AdminProjectSort,
  AdminProjectVisibilityFilter,
} from "~/features/admin/api/admin-project-service";
import type {
  AdminUserRoleFilter,
  AdminUserSort,
  AdminUserStatusFilter,
} from "~/features/admin/api/admin-user-service";

export function parseAdminUserSort(value: string | null): AdminUserSort {
  if (value === "name" || value === "username") {
    return value;
  }
  return "recent";
}

export function parseAdminUserRole(value: string | null): AdminUserRoleFilter {
  if (value === "USER" || value === "ADMIN") {
    return value;
  }
  return "ALL";
}

export function parseAdminUserStatus(
  value: string | null,
): AdminUserStatusFilter {
  if (value === "ACTIVE" || value === "INACTIVE") {
    return value;
  }
  return "ALL";
}

export function adminAccountsPath(
  q: string,
  role: AdminUserRoleFilter,
  status: AdminUserStatusFilter,
  sort: AdminUserSort,
) {
  const params = new URLSearchParams();
  const trimmed = q.trim();
  if (trimmed) {
    params.set("q", trimmed);
  }
  if (role !== "ALL") {
    params.set("role", role);
  }
  if (status !== "ALL") {
    params.set("status", status);
  }
  if (sort !== "recent") {
    params.set("sort", sort);
  }
  const search = params.toString();
  return search ? `/admin/accounts?${search}` : "/admin/accounts";
}

export function parseAdminProjectSort(value: string | null): AdminProjectSort {
  return value === "name" ? "name" : "recent";
}

export function parseAdminProjectVisibility(
  value: string | null,
): AdminProjectVisibilityFilter {
  if (value === "PRIVATE" || value === "PUBLIC") {
    return value;
  }
  return "ALL";
}

export function adminProjectsPath(
  q: string,
  visibility: AdminProjectVisibilityFilter,
  sort: AdminProjectSort,
) {
  const params = new URLSearchParams();
  const trimmed = q.trim();
  if (trimmed) {
    params.set("q", trimmed);
  }
  if (visibility !== "ALL") {
    params.set("visibility", visibility);
  }
  if (sort !== "recent") {
    params.set("sort", sort);
  }
  const search = params.toString();
  return search ? `/admin/projects?${search}` : "/admin/projects";
}
