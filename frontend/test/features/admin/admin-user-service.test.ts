import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deactivateAdminUser,
  deleteAdminUser,
  getAdminUser,
  getAdminUserDeletions,
  getAdminUsers,
  reactivateAdminUser,
  removeAdminUserAvatar,
  updateAdminUserDisplayName,
} from "~/features/admin/api/admin-user-service";
import { apiFetch } from "~/shared/api/api-fetch";

vi.mock("~/shared/api/api-fetch");

afterEach(() => {
  vi.clearAllMocks();
});

describe("admin user service", () => {
  it("builds default and filtered query strings for getAdminUsers", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ content: [], page: {} });

    await getAdminUsers();
    expect(apiFetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/users?page=0&size=10",
    );

    await getAdminUsers({
      page: 2,
      size: 20,
      q: "  alice  ",
      role: "ADMIN",
      status: "ACTIVE",
      sort: "name",
    });
    expect(apiFetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/users?page=2&size=20&q=alice&role=ADMIN&active=true&sort=name",
    );

    await getAdminUsers({
      q: "   ",
      role: "ALL",
      status: "INACTIVE",
      sort: "recent",
    });
    expect(apiFetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/users?page=0&size=10&active=false",
    );
  });

  it("loads a single account with getAdminUser", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ id: 7, active: false });

    await getAdminUser(7);
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/admin/users/7");
  });

  it("sends PATCH with displayName for updateAdminUserDisplayName", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ id: 7, displayName: "Alice" });

    await updateAdminUserDisplayName(7, "Alice");
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/admin/users/7", {
      method: "PATCH",
      body: JSON.stringify({ displayName: "Alice" }),
    });
  });

  it("sends DELETE for removeAdminUserAvatar", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ id: 7, avatarUrl: null });

    await removeAdminUserAvatar(7);
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/admin/users/7/avatar", {
      method: "DELETE",
    });
  });

  it("sends POST for deactivateAdminUser and reactivateAdminUser", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ id: 7, active: false });

    await deactivateAdminUser(7);
    expect(apiFetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/users/7/deactivate",
      { method: "POST" },
    );

    await reactivateAdminUser(7);
    expect(apiFetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/users/7/reactivate",
      { method: "POST" },
    );
  });

  it("sends DELETE for deleteAdminUser and GET for getAdminUserDeletions", async () => {
    vi.mocked(apiFetch).mockResolvedValue(undefined);

    await deleteAdminUser(7);
    expect(apiFetch).toHaveBeenLastCalledWith("/api/v1/admin/users/7", {
      method: "DELETE",
    });

    vi.mocked(apiFetch).mockResolvedValue([]);
    await getAdminUserDeletions();
    expect(apiFetch).toHaveBeenLastCalledWith("/api/v1/admin/users/deletions");
  });
});
