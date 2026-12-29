import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  deactivateAdminUser,
  deleteAdminUser,
  getAdminUser,
  getAdminUserDeletions,
  getAdminUsers,
  reactivateAdminUser,
  removeAdminUserAvatar,
  updateAdminUserDisplayName,
} from "~/features/admin/api/admin-user-service";
import type {
  AdminUserDTO,
  PendingAccountDeletionDTO,
} from "~/features/admin/model/AdminUserDTO";
import { getCurrentUser } from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import {
  adminAccountsPath,
  parseAdminUserRole,
  parseAdminUserSort,
  parseAdminUserStatus,
} from "~/features/admin/admin-queries";
import AdminAccountsRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/admin-accounts";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

vi.mock("~/features/admin/api/admin-user-service");
vi.mock("~/features/auth/api/auth-service");

const adminUser: AdminUserDTO & UserDTO = {
  bio: null,
  id: 1,
  username: "infracture_admin",
  displayName: "Platform Admin",
  email: "admin@example.com",
  emailVerified: true,
  followListsPublic: false,
  role: "ADMIN",
  active: true,
  avatarUrl: null,
  createdAt: "2026-10-01T10:00:00Z",
  updatedAt: "2026-10-01T10:00:00Z",
  activeExecution: null,
};

const ordinaryUser: AdminUserDTO & UserDTO = {
  bio: null,
  id: 2,
  username: "alice",
  displayName: "Alice",
  email: "alice@example.com",
  emailVerified: true,
  followListsPublic: false,
  role: "USER",
  active: true,
  avatarUrl: "/api/v1/admin/users/2/avatar?v=v1",
  createdAt: "2026-10-02T10:00:00Z",
  updatedAt: "2026-10-02T10:00:00Z",
  activeExecution: null,
};

function account(id: number): AdminUserDTO {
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
    activeExecution: null,
  };
}

function pageOf(
  users: AdminUserDTO[],
  number: number,
  totalElements: number,
): PageDTO<AdminUserDTO> {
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
  if (vi.mocked(getAdminUserDeletions).getMockImplementation() === undefined) {
    vi.mocked(getAdminUserDeletions).mockResolvedValue([]);
  }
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
          {
            path: "/admin/projects",
            loader: () =>
              new Promise((resolve) => setTimeout(resolve, 400, null)),
            Component: () => <p>Project administration page</p>,
          },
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
      screen.queryByRole("navigation", { name: "Administration sections" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /admin/i }),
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
    expect(
      screen.getByRole("navigation", { name: "Administration sections" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Admin" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Showing 10 of 12")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More results" }));

    expect(await screen.findByText("@member_21")).toBeInTheDocument();
    expect(screen.getByText("Showing 12 of 12")).toBeInTheDocument();
  });

  it("edits only display name inline without exposing forbidden fields", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));
    vi.mocked(updateAdminUserDisplayName).mockResolvedValue({
      ...ordinaryUser,
      displayName: "Alice Moderated",
    });

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });

    fireEvent.click(
      within(row).getByRole("button", { name: "Edit display name" }),
    );

    // Only displayName input exists; Delete stays disabled while editing.
    const inputs = within(row).getAllByRole("textbox");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toHaveAttribute("name", "displayName");
    expect(
      within(row).getByRole("button", { name: "Delete alice" }),
    ).toBeDisabled();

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
      await screen.findByText("The accounts could not be loaded"),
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
    expect(screen.getByRole("link", { name: "Clear filters" })).toHaveAttribute(
      "href",
      "/admin/accounts",
    );

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByText("@alice")).toBeInTheDocument();
  });

  it("leaves the page when asked even if the search has not run yet", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));
    renderAdminAccounts({ user: adminUser });

    fireEvent.change(await screen.findByLabelText("Search accounts"), {
      target: { value: "alice" },
    });
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Administration sections" }),
      ).getByRole("link", { name: "Projects" }),
    );

    expect(
      await screen.findByText("Project administration page"),
    ).toBeInTheDocument();
  });

  it("rejects sole-admin deactivation and deletion inline by policy without calling the API", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([adminUser], 0, 1));

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", {
      name: "Account infracture_admin",
    });
    const deactivateButton = within(row).getByRole("button", {
      name: "Deactivate infracture_admin",
    });
    expect(deactivateButton).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(deactivateButton);

    expect(await within(row).findByRole("alert")).toHaveTextContent(
      "The sole administrator account cannot be deactivated or deleted.",
    );
    expect(deactivateAdminUser).not.toHaveBeenCalled();

    const deleteButton = within(row).getByRole("button", {
      name: "Delete infracture_admin",
    });
    expect(deleteButton).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(deleteButton);
    expect(within(row).getByRole("alert")).toHaveTextContent(
      "The sole administrator account cannot be deactivated or deleted.",
    );
    expect(deleteAdminUser).not.toHaveBeenCalled();
  });

  it("keeps an unsaved display name edit when the sole-admin Deactivate button is clicked", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([adminUser], 0, 1));

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", {
      name: "Account infracture_admin",
    });
    fireEvent.click(
      within(row).getByRole("button", { name: "Edit display name" }),
    );
    fireEvent.change(
      within(row).getByRole("textbox", { name: "Display name" }),
      {
        target: { value: "Draft name" },
      },
    );

    fireEvent.click(
      within(row).getByRole("button", { name: "Deactivate infracture_admin" }),
    );

    expect(
      within(row).getByRole("textbox", { name: "Display name" }),
    ).toHaveValue("Draft name");
    expect(within(row).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("confirms deactivation, shows deactivated status, and reactivates with new-login guidance", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));
    vi.mocked(deactivateAdminUser).mockResolvedValue({
      ...ordinaryUser,
      active: false,
      activeExecution: null,
    });
    vi.mocked(reactivateAdminUser).mockResolvedValue({
      ...ordinaryUser,
      active: true,
      activeExecution: null,
    });

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });
    fireEvent.click(
      within(row).getByRole("button", { name: "Deactivate alice" }),
    );
    expect(
      within(row).getByText(/Active sessions and live streams will end/i),
    ).toBeInTheDocument();

    fireEvent.keyDown(
      within(row).getByRole("group", {
        name: "Confirm deactivation for alice",
      }),
      { key: "Escape" },
    );
    expect(deactivateAdminUser).not.toHaveBeenCalled();

    fireEvent.click(
      within(row).getByRole("button", { name: "Deactivate alice" }),
    );
    fireEvent.click(
      within(row).getByRole("button", { name: "Confirm deactivation" }),
    );

    expect(deactivateAdminUser).toHaveBeenCalledWith(ordinaryUser.id);
    expect(await within(row).findByText("Inactive")).toBeInTheDocument();
    expect(within(row).getByText("Account deactivated.")).toBeInTheDocument();

    fireEvent.click(
      within(row).getByRole("button", { name: "Reactivate alice" }),
    );
    expect(reactivateAdminUser).toHaveBeenCalledWith(ordinaryUser.id);
    expect(
      await within(row).findByText(
        "Account reactivated. The user must sign in again.",
      ),
    ).toBeInTheDocument();
    expect(within(row).getByText("Active")).toBeInTheDocument();
  });

  it("shows pending cleanup progress, polls until cleaned, and offers retry when automatic attempts fail", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));
    vi.mocked(deactivateAdminUser)
      .mockResolvedValueOnce({
        ...ordinaryUser,
        active: false,
        activeExecution: {
          phase: "STOPPING",
          stopCause: "ACCOUNT_DEACTIVATED",
          cleanupFailures: 3,
          cleanupError: "docker compose down failed",
          cleanupRetryNeeded: true,
        },
      })
      .mockResolvedValueOnce({
        ...ordinaryUser,
        active: false,
        activeExecution: {
          phase: "STOPPING",
          stopCause: "ACCOUNT_DEACTIVATED",
          cleanupFailures: 0,
          cleanupError: "docker compose down failed",
          cleanupRetryNeeded: false,
        },
      });
    vi.mocked(getAdminUser)
      .mockResolvedValueOnce({
        ...ordinaryUser,
        active: false,
        activeExecution: {
          phase: "STOPPING",
          stopCause: "ACCOUNT_DEACTIVATED",
          cleanupFailures: 1,
          cleanupError: "docker compose down failed",
          cleanupRetryNeeded: false,
        },
      })
      .mockResolvedValueOnce({
        ...ordinaryUser,
        active: false,
        activeExecution: null,
      });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });
    fireEvent.click(
      within(row).getByRole("button", { name: "Deactivate alice" }),
    );
    fireEvent.click(
      within(row).getByRole("button", { name: "Confirm deactivation" }),
    );

    expect(
      await within(row).findByText(
        /active execution cleanup failed after 3 attempts: docker compose down failed/i,
      ),
    ).toBeInTheDocument();
    expect(
      within(row).queryByText("Account deactivated."),
    ).not.toBeInTheDocument();

    fireEvent.click(within(row).getByRole("button", { name: "Retry cleanup" }));
    expect(
      await within(row).findByText(/Removing active execution containers/i),
    ).toBeInTheDocument();

    expect(getAdminUser).not.toHaveBeenCalled();

    // Each poll waits two seconds; an automatic failed attempt keeps polling.
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(
      within(row).getByText(
        /Cleanup failed \(attempt 1\): docker compose down failed\. Retrying automatically/i,
      ),
    ).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(
      within(row).getByText("Active execution stopped and cleaned up."),
    ).toBeInTheDocument();
    expect(getAdminUser).toHaveBeenCalledTimes(2);
    expect(getAdminUser).toHaveBeenCalledWith(ordinaryUser.id);

    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(getAdminUser).toHaveBeenCalledTimes(2);
  });

  it("displays 409 conflict detail returned by the server on deactivation failure", async () => {
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([ordinaryUser], 0, 1));
    vi.mocked(deactivateAdminUser).mockRejectedValue(
      new HttpError(409, "The administrator cannot be deactivated or deleted"),
    );

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });
    fireEvent.click(
      within(row).getByRole("button", { name: "Deactivate alice" }),
    );
    fireEvent.click(
      within(row).getByRole("button", { name: "Confirm deactivation" }),
    );

    expect(await within(row).findByRole("alert")).toHaveTextContent(
      "The administrator cannot be deactivated or deleted",
    );
    expect(
      within(row).getByRole("button", { name: "Deactivate alice" }),
    ).toHaveFocus();
  });

  it("confirms account deletion, removes the row from the list, polls progress, handles retry and announces completion", async () => {
    const pendingRunning: PendingAccountDeletionDTO = {
      id: ordinaryUser.id,
      username: ordinaryUser.username,
      displayName: ordinaryUser.displayName,
      requestedAt: "2026-12-13T10:00:00Z",
      remainingProjects: 2,
      error: null,
      activeExecution: {
        phase: "RUNNING",
        stopCause: "ACCOUNT_DEACTIVATED",
        cleanupFailures: 0,
        cleanupError: null,
        cleanupRetryNeeded: false,
      },
    };
    const pendingBlocked: PendingAccountDeletionDTO = {
      ...pendingRunning,
      error: "docker volume rm failed",
      activeExecution: {
        phase: "STOPPING",
        stopCause: "ACCOUNT_DEACTIVATED",
        cleanupFailures: 3,
        cleanupError: "docker volume rm failed",
        cleanupRetryNeeded: true,
      },
    };

    vi.mocked(getAdminUsers)
      .mockResolvedValueOnce(pageOf([ordinaryUser], 0, 1))
      .mockResolvedValue(pageOf([], 0, 0));
    vi.mocked(getAdminUserDeletions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([pendingRunning])
      .mockResolvedValueOnce([pendingBlocked])
      .mockResolvedValue([]);
    vi.mocked(deleteAdminUser).mockResolvedValue(undefined);

    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });
    fireEvent.click(within(row).getByRole("button", { name: "Delete alice" }));
    expect(
      within(row).getByText(
        /profile, avatar, projects, scenarios and execution history will be permanently removed/i,
      ),
    ).toBeInTheDocument();

    fireEvent.keyDown(
      within(row).getByRole("group", { name: "Confirm deletion for alice" }),
      { key: "Escape" },
    );
    expect(deleteAdminUser).not.toHaveBeenCalled();

    fireEvent.click(within(row).getByRole("button", { name: "Delete alice" }));
    fireEvent.click(
      within(row).getByRole("button", { name: "Confirm deletion" }),
    );

    expect(deleteAdminUser).toHaveBeenCalledWith(ordinaryUser.id);

    // Account disappears from the list even when total drops to 0, while pending panel stays visible.
    expect(
      await screen.findByText(/Deleting @alice — stopping active execution/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "Account alice" }),
    ).not.toBeInTheDocument();

    // Next poll surfaces blocked Docker cleanup error with Retry.
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(
      screen.getByText(
        /@alice is not deleted yet — active execution cleanup failed after 3 attempts: docker volume rm failed/i,
      ),
    ).toBeInTheDocument();

    // Clicking Retry handles 404 (if already completed) cleanly as finished.
    vi.mocked(deleteAdminUser).mockRejectedValueOnce(
      new HttpError(404, "User not found"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Retry deleting alice" }),
    );

    expect(await screen.findByText("Deleted @alice.")).toBeInTheDocument();
  });

  it("stops polling deactivation cleanup when another admin deletes the account (404)", async () => {
    const inactiveStopping: AdminUserDTO = {
      ...ordinaryUser,
      active: false,
      activeExecution: {
        phase: "STOPPING",
        stopCause: "ACCOUNT_DEACTIVATED",
        cleanupFailures: 0,
        cleanupError: null,
        cleanupRetryNeeded: false,
      },
    };
    vi.mocked(getAdminUsers)
      .mockResolvedValueOnce(pageOf([inactiveStopping], 0, 1))
      .mockResolvedValue(pageOf([], 0, 0));
    vi.mocked(getAdminUser).mockRejectedValue(
      new HttpError(404, "User not found"),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });

    renderAdminAccounts({ user: adminUser });

    expect(
      await screen.findByRole("article", { name: "Account alice" }),
    ).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(getAdminUser).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(getAdminUser).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("article", { name: "Account alice" }),
    ).not.toBeInTheDocument();
  });

  it("preserves unsaved edits on other rows when a pending deletion finishes without calling revalidate during render", async () => {
    const bob: AdminUserDTO = {
      ...ordinaryUser,
      id: 3,
      username: "bob",
      displayName: "Bob",
      email: "bob@example.com",
      avatarUrl: null,
    };
    const pendingAlice: PendingAccountDeletionDTO = {
      id: ordinaryUser.id,
      username: ordinaryUser.username,
      displayName: ordinaryUser.displayName,
      requestedAt: "2026-12-13T10:00:00Z",
      remainingProjects: 0,
      error: null,
      activeExecution: null,
    };
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([bob], 0, 1));
    vi.mocked(getAdminUserDeletions)
      .mockResolvedValueOnce([pendingAlice])
      .mockResolvedValueOnce([]);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
      consoleError.mockRestore();
    });

    renderAdminAccounts({ user: adminUser });

    const bobRow = await screen.findByRole("article", { name: "Account bob" });
    expect(
      screen.getByText(/Deleting @alice — removing profile and account/i),
    ).toBeInTheDocument();
    fireEvent.click(
      within(bobRow).getByRole("button", { name: "Edit display name" }),
    );
    fireEvent.change(
      within(bobRow).getByRole("textbox", { name: "Display name" }),
      { target: { value: "Bob Unsaved Draft" } },
    );

    await act(() => vi.advanceTimersByTimeAsync(2000));

    expect(screen.getByText("Deleted @alice.")).toBeInTheDocument();
    expect(
      within(bobRow).getByRole("textbox", { name: "Display name" }),
    ).toHaveValue("Bob Unsaved Draft");
    expect(getAdminUsers).toHaveBeenCalledTimes(1);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("announces completion even when a fast deletion finishes before the first deletions reload", async () => {
    vi.mocked(getAdminUsers)
      .mockResolvedValueOnce(pageOf([ordinaryUser], 0, 1))
      .mockResolvedValue(pageOf([], 0, 0));
    vi.mocked(getAdminUserDeletions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    vi.mocked(deleteAdminUser).mockResolvedValue(undefined);

    renderAdminAccounts({ user: adminUser });

    const row = await screen.findByRole("article", { name: "Account alice" });
    fireEvent.click(within(row).getByRole("button", { name: "Delete alice" }));
    fireEvent.click(
      within(row).getByRole("button", { name: "Confirm deletion" }),
    );

    expect(await screen.findByText("Deleted @alice.")).toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "Account alice" }),
    ).not.toBeInTheDocument();
  });

  it("avoids double periods in storage errors and clears Retry errors once deletion completes", async () => {
    const pendingStorageError: PendingAccountDeletionDTO = {
      id: ordinaryUser.id,
      username: ordinaryUser.username,
      displayName: ordinaryUser.displayName,
      requestedAt: "2026-12-13T10:00:00Z",
      remainingProjects: 1,
      error:
        "Some of its data could not be removed. It is retried automatically.",
      activeExecution: null,
    };
    vi.mocked(getAdminUsers).mockResolvedValue(pageOf([], 0, 0));
    vi.mocked(getAdminUserDeletions)
      .mockResolvedValueOnce([pendingStorageError])
      .mockResolvedValueOnce([]);
    vi.mocked(deleteAdminUser).mockRejectedValueOnce(
      new HttpError(503, "Storage unavailable"),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });

    renderAdminAccounts({ user: adminUser });

    const message = await screen.findByText(
      /@alice is not deleted yet: Some of its data could not be removed\. It is retried automatically\./,
    );
    expect(message.textContent).not.toContain("..");

    fireEvent.click(
      screen.getByRole("button", { name: "Retry deleting alice" }),
    );
    expect(await screen.findByText("Storage unavailable")).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByText("Deleted @alice.")).toBeInTheDocument();
    expect(screen.queryByText("Storage unavailable")).not.toBeInTheDocument();
  });
});
