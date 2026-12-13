import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteAdminProject,
  deleteAdminProjectScenario,
  getAdminProject,
  getAdminProjectDeletions,
  getAdminProjects,
  getAdminProjectScenario,
  getAdminProjectScenarioDeletions,
  getAdminProjectScenarioGraph,
  getAdminProjectScenarios,
  unpublishAdminProject,
} from "~/features/admin/api/admin-project-service";
import { apiFetch } from "~/shared/api/api-fetch";

vi.mock("~/shared/api/api-fetch", () => ({
  apiFetch: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
});

describe("admin project service", () => {
  it("builds list queries with pagination, search, visibility and sort", async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      content: [],
      page: { size: 10, number: 0, totalElements: 0, totalPages: 0 },
    });

    await getAdminProjects();
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/admin/projects?page=0&size=10",
    );

    await getAdminProjects({
      page: 2,
      size: 20,
      q: "  cache  ",
      visibility: "PRIVATE",
      sort: "name",
    });
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/admin/projects?page=2&size=20&q=cache&visibility=PRIVATE&sort=name",
    );

    await getAdminProjects({
      q: "   ",
      visibility: "ALL",
      sort: "recent",
    });
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/admin/projects?page=0&size=10",
    );
  });

  it("calls the bounded admin project and scenario endpoints", async () => {
    vi.mocked(apiFetch).mockResolvedValue(undefined);

    await getAdminProject("5");
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/admin/projects/5");

    await unpublishAdminProject("5");
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/admin/projects/5/unpublish",
      { method: "POST" },
    );

    await deleteAdminProject("5");
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/admin/projects/5", {
      method: "DELETE",
    });

    await getAdminProjectDeletions();
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/admin/projects/deletions");

    await getAdminProjectScenarios("5", 1, 15);
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/admin/projects/5/scenarios?page=1&size=15",
    );

    await getAdminProjectScenario("5", "9");
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/admin/projects/5/scenarios/9",
    );

    await getAdminProjectScenarioGraph("5", "9");
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/admin/projects/5/scenarios/9/graph",
    );

    await deleteAdminProjectScenario("5", "9");
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/admin/projects/5/scenarios/9",
      { method: "DELETE" },
    );

    await getAdminProjectScenarioDeletions("5");
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/admin/projects/5/scenarios/deletions",
    );
  });
});
