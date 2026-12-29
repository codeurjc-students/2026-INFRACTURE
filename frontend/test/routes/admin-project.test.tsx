import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteAdminProject,
  deleteAdminProjectScenario,
  getAdminProject,
  getAdminProjectScenarioDeletions,
  getAdminProjectScenarios,
  unpublishAdminProject,
} from "~/features/admin/api/admin-project-service";
import type { AdminProjectDTO } from "~/features/admin/model/AdminProjectDTO";
import { getCurrentUser } from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import AdminProjectRoute, {
  clientAction,
  clientLoader,
  ErrorBoundary,
} from "~/routes/admin-project";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/admin/api/admin-project-service");
vi.mock("~/features/auth/api/auth-service");

const adminUser: UserDTO = {
  id: 1,
  username: "infracture_admin",
  displayName: "Platform Admin",
  bio: null,
  email: "admin@example.com",
  emailVerified: true,
  followListsPublic: false,
  role: "ADMIN",
  active: true,
  avatarUrl: null,
  createdAt: "2026-10-01T10:00:00Z",
  updatedAt: "2026-10-01T10:00:00Z",
};

const ordinaryUser: UserDTO = {
  ...adminUser,
  id: 2,
  username: "alice",
  displayName: "Alice",
  bio: null,
  email: "alice@example.com",
  role: "USER",
};

const publicProject: AdminProjectDTO = {
  id: 10,
  name: "Shared Cache",
  description: "Public design",
  visibility: "PUBLIC",
  publishedAt: "2026-11-05T10:00:00Z",
  coverScenarioId: 20,
  coverUrl: "/api/v1/admin/projects/10/cover?v=1",
  owner: {
    id: 2,
    username: "alice",
    displayName: "Alice",
    active: true,
  },
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-11-05T10:00:00Z",
};

const scenario: ScenarioDTO = {
  id: 20,
  name: "Primary Scenario",
  description: "Cover scenario",
  revision: 2,
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-11-05T10:00:00Z",
};

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function AdminProjectTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;
  return <AdminProjectRoute loaderData={loaderData} />;
}

function renderAdminProject(user: UserDTO, path = "/admin/projects/10") {
  vi.mocked(getCurrentUser).mockResolvedValue(user);
  const router = createMemoryRouter(
    [
      {
        id: "routes/private-layout",
        loader: () => ({ user }),
        Component: Outlet,
        children: [
          {
            path: "/admin/projects/:projectId",
            loader: clientLoader as never,
            action: clientAction as never,
            Component: AdminProjectTestRoute,
            ErrorBoundary,
          },
          {
            path: "/admin/projects",
            Component: () => <p>Admin projects list</p>,
          },
          {
            path: "/projects/:projectId",
            Component: () => <p>Own project page</p>,
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  activeRouters.push(router);
  return { ...render(<RouterProvider router={router} />), router };
}

afterEach(() => {
  while (activeRouters.length > 0) {
    activeRouters.pop()?.dispose();
  }
  vi.clearAllMocks();
});

describe("admin project detail route", () => {
  it("denies ordinary users and renders admin-specific 404 without claiming another account owns it", async () => {
    const { unmount } = renderAdminProject(ordinaryUser);
    expect(
      await screen.findByRole("heading", {
        name: "Administrator access required",
      }),
    ).toBeInTheDocument();
    expect(getAdminProject).not.toHaveBeenCalled();
    unmount();

    vi.mocked(getAdminProject).mockRejectedValueOnce(
      new HttpError(404, "Project not found"),
    );
    vi.mocked(getAdminProjectScenarios).mockResolvedValueOnce({
      content: [],
      page: { size: 10, number: 0, totalElements: 0, totalPages: 0 },
    });
    vi.mocked(getAdminProjectScenarioDeletions).mockResolvedValueOnce([]);

    renderAdminProject(adminUser);
    expect(
      await screen.findByRole("heading", { name: "Project not found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("It does not exist or has already been removed."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to project administration" }),
    ).toHaveAttribute("href", "/admin/projects");
  });

  it("allows unpublishing a public project, deleting a scenario and deleting the project without exposing edit or Run controls", async () => {
    let currentProject = { ...publicProject };
    vi.mocked(getAdminProject).mockImplementation(async () => currentProject);
    vi.mocked(getAdminProjectScenarios).mockResolvedValue({
      content: [scenario],
      page: { size: 10, number: 0, totalElements: 1, totalPages: 1 },
    });
    vi.mocked(getAdminProjectScenarioDeletions).mockResolvedValue([]);
    vi.mocked(unpublishAdminProject).mockImplementation(async () => {
      currentProject = {
        ...currentProject,
        visibility: "PRIVATE",
        publishedAt: null,
      };
      return currentProject;
    });
    vi.mocked(deleteAdminProjectScenario).mockResolvedValue(undefined);
    vi.mocked(deleteAdminProject).mockResolvedValue(undefined);

    renderAdminProject(adminUser);

    expect(
      await screen.findByRole("heading", { name: "Shared Cache" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Cover")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /edit/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /use as cover/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /new scenario/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /run/i }),
    ).not.toBeInTheDocument();

    // Unpublish public project -> becomes private and shows no Publish button.
    fireEvent.click(screen.getByRole("button", { name: "Make private" }));
    expect(
      await screen.findByText("Project is now private"),
    ).toBeInTheDocument();
    expect(unpublishAdminProject).toHaveBeenCalledWith("10");
    expect(
      screen.queryByRole("button", { name: /publish/i }),
    ).not.toBeInTheDocument();

    // Delete scenario with confirmation.
    fireEvent.click(
      screen.getByRole("button", { name: "Delete Primary Scenario" }),
    );
    const scenarioConfirm = screen.getByRole("group", {
      name: "Confirm deletion of Primary Scenario",
    });
    fireEvent.click(
      within(scenarioConfirm).getByRole("button", { name: "Confirm deletion" }),
    );
    await vi.waitFor(() => {
      expect(deleteAdminProjectScenario).toHaveBeenCalledWith("10", "20");
    });

    // Delete project with confirmation redirects to /admin/projects.
    fireEvent.click(
      screen.getByRole("button", { name: "Delete Shared Cache" }),
    );
    const projectConfirm = screen.getByRole("group", {
      name: "Confirm deletion of Shared Cache",
    });
    fireEvent.click(
      within(projectConfirm).getByRole("button", { name: "Confirm deletion" }),
    );
    expect(await screen.findByText("Admin projects list")).toBeInTheDocument();
    expect(deleteAdminProject).toHaveBeenCalledWith("10");
  });

  it("guides admin to My projects for own private projects", async () => {
    vi.mocked(getAdminProject).mockResolvedValueOnce({
      ...publicProject,
      visibility: "PRIVATE",
      publishedAt: null,
      owner: {
        id: 1,
        username: "infracture_admin",
        displayName: "Platform Admin",
        active: true,
      },
    });
    vi.mocked(getAdminProjectScenarios).mockResolvedValueOnce({
      content: [],
      page: { size: 10, number: 0, totalElements: 0, totalPages: 0 },
    });
    vi.mocked(getAdminProjectScenarioDeletions).mockResolvedValueOnce([]);

    renderAdminProject(adminUser);

    expect(
      await screen.findByText(
        "This project is private. Publish or edit it from My projects.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open in My projects" }),
    ).toHaveAttribute("href", "/projects/10");
  });

  it("shows inactive owner without broken profile or public view links and surfaces unpublish and deletion errors", async () => {
    let currentProject: AdminProjectDTO = {
      ...publicProject,
      owner: {
        id: 2,
        username: "alice",
        displayName: "Alice",
        active: false,
      },
    };
    vi.mocked(getAdminProject).mockImplementation(async () => currentProject);
    vi.mocked(getAdminProjectScenarios).mockResolvedValue({
      content: [scenario],
      page: { size: 10, number: 0, totalElements: 1, totalPages: 1 },
    });
    vi.mocked(getAdminProjectScenarioDeletions).mockResolvedValue([]);
    vi.mocked(unpublishAdminProject)
      .mockRejectedValueOnce(new HttpError(403, "Administrator access denied"))
      .mockImplementationOnce(async () => {
        currentProject = {
          ...currentProject,
          visibility: "PRIVATE",
          publishedAt: null,
        };
        return currentProject;
      });
    vi.mocked(deleteAdminProjectScenario).mockRejectedValueOnce(
      new HttpError(503, "Cleanup service unavailable"),
    );

    renderAdminProject(adminUser);

    expect(await screen.findByText("Inactive")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /@alice/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Public view" }),
    ).not.toBeInTheDocument();

    // Unpublish error alert is surfaced cleanly.
    fireEvent.click(screen.getByRole("button", { name: "Make private" }));
    expect(
      await screen.findByText("Visibility could not be updated"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Administrator access denied"),
    ).toBeInTheDocument();

    // Succeeding unpublish for an inactive owner uses the reactivation-accurate message.
    fireEvent.click(screen.getByRole("button", { name: "Make private" }));
    expect(
      await screen.findByText(
        "This project will remain private if @alice is reactivated.",
      ),
    ).toBeInTheDocument();

    // Deletion failure (5xx) is surfaced inline with a safe fallback without navigating away.
    fireEvent.click(
      screen.getByRole("button", { name: "Delete Primary Scenario" }),
    );
    const scenarioConfirm = screen.getByRole("group", {
      name: "Confirm deletion of Primary Scenario",
    });
    fireEvent.click(
      within(scenarioConfirm).getByRole("button", { name: "Confirm deletion" }),
    );
    expect(
      await within(scenarioConfirm).findByText(
        "Something went wrong. Try again in a moment.",
      ),
    ).toBeInTheDocument();
  });
});
