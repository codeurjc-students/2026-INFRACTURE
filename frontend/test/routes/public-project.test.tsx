import { fireEvent, render, screen } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getPublicProject } from "~/features/projects/api/project-service";
import { getPublicScenarios } from "~/features/projects/api/scenario-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import PublicProjectRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/public-project";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");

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

function scenarioPage(
  content: ScenarioDTO[],
  number = 0,
  totalElements = content.length,
  totalPages = totalElements === 0 ? 0 : Math.ceil(totalElements / 10),
): PageDTO<ScenarioDTO> {
  return {
    content,
    page: { size: 10, totalElements, totalPages, number },
  };
}

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function PublicProjectTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;

  return <PublicProjectRoute loaderData={loaderData} />;
}

function renderPublicProject(id = "7") {
  const router = createMemoryRouter(
    [
      {
        id: "routes/public-layout",
        loader: () => ({ user: null }),
        Component: Outlet,
        children: [
          {
            path: "/discover/:projectId",
            loader: clientLoader as never,
            Component: PublicProjectTestRoute,
            ErrorBoundary,
          },
          { path: "/discover", Component: () => <p>Discover page</p> },
        ],
      },
    ],
    { initialEntries: [`/discover/${id}`] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("public project route", () => {
  it("shows public project details and links to every public scenario without owner controls", async () => {
    vi.mocked(getPublicProject).mockResolvedValue(publicProject);
    vi.mocked(getPublicScenarios).mockResolvedValue(
      scenarioPage([scenario(11, "Warm cache"), scenario(10, "Cold cache")]),
    );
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
    expect(
      screen.getByRole("link", { name: /Warm cache/ }),
    ).toHaveAttribute("href", "/discover/7/scenarios/11");
    expect(
      screen.getByRole("link", { name: /Cold cache/ }),
    ).toHaveAttribute("href", "/discover/7/scenarios/10");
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
    vi.mocked(getPublicScenarios).mockResolvedValue(scenarioPage([]));
    renderPublicProject();

    expect(
      await screen.findByRole("heading", { name: "No scenarios yet" }),
    ).toBeInTheDocument();
  });

  it("loads additional pages of scenarios and switches to not found if withdrawn while paging", async () => {
    const firstTen = Array.from({ length: 10 }, (_, index) =>
      scenario(20 - index, `Scenario ${20 - index}`),
    );
    vi.mocked(getPublicProject)
      .mockResolvedValueOnce(publicProject)
      .mockRejectedValueOnce(new HttpError(404, "Project not found"));
    vi.mocked(getPublicScenarios)
      .mockResolvedValueOnce(scenarioPage(firstTen, 0, 12, 2))
      .mockResolvedValueOnce(
        scenarioPage([scenario(10, "Scenario 10")], 1, 12, 3),
      )
      .mockRejectedValueOnce(new HttpError(404, "Project not found"));
    renderPublicProject();

    expect(await screen.findByText("Scenario 20")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More results" }));
    expect(await screen.findByText("Scenario 10")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More results" }));
    expect(
      await screen.findByRole("heading", { name: "Project not found" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Scenario 20")).not.toBeInTheDocument();
  });

  it("shows not found for missing, private or malformed project ids", async () => {
    vi.mocked(getPublicProject).mockRejectedValue(
      new HttpError(404, "Project not found"),
    );
    vi.mocked(getPublicScenarios).mockRejectedValue(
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
    vi.mocked(getPublicScenarios).mockRejectedValue(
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
    vi.mocked(getPublicScenarios)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(scenarioPage([]));
    renderPublicProject();

    expect(
      await screen.findByRole("heading", { name: "Project unavailable" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cache lab" }),
    ).toBeInTheDocument();
  });
});
