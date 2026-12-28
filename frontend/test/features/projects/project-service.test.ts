import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  changeProjectVisibility,
  createProject,
  getAllProjects,
  getPinnedProjects,
  getProject,
  getProjectStar,
  getPublicPinnedProjects,
  getPublicProject,
  getPublicProjects,
  getStarredProjects,
  pinProjects,
  selectProjectCoverScenario,
  starProject,
  unstarProject,
  updateProject,
} from "~/features/projects/api/project-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import { HttpError } from "~/shared/api/api-fetch";

const project: ProjectDTO = {
  id: 7,
  name: "Cache lab",
  description: "Redis in front of PostgreSQL.",
  visibility: "PRIVATE",
  publishedAt: null,
  coverScenarioId: null,
  coverUrl: null,
  author: {
    username: "alice",
    displayName: "Alice",
  },
  starCount: 0,
  createdAt: "2026-10-20T10:00:00Z",
  updatedAt: "2026-10-20T10:00:00Z",
};

const publicProject: ProjectDTO = {
  ...project,
  visibility: "PUBLIC",
  publishedAt: "2026-10-21T10:00:00Z",
  updatedAt: "2026-10-21T10:00:00Z",
};

const details = {
  name: "Cache lab",
  description: "Redis in front of PostgreSQL.",
};

function requestOf(fetch: ReturnType<typeof vi.fn>) {
  const [path, init = {}] = fetch.mock.calls[0] as [string, RequestInit?];
  return { path, method: init.method ?? "GET", body: init.body };
}

beforeEach(() => {
  document.cookie = "XSRF-TOKEN=token-123";
});

afterEach(() => {
  document.cookie = "XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  vi.unstubAllGlobals();
});

describe("project service", () => {
  it("reads an account without projects in one request", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(
      Response.json({
        content: [],
        page: { size: 100, totalElements: 0, totalPages: 0, number: 0 },
      }),
    );
    vi.stubGlobal("fetch", fetch);

    await expect(getAllProjects()).resolves.toEqual([]);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(requestOf(fetch).path).toBe("/api/v1/projects?page=0&size=100");
  });

  it("reads one project by its id", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(project));
    vi.stubGlobal("fetch", fetch);

    await expect(getProject("7")).resolves.toEqual(project);

    expect(requestOf(fetch).path).toBe("/api/v1/projects/7");
  });

  it("creates a project with its name and description", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json(project, { status: 201 }));
    vi.stubGlobal("fetch", fetch);

    await expect(createProject(details)).resolves.toEqual(project);

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/projects",
      method: "POST",
      body: JSON.stringify(details),
    });
  });

  it("replaces the name and description of a project", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(project));
    vi.stubGlobal("fetch", fetch);

    await expect(updateProject("7", details)).resolves.toEqual(project);

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/projects/7",
      method: "PUT",
      body: JSON.stringify(details),
    });
  });

  it("changes project visibility", async () => {
    const published: ProjectDTO = {
      ...project,
      visibility: "PUBLIC",
      publishedAt: "2026-10-21T10:00:00Z",
    };
    const fetch = vi.fn().mockResolvedValue(Response.json(published));
    vi.stubGlobal("fetch", fetch);

    await expect(changeProjectVisibility("7", "PUBLIC")).resolves.toEqual(
      published,
    );

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/projects/7/visibility",
      method: "PUT",
      body: JSON.stringify({ visibility: "PUBLIC" }),
    });
  });

  it("selects a representative cover scenario", async () => {
    const withCover: ProjectDTO = {
      ...project,
      coverScenarioId: 42,
      coverUrl: "/api/v1/projects/7/cover?v=1234",
    };
    const fetch = vi.fn().mockResolvedValue(Response.json(withCover));
    vi.stubGlobal("fetch", fetch);

    await expect(selectProjectCoverScenario("7", 42)).resolves.toEqual(
      withCover,
    );

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/projects/7/cover-scenario",
      method: "PUT",
      body: JSON.stringify({ scenarioId: 42 }),
    });
  });

  it("reads public projects with search and sort query params", async () => {
    const page = {
      content: [publicProject],
      page: { size: 10, totalElements: 1, totalPages: 1, number: 0 },
    };
    const fetch = vi.fn().mockResolvedValue(Response.json(page));
    vi.stubGlobal("fetch", fetch);

    await expect(
      getPublicProjects({
        page: 1,
        q: "  cache  ",
        author: "  alice  ",
        sort: "name",
        blocks: ["REDIS", "REDIS"],
      }),
    ).resolves.toEqual(page);

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/public/projects?page=1&q=cache&author=alice&sort=name&blocks=REDIS&blocks=REDIS",
      method: "GET",
      body: undefined,
    });
  });

  it("reads one public project by id", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(publicProject));
    vi.stubGlobal("fetch", fetch);

    await expect(getPublicProject("7")).resolves.toEqual(publicProject);

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/public/projects/7",
      method: "GET",
      body: undefined,
    });
  });

  it("reports a project that does not exist for this account", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json(
          { status: 404, detail: "Project not found" },
          {
            status: 404,
            headers: { "Content-Type": "application/problem+json" },
          },
        ),
      ),
    );

    await expect(getProject("99")).rejects.toEqual(
      new HttpError(404, "Project not found"),
    );
  });

  it("reads and replaces the pinned projects", async () => {
    const fetch = vi
      .fn()
      .mockImplementation(async () => Response.json([project]));
    vi.stubGlobal("fetch", fetch);

    await expect(getPinnedProjects()).resolves.toEqual([project]);
    await expect(pinProjects([7, 3])).resolves.toEqual([project]);
    await getPublicPinnedProjects("alice");

    expect(fetch.mock.calls.map(([path, init]) => [path, init?.method, init?.body])).toEqual([
      ["/api/v1/projects/pinned", undefined, undefined],
      ["/api/v1/projects/pinned", "PUT", '{"projectIds":[7,3]}'],
      ["/api/v1/public/users/alice/pinned-projects", undefined, undefined],
    ]);
  });

  it("reads, adds, removes stars and lists own starred projects", async () => {
    const fetch = vi.fn().mockImplementation(async () =>
      Response.json({ starCount: 3, starred: true }),
    );
    vi.stubGlobal("fetch", fetch);

    await expect(getProjectStar("7")).resolves.toEqual({
      starCount: 3,
      starred: true,
    });
    await expect(starProject("7")).resolves.toEqual({
      starCount: 3,
      starred: true,
    });
    await expect(unstarProject("7")).resolves.toEqual({
      starCount: 3,
      starred: true,
    });
    await getStarredProjects({ page: 2, q: "  cache  ", sort: "stars" });

    expect(fetch.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
      ["/api/v1/projects/7/star", undefined],
      ["/api/v1/projects/7/star", "PUT"],
      ["/api/v1/projects/7/star", "DELETE"],
      ["/api/v1/projects/starred?page=2&q=cache&sort=stars", undefined],
    ]);
  });
});
