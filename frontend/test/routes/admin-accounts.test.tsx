import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getAdminUsers,
  removeAdminUserAvatar,
  updateAdminUserDisplayName,
} from "~/features/admin/api/admin-user-service";
import { getCurrentUser } from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import AdminAccountsRoute, {
  adminAccountsPath,
  clientLoader,
  ErrorBoundary,
  parseAdminUserRole,
  parseAdminUserSort,
  parseAdminUserStatus,
} from "~/routes/admin-accounts";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

vi.mock("~/features/admin/api/admin-user-service");
vi.mock("~/features/auth/api/auth-service");

const adminUser: UserDTO = {
  id: 1,
  username: "infracture_admin",
  displayName: "Platform Admin",
  email: "admin@example.com",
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
  email: "alice@example.com",
  role: "USER",
  active: true,
  avatarUrl: "/api/v1/admin/users/2/avatar?v=v1",
  createdAt: "2026-10-02T10:00:00Z",
  updatedAt: "2026-10-02T10:00:00Z",
};

function account(id: number): UserDTO {
  return {
    id,
    username: `member_${id}`,
    displayName: `Member ${String.fromCharCode(64 + (id % 26 || 1))}`,
    email: `member_${id}@example.com`,
    role: "USER",
    active: true,
    avatarUrl: id === 10 ? `/api/v1/admin/users/${id}/avatar?v=v10` : null,
    createdAt: "2026-10-10T10:00:00Z",
    updatedAt: "2026-10-10T10:00:00Z",
  };
}

function pageOf(
  users: UserDTO[],
  number: number,
  totalElements: number,
): PageDTO<UserDTO> {
  return {
    content: users,
    page: {
      size: 10,
      number,
      totalElements,
      totalPages: Math.ceil(totalElements / 10),
    },
  };
}

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function AdminAccountsTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;
  return <AdminAccountsRoute loaderData={loaderData} />;
}

function renderAdminAccounts(options: { path?: string; user: UserDTO }) {
  vi.mocked(getCurrentUser).mockResolvedValue(options.user);
  const router = createMemoryRouter(
    [
      {
        id: "routes/private-layout",
        loader: () => ({ user: options.user }),
        Component: Outlet,
        children: [
          {
            path: "/admin/accounts",
            loader: clientLoader as never,
            Component: AdminAccountsTestRoute,
            ErrorBoundary,
          },
          { path: "/projects", Component: () => <p>Projects page</p> },
          { path: "/login", Component: () => <p>Login page</p> },
        ],
      },
    ],
    { initialEntries: [options.path ?? "/admin/accounts"] },
  );
  activeRouters.push(router);
  return render(<RouterProvider router={router} />);
}

afterEach(() => {
  while (activeRouters.length > 0) {
    activeRouters.pop()?.dispose();
  }
  vi.clearAllMocks();
});

describe("admin accounts route", () => {
  it("parses query parameters and builds clean URLs", () => {
    expect(parseAdminUserSort("name")).toBe("name");
    expect(parseAdminUserSort("username")).toBe("username");
    expect(parseAdminUserSort("invalid")).toBe("recent");
    expect(parseAdminUserRole("ADMIN")).toBe("ADMIN");
    expect(parseAdminUserRole("USER")).toBe("USER");
    expect(parseAdminUserRole("other")).toBe("ALL");
    expect(parseAdminUserStatus("ACTIVE")).toBe("ACTIVE");
    expect(parseAdminUserStatus("INACTIVE")).toBe("INACTIVE");
    expect(parseAdminUserStatus(null)).toBe("ALL");
    expect(adminAccountsPath("", "ALL", "ALL", "recent")).toBe(
      "/admin/accounts",
    );
    expect(adminAccountsPath(" alice ", "USER", "ACTIVE", "username")).toBe(
      "/admin/accounts?q=alice&role=USER&status=ACTIVE&sort=username",
    );
  });

  it("denies ordinary users without fetching admin endpoints or showing Admin nav", async () => {
    renderAdminAccounts({ user: ordinaryUser });

    expect(
      await screen.findByRole("heading", {
        name: "Administrator access required",
      }),
    ).toBeInTheDocument();
    expect(getAdminUsers).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("link", { name: "Admin" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit display name" }),
    ).not.toBeInTheDocument();
  });

  it("paginates accounts with initial ten and More results", async () => {
    const firstTen = Array.from({ length: 10 }, (_, i) => account(i + 10));
    const remaining = [account(20), account(21)];
    vi.mocked(getAdminUsers)
      .mockResolvedValueOnce(pageOf(firstTen, 0, 12))
      .mockResolvedValueOnce(pageOf(remaining, 1, 12));

    renderAdminAccounts({ user: adminUser });

    expect(
      await screen.findByRole("heading", { name: "Account administration" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Admin" })).toBeInTheDocument();
    expect(screen.getByText("Showing 10 of 12")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More results" }));

    expect(await screen.findByText("@member_21")).toBeInTheDocument();
    expect(screen.getByText("Showing 12 of 12")).toBeInTheDocument();
  });

  it("edits only display name inline without exposing forbidden fields or fake deactivation controls", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));
    vi.mocked(updateAdminUserDisplayName).mockResolvedValue({
      ...ordinaryUser,
      displayName: "Alice Moderated",
    });

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });
    expect(
      within(row).queryByRole("button", { name: /deactivate|delete/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      within(row).getByRole("button", { name: "Edit display name" }),
    );

    // Only displayName input exists.
    const inputs = within(row).getAllByRole("textbox");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toHaveAttribute("name", "displayName");

    fireEvent.change(inputs[0], { target: { value: "Alice Moderated" } });
    fireEvent.click(within(row).getByRole("button", { name: "Save name" }));

    expect(
      await within(row).findByText("Display name saved."),
    ).toBeInTheDocument();
    expect(updateAdminUserDisplayName).toHaveBeenCalledWith(
      ordinaryUser.id,
      "Alice Moderated",
    );
    expect(
      within(row).getByRole("heading", { name: "Alice Moderated" }),
    ).toBeInTheDocument();
  });

  it("requires confirmation before removing an avatar and supports retry after failure", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));
    vi.mocked(removeAdminUserAvatar)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce({ ...ordinaryUser, avatarUrl: null });

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });

    // Cancel aborts removal.
    fireEvent.click(within(row).getByRole("button", { name: "Remove photo" }));
    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    expect(removeAdminUserAvatar).not.toHaveBeenCalled();

    // Confirm removal -> first attempt fails -> shows error & retry without false success.
    fireEvent.click(within(row).getByRole("button", { name: "Remove photo" }));
    fireEvent.click(
      within(row).getByRole("button", { name: "Confirm removal" }),
    );

    expect(
      await within(row).findByText(
        "Could not remove profile photo. Try again.",
      ),
    ).toBeInTheDocument();
    expect(
      within(row).queryByText("Profile photo removed."),
    ).not.toBeInTheDocument();

    // Retry succeeds and clears avatar controls.
    fireEvent.click(within(row).getByRole("button", { name: "Retry removal" }));

    expect(
      await within(row).findByText("Profile photo removed."),
    ).toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: "Remove photo" }),
    ).not.toBeInTheDocument();
  });

  it("shows loading state while removing avatar and hides duplicate confirmation on failure", async () => {
    let rejectRemoval!: (error: unknown) => void;
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));
    vi.mocked(removeAdminUserAvatar).mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectRemoval = reject;
        }),
    );

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });
    fireEvent.click(within(row).getByRole("button", { name: "Remove photo" }));
    fireEvent.click(
      within(row).getByRole("button", { name: "Confirm removal" }),
    );

    const removingButton = within(row).getByRole("button", {
      name: /Removing…/,
    });
    expect(removingButton).toBeDisabled();
    expect(within(row).getByRole("button", { name: "Cancel" })).toBeDisabled();

    rejectRemoval(new HttpError(500, "Server error"));

    expect(
      await within(row).findByRole("button", { name: "Retry removal" }),
    ).toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: "Confirm removal" }),
    ).not.toBeInTheDocument();
  });

  it("cancels inline edits and photo confirmation with Escape and returns focus to their controls", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });
    fireEvent.click(
      within(row).getByRole("button", { name: "Edit display name" }),
    );
    const input = within(row).getByLabelText("Display name");
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "Discarded draft" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(
      within(row).getByRole("heading", { name: "Alice" }),
    ).toBeInTheDocument();
    expect(
      within(row).getByRole("button", { name: "Edit display name" }),
    ).toHaveFocus();

    fireEvent.click(within(row).getByRole("button", { name: "Remove photo" }));
    const cancel = within(row).getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel, { key: "Escape" });

    expect(
      within(row).queryByRole("button", { name: "Confirm removal" }),
    ).not.toBeInTheDocument();
    expect(
      within(row).getByRole("button", { name: "Remove photo" }),
    ).toHaveFocus();
    expect(updateAdminUserDisplayName).not.toHaveBeenCalled();
    expect(removeAdminUserAvatar).not.toHaveBeenCalled();
  });

  it("displays validation error when display name save fails without false success", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));
    vi.mocked(updateAdminUserDisplayName).mockRejectedValue(
      new HttpError(
        400,
        "Display name may contain only letters, spaces, hyphens and apostrophes",
      ),
    );

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });
    fireEvent.click(
      within(row).getByRole("button", { name: "Edit display name" }),
    );
    fireEvent.change(within(row).getByLabelText("Display name"), {
      target: { value: "Alice 999" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "Save name" }));

    expect(
      await within(row).findByText(
        "Display name may contain only letters, spaces, hyphens and apostrophes",
      ),
    ).toBeInTheDocument();
    expect(
      within(row).queryByText("Display name saved."),
    ).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    expect(
      within(row).getByRole("heading", { name: "Alice" }),
    ).toBeInTheDocument();
  });

  it("renders access denied when backend returns 403 and recovers from ErrorBoundary", async () => {
    vi.mocked(getAdminUsers).mockRejectedValueOnce(
      new HttpError(403, "You do not have permission to perform this action."),
    );

    renderAdminAccounts({ user: adminUser });

    expect(
      await screen.findByRole("heading", {
        name: "Administrator access required",
      }),
    ).toBeInTheDocument();

    vi.mocked(getAdminUsers)
      .mockRejectedValueOnce(new HttpError(500, "Unexpected"))
      .mockResolvedValueOnce(pageOf([adminUser], 0, 1));

    renderAdminAccounts({
      user: adminUser,
      path: "/admin/accounts?q=admin&role=ADMIN&status=ACTIVE&sort=username",
    });

    expect(
      await screen.findByRole("heading", { name: "Accounts unavailable" }),
    ).toBeInTheDocument();
    expect(getAdminUsers).toHaveBeenLastCalledWith({
      page: 0,
      q: "admin",
      role: "ADMIN",
      status: "ACTIVE",
      sort: "username",
    });

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { name: "Platform Admin" }),
    ).toBeInTheDocument();
  });

  it("redirects to login preserving filters on 401 during row edit", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));
    vi.mocked(updateAdminUserDisplayName).mockRejectedValue(
      new HttpError(401, "Authentication is required."),
    );

    renderAdminAccounts({
      user: adminUser,
      path: "/admin/accounts?q=alice&sort=name",
    });

    const row = await screen.findByRole("article", { name: "Account alice" });
    fireEvent.click(
      within(row).getByRole("button", { name: "Edit display name" }),
    );
    fireEvent.click(within(row).getByRole("button", { name: "Save name" }));

    expect(await screen.findByText("Login page")).toBeInTheDocument();
    expect(activeRouters.at(-1)?.state.location.search).toBe(
      "?redirectTo=%2Fadmin%2Faccounts%3Fq%3Dalice%26sort%3Dname",
    );
  });

  it("revalidates when editing the administrator's own account", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([adminUser], 0, 1));
    vi.mocked(updateAdminUserDisplayName).mockResolvedValue({
      ...adminUser,
      displayName: "Admin Renamed",
    });

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", {
      name: "Account infracture_admin",
    });
    const callsBefore = vi.mocked(getAdminUsers).mock.calls.length;

    fireEvent.click(
      within(row).getByRole("button", { name: "Edit display name" }),
    );
    fireEvent.change(within(row).getByLabelText("Display name"), {
      target: { value: "Admin Renamed" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "Save name" }));

    expect(
      await within(row).findByText("Display name saved."),
    ).toBeInTheDocument();
    expect(vi.mocked(getAdminUsers).mock.calls.length).toBeGreaterThan(
      callsBefore,
    );
  });

  it("submits and clears search queries and renders empty state with Clear filters", async () => {
    vi.mocked(getAdminUsers)
      .mockResolvedValueOnce(pageOf([ordinaryUser], 0, 1))
      .mockResolvedValueOnce(pageOf([], 0, 0))
      .mockResolvedValueOnce(pageOf([ordinaryUser], 0, 1));

    renderAdminAccounts({ user: adminUser });

    const searchInput = await screen.findByLabelText("Search accounts");
    fireEvent.change(searchInput, { target: { value: "nobody" } });
    fireEvent.submit(searchInput.closest("form")!);

    expect(
      await screen.findByRole("heading", { name: "No matching accounts" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Clear filters" }),
    ).toHaveAttribute("href", "/admin/accounts");

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByText("@alice")).toBeInTheDocument();
  });
});
