import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getAdminComponentTemplates,
  updateAdminComponentTemplate,
} from "~/features/admin/api/admin-catalogue-service";
import type { AdminComponentTemplateDTO } from "~/features/admin/model/AdminComponentTemplateDTO";
import { getCurrentUser } from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import AdminCatalogueRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/admin-catalogue";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/admin/api/admin-catalogue-service");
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

const systemTemplates: AdminComponentTemplateDTO[] = [
  {
    key: "http-service",
    name: "HTTP Service",
    type: "HTTP_SERVICE",
    enabled: true,
    initialConfiguration: {
      profile: "STATELESS",
      parameters: { responseDelayMs: 0 },
    },
  },
  {
    key: "redis",
    name: "Redis",
    type: "REDIS",
    enabled: false,
    initialConfiguration: {
      profile: "DEFAULT",
      parameters: {},
    },
  },
];

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function AdminCatalogueTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;
  return <AdminCatalogueRoute loaderData={loaderData} />;
}

function renderAdminCatalogue(options: { path?: string; user: UserDTO }) {
  vi.mocked(getCurrentUser).mockResolvedValue(options.user);
  const router = createMemoryRouter(
    [
      {
        id: "routes/private-layout",
        loader: () => ({ user: options.user }),
        Component: Outlet,
        children: [
          {
            path: "/admin/catalogue",
            loader: clientLoader as never,
            Component: AdminCatalogueTestRoute,
            ErrorBoundary,
          },
          { path: "/admin/accounts", Component: () => <p>Accounts page</p> },
          { path: "/projects", Component: () => <p>Projects page</p> },
          { path: "/login", Component: () => <p>Login page</p> },
        ],
      },
    ],
    { initialEntries: [options.path ?? "/admin/catalogue"] },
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

describe("admin catalogue route", () => {
  it("denies ordinary users without fetching admin templates", async () => {
    renderAdminCatalogue({ user: ordinaryUser });

    expect(
      await screen.findByRole("heading", {
        name: "Administrator access required",
      }),
    ).toBeInTheDocument();
    expect(getAdminComponentTemplates).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("navigation", { name: "Administration sections" }),
    ).not.toBeInTheDocument();
  });

  it("shows forbidden page when the backend responds with 403", async () => {
    vi.mocked(getAdminComponentTemplates).mockRejectedValueOnce(
      new HttpError(403, "Forbidden"),
    );

    renderAdminCatalogue({ user: adminUser });

    expect(
      await screen.findByRole("heading", {
        name: "Administrator access required",
      }),
    ).toBeInTheDocument();
  });

  it("lists fixed templates with status and read-only defaults and exposes no variant creation or executable fields", async () => {
    vi.mocked(getAdminComponentTemplates).mockResolvedValue(systemTemplates);

    renderAdminCatalogue({ user: adminUser });

    expect(
      await screen.findByRole("heading", { name: "Catalogue administration" }),
    ).toBeInTheDocument();

    const httpRow = screen.getByRole("article", {
      name: "Template http-service",
    });
    expect(
      within(httpRow).getByRole("heading", { name: "HTTP Service" }),
    ).toBeInTheDocument();
    expect(within(httpRow).getByText("Enabled")).toBeInTheDocument();
    expect(within(httpRow).getByText("STATELESS")).toBeInTheDocument();
    expect(within(httpRow).getByText("responseDelayMs=0")).toBeInTheDocument();

    const redisRow = screen.getByRole("article", { name: "Template redis" });
    expect(within(redisRow).getByText("Disabled")).toBeInTheDocument();
    expect(within(redisRow).getByText("No parameters")).toBeInTheDocument();
    expect(
      within(redisRow).getByRole("button", { name: "Enable Redis" }),
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: /new template/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/image/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/command/i)).not.toBeInTheDocument();
  });

  it("validates inline name editing in Unicode code points, supports Escape cancel, and saves via PATCH", async () => {
    vi.mocked(getAdminComponentTemplates).mockResolvedValue(systemTemplates);
    const thirtyEmoji = "🚀".repeat(30);
    vi.mocked(updateAdminComponentTemplate)
      .mockRejectedValueOnce(new HttpError(400, "Invalid name"))
      .mockResolvedValueOnce({
        ...systemTemplates[0],
        name: thirtyEmoji,
      });

    renderAdminCatalogue({ user: adminUser });

    const httpRow = await screen.findByRole("article", {
      name: "Template http-service",
    });
    fireEvent.click(
      within(httpRow).getByRole("button", {
        name: "Edit name of HTTP Service",
      }),
    );

    const input = within(httpRow).getByLabelText("Template name");
    // Escape cancels without calling API.
    fireEvent.change(input, { target: { value: "Temporary" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(
      within(httpRow).getByRole("heading", { name: "HTTP Service" }),
    ).toBeInTheDocument();
    expect(updateAdminComponentTemplate).not.toHaveBeenCalled();

    // Blank and >30 code points rejected client-side.
    fireEvent.click(
      within(httpRow).getByRole("button", {
        name: "Edit name of HTTP Service",
      }),
    );
    fireEvent.change(within(httpRow).getByLabelText("Template name"), {
      target: { value: "   " },
    });
    fireEvent.click(within(httpRow).getByRole("button", { name: "Save name" }));
    expect(
      within(httpRow).getByText("Template name is required."),
    ).toBeInTheDocument();

    fireEvent.change(within(httpRow).getByLabelText("Template name"), {
      target: { value: "🚀".repeat(31) },
    });
    fireEvent.click(within(httpRow).getByRole("button", { name: "Save name" }));
    expect(
      within(httpRow).getByText(
        "Template name must contain at most 30 characters.",
      ),
    ).toBeInTheDocument();
    expect(updateAdminComponentTemplate).not.toHaveBeenCalled();

    // Exactly 30 emoji code points (60 UTF-16 code units) passes client validation.
    fireEvent.change(within(httpRow).getByLabelText("Template name"), {
      target: { value: thirtyEmoji },
    });
    fireEvent.click(within(httpRow).getByRole("button", { name: "Save name" }));
    expect(
      await within(httpRow).findByText("Invalid name"),
    ).toBeInTheDocument();

    fireEvent.click(within(httpRow).getByRole("button", { name: "Save name" }));
    expect(await within(httpRow).findByText("Name saved.")).toBeInTheDocument();
    expect(
      within(httpRow).getByRole("heading", { name: thirtyEmoji }),
    ).toBeInTheDocument();
    expect(updateAdminComponentTemplate).toHaveBeenLastCalledWith(
      "http-service",
      { name: thirtyEmoji },
    );
  });

  it("toggles template availability reversibly and surfaces errors without mutating local state", async () => {
    vi.mocked(getAdminComponentTemplates).mockResolvedValue(systemTemplates);
    vi.mocked(updateAdminComponentTemplate)
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({ ...systemTemplates[0], enabled: false })
      .mockResolvedValueOnce({ ...systemTemplates[0], enabled: true });

    renderAdminCatalogue({ user: adminUser });

    const httpRow = await screen.findByRole("article", {
      name: "Template http-service",
    });
    fireEvent.click(
      within(httpRow).getByRole("button", { name: "Disable HTTP Service" }),
    );

    expect(
      await within(httpRow).findByText(
        "Could not disable template. Try again in a moment.",
      ),
    ).toBeInTheDocument();
    expect(within(httpRow).getByText("Enabled")).toBeInTheDocument();

    fireEvent.click(
      within(httpRow).getByRole("button", { name: "Disable HTTP Service" }),
    );
    expect(
      await within(httpRow).findByText("Disabled in catalogue."),
    ).toBeInTheDocument();
    expect(within(httpRow).getByText("Disabled")).toBeInTheDocument();
    expect(updateAdminComponentTemplate).toHaveBeenLastCalledWith(
      "http-service",
      { enabled: false },
    );

    fireEvent.click(
      within(httpRow).getByRole("button", { name: "Enable HTTP Service" }),
    );
    expect(
      await within(httpRow).findByText("Enabled in catalogue."),
    ).toBeInTheDocument();
    expect(within(httpRow).getByText("Enabled")).toBeInTheDocument();
    expect(updateAdminComponentTemplate).toHaveBeenLastCalledWith(
      "http-service",
      { enabled: true },
    );
  });

  it("renders ErrorBoundary when the loader fails and redirects to login on 401 during save", async () => {
    vi.mocked(getAdminComponentTemplates).mockRejectedValueOnce(
      new Error("Backend unreachable"),
    );

    const { unmount } = renderAdminCatalogue({ user: adminUser });
    expect(
      await screen.findByText("The catalogue could not be loaded"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
    unmount();

    vi.mocked(getAdminComponentTemplates).mockResolvedValue(systemTemplates);
    vi.mocked(updateAdminComponentTemplate).mockRejectedValueOnce(
      new HttpError(401, "Session expired"),
    );

    const { router } = renderAdminCatalogue({ user: adminUser });
    const httpRow = await screen.findByRole("article", {
      name: "Template http-service",
    });
    fireEvent.click(
      within(httpRow).getByRole("button", { name: "Disable HTTP Service" }),
    );

    expect(await screen.findByText("Login page")).toBeInTheDocument();
    expect(router.state.location.search).toBe(
      "?redirectTo=%2Fadmin%2Fcatalogue",
    );
  });
});
