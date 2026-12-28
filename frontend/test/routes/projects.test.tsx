import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
import { getGraph } from "~/features/scenario-canvas/api/graph-service";
import type { ScenarioGraphDTO } from "~/features/scenario-canvas/model/ScenarioGraphDTO";
import ProjectsRoute, { clientLoader, ErrorBoundary } from "~/routes/projects";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");
vi.mock("~/features/execution-history/api/execution-history-service");
vi.mock("~/features/scenario-canvas/api/graph-service");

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
    starCount: 0,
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

const row = async (name: string) =>
  (await screen.findByRole("link", { name })).closest("li")!;

const design = (components: number) =>
  ({
    components: Array.from({ length: components }, () => ({})),
  }) as unknown as ScenarioGraphDTO;

const drawn = (selector: string) =>
  document.querySelectorAll(`.project-city ${selector}`).length;

beforeEach(() => {
  vi.mocked(getProjectDeletions).mockResolvedValue([]);
  vi.mocked(getAllScenarios).mockResolvedValue([]);
  vi.mocked(getExecutionHistory).mockResolvedValue(runs());
  vi.mocked(getGraph).mockResolvedValue(design(1));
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

    const first = await row("Project 12");
    expect(
      screen.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeInTheDocument();
    expect(
      within(first).getByRole("link", { name: "Project 12" }),
    ).toHaveAttribute("href", "/projects/12");
    expect(first).toHaveTextContent("2 scenarios");
    expect(first).toHaveTextContent("Public");
    const second = await row("Project 11");
    expect(second).toHaveTextContent("No scenarios yet");
    expect(second).not.toHaveTextContent("Public");
    expect(screen.getByRole("link", { name: "New project" })).toHaveAttribute(
      "href",
      "/projects/new",
    );
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("puts the project used last first, by change or by run, without its result", async () => {
    vi.mocked(getAllProjects).mockResolvedValue([
      project(12, { updatedAt: "2026-10-15T10:00:00Z" }),
      project(11, { updatedAt: "2026-10-16T10:00:00Z" }),
      project(10, { updatedAt: "2026-10-17T10:00:00Z" }),
    ]);
    vi.mocked(getAllScenarios).mockImplementation(async (id) =>
      id === "12"
        ? [scenario(1, "Just run", 11)]
        : id === "11"
          ? [scenario(2, "Edited", 19)]
          : [],
    );
    vi.mocked(getExecutionHistory).mockResolvedValue(
      runs({ scenarioId: 1, outcome: "FAILED" }),
    );
    renderProjects();

    const first = await row("Project 12");
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Project 12", "Project 11", "Project 10"]);
    expect(first.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-10-21T10:00:00Z",
    );
    expect(first).not.toHaveTextContent("Failed");
  });

  it("draws one block at a time, with a building per scenario, red after a failed run", async () => {
    vi.mocked(getAllProjects).mockResolvedValue([
      project(12, { description: "Two designs" }),
      project(11, {
        description: "Many designs",
        updatedAt: "2026-10-19T10:00:00Z",
      }),
    ]);
    vi.mocked(getAllScenarios).mockImplementation(async (id) =>
      id === "12"
        ? [scenario(1, "Loaded"), scenario(2, "Empty"), scenario(3, "Lost")]
        : Array.from({ length: 40 }, (_, i) =>
            scenario(100 + i, `Variant ${i}`, 10),
          ),
    );
    vi.mocked(getGraph).mockImplementation(async (_, id) => {
      if (id === "3") throw new HttpError(500, "no");
      return id === "2" ? design(0) : design(3);
    });
    vi.mocked(getExecutionHistory).mockResolvedValue(
      runs({ scenarioId: 1, outcome: "FAILED" }, { scenarioId: 2 }),
    );
    renderProjects();

    await row("Project 12");
    expect(drawn(".building")).toBe(3);
    expect(drawn(".failed")).toBe(1);
    expect(
      screen.getByText("The last run of Loaded failed"),
    ).toBeInTheDocument();
    expect(screen.getByText("Two designs")).toBeInTheDocument();
    expect(screen.queryByText(/used last, of/)).not.toBeInTheDocument();
    expect(getGraph).toHaveBeenCalledTimes(3);

    // The arrows go through the list, and the block follows.
    const first = screen.getByRole("link", { name: "Project 12" });
    act(() => first.focus());
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(screen.getByRole("link", { name: "Project 11" })).toHaveFocus();
    expect(await screen.findByText("Many designs")).toBeInTheDocument();
    await waitFor(() => expect(drawn(".building")).toBe(36));
    expect(
      screen.getByText("The 36 scenarios used last, of 40"),
    ).toBeInTheDocument();
    expect(document.querySelector(".project-block")).toHaveAttribute(
      "href",
      "/projects/11",
    );

    // Going back does not read the designs again.
    const calls = vi.mocked(getGraph).mock.calls.length;
    fireEvent.pointerEnter(await row("Project 12"));
    expect(await screen.findByText("Two designs")).toBeInTheDocument();
    expect(getGraph).toHaveBeenCalledTimes(calls);
  });

  it("finds a project by the name of one of its scenarios and says which one", async () => {
    vi.mocked(getAllProjects).mockResolvedValue(
      [7, 6, 5, 4, 3, 2, 1].map((id) => project(id)),
    );
    vi.mocked(getAllScenarios).mockImplementation(async (id) =>
      id === "3" ? [scenario(30, "Plain"), scenario(31, "Cache in front")] : [],
    );
    renderProjects();

    fireEvent.change(await screen.findByRole("searchbox"), {
      target: { value: " cache " },
    });

    const found = within(
      screen.getByRole("list", { name: "Your projects" }),
    ).getAllByRole("listitem");
    expect(found).toHaveLength(1);
    expect(found[0]).toHaveTextContent("Project 3");
    expect(found[0]).toHaveTextContent("Cache in front");

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "nothing like this" },
    });
    expect(
      screen.getByText(/No project or scenario matches/),
    ).toBeInTheDocument();
  });

  it("animates the title of the last project opened only", async () => {
    vi.mocked(getAllProjects).mockResolvedValue([project(1), project(2)]);
    renderProjects();
    const titles = async () =>
      (await screen.findAllByRole("heading", { level: 2 }))
        .filter(({ style }) => style.viewTransitionName)
        .map(({ textContent }) => textContent);

    // A click for a new tab leaves the list in place.
    for (const name of ["Project 1", "Project 2"]) {
      fireEvent.click(await screen.findByRole("link", { name }), {
        metaKey: true,
      });
      expect(await titles()).toEqual([name]);
    }
  });

  it("renames a project from the list", async () => {
    vi.mocked(getAllProjects)
      .mockResolvedValueOnce([project(12)])
      .mockResolvedValue([project(12, { name: "Cache drill" })]);
    const action = renderProjects(vi.fn().mockResolvedValue({ saved: true }));

    await row("Project 12");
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

    expect(await row("Cache drill")).toBeInTheDocument();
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

    expect(await row("Project 12")).toHaveTextContent("1 scenario");
    expect(await row("Project 11")).toHaveTextContent("No scenarios yet");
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

    expect(await row("Project 1")).toBeInTheDocument();
  });
});
