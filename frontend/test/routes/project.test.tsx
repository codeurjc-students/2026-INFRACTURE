import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryRouter,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  changeProjectVisibility,
  deleteProject,
  getProject,
  selectProjectCoverScenario,
  updateProject,
} from "~/features/projects/api/project-service";
import {
  deleteScenario,
  getScenarioDeletions,
  getScenarios,
} from "~/features/projects/api/scenario-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import ProjectRoute, {
  clientAction,
  clientLoader,
  ErrorBoundary,
} from "~/routes/project";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");

const project: ProjectDTO = {
  id: 7,
  name: "Cache lab",
  description: "Redis in front of PostgreSQL.",
  visibility: "PRIVATE",
  publishedAt: null,
  coverScenarioId: null,
  coverUrl: null,
  author: { username: "alice", displayName: "Alice" },
  createdAt: "2026-10-18T10:00:00Z",
  updatedAt: "2026-10-20T10:00:00Z",
};

function scenarioPage(
  ids: number[],
  number: number,
  totalElements: number,
): PageDTO<ScenarioDTO> {
  return {
    content: ids.map((id) => ({
      id,
      name: `Scenario ${id}`,
      description: id === 1 ? "Empty Redis." : null,
      revision: 1,
      createdAt: "2026-10-20T10:00:00Z",
      updatedAt: "2026-10-20T10:00:00Z",
    })),
    page: {
      size: 10,
      number,
      totalElements,
      totalPages: Math.ceil(totalElements / 10),
    },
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

function edit(name: string, description: string) {
  fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: description },
  });
}

beforeEach(() => {
  vi.mocked(getScenarios).mockResolvedValue(scenarioPage([], 0, 0));
  vi.mocked(getScenarioDeletions).mockResolvedValue([]);
});

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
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
    expect(screen.getByText("Created 18 Oct 2026")).toBeInTheDocument();
    expect(screen.getByText(/^Last edited 20 Oct 2026/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish project" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /View public page/ })).not.toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Breadcrumb" }),
    ).toHaveTextContent("Cache lab");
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
    edit("Cache drill", "Without Redis.");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Cache drill",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Changes saved")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Cache drill" }),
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
    edit("Cache drill", "Too long");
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
    edit("", "Still here");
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
    edit("Cache drill", "Changed");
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

  it("lists the scenarios of the project and adds the next page", async () => {
    const firstTen = Array.from({ length: 10 }, (_, index) => 11 - index);
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenarios)
      .mockResolvedValueOnce(scenarioPage(firstTen, 0, 11))
      .mockResolvedValueOnce(scenarioPage([1], 1, 11));
    renderProject();

    const scenarios = await screen.findByRole("region", { name: "Scenarios" });
    const cards = within(scenarios).getAllByRole("link", {
      name: /^Scenario/,
    });
    expect(cards).toHaveLength(10);
    expect(cards[0]).toHaveAttribute("href", "/projects/7/scenarios/11");
    expect(within(scenarios).getByRole("status")).toHaveTextContent(
      "Showing 10 of 11",
    );
    expect(
      within(scenarios).getByRole("link", { name: "New scenario" }),
    ).toHaveAttribute("href", "/projects/7/scenarios/new");
    fireEvent.click(
      within(scenarios).getByRole("button", { name: "More results" }),
    );

    expect(
      await within(scenarios).findByRole("heading", { name: "Scenario 1" }),
    ).toBeInTheDocument();
    expect(within(scenarios).getByText("Empty Redis.")).toBeInTheDocument();
    expect(
      within(scenarios).queryByRole("button", { name: "More results" }),
    ).not.toBeInTheDocument();
    expect(getScenarios).toHaveBeenCalledWith("7");
    expect(getScenarios).toHaveBeenLastCalledWith("7", 1);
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

    fireEvent.click(
      await screen.findByRole("button", { name: "Publish project" }),
    );

    expect(await screen.findByText("Project published")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /View public page/ }),
    ).toHaveAttribute("href", "/discover/7");
    expect(changeProjectVisibility).toHaveBeenCalledWith("7", "PUBLIC");

    fireEvent.click(screen.getByRole("button", { name: "Make private" }));

    expect(
      await screen.findByText("Project is now private"),
    ).toBeInTheDocument();
    expect(changeProjectVisibility).toHaveBeenLastCalledWith("7", "PRIVATE");
  });

  it("reports a visibility change failure without losing the page", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(changeProjectVisibility).mockRejectedValue(
      new HttpError(500, "Could not update visibility."),
    );
    renderProject();

    fireEvent.click(
      await screen.findByRole("button", { name: "Publish project" }),
    );

    expect(
      await screen.findByText("Could not change project visibility"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Something went wrong. Try again in a moment."),
    ).toBeInTheDocument();
  });

  it("shows the current cover scenario and switches to another with Use as cover", async () => {
    const initial: ProjectDTO = {
      ...project,
      coverScenarioId: 1,
      coverUrl: "/api/v1/projects/7/cover?v=1111",
    };
    const updated: ProjectDTO = {
      ...project,
      coverScenarioId: 2,
      coverUrl: "/api/v1/projects/7/cover?v=2222",
    };
    vi.mocked(getProject)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(updated);
    vi.mocked(getScenarios).mockResolvedValue(scenarioPage([2, 1], 0, 2));
    vi.mocked(selectProjectCoverScenario).mockResolvedValueOnce(updated);
    renderProject();

    const coverSection = await screen.findByRole("region", {
      name: "Project cover",
    });
    expect(coverSection.querySelector("img")).toHaveAttribute(
      "src",
      "/api/v1/projects/7/cover?v=1111",
    );

    const scenarios = screen.getByRole("region", { name: "Scenarios" });
    expect(within(scenarios).getByText("Cover")).toBeInTheDocument();
    const useAsCover = within(scenarios).getByRole("button", {
      name: "Use as cover",
    });
    fireEvent.click(useAsCover);

    expect(await screen.findByText("Project cover updated")).toBeInTheDocument();
    expect(selectProjectCoverScenario).toHaveBeenCalledWith("7", 2);
    expect(coverSection.querySelector("img")).toHaveAttribute(
      "src",
      "/api/v1/projects/7/cover?v=2222",
    );
  });

  it("explains logo fallback when switching cover to an empty scenario or when cover selection fails", async () => {
    const initial: ProjectDTO = {
      ...project,
      coverScenarioId: 1,
      coverUrl: "/api/v1/projects/7/cover?v=1111",
    };
    const emptySelected: ProjectDTO = {
      ...project,
      coverScenarioId: 2,
      coverUrl: null,
    };
    vi.mocked(getProject)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(emptySelected)
      .mockResolvedValueOnce(emptySelected);
    vi.mocked(getScenarios).mockResolvedValue(scenarioPage([2, 1], 0, 2));
    vi.mocked(selectProjectCoverScenario)
      .mockResolvedValueOnce(emptySelected)
      .mockRejectedValueOnce(new HttpError(400, "Cover scenario id is required"));
    renderProject();

    fireEvent.click(
      await screen.findByRole("button", { name: "Use as cover" }),
    );

    expect(await screen.findByText("Project cover updated")).toBeInTheDocument();
    expect(
      screen.getByText(/Showing the Infracture logo until the selected scenario/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Use as cover" }));

    expect(
      await screen.findByText("Could not update project cover"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Cover scenario id is required"),
    ).toBeInTheDocument();
  });

  it("explains what deleting a scenario loses and can be cancelled", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenarios).mockResolvedValue(scenarioPage([2, 1], 0, 2));
    renderProject();

    const trigger = await screen.findByRole("button", {
      name: "Delete Scenario 2",
    });
    fireEvent.click(trigger);
    const confirmation = screen.getByRole("group", {
      name: "Confirm deletion of Scenario 2",
    });
    expect(confirmation).toHaveTextContent(
      "Its design and its run history are lost for good",
    );
    fireEvent.keyDown(confirmation, { key: "Escape" });

    expect(confirmation).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(deleteScenario).not.toHaveBeenCalled();
  });

  it("deletes a scenario, removes its card and shows the progress", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    vi.mocked(getScenarios)
      .mockResolvedValueOnce(scenarioPage([2, 1], 0, 2))
      .mockResolvedValue(scenarioPage([1], 0, 1));
    vi.mocked(getScenarioDeletions)
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ id: 2, name: "Scenario 2", error: null }]);
    renderProject();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete Scenario 2" }),
    );
    const confirm = screen.getByRole("button", { name: "Confirm deletion" });
    confirm.focus();
    fireEvent.click(confirm);

    expect(await screen.findByText("Deleting Scenario 2…")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Scenarios" })).toHaveFocus();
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
    vi.mocked(getScenarios).mockResolvedValue(scenarioPage([1], 0, 1));
    vi.mocked(deleteScenario).mockRejectedValue(new HttpError(500, "boom"));
    renderProject();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete Scenario 1" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Try again in a moment.",
    );
    expect(
      screen.getByRole("heading", { name: "Scenario 1" }),
    ).toBeInTheDocument();
  });

  it("deletes the project and goes back to the projects", async () => {
    vi.mocked(getProject).mockResolvedValue(project);
    renderProject();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete Cache lab" }),
    );
    expect(
      screen.getByRole("group", { name: "Confirm deletion of Cache lab" }),
    ).toHaveTextContent("All its scenarios and their run history are lost");
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));

    expect(await screen.findByText("Projects page")).toBeInTheDocument();
    expect(deleteProject).toHaveBeenCalledWith("7");
  });
});
