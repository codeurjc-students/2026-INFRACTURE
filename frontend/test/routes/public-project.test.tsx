import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getProjectStar,
  getPublicProject,
  getPublicProjectStarHistory,
  starProject,
  unstarProject,
} from "~/features/projects/api/project-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import { getAllPublicScenarios } from "~/features/projects/api/scenario-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import { getPublicGraph } from "~/features/scenario-canvas/api/graph-service";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import PublicProjectRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/public-project";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");
vi.mock("~/features/scenario-canvas/api/graph-service");

const publicProject: ProjectDTO = {
  id: 7,
  name: "Cache lab",
  description: "Redis in front of PostgreSQL.",
  visibility: "PUBLIC",
  publishedAt: "2026-10-21T10:00:00Z",
  coverScenarioId: 1,
  coverUrl: "/api/v1/public/projects/7/cover?v=123",
  author: {
    username: "alice",
    displayName: "Alice",
  },
  starCount: 4,
  createdAt: "2026-10-18T10:00:00Z",
  updatedAt: "2026-10-21T10:00:00Z",
};

function scenario(id: number, name: string): ScenarioDTO {
  return {
    id,
    name,
    description: `Description for ${name}`,
    revision: 2,
    createdAt: "2026-10-20T10:00:00Z",
    updatedAt: "2026-10-21T10:00:00Z",
  };
}

function graphOf(...types: string[]): PublicScenarioGraphDTO {
  return {
    revision: 1,
    components: types.map((type, index) => ({
      key: `node-${index}`,
      templateKey: type.toLowerCase(),
      type,
      name: `node-${index}`,
      position: { x: index * 300, y: 0 },
      profile: "DEFAULT",
      parameters: {},
    })),
    connections: [],
    workload: null,
  };
}

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function PublicProjectTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;

  return <PublicProjectRoute loaderData={loaderData} />;
}

function renderPublicProject(id = "7", user: UserDTO | null = null) {
  const router = createMemoryRouter(
    [
      {
        id: "routes/public-layout",
        loader: () => ({ user }),
        Component: Outlet,
        children: [
          {
            path: "/discover/:projectId",
            loader: clientLoader as never,
            Component: PublicProjectTestRoute,
            ErrorBoundary,
          },
          { path: "/discover", Component: () => <p>Discover page</p> },
          { path: "/login", Component: () => <p>Login page</p> },
        ],
      },
    ],
    { initialEntries: [`/discover/${id}`] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.mocked(getPublicGraph).mockResolvedValue(graphOf());
  vi.mocked(getPublicProjectStarHistory).mockResolvedValue({
    grouping: "DAY",
    recentStars: 0,
    firstStarDate: null,
    points: [],
  });
});

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe("public project route", () => {
  it("shows public project details and links to every public scenario without owner controls", async () => {
    vi.mocked(getPublicProject).mockResolvedValue(publicProject);
    vi.mocked(getAllPublicScenarios).mockResolvedValue([
      scenario(11, "Warm cache"),
      scenario(10, "Cold cache"),
    ]);
    renderPublicProject();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cache lab" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Redis in front of PostgreSQL."),
    ).toBeInTheDocument();
    expect(screen.getByText("Alice (@alice)")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Alice (@alice)" }),
    ).toHaveAttribute("href", "/users/alice");
    expect(screen.getByText("Published 21 Oct 2026")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Warm cache" })).toHaveAttribute(
      "href",
      "/discover/7/scenarios/11",
    );
    expect(screen.getByRole("link", { name: "Cold cache" })).toHaveAttribute(
      "href",
      "/discover/7/scenarios/10",
    );
    expect(
      screen.getByRole("link", { name: "Sign in to clone Warm cache" }),
    ).toHaveAttribute("href", "/login?redirectTo=%2Fdiscover%2F7");
    expect(
      screen.queryByRole("button", { name: "Edit details" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Publish|Make private/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /New scenario/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Run|Stop/ }),
    ).not.toBeInTheDocument();
  });

  it("shows an empty scenario notice when the public project has no scenarios", async () => {
    vi.mocked(getPublicProject).mockResolvedValue(publicProject);
    vi.mocked(getAllPublicScenarios).mockResolvedValue([]);
    renderPublicProject();

    expect(
      await screen.findByRole("heading", { name: "No scenarios yet" }),
    ).toBeInTheDocument();
  });

  it("says what each scenario is made of, without anything about its runs", async () => {
    vi.mocked(getPublicProject).mockResolvedValue(publicProject);
    vi.mocked(getAllPublicScenarios).mockResolvedValue([
      scenario(12, "Broken"),
      scenario(11, "Warm cache"),
      scenario(10, "Cold cache"),
    ]);
    vi.mocked(getPublicGraph).mockImplementation(async (_, id) => {
      if (id === "12") throw new HttpError(503, "Service Unavailable");
      return id === "11"
        ? graphOf("HTTP_SERVICE", "REDIS")
        : graphOf("HTTP_SERVICE");
    });
    renderPublicProject();

    const table = await screen.findByRole("list", { name: "Scenarios" });
    expect(
      within(table)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["Cold cache", "Warm cache", "Broken"]);
    expect(table).toHaveTextContent("HTTP Service, Redis");
    expect(table).toHaveTextContent("Design unavailable");
    expect(screen.queryByText(/run yet|Last runs/)).not.toBeInTheDocument();
    expect(within(table).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows not found for missing, private or malformed project ids", async () => {
    vi.mocked(getPublicProject).mockRejectedValue(
      new HttpError(404, "Project not found"),
    );
    vi.mocked(getAllPublicScenarios).mockRejectedValue(
      new HttpError(404, "Project not found"),
    );
    renderPublicProject("99");

    expect(
      await screen.findByRole("heading", { name: "Project not found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to Discover" }),
    ).toHaveAttribute("href", "/discover");
  });

  it("treats malformed ids (400) as not found", async () => {
    vi.mocked(getPublicProject).mockRejectedValue(
      new HttpError(400, "Invalid id"),
    );
    vi.mocked(getAllPublicScenarios).mockRejectedValue(
      new HttpError(400, "Invalid id"),
    );
    renderPublicProject("not-a-number");

    expect(
      await screen.findByRole("heading", { name: "Project not found" }),
    ).toBeInTheDocument();
  });

  it("retries when loading fails with a server error", async () => {
    vi.mocked(getPublicProject)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(publicProject);
    vi.mocked(getAllPublicScenarios)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce([]);
    renderPublicProject();

    expect(
      await screen.findByRole("heading", { name: "Project unavailable" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cache lab" }),
    ).toBeInTheDocument();
  });

  it("shows a sign-in star link for visitors, a toggle button for other accounts, and a read-only counter for the owner", async () => {
    vi.mocked(getPublicProject).mockResolvedValue(publicProject);
    vi.mocked(getAllPublicScenarios).mockResolvedValue([]);
    vi.mocked(getProjectStar).mockResolvedValue({ starCount: 4, starred: false });
    vi.mocked(starProject).mockResolvedValue({ starCount: 5, starred: true });

    // Visitor sees sign-in link pointing back to /discover/7.
    renderPublicProject("7", null);
    const visitorLink = await screen.findByRole("link", {
      name: "Sign in to star Cache lab, 4 stars",
    });
    expect(visitorLink).toHaveAttribute("href", "/login?redirectTo=%2Fdiscover%2F7");

    // Another registered user gets the interactive split Star button.
    renderPublicProject("7", { username: "bob", displayName: "Bob", avatarUrl: null } as UserDTO);
    const starBtn = await screen.findByRole("button", {
      name: "Star Cache lab, 4 stars",
    });
    await vi.waitFor(() => expect(starBtn).toHaveAttribute("aria-disabled", "false"));
    fireEvent.click(starBtn);
    expect(
      await screen.findByRole("button", { name: "Star Cache lab, 5 stars" }),
    ).toHaveAttribute("aria-pressed", "true");

    // Project owner sees a read-only count (no button, no getProjectStar call for owner) and owner empty state in Star history tab.
    renderPublicProject("7", { username: "alice", displayName: "Alice", avatarUrl: null } as UserDTO);
    expect(await screen.findByText("4 stars")).toBeInTheDocument();
    expect(getPublicProjectStarHistory).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("tab", { name: "Star history" }).at(-1)!);
    expect(
      await screen.findByRole("button", { name: "Copy public link" }),
    ).toBeInTheDocument();
  });

  it("opens on Scenarios lazily without fetching star history, switches tabs via keyboard/click, and refreshes live on star/unstar", async () => {
    vi.mocked(getPublicProject).mockResolvedValue({ ...publicProject, starCount: 0 });
    vi.mocked(getAllPublicScenarios).mockResolvedValue([]);
    vi.mocked(getProjectStar).mockResolvedValue({ starCount: 0, starred: false });
    vi.mocked(starProject).mockResolvedValue({ starCount: 1, starred: true });
    vi.mocked(unstarProject).mockResolvedValue({ starCount: 0, starred: false });
    vi.mocked(getPublicProjectStarHistory)
      .mockResolvedValueOnce({
        grouping: "DAY",
        recentStars: 0,
        firstStarDate: null,
        points: [],
      })
      .mockResolvedValueOnce({
        grouping: "DAY",
        recentStars: 1,
        firstStarDate: "2026-12-30",
        points: [
          { from: "2026-12-29", to: "2026-12-29", added: 0, total: 0 },
          { from: "2026-12-30", to: "2026-12-30", added: 1, total: 1 },
        ],
      })
      .mockResolvedValueOnce({
        grouping: "DAY",
        recentStars: 0,
        firstStarDate: null,
        points: [],
      });

    renderPublicProject("7", { username: "bob", displayName: "Bob", avatarUrl: null } as UserDTO);
    const scenariosTab = await screen.findByRole("tab", { name: "Scenarios" });
    expect(scenariosTab).toHaveAttribute("aria-selected", "true");
    expect(getPublicProjectStarHistory).not.toHaveBeenCalled();

    // Switch to Star history with keyboard ArrowRight.
    scenariosTab.focus();
    fireEvent.keyDown(scenariosTab, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Star history" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByText("No stars yet")).toBeInTheDocument();

    const headerStarBtn = screen.getByRole("button", {
      name: "Star Cache lab, 0 stars",
    });
    await vi.waitFor(() =>
      expect(headerStarBtn).toHaveAttribute("aria-disabled", "false"),
    );
    fireEvent.click(headerStarBtn);

    expect(
      await screen.findByRole("slider", { name: "Stars by day" }),
    ).toHaveAttribute("aria-valuetext", "Today: 1 star, 1 new");

    fireEvent.click(
      screen.getByRole("button", { name: "Star Cache lab, 1 star" }),
    );
    expect(await screen.findByText("No stars yet")).toBeInTheDocument();
  });
});
