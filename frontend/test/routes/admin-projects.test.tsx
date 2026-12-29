import { fireEvent, render, screen } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteAdminProject,
  getAdminProjectDeletions,
  getAdminProjects,
} from "~/features/admin/api/admin-project-service";
import type {
  AdminPendingProjectDeletionDTO,
  AdminProjectDTO,
} from "~/features/admin/model/AdminProjectDTO";
import { getCurrentUser } from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import {
  adminProjectsPath,
  parseAdminProjectSort,
  parseAdminProjectVisibility,
} from "~/features/admin/admin-queries";
import AdminProjectsRoute, {
  clientAction,
  clientLoader,
  ErrorBoundary,
} from "~/routes/admin-projects";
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
  id: 2,
  username: "alice",
  displayName: "Alice",
  bio: null,
  email: "alice@example.com",
  emailVerified: true,
  followListsPublic: false,
  role: "USER",
  active: true,
  avatarUrl: null,
  createdAt: "2026-10-02T10:00:00Z",
  updatedAt: "2026-10-02T10:00:00Z",
};

const sampleProjects: AdminProjectDTO[] = [
  {
    id: 10,
    name: "Private Vault",
    description: "Internal draft",
    visibility: "PRIVATE",
    publishedAt: null,
    coverScenarioId: 100,
    coverUrl: "/api/v1/admin/projects/10/cover?v=abc",
    owner: {
      id: 2,
      username: "alice",
      displayName: "Alice",
      active: false,
    },
    createdAt: "2026-11-01T10:00:00Z",
    updatedAt: "2026-11-02T10:00:00Z",
  },
  {
    id: 11,
    name: "Admin Own Lab",
    description: "Shared demo",
    visibility: "PUBLIC",
    publishedAt: "2026-11-03T10:00:00Z",
    coverScenarioId: null,
    coverUrl: null,
    owner: {
      id: 1,
      username: "infracture_admin",
      displayName: "Platform Admin",
      active: true,
    },
    createdAt: "2026-11-03T10:00:00Z",
    updatedAt: "2026-11-03T10:00:00Z",
  },
];

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function AdminProjectsTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;
  return <AdminProjectsRoute loaderData={loaderData} />;
}

function renderAdminProjects(options: { path?: string; user: UserDTO }) {
  vi.mocked(getCurrentUser).mockResolvedValue(options.user);
  const router = createMemoryRouter(
    [
      {
        id: "routes/private-layout",
        loader: () => ({ user: options.user }),
        Component: Outlet,
        children: [
          {
            path: "/admin/projects",
            loader: clientLoader as never,
            action: clientAction as never,
            Component: AdminProjectsTestRoute,
            ErrorBoundary,
          },
          {
            path: "/admin/projects/:projectId",
            loader: () =>
              new Promise((resolve) => setTimeout(resolve, 400, null)),
            Component: () => <p>Admin project detail</p>,
          },
          { path: "/projects", Component: () => <p>Projects page</p> },
        ],
      },
    ],
    { initialEntries: [options.path ?? "/admin/projects"] },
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

describe("admin projects route", () => {
  it("parses and builds filter query strings", () => {
    expect(parseAdminProjectSort("name")).toBe("name");
    expect(parseAdminProjectSort("other")).toBe("recent");
    expect(parseAdminProjectVisibility("PRIVATE")).toBe("PRIVATE");
    expect(parseAdminProjectVisibility("PUBLIC")).toBe("PUBLIC");
    expect(parseAdminProjectVisibility("invalid")).toBe("ALL");
    expect(adminProjectsPath("", "ALL", "recent")).toBe("/admin/projects");
    expect(adminProjectsPath(" vault ", "PRIVATE", "name")).toBe(
      "/admin/projects?q=vault&visibility=PRIVATE&sort=name",
    );
  });

  it("denies ordinary users without fetching admin projects", async () => {
    renderAdminProjects({ user: ordinaryUser });

    expect(
      await screen.findByRole("heading", {
        name: "Administrator access required",
      }),
    ).toBeInTheDocument();
    expect(getAdminProjects).not.toHaveBeenCalled();
    expect(getAdminProjectDeletions).not.toHaveBeenCalled();
  });

  it("renders private and public projects distinguishing owner status, Yours badge and Inspect link only", async () => {
    vi.mocked(getAdminProjects).mockResolvedValue({
      content: sampleProjects,
      page: { size: 10, number: 0, totalElements: 2, totalPages: 1 },
    });
    vi.mocked(getAdminProjectDeletions).mockResolvedValue([]);

    renderAdminProjects({ user: adminUser });

    expect(
      await screen.findByRole("heading", { name: "Project administration" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Private Vault")).toBeInTheDocument();
    expect(screen.getByText("Inactive")).toBeInTheDocument();
    expect(screen.getByText("Admin Own Lab")).toBeInTheDocument();
    expect(screen.getByText("Yours")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Inspect Private Vault" }),
    ).toHaveAttribute("href", "/admin/projects/10");

    // No inline edit, publish, run or stop controls in the list.
    expect(
      screen.queryByRole("button", { name: /make private/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /delete/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /run/i }),
    ).not.toBeInTheDocument();
  });

  it("shows pending admin project deletions with owner username and retries via admin delete action", async () => {
    const stuck: AdminPendingProjectDeletionDTO = {
      id: 42,
      name: "Busy Lab",
      ownerUsername: "alice",
      error: "volume in use",
    };
    vi.mocked(getAdminProjects).mockResolvedValue({
      content: [],
      page: { size: 10, number: 0, totalElements: 0, totalPages: 0 },
    });
    vi.mocked(getAdminProjectDeletions).mockResolvedValue([stuck]);
    vi.mocked(deleteAdminProject).mockResolvedValue(undefined);

    renderAdminProjects({ user: adminUser });

    expect(
      await screen.findByText(
        "Busy Lab (@alice) is not deleted yet: volume in use",
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Retry deleting Busy Lab (@alice)",
      }),
    );

    await vi.waitFor(() => {
      expect(deleteAdminProject).toHaveBeenCalledWith("42");
    });
  });

  it("shows ErrorBoundary when loading projects fails and 403 forbidden when backend denies", async () => {
    vi.mocked(getAdminProjects).mockRejectedValueOnce(new Error("Down"));
    vi.mocked(getAdminProjectDeletions).mockResolvedValueOnce([]);

    const { unmount } = renderAdminProjects({ user: adminUser });
    expect(
      await screen.findByText("The projects could not be loaded"),
    ).toBeInTheDocument();
    unmount();

    vi.mocked(getAdminProjects).mockRejectedValueOnce(
      new HttpError(403, "Forbidden"),
    );
    vi.mocked(getAdminProjectDeletions).mockResolvedValueOnce([]);
    renderAdminProjects({ user: adminUser });
    expect(
      await screen.findByRole("heading", {
        name: "Administrator access required",
      }),
    ).toBeInTheDocument();
  });

  it("submits search queries, clears filters and loads later pages with More results", async () => {
    const thirdProject: AdminProjectDTO = {
      ...sampleProjects[0],
      id: 12,
      name: "Page Two Lab",
    };
    vi.mocked(getAdminProjects)
      .mockResolvedValueOnce({
        content: sampleProjects,
        page: { size: 10, number: 0, totalElements: 11, totalPages: 2 },
      })
      .mockResolvedValueOnce({
        content: [thirdProject],
        page: { size: 10, number: 1, totalElements: 11, totalPages: 2 },
      })
      .mockResolvedValueOnce({
        content: [],
        page: { size: 10, number: 0, totalElements: 0, totalPages: 0 },
      })
      .mockResolvedValueOnce({
        content: sampleProjects,
        page: { size: 10, number: 0, totalElements: 2, totalPages: 1 },
      });
    vi.mocked(getAdminProjectDeletions).mockResolvedValue([]);

    const { router } = renderAdminProjects({ user: adminUser });

    expect(await screen.findByText("Private Vault")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More results" }));
    expect(await screen.findByText("Page Two Lab")).toBeInTheDocument();
    expect(getAdminProjects).toHaveBeenCalledWith({
      page: 1,
      q: "",
      visibility: "ALL",
      sort: "recent",
    });

    const searchInput = screen.getByLabelText("Search projects");
    fireEvent.change(searchInput, { target: { value: "missing-term" } });
    fireEvent.submit(searchInput.closest("form")!);

    expect(
      await screen.findByRole("heading", { name: "No matching projects" }),
    ).toBeInTheDocument();
    expect(router.state.location.search).toBe("?q=missing-term");

    fireEvent.click(screen.getByRole("link", { name: "Clear filters" }));
    expect(await screen.findByText("Private Vault")).toBeInTheDocument();
    expect(router.state.location.search).toBe("");
  });

  it("opens the clicked project even if the search has not run yet", async () => {
    vi.mocked(getAdminProjects).mockResolvedValue({
      content: sampleProjects,
      page: { size: 10, number: 0, totalElements: 2, totalPages: 1 },
    });
    vi.mocked(getAdminProjectDeletions).mockResolvedValue([]);
    renderAdminProjects({ user: adminUser });

    fireEvent.change(await screen.findByLabelText("Search projects"), {
      target: { value: "Private" },
    });
    fireEvent.click(screen.getByRole("link", { name: "Inspect Private Vault" }));

    expect(await screen.findByText("Admin project detail")).toBeInTheDocument();
  });
});
