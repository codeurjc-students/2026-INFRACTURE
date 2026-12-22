import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { UserDTO } from "~/features/auth/model/UserDTO";
import { getExecutionHistory } from "~/features/execution-history/api/execution-history-service";
import type { ExecutionSummaryDTO } from "~/features/execution-history/model/ExecutionSummaryDTO";
import {
  getAllProjects,
  getProjectDeletions,
} from "~/features/projects/api/project-service";
import { getAllScenarios } from "~/features/projects/api/scenario-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import ProjectsRoute, { clientLoader, ErrorBoundary } from "~/routes/projects";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");
vi.mock("~/features/execution-history/api/execution-history-service");

function project(id: number, fields: Partial<ProjectDTO> = {}): ProjectDTO {
  return {
    id,
    name: `Project ${id}`,
    description: null,
    visibility: "PRIVATE",
    publishedAt: null,
    coverScenarioId: null,
    coverUrl: null,
    author: { username: "alice", displayName: "Alice Smith" },
    createdAt: "2026-10-20T10:00:00Z",
    updatedAt: "2026-10-20T10:00:00Z",
    ...fields,
  };
}

function scenario(id: number, name: string, day = 20): ScenarioDTO {
  return {
    id,
    name,
    description: null,
    revision: 1,
    createdAt: "2026-10-18T10:00:00Z",
    updatedAt: `2026-10-${day}T10:00:00Z`,
  };
}

function runs(
  ...list: Partial<ExecutionSummaryDTO>[]
): PageDTO<ExecutionSummaryDTO> {
  return {
    content: list.map(
      (run, index) =>
        ({
          id: index + 1,
          phase: "RELEASED",
          outcome: "COMPLETED",
          createdAt: "2026-10-21T10:00:00Z",
          durationSeconds: 60,
          ...run,
        }) as ExecutionSummaryDTO,
    ),
    page: { size: 100, number: 0, totalElements: list.length, totalPages: 1 },
  };
}

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function ProjectsTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;

  return <ProjectsRoute loaderData={loaderData} />;
}

function renderProjects(projectAction = vi.fn()) {
  const router = createMemoryRouter(
    [
      {
        id: "routes/private-layout",
        loader: () => ({ user: { displayName: "Alice Smith" } as UserDTO }),
        Component: Outlet,
        children: [
          {
            path: "/projects",
            loader: clientLoader,
            Component: ProjectsTestRoute,
            ErrorBoundary,
          },
          { path: "/projects/new", Component: () => <p>New project page</p> },
          {
            path: "/projects/:projectId",
            action: async ({ request }) =>
              projectAction(Object.fromEntries(await request.formData())),
            Component: () => <p>Project page</p>,
          },
        ],
      },
    ],
    { initialEntries: ["/projects"] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
  return projectAction;
}

const stack = (name: string) => screen.findByRole("article", { name });

beforeEach(() => {
  vi.mocked(getProjectDeletions).mockResolvedValue([]);
  vi.mocked(getAllScenarios).mockResolvedValue([]);
  vi.mocked(getExecutionHistory).mockResolvedValue(runs());
});

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("projects route", () => {
  it("shows each project with its scenarios count and visibility", async () => {
    vi.mocked(getAllProjects).mockResolvedValue([
      project(12, { visibility: "PUBLIC" }),
      project(11),
    ]);
    vi.mocked(getAllScenarios).mockImplementation(async (id) =>
      id === "12" ? [scenario(1, "Cold cache"), scenario(2, "Warm cache")] : [],
    );
    renderProjects();

    const first = await stack("Project 12");
    expect(
      screen.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeInTheDocument();
    expect(
      within(first).getByRole("link", { name: "Project 12" }),
    ).toHaveAttribute("href", "/projects/12");
    expect(first).toHaveTextContent("2 scenarios");
    expect(first).toHaveTextContent("Public");
    const second = await stack("Project 11");
    expect(second).toHaveTextContent("No scenarios yet");
    expect(second).not.toHaveTextContent("Public");
    expect(screen.getByRole("link", { name: "New project" })).toHaveAttribute(
      "href",
      "/projects/new",
    );
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("links straight to the three scenarios used last, by change or by run", async () => {
    vi.mocked(getAllProjects).mockResolvedValue([project(12)]);
    vi.mocked(getAllScenarios).mockResolvedValue([
      scenario(1, "Oldest", 10),
      scenario(2, "Just run", 11),
      scenario(3, "Edited", 19),
      scenario(4, "Edited before", 18),
    ]);
    vi.mocked(getExecutionHistory).mockResolvedValue(
      runs({ scenarioId: 2, outcome: "FAILED" }),
    );
    renderProjects();

    const links = within(await stack("Project 12")).getAllByRole("link");

    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/projects/12",
      "/projects/12/scenarios/2",
      "/projects/12/scenarios/3",
      "/projects/12/scenarios/4",
    ]);
    expect(links[1]).toHaveTextContent("Just runFailed");
  });

  it("does not mention the last run when it went well", async () => {
    vi.mocked(getAllProjects).mockResolvedValue([project(12)]);
    vi.mocked(getAllScenarios).mockResolvedValue([scenario(1, "Cold cache")]);
    vi.mocked(getExecutionHistory).mockResolvedValue(
      runs({ scenarioId: 1 }, { scenarioId: 1, outcome: "FAILED" }),
    );
    renderProjects();

    expect(await stack("Project 12")).not.toHaveTextContent("Failed");
  });

  it("finds a project by the name of one of its scenarios", async () => {
    vi.mocked(getAllProjects).mockResolvedValue(
      [7, 6, 5, 4, 3, 2, 1].map((id) => project(id)),
    );
    vi.mocked(getAllScenarios).mockImplementation(async (id) =>
      id === "3"
        ? [scenario(30, "Plain"), scenario(31, "Cache in front", 11)]
        : [],
    );
    renderProjects();

    fireEvent.change(await screen.findByRole("searchbox"), {
      target: { value: "cache" },
    });

    const found = screen.getAllByRole("article");
    expect(found).toHaveLength(1);
    expect(found[0]).toHaveAttribute("data-open", "true");
    expect(within(found[0]).getAllByRole("link")[1]).toHaveTextContent(
      "Cache in front",
    );

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "nothing like this" },
    });
    expect(
      screen.getByText(/No project or scenario matches/),
    ).toBeInTheDocument();
  });

  it("renames a project from the list", async () => {
    vi.mocked(getAllProjects)
      .mockResolvedValueOnce([project(12)])
      .mockResolvedValue([project(12, { name: "Cache drill" })]);
    const action = renderProjects(vi.fn().mockResolvedValue({ saved: true }));

    await stack("Project 12");
    fireEvent.click(
      screen.getByRole("button", { name: "More options for Project 12" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /Edit name/ }));
    const dialog = await screen.findByRole("dialog", { name: "Edit project" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Cache drill" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );

    expect(await stack("Cache drill")).toBeInTheDocument();
    expect(action).toHaveBeenCalledWith({
      name: "Cache drill",
      description: "",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the list when the runs or a project just deleted cannot be read", async () => {
    vi.mocked(getAllProjects).mockResolvedValue([project(12), project(11)]);
    vi.mocked(getExecutionHistory).mockRejectedValue(new HttpError(503, "no"));
    vi.mocked(getAllScenarios).mockImplementation(async (id) => {
      if (id === "11") throw new HttpError(404, "Project not found");
      return [scenario(1, "Cold cache")];
    });
    renderProjects();

    expect(await stack("Project 12")).toHaveTextContent("1 scenario");
    expect(await stack("Project 11")).toHaveTextContent("No scenarios yet");
  });

  it("shows the projects that are still being deleted", async () => {
    vi.mocked(getAllProjects).mockResolvedValue([project(12)]);
    vi.mocked(getProjectDeletions).mockResolvedValue([
      { id: 9, name: "Old lab", error: null },
    ]);
    renderProjects();

    expect(await screen.findByText("Deleting Old lab…")).toBeInTheDocument();
  });

  it("invites the user to create a first project when there are none", async () => {
    vi.mocked(getAllProjects).mockResolvedValue([]);
    renderProjects();

    expect(
      await screen.findByRole("heading", { name: "Nothing here to break yet" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("link", { name: "Create your first project" }),
    );

    expect(await screen.findByText("New project page")).toBeInTheDocument();
  });

  it("shows an error when the projects cannot be loaded and retries", async () => {
    vi.mocked(getAllProjects)
      .mockRejectedValueOnce(new HttpError(500, "Internal Server Error"))
      .mockResolvedValueOnce([project(1)]);
    renderProjects();

    expect(
      await screen.findByText("Your projects could not be loaded"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await stack("Project 1")).toBeInTheDocument();
  });
});
