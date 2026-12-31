import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  createMemoryRouter,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getComponentTemplates } from "~/features/component-catalogue/api/component-template-service";
import { getExecutionHistory } from "~/features/execution-history/api/execution-history-service";
import type { ExecutionSummaryDTO } from "~/features/execution-history/model/ExecutionSummaryDTO";
import {
  changeProjectVisibility,
  deleteProject,
  getProject,
  getPublicProjectStarHistory,
  selectProjectCoverScenario,
  updateProject,
} from "~/features/projects/api/project-service";
import {
  deleteScenario,
  getAllScenarios,
  getScenarioDeletions,
} from "~/features/projects/api/scenario-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import { getGraph } from "~/features/scenario-canvas/api/graph-service";
import type { ScenarioGraphDTO } from "~/features/scenario-canvas/model/ScenarioGraphDTO";
import ProjectRoute, {
  clientAction,
  clientLoader,
  ErrorBoundary,
} from "~/routes/project";
import { HttpError } from "~/shared/api/api-fetch";
import { httpService } from "../fixtures/component-templates";

vi.mock("~/features/component-catalogue/api/component-template-service");
vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");
vi.mock("~/features/scenario-canvas/api/graph-service");
vi.mock("~/features/execution-history/api/execution-history-service");

const project: ProjectDTO = {
  id: 7,
  name: "Cache lab",
  description: "Redis in front of PostgreSQL.",
  visibility: "PRIVATE",
  publishedAt: null,
  coverScenarioId: null,
  coverUrl: null,
  author: { username: "alice", displayName: "Alice" },
  starCount: 0,
  createdAt: "2026-10-18T10:00:00Z",
  updatedAt: "2026-10-20T10:00:00Z",
};

// The API lists the newest first.
function scenarios(...ids: number[]): ScenarioDTO[] {
  return ids.map((id) => ({
    id,
    name: `Scenario ${id}`,
    description: id === 1 ? "Empty Redis." : null,
    revision: 1,
    createdAt: "2026-10-20T10:00:00Z",
    updatedAt: "2026-10-20T10:00:00Z",
  }));
}

function graphOf(...types: string[]): ScenarioGraphDTO {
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
    issues: [],
  };
}

function runsOf(...list: Partial<ExecutionSummaryDTO>[]) {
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
    page: { size: 10, number: 0, totalElements: list.length, totalPages: 1 },
  };
}

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function ProjectTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;

  return <ProjectRoute loaderData={loaderData} />;
}

function renderProject(id = "7") {
  const router = createMemoryRouter(
    [
      {
        path: "/projects/:projectId",
        loader: clientLoader as never,
        action: clientAction as never,
        Component: ProjectTestRoute,
        ErrorBoundary,
      },
      { path: "/projects", Component: () => <p>Projects page</p> },
      {
        path: "/projects/:projectId/scenarios/new",
        Component: () => <p>New scenario page</p>,
      },
    ],
    { initialEntries: [`/projects/${id}`] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

async function openMenu(name: string, item: string | RegExp) {
  fireEvent.click(
    await screen.findByRole("button", { name: `More options for ${name}` }),
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

async function edit(name: string, description: string) {
  await openMenu("Cache lab", "Edit name and description");
  fireEvent.change(await screen.findByLabelText("Name"), {
    target: { value: name },
  });
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: description },
  });
}

async function chooseVisibility(from: string, to: RegExp) {
  fireEvent.click(
    await screen.findByRole("button", { name: `Visibility: ${from}` }),
  );
  fireEvent.click(await screen.findByRole("menuitemradio", { name: to }));
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.mocked(getAllScenarios).mockResolvedValue([]);
  vi.mocked(getGraph).mockResolvedValue(graphOf());
  vi.mocked(getExecutionHistory).mockResolvedValue(runsOf());
  vi.mocked(getScenarioDeletions).mockResolvedValue([]);
  vi.mocked(getPublicProjectStarHistory).mockResolvedValue({
    grouping: "DAY",
    recentStars: 0,
    firstStarDate: null,
    points: [],
  });
  vi.mocked(getComponentTemplates).mockResolvedValue({
    content: [httpService],
    page: { size: 100, totalElements: 1, totalPages: 1, number: 0 },
  });
});

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe("project route", () => {
  it("shows the project with its details", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    renderProject();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cache lab" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Redis in front of PostgreSQL."),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Created 18 Oct 2026/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Visibility: Private" }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole(
        "link",
        { name: "Projects" },
      ),
    ).toHaveAttribute("href", "/projects");
    expect(getProject).toHaveBeenCalledWith("7");
  });

  it("saves the new name and description and closes the form", async () => {
    const saved = {
      ...project,
      name: "Cache drill",
      description: "Without Redis.",
    };
    vi.mocked(getProject)
      .mockResolvedValueOnce(project)
      .mockResolvedValue(saved);
    vi.mocked(updateProject).mockResolvedValue(saved);
    renderProject();

    await screen.findByRole("heading", { level: 1, name: "Cache lab" });
    await edit("Cache drill", "Without Redis.");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cache drill" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Without Redis.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(updateProject).toHaveBeenCalledWith("7", {
      name: "Cache drill",
      description: "Without Redis.",
    });
  });

  it("keeps the changes in the form when the backend rejects them", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(updateProject).mockRejectedValue(
      new HttpError(
        400,
        "Project description must contain at most 280 characters",
      ),
    );
    renderProject();

    await screen.findByRole("heading", { level: 1, name: "Cache lab" });
    await edit("Cache drill", "Too long");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Project description must contain at most 280 characters",
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Cache drill");
    expect(screen.getByLabelText("Description")).toHaveValue("Too long");
  });

  it("asks for a name before saving", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    renderProject();

    await screen.findByRole("heading", { level: 1, name: "Cache lab" });
    await edit("", "Still here");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByText("Enter a name for the project."),
    ).toBeInTheDocument();
    expect(updateProject).not.toHaveBeenCalled();
  });

  it("discards the changes when the user cancels", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    renderProject();

    await screen.findByRole("heading", { level: 1, name: "Cache lab" });
    await edit("Cache drill", "Changed");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.getByRole("heading", { level: 1, name: "Cache lab" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(updateProject).not.toHaveBeenCalled();
  });

  it.each([
    [404, "Project not found"],
    [400, "Bad Request"],
  ])(
    "shows the not-found page when the backend answers %i",
    async (status, message) => {
      vi.mocked(getProject).mockRejectedValue(new HttpError(status, message));
      renderProject("99");

      expect(
        await screen.findByRole("heading", { name: "Project not found" }),
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("link", { name: "Go to your projects" }),
      );
      expect(await screen.findByText("Projects page")).toBeInTheDocument();
    },
  );

  it("shows an error when the project cannot be loaded and retries", async () => {
    vi.mocked(getProject)
      .mockRejectedValueOnce(new HttpError(503, "Service Unavailable"))
      .mockResolvedValueOnce(project);
    renderProject();

    expect(
      await screen.findByRole("heading", { name: "Project unavailable" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cache lab" }),
    ).toBeInTheDocument();
  });

  it("lists the scenarios oldest first and says what each one is made of", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getAllScenarios).mockResolvedValue(scenarios(3, 2, 1));
    vi.mocked(getGraph).mockImplementation(async (_, id) => {
      if (id === "3") throw new HttpError(503, "Service Unavailable");
      return id === "2"
        ? graphOf("HTTP_SERVICE", "HTTP_SERVICE", "REDIS")
        : graphOf();
    });
    vi.mocked(getExecutionHistory).mockImplementation(async (filters) => {
      if (filters?.scenarioId === 3) throw new HttpError(503, "no");
      return filters?.scenarioId === 2
        ? runsOf({ outcome: "FAILED" }, {})
        : runsOf();
    });
    renderProject();

    const rows = within(
      await screen.findByRole("list", { name: "Scenarios" }),
    ).getAllByRole("listitem");
    const row = (name: string) =>
      rows.find((item) => within(item).queryByRole("heading", { name }))!;
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
    ).toEqual(["Scenario 1", "Scenario 2", "Scenario 3"]);
    expect(
      within(row("Scenario 1")).getByRole("link", { name: "Scenario 1" }),
    ).toHaveAttribute("href", "/projects/7/scenarios/1");
    expect(row("Scenario 1")).toHaveTextContent("Empty Redis.");
    expect(row("Scenario 1")).toHaveTextContent("Empty canvas");
    expect(row("Scenario 1")).toHaveTextContent("Not run yet");
    expect(row("Scenario 2")).toHaveTextContent("2 × HTTP Service, Redis");
    expect(
      within(row("Scenario 2")).getByRole("link", {
        name: /Failed 21 Oct 2026/,
      }),
    ).toHaveAttribute("href", expect.stringMatching(/\/executions\/1$/));
    expect(row("Scenario 3")).toHaveTextContent("Design unavailable");
    expect(row("Scenario 3")).toHaveTextContent("Runs unavailable");
    expect(screen.getByRole("link", { name: "New scenario" })).toHaveAttribute(
      "href",
      "/projects/7/scenarios/new",
    );
  });

  it("invites the owner to create a first scenario when there are none", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    renderProject();

    expect(
      await screen.findByRole("heading", { name: "No scenarios yet" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("link", { name: "Create your first scenario" }),
    );

    expect(await screen.findByText("New scenario page")).toBeInTheDocument();
  });

  it("publishes a private project and can make it private again", async () => {
    const published: ProjectDTO = {
      ...project,
      visibility: "PUBLIC",
      publishedAt: "2026-10-21T10:00:00Z",
    };
    vi.mocked(getProject)
      .mockResolvedValueOnce(project)
      .mockResolvedValueOnce(published)
      .mockResolvedValueOnce(project);
    vi.mocked(changeProjectVisibility)
      .mockResolvedValueOnce(published)
      .mockResolvedValueOnce(project);
    renderProject();

    await chooseVisibility("Private", /^Public/);

    expect(await screen.findByText("Now public")).toBeInTheDocument();
    expect(changeProjectVisibility).toHaveBeenCalledWith("7", "PUBLIC");
    fireEvent.click(screen.getByRole("button", { name: "Visibility: Public" }));
    expect(
      await screen.findByRole("menuitem", { name: "View public page" }),
    ).toHaveAttribute("href", "/discover/7");
    fireEvent.click(screen.getByRole("menuitemradio", { name: /^Private/ }));

    expect(await screen.findByText("Hidden from Discover")).toBeInTheDocument();
    expect(changeProjectVisibility).toHaveBeenLastCalledWith("7", "PRIVATE");
  });

  it("reports a visibility change failure without losing the page", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(changeProjectVisibility).mockRejectedValue(
      new HttpError(500, "Could not update visibility."),
    );
    renderProject();

    await chooseVisibility("Private", /^Public/);

    expect(
      await screen.findByText("Something went wrong. Try again in a moment."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Visibility: Private" }),
    ).toBeInTheDocument();
  });

  it("chooses another scenario as the cover and says why when it cannot", async () => {
    vi.mocked(getAllScenarios).mockResolvedValue(scenarios(2, 1));
    vi.mocked(selectProjectCoverScenario)
      .mockRejectedValueOnce(
        new HttpError(400, "Cover scenario id is required"),
      )
      .mockResolvedValueOnce({ ...project, coverScenarioId: 2 });
    vi.mocked(getProject)
      .mockResolvedValueOnce({ ...project, coverScenarioId: 1 })
      .mockResolvedValueOnce({ ...project, coverScenarioId: 1 })
      .mockResolvedValue({ ...project, coverScenarioId: 2 });
    renderProject();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "More options for Scenario 2",
      }),
    );
    const option = await screen.findByRole("menuitemcheckbox", {
      name: "Use as project cover",
    });
    fireEvent.click(option);
    expect(
      await screen.findByText("Cover scenario id is required"),
    ).toBeInTheDocument();
    fireEvent.click(option);

    expect(
      await screen.findByRole("menuitemcheckbox", {
        name: "This is the cover",
        checked: true,
      }),
    ).toBeInTheDocument();
    expect(selectProjectCoverScenario).toHaveBeenLastCalledWith("7", 2);
  });

  it("explains what deleting a scenario loses and can be cancelled", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getAllScenarios).mockResolvedValue(scenarios(2, 1));
    renderProject();

    await openMenu("Scenario 2", "Delete scenario…");
    const dialog = await screen.findByRole("dialog", {
      name: "Delete Scenario 2?",
    });
    expect(dialog).toHaveTextContent(
      "Its design and its run history are lost for good",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(deleteScenario).not.toHaveBeenCalled();
  });

  it("deletes a scenario, removes its row and shows the progress", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getAllScenarios)
      .mockResolvedValueOnce(scenarios(2, 1))
      .mockResolvedValue(scenarios(1));
    vi.mocked(getScenarioDeletions)
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ id: 2, name: "Scenario 2", error: null }]);
    renderProject();

    await openMenu("Scenario 2", "Delete scenario…");
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm deletion" }),
    );

    expect(await screen.findByText("Deleting Scenario 2…")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Scenarios" })).toHaveFocus(),
    );
    expect(deleteScenario).toHaveBeenCalledWith("7", "2");
    expect(
      screen.queryByRole("heading", { name: "Scenario 2" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Scenario 1" }),
    ).toBeInTheDocument();
  });

  it("keeps the scenario and says why when the server rejects the deletion", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getAllScenarios).mockResolvedValue(scenarios(1));
    vi.mocked(deleteScenario).mockRejectedValue(new HttpError(500, "boom"));
    renderProject();

    await openMenu("Scenario 1", "Delete scenario…");
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm deletion" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Try again in a moment.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("heading", { name: "Scenario 1" }),
    ).toBeInTheDocument();
  });

  it("deletes the project and goes back to the projects", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    renderProject();

    await openMenu("Cache lab", "Delete project…");
    expect(
      await screen.findByRole("dialog", { name: "Delete Cache lab?" }),
    ).toHaveTextContent("All its scenarios and their run history are lost");
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));

    expect(await screen.findByText("Projects page")).toBeInTheDocument();
    expect(deleteProject).toHaveBeenCalledWith("7");
  });

  it("disables Duplicate in the scenario menu with the disabled template name when a scenario uses a disabled component", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getAllScenarios).mockResolvedValue(scenarios(1));
    vi.mocked(getComponentTemplates).mockResolvedValue({
      content: [httpService],
      page: { size: 100, totalElements: 1, totalPages: 1, number: 0 },
    });
    vi.mocked(getGraph).mockResolvedValue({
      revision: 2,
      components: [
        {
          key: "11111111-1111-4111-8111-111111111111",
          templateKey: "redis",
          type: "REDIS",
          name: "cache",
          position: { x: 100, y: 100 },
          profile: "DEFAULT",
          parameters: {},
        },
      ],
      connections: [],
      workload: null,
      issues: [],
    });
    renderProject();

    fireEvent.click(
      await screen.findByRole("button", { name: "More options for Scenario 1" }),
    );
    const duplicateItem = await screen.findByRole("menuitem", {
      name: /Duplicate….*Disabled: Redis/i,
    });
    expect(duplicateItem).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(duplicateItem);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("hides star history tabs when private and shows Star history lazily in a tab when public on the owner project page", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    renderProject();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cache lab" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "Star history" }),
    ).not.toBeInTheDocument();
    expect(getPublicProjectStarHistory).not.toHaveBeenCalled();

    activeRouters.splice(0).forEach((router) => router.dispose());
    vi.mocked(getProject).mockResolvedValue({
      ...project,
      visibility: "PUBLIC",
      publishedAt: "2026-10-21T10:00:00Z",
      starCount: 2,
    });
    vi.mocked(getPublicProjectStarHistory).mockResolvedValue({
      grouping: "DAY",
      recentStars: 2,
      firstStarDate: "2026-12-28",
      points: [
        { from: "2026-12-27", to: "2026-12-27", added: 0, total: 0 },
        { from: "2026-12-28", to: "2026-12-28", added: 2, total: 2 },
      ],
    });
    renderProject();

    const starTab = await screen.findByRole("tab", { name: "Star history" });
    expect(
      screen.getByRole("tab", { name: "Scenarios" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(getPublicProjectStarHistory).not.toHaveBeenCalled();

    fireEvent.click(starTab);
    expect(
      await screen.findByRole("heading", { level: 2, name: "Star history" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("2 new in the last 30 days")).toBeInTheDocument();
    expect(getPublicProjectStarHistory).toHaveBeenCalledWith("7");
  });
});
