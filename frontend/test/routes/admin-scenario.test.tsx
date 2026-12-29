import "../react-flow-mocks";
import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getAdminProject,
  getAdminProjectScenario,
  getAdminProjectScenarioGraph,
} from "~/features/admin/api/admin-project-service";
import type { AdminProjectDTO } from "~/features/admin/model/AdminProjectDTO";
import { getCurrentUser } from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import {
  getComponentContracts,
  getComponentTemplates,
} from "~/features/component-catalogue/api/component-template-service";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import AdminScenarioRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/admin-scenario";
import { HttpError } from "~/shared/api/api-fetch";
import {
  componentContracts,
  httpService,
  postgresql,
  redis,
} from "../fixtures/component-templates";

vi.mock("~/features/admin/api/admin-project-service");
vi.mock("~/features/auth/api/auth-service");
vi.mock("~/features/component-catalogue/api/component-template-service");

const templatesPage = {
  content: [httpService, redis, postgresql],
  page: { size: 100, totalElements: 3, totalPages: 1, number: 0 },
};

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

const privateProject: AdminProjectDTO = {
  id: 10,
  name: "Private Vault",
  description: "Confidential",
  visibility: "PRIVATE",
  publishedAt: null,
  coverScenarioId: 20,
  coverUrl: null,
  owner: {
    id: 2,
    username: "bob_inactive",
    displayName: "Bob Dormant",
    active: false,
  },
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-11-01T10:00:00Z",
};

const scenario: ScenarioDTO = {
  id: 20,
  name: "Private Graph",
  description: "Read-only inspection",
  revision: 3,
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-11-01T10:00:00Z",
};

const graph: PublicScenarioGraphDTO = {
  revision: 3,
  components: [
    {
      key: "11111111-1111-4111-8111-111111111111",
      templateKey: "http-service",
      type: "HTTP_SERVICE",
      name: "orders-api",
      position: { x: 120, y: 120 },
      profile: "STATELESS",
      parameters: {
        responseDelayMs: 25,
        responseJitterMs: 0,
        maxConcurrentRequests: 20,
        errorRatePercent: 0,
      },
    },
  ],
  connections: [],
  workload: null,
};

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function AdminScenarioTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;
  return <AdminScenarioRoute loaderData={loaderData} />;
}

function renderAdminScenario(user: UserDTO) {
  vi.mocked(getCurrentUser).mockResolvedValue(user);
  const router = createMemoryRouter(
    [
      {
        id: "routes/private-layout",
        loader: () => ({ user }),
        Component: Outlet,
        children: [
          {
            path: "/admin/projects/:projectId/scenarios/:scenarioId",
            loader: clientLoader as never,
            Component: AdminScenarioTestRoute,
            ErrorBoundary,
          },
          { path: "/admin/projects", Component: () => <p>Admin projects</p> },
        ],
      },
    ],
    { initialEntries: ["/admin/projects/10/scenarios/20"] },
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

describe("admin scenario viewer route", () => {
  it("renders private scenario read-only with admin breadcrumbs, inactive owner status and zero edit or execution controls", async () => {
    vi.mocked(getAdminProject).mockResolvedValue(privateProject);
    vi.mocked(getAdminProjectScenario).mockResolvedValue(scenario);
    vi.mocked(getAdminProjectScenarioGraph).mockResolvedValue(graph);
    vi.mocked(getComponentTemplates).mockResolvedValue(templatesPage);
    vi.mocked(getComponentContracts).mockResolvedValue(componentContracts);

    renderAdminScenario(adminUser);

    expect(
      await screen.findByRole("heading", { name: "Private Graph" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Private · Read-only")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute(
      "href",
      "/admin/projects",
    );
    expect(
      screen.getByRole("link", { name: "Private Vault" }),
    ).toHaveAttribute("href", "/admin/projects/10");

    // Open component directory, select a node and confirm the inspector is strictly read-only.
    fireEvent.click(screen.getByRole("button", { name: "Components (1)" }));
    fireEvent.click(screen.getByRole("button", { name: /orders-api/i }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(
      within(inspector).getByRole("heading", { name: "orders-api" }),
    ).toBeInTheDocument();
    expect(within(inspector).getByText("STATELESS")).toBeInTheDocument();
    expect(within(inspector).getByText("25")).toBeInTheDocument();
    expect(within(inspector).queryAllByRole("textbox")).toHaveLength(0);
    expect(within(inspector).queryAllByRole("spinbutton")).toHaveLength(0);
    expect(
      within(inspector).queryByRole("button", { name: /delete|remove/i }),
    ).not.toBeInTheDocument();

    // Open Details panel: shows Owner without linking to inactive public profile.
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("Inactive")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /bob_inactive/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Administrative view is read-only/i),
    ).toBeInTheDocument();

    // No Save, Run, Stop, Clone or History controls exist.
    expect(
      screen.queryByRole("button", { name: /save/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /run/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /stop/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /clone/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /clone/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /history/i }),
    ).not.toBeInTheDocument();
  });

  it("renders admin-specific 404 when scenario is missing", async () => {
    vi.mocked(getAdminProject).mockResolvedValue(privateProject);
    vi.mocked(getAdminProjectScenario).mockRejectedValueOnce(
      new HttpError(404, "Scenario not found"),
    );
    vi.mocked(getAdminProjectScenarioGraph).mockRejectedValueOnce(
      new HttpError(404, "Scenario not found"),
    );
    vi.mocked(getComponentTemplates).mockResolvedValue(templatesPage);
    vi.mocked(getComponentContracts).mockResolvedValue(componentContracts);

    renderAdminScenario(adminUser);

    expect(
      await screen.findByRole("heading", { name: "Scenario not found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to project administration" }),
    ).toHaveAttribute("href", "/admin/projects");
  });
});
