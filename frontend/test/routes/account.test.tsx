import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { useEffect } from "react";
import { createMemoryRouter, RouterProvider, useLoaderData, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cancelEmailChange,
  changePassword,
  deleteOwnAccount,
  getCurrentUser,
  getEmailChangeStatus,
  getEmailVerificationStatus,
  logout,
  removeAvatar,
  requestEmailChange,
  updateProfile,
  uploadAvatar,
  verifyEmailCode,
} from "~/features/auth/api/auth-service";
import { getPublicProfile } from "~/features/auth/api/public-profile-service";
import { cropToSquare } from "~/features/auth/crop-image";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import { getFinishedRuns } from "~/features/execution-history/api/execution-history-service";
import type { ExecutionSummaryDTO } from "~/features/execution-history/model/ExecutionSummaryDTO";
import { getOwnActivity } from "~/features/profile/api/activity-service";
import {
  getAllProjects,
  getPinnedProjects,
  getStarredProjects,
  pinProjects,
} from "~/features/projects/api/project-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { PublicProjectDTO } from "~/features/projects/model/PublicProjectDTO";
import {
  getGraph,
  getPublicGraph,
} from "~/features/scenario-canvas/api/graph-service";
import AccountRoute, { clientAction as accountAction, clientLoader as accountLoader } from "~/routes/account";
import AccountSettingsRoute, {
  clientAction as settingsAction,
  clientLoader as settingsLoader,
} from "~/routes/account-settings";
import { clientAction as logoutAction } from "~/routes/logout";
import PrivateLayout, { clientLoader } from "~/routes/private-layout";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/auth/api/auth-service");
vi.mock("~/features/auth/api/public-profile-service");
vi.mock("~/features/auth/crop-image");
vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/profile/api/activity-service");
vi.mock("~/features/scenario-canvas/api/graph-service");
vi.mock("~/features/execution-history/api/execution-history-service");

// jsdom loads no images, so the cropper never measures one. This stand-in reports a crop at once.
const CROPPED_AREA = { x: 20, y: 0, width: 400, height: 400 };
vi.mock("react-easy-crop", () => ({
  default: function Cropper(props: {
    onCropComplete: (area: unknown, pixels: unknown) => void;
    setImageRef: (ref: { current: HTMLImageElement }) => void;
    mediaProps: { onError: () => void };
    image: string;
  }) {
    const { onCropComplete, setImageRef } = props;
    useEffect(() => {
      setImageRef({ current: document.createElement("img") });
      onCropComplete({}, CROPPED_AREA);
    }, [onCropComplete, setImageRef]);
    return <img alt="Photo to crop" src={props.image} onError={props.mediaProps.onError} />;
  },
}));

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

const privateLoader = ({ request }: { request: Request }) =>
  clientLoader({ request } as Parameters<typeof clientLoader>[0]);

function LoginPage() {
  const { search } = useLocation();

  return <p>Login page {new URLSearchParams(search).get("redirectTo")}</p>;
}

function AccountTestRoute() {
  return <AccountRoute loaderData={useLoaderData<typeof accountLoader>()} />;
}

function AccountSettingsTestRoute() {
  return <AccountSettingsRoute loaderData={useLoaderData<typeof settingsLoader>()} />;
}

function pageOf<T>(content: T[], totalElements = content.length) {
  return { content, page: { size: 10, number: 0, totalElements, totalPages: Math.ceil(totalElements / 10) } };
}

function renderAccount(
  entry: string | { pathname: string; state?: unknown } = "/account",
) {
  const router = createMemoryRouter(
    [
      {
        id: "routes/private-layout",
        loader: privateLoader,
        Component: PrivateLayout,
        children: [
          {
            path: "/account",
            Component: AccountTestRoute,
            loader: accountLoader,
            action: accountAction,
          },
          {
            path: "/account/settings",
            Component: AccountSettingsTestRoute,
            loader: settingsLoader,
            action: ({ request }) => settingsAction({ request }),
          },
          {
            path: "/account/confirm-email-change",
            Component: () => <p>Confirm email change page</p>,
          },
        ],
      },
      { path: "/logout", action: logoutAction },
      { path: "/login", Component: LoginPage },
    ],
    { initialEntries: [entry] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  vi.mocked(getEmailChangeStatus).mockResolvedValue({
    pendingEmail: null,
    codePending: false,
    resendAvailableAt: null,
    lockedUntil: null,
    resendAfterSeconds: 0,
    lockedForSeconds: 0,
  });
  vi.mocked(getAllProjects).mockResolvedValue([]);
  vi.mocked(getPinnedProjects).mockResolvedValue([]);
  vi.mocked(getStarredProjects).mockResolvedValue(pageOf<PublicProjectDTO>([]));
  vi.mocked(getPublicGraph).mockResolvedValue({
    revision: 1,
    components: [],
    connections: [],
    workload: null,
  } as never);
  vi.mocked(getOwnActivity).mockResolvedValue({ from: "2025-12-22", to: "2026-12-22", days: [] });
  vi.mocked(getFinishedRuns).mockResolvedValue({ page: pageOf<ExecutionSummaryDTO>([]), live: null });
  vi.stubGlobal("URL", Object.assign(URL, {
    createObjectURL: vi.fn(() => "blob:photo"),
    revokeObjectURL: vi.fn(),
  }));
});

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const account = {
  id: 7,
  username: "alice",
  displayName: "Alice",
  bio: null,
  email: "alice@example.com",
  emailVerified: true,
  role: "USER",
  avatarUrl: null,
  createdAt: "2026-11-24T10:00:00Z",
} as UserDTO;

function fill(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

async function section(name: string) {
  return within(await screen.findByRole("region", { name }));
}

async function openEditor() {
  fireEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
  return within(await screen.findByRole("dialog", { name: "Edit profile" }));
}

// A row of the settings page with its form open.
async function openSetting(name: string, action: string) {
  renderAccount("/account/settings");
  const row = await section(name);
  fireEvent.click(row.getByRole("button", { name: action }));
  return row;
}

describe("your profile", () => {
  const project = (id: number) =>
    ({
      id,
      name: `Lab ${id}`,
      visibility: "PUBLIC",
      publishedAt: "2026-12-01T10:00:00Z",
      coverUrl: null,
      updatedAt: "2026-12-01T10:00:00Z",
    }) as ProjectDTO;
  const run = {
    id: 41,
    projectId: 3,
    projectName: "Lab 3",
    scenarioId: 5,
    scenarioName: "Redis goes away",
    scenarioRevision: 2,
    phase: "RELEASED",
    outcome: "COMPLETED",
    stopCause: "STOP_REQUESTED",
    createdAt: "2026-12-01T10:00:00Z",
    durationSeconds: 60,
  } as ExecutionSummaryDTO;

  it("shows who you are and counts your runs, and leaves projects and runs to their own pages", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getAllProjects).mockResolvedValue(Array.from({ length: 11 }, (_, i) => project(i + 1)));
    vi.mocked(getFinishedRuns).mockResolvedValue({ page: pageOf([run], 27), live: null });
    renderAccount();

    expect(await screen.findByRole("heading", { level: 1, name: "Alice" })).toBeInTheDocument();
    expect(screen.getByText("@alice")).toBeInTheDocument();
    expect(screen.getByText("Joined 24 Nov 2026")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "11 projects" })).toHaveAttribute("href", "/projects");
    expect(screen.getByText("27").parentElement).toHaveTextContent("27 runs");

    expect(screen.queryByText("Lab 1")).not.toBeInTheDocument();
    expect(screen.queryByText("Redis goes away")).not.toBeInTheDocument();

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByText("alice@example.com")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/account/settings");
    expect(screen.queryByRole("link", { name: "Admin panel" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Your account" })).toHaveTextContent("A");
  });

  it("shows the admin panel link in the profile for administrators, not in the main navigation", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({ ...account, role: "ADMIN" });
    renderAccount();

    expect(await screen.findByRole("link", { name: "Admin panel" })).toHaveAttribute("href", "/admin/accounts");
    const mainNav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(mainNav.queryByRole("link", { name: /admin/i })).not.toBeInTheDocument();
  });

  it("still opens when its lists fail and loads them on retry", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getAllProjects)
      .mockRejectedValueOnce(new HttpError(500, "Internal detail"))
      .mockResolvedValue([project(1)]);
    vi.mocked(getPinnedProjects)
      .mockRejectedValueOnce(new HttpError(500, "Internal detail"))
      .mockResolvedValue([project(1)]);
    vi.mocked(getOwnActivity)
      .mockRejectedValueOnce(new HttpError(500, "Internal detail"))
      .mockResolvedValue({ from: "2025-12-22", to: "2026-12-22", days: [] });
    vi.mocked(getFinishedRuns)
      .mockRejectedValueOnce(new HttpError(500, "Internal detail"))
      .mockResolvedValue({ page: pageOf([run]), live: null });
    vi.mocked(getStarredProjects)
      .mockRejectedValueOnce(new HttpError(500, "Internal detail"))
      .mockResolvedValue(pageOf<PublicProjectDTO>([]));
    renderAccount();
    const pinned = await section("Pinned projects");

    expect(pinned.getByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText(/^0$/)).not.toBeInTheDocument();
    expect((await section("Activity")).getByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByRole("button", { name: "Choose projects" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /0 projects/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit profile" })).toBeEnabled();

    fireEvent.click(pinned.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "1 project" })).toBeInTheDocument();
    expect(screen.getByText("run").parentElement).toHaveTextContent("1 run");
    expect(screen.getByRole("link", { name: /Lab 1/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the pinned projects to work on them, and the activity", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({ ...account, bio: "I break caches" });
    vi.mocked(getAllProjects).mockResolvedValue([project(1), project(2)]);
    vi.mocked(getPinnedProjects).mockResolvedValue([{ ...project(2), coverScenarioId: 20 }]);
    vi.mocked(getGraph).mockResolvedValue({ components: [], connections: [], workload: null } as never);
    vi.mocked(getOwnActivity).mockResolvedValue({
      from: "2025-12-22",
      to: "2026-12-22",
      days: [{ date: "2026-12-01", projects: 1, scenarios: 0, runs: 3 }],
    });
    renderAccount();

    const pinned = await section("Pinned projects");
    const card = pinned.getByRole("link", { name: /Lab 2/ });
    expect(card).toHaveAttribute("href", "/projects/2");
    expect(card).toHaveTextContent("Published 1 Dec 2026");
    expect(await within(card).findByText("Nothing on the canvas yet")).toBeInTheDocument();
    expect(getGraph).toHaveBeenCalledWith("2", "20");
    expect(screen.getByText("I break caches")).toBeInTheDocument();
    expect((await section("Activity")).getByText("3 runs and 1 new project in the last year.")).toBeInTheDocument();
  });

  it("shows private starred projects on /account with search, sorting and empty public projects", async () => {
    const starredItem: PublicProjectDTO = {
      id: 9,
      name: "Shared empty lab",
      description: "No blocks yet",
      visibility: "PUBLIC",
      publishedAt: "2026-12-01T10:00:00Z",
      coverScenarioId: null,
      shownScenario: null,
      coverUrl: null,
      author: { username: "bob", displayName: "Bob" },
      starCount: 3,
      recentStarCount: 0,
      createdAt: "2026-11-30T10:00:00Z",
      updatedAt: "2026-12-01T10:00:00Z",
    };
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getStarredProjects).mockResolvedValue(pageOf([starredItem]));
    renderAccount();

    const starredSection = await section("Starred projects");
    expect(starredSection.getByText("Only visible to you")).toBeInTheDocument();
    expect(starredSection.getByRole("link", { name: /Shared empty lab/ })).toHaveAttribute(
      "href",
      "/discover/9",
    );
    expect(starredSection.getByText("Empty")).toBeInTheDocument();
    expect(starredSection.getByText("3 stars")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "1 starred" })).toHaveAttribute("href", "#profile-starred");

    fireEvent.click(starredSection.getByRole("combobox", { name: "Sort starred projects" }));
    const mostStars = await screen.findByRole("option", { name: "Most stars" });
    fireEvent.pointerDown(mostStars);
    fireEvent.click(mostStars);

    await waitFor(() =>
      expect(getStarredProjects).toHaveBeenLastCalledWith({ page: 0, q: "", sort: "stars" }),
    );
  });

  it("pins up to three public projects in the order they are chosen", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getAllProjects).mockResolvedValue([
      ...[1, 2, 3, 4].map(project),
      { ...project(5), visibility: "PRIVATE", publishedAt: null },
    ]);
    vi.mocked(getPinnedProjects).mockResolvedValueOnce([project(4), project(2)]).mockResolvedValue([project(2)]);
    vi.mocked(pinProjects).mockResolvedValue([]);
    renderAccount();
    fireEvent.click(await screen.findByRole("button", { name: "Choose projects" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Pinned projects" }));

    // The ones already pinned come first, in their order.
    expect(dialog.getAllByRole("checkbox").map((box) => box.closest("li")?.textContent)).toEqual([
      "1Lab 4",
      "2Lab 2",
      "Lab 1",
      "Lab 3",
    ]);
    fireEvent.click(dialog.getByRole("checkbox", { name: /Lab 4/ }));
    fireEvent.click(dialog.getByRole("checkbox", { name: /Lab 3/ }));
    fireEvent.click(dialog.getByRole("checkbox", { name: /Lab 1/ }));
    expect(dialog.getByRole("status")).toHaveTextContent("3 of 3 chosen");
    expect(dialog.getByRole("checkbox", { name: /Lab 4/ })).toBeDisabled();

    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(pinProjects).toHaveBeenCalledWith([2, 3, 1]);
    expect(changePassword).not.toHaveBeenCalled();
    expect((await section("Pinned projects")).getAllByRole("link")).toHaveLength(1);
  });

  it("asks to publish a project first when all are private", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getAllProjects).mockResolvedValue([{ ...project(1), visibility: "PRIVATE", publishedAt: null }]);
    renderAccount();

    const pinned = await section("Pinned projects");
    expect(pinned.getByRole("link", { name: "Publish a project" })).toHaveAttribute("href", "/projects");
    expect(pinned.queryByRole("button", { name: "Choose projects" })).not.toBeInTheDocument();
  });

  it("explains a pin that was not saved and forgets the project that is gone", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getAllProjects)
      .mockResolvedValueOnce([project(1), project(2)])
      .mockResolvedValue([project(2)]);
    vi.mocked(pinProjects)
      .mockRejectedValueOnce(new HttpError(404, "Public project not found"))
      .mockRejectedValueOnce(new HttpError(500, "Internal detail"));
    renderAccount();
    fireEvent.click(await screen.findByRole("button", { name: "Choose projects" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Pinned projects" }));
    fireEvent.click(dialog.getByRole("checkbox", { name: /Lab 1/ }));
    fireEvent.click(dialog.getByRole("checkbox", { name: /Lab 2/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent("no longer public");
    expect(dialog.getByRole("status")).toHaveTextContent("1 of 3 chosen");
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(dialog.getByRole("alert")).toHaveTextContent("Something went wrong"));
    expect(pinProjects).toHaveBeenLastCalledWith([2]);
  });

  it("sends a visitor without a session to the login and remembers the page", async () => {
    vi.mocked(getCurrentUser).mockRejectedValue(new HttpError(401, "Unauthorized"));
    renderAccount("/account/settings");

    expect(await screen.findByText("Login page /account/settings")).toBeInTheDocument();
  });

  it("saves the profile, closes the editor and shows the refreshed account", async () => {
    const saved = { ...account, displayName: "Alice Cooper", username: "alice_2" };
    vi.mocked(getCurrentUser).mockResolvedValueOnce(account).mockResolvedValue(saved);
    vi.mocked(updateProfile).mockResolvedValue(saved);
    renderAccount();
    const editor = await openEditor();

    fill(editor.getByLabelText("Name"), "Alice Cooper");
    fill(editor.getByLabelText("Username"), "ALICE_2");
    fill(editor.getByLabelText("Bio"), "I break caches");
    fireEvent.click(editor.getByRole("button", { name: "Save profile" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Alice Cooper" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("@alice_2")).toBeInTheDocument();
    expect(screen.getByText("Profile saved")).toBeInTheDocument();
    expect(updateProfile).toHaveBeenCalledWith({
      displayName: "Alice Cooper",
      username: "ALICE_2",
      bio: "I break caches",
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit profile" })).toHaveFocus());
  });

  it("forgets what was typed when the editor is cancelled", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    renderAccount();
    const editor = await openEditor();

    fill(editor.getByLabelText("Name"), "Someone else");
    fireEvent.click(editor.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    expect((await openEditor()).getByLabelText("Name")).toHaveValue("Alice");
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it("keeps the editor open with the focus on the error", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(updateProfile).mockRejectedValue(new HttpError(409, "Username is already in use"));
    renderAccount();
    const editor = await openEditor();

    fireEvent.click(editor.getByRole("button", { name: "Save profile" }));

    expect(await editor.findByRole("alert")).toHaveTextContent("Username is already in use");
    expect(editor.getByRole("alert")).toHaveFocus();
  });

  it("does not show a server failure as a saved change", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(updateProfile).mockRejectedValue(new HttpError(500, "Internal detail"));
    renderAccount();
    const editor = await openEditor();

    fireEvent.click(editor.getByRole("button", { name: "Save profile" }));

    expect(await editor.findByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.queryByText("Internal detail")).not.toBeInTheDocument();
    expect(screen.queryByText("Profile saved")).not.toBeInTheDocument();
  });

  it("sends an expired session to the login and back to the account", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(updateProfile).mockRejectedValue(new HttpError(401, "Authentication is required."));
    renderAccount();
    const editor = await openEditor();

    fireEvent.click(editor.getByRole("button", { name: "Save profile" }));

    expect(await screen.findByText("Login page /account")).toBeInTheDocument();
  });
});

describe("account settings", () => {
  it("lists the settings closed and signs the user out", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(logout).mockResolvedValue();
    renderAccount("/account/settings");

    expect(await screen.findByText("alice@example.com")).toBeInTheDocument();
    expect(screen.queryByLabelText("New email")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByText("Login page")).toBeInTheDocument();
    expect(logout).toHaveBeenCalledOnce();
  });

  it("keeps the new email, clears the password and shows the conflict without success", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getEmailChangeStatus).mockResolvedValue({
      pendingEmail: null,
      codePending: false,
      resendAvailableAt: null,
      lockedUntil: null,
      resendAfterSeconds: 0,
      lockedForSeconds: 0,
    });
    vi.mocked(requestEmailChange).mockRejectedValue(new HttpError(409, "Email is already in use"));
    await openSetting("Email", "Change email");
    const dialog = within(await screen.findByRole("dialog", { name: "Change email" }));
    expect(dialog.getByLabelText("New email")).toHaveFocus();

    fill(dialog.getByLabelText("New email"), "taken@example.com");
    fill(dialog.getByLabelText("Current password"), "my current secret");
    fireEvent.click(dialog.getByRole("button", { name: "Continue" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent("Email is already in use");
    expect(dialog.queryByRole("status")).not.toBeInTheDocument();
    expect(dialog.getByLabelText("New email")).toHaveValue("taken@example.com");
    expect(dialog.getByLabelText("Current password")).toHaveValue("");
    expect(screen.getAllByText("alice@example.com").length).toBeGreaterThan(0);
  });

  it("redirects to the confirmation screen when an email change request succeeds and surfaces 429 limits", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getEmailChangeStatus).mockResolvedValue({
      pendingEmail: null,
      codePending: false,
      resendAvailableAt: null,
      lockedUntil: null,
      resendAfterSeconds: 0,
      lockedForSeconds: 0,
    });
    vi.mocked(requestEmailChange)
      .mockRejectedValueOnce(new HttpError(429, "Please wait before requesting a new code.", 45))
      .mockResolvedValueOnce({
        pendingEmail: "alice.new@example.com",
        codePending: true,
        resendAvailableAt: null,
        lockedUntil: null,
        resendAfterSeconds: 60,
        lockedForSeconds: 0,
      });

    await openSetting("Email", "Change email");
    const dialog = within(await screen.findByRole("dialog", { name: "Change email" }));
    fill(dialog.getByLabelText("New email"), "alice.new@example.com");
    fill(dialog.getByLabelText("Current password"), "my current secret");
    fireEvent.click(dialog.getByRole("button", { name: "Continue" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Please wait before requesting a new code.");

    fill(dialog.getByLabelText("Current password"), "my current secret");
    fireEvent.click(dialog.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Confirm email change page")).toBeInTheDocument();
  });

  it("shows pending email change summary with Enter code and Cancel actions and handles load/cancel errors", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getEmailChangeStatus)
      .mockResolvedValueOnce({
        pendingEmail: "alice.new@example.com",
        codePending: true,
        resendAvailableAt: null,
        lockedUntil: null,
        resendAfterSeconds: 30,
        lockedForSeconds: 0,
      })
      .mockResolvedValueOnce({
        pendingEmail: null,
        codePending: false,
        resendAvailableAt: null,
        lockedUntil: null,
        resendAfterSeconds: 0,
        lockedForSeconds: 0,
      });
    vi.mocked(cancelEmailChange)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(undefined);

    renderAccount("/account/settings");
    const emailRow = await section("Email");
    expect(emailRow.getByText("Pending confirmation")).toBeInTheDocument();
    expect(emailRow.getByText("Pending change to alice.new@example.com")).toBeInTheDocument();
    expect(emailRow.getByRole("link", { name: "Enter code" })).toHaveAttribute(
      "href",
      "/account/confirm-email-change",
    );

    fireEvent.click(emailRow.getByRole("button", { name: "Cancel change" }));
    expect(
      await emailRow.findByText("Could not cancel the pending email change. Try again in a moment."),
    ).toBeInTheDocument();

    fireEvent.click(emailRow.getByRole("button", { name: "Cancel change" }));
    expect(await emailRow.findByText("Email change cancelled")).toBeInTheDocument();
    expect(emailRow.getByRole("status")).toHaveFocus();
    await waitFor(() =>
      expect(emailRow.queryByText("Pending confirmation")).not.toBeInTheDocument(),
    );
  });

  it("shows a recoverable notice when pending email change status cannot be loaded", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getEmailChangeStatus).mockRejectedValueOnce(new HttpError(500, "Unavailable"));

    renderAccount("/account/settings");
    const emailRow = await section("Email");
    expect(
      emailRow.getByText("Could not load pending email change status."),
    ).toBeInTheDocument();
  });

  it("shows the Email changed status once after redirect and clears history state so reloads do not replay it", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getEmailChangeStatus).mockResolvedValue({
      pendingEmail: null,
      codePending: false,
      resendAvailableAt: null,
      lockedUntil: null,
      resendAfterSeconds: 0,
      lockedForSeconds: 0,
    });

    const router = renderAccount({
      pathname: "/account/settings",
      state: { emailChanged: true },
    });
    const emailRow = await section("Email");
    expect(emailRow.getByText("Email changed")).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.state).toBeNull());
  });

  it("clears both passwords after a rejected change and closes the form after a saved one", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(changePassword)
      .mockRejectedValueOnce(new HttpError(400, "Current password is incorrect"))
      .mockResolvedValueOnce(account);
    const password = await openSetting("Password", "Change password");

    fill(password.getByLabelText("Current password"), "wrong secret");
    fill(password.getByLabelText("New password"), "A new secret 2027!");
    fireEvent.click(password.getByRole("button", { name: "Save password" }));

    expect(await password.findByRole("alert")).toHaveTextContent("Current password is incorrect");
    expect(password.getByLabelText("Current password")).toHaveValue("");
    expect(password.getByLabelText("New password")).toHaveValue("");

    fill(password.getByLabelText("Current password"), "right secret");
    fill(password.getByLabelText("New password"), "A new secret 2027!");
    fireEvent.click(password.getByRole("button", { name: "Save password" }));

    expect(await password.findByText("Password changed")).toBeInTheDocument();
    expect(password.getByRole("status")).toHaveFocus();
    expect(password.queryByRole("alert")).not.toBeInTheDocument();
    expect(password.queryByLabelText("Current password")).not.toBeInTheDocument();
  });

  it("returns an expired session to the settings", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getEmailChangeStatus).mockResolvedValue({
      pendingEmail: null,
      codePending: false,
      resendAvailableAt: null,
      lockedUntil: null,
      resendAfterSeconds: 0,
      lockedForSeconds: 0,
    });
    vi.mocked(requestEmailChange).mockRejectedValue(new HttpError(401, "Authentication is required."));
    await openSetting("Email", "Change email");
    const dialog = within(await screen.findByRole("dialog", { name: "Change email" }));

    fireEvent.click(dialog.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText("Login page /account/settings")).toBeInTheDocument();
  });

  it("shows unverified notice on profile and inline email verification in settings", async () => {
    const unverified = { ...account, emailVerified: false };
    const verified = { ...account, emailVerified: true };
    vi.mocked(getCurrentUser).mockResolvedValueOnce(unverified).mockResolvedValue(verified);
    vi.mocked(getEmailVerificationStatus).mockResolvedValue({
      emailVerified: false,
      codePending: true,
      resendAvailableAt: null,
      lockedUntil: null,
      resendAfterSeconds: 0,
      lockedForSeconds: 0,
    });
    vi.mocked(verifyEmailCode).mockResolvedValue(verified);

    renderAccount("/account");
    expect(await screen.findByText("Email not verified")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Until you verify it, you can't reset a forgotten password.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Verify email" })).toHaveAttribute(
      "href",
      "/account/verify-email",
    );

    vi.mocked(getCurrentUser).mockResolvedValueOnce(unverified).mockResolvedValue(verified);
    renderAccount("/account/settings");
    const emailRow = await section("Email");
    expect(emailRow.getByText("Not verified")).toBeInTheDocument();
    expect(
      emailRow.getByText(
        "Until you verify it, you can't reset a forgotten password.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(emailRow.getByRole("button", { name: "Verify email" }));
    const codeInput = await emailRow.findByLabelText("Verification code");
    fireEvent.change(codeInput, { target: { value: "123456" } });

    expect(await emailRow.findByText("Email verified", {}, { timeout: 2000 })).toBeInTheDocument();
    await waitFor(() => expect(emailRow.queryByText("Not verified")).not.toBeInTheDocument());
    expect(
      emailRow.queryByText(
        "Until you verify it, you can't reset a forgotten password.",
      ),
    ).not.toBeInTheDocument();
    expect(emailRow.queryByText("Verified")).not.toBeInTheDocument();
    expect(verifyEmailCode).toHaveBeenCalledWith("123456");
  });
});

describe("profile photo", () => {
  const photo = new File(["raw photo"], "me.jpg", { type: "image/jpeg" });
  const cropped = new NodeBlob(["cropped png"], { type: "image/png" }) as unknown as Blob;

  // The router carries the upload to the action in a Request, which is Node's. jsdom swaps in its own
  // FormData, Blob and File, which Node's Request cannot read, so these tests use Node's (a browser has
  // only one kind).
  beforeEach(async () => {
    const nodeFormData = (await new Response(new URLSearchParams()).formData()).constructor;
    vi.stubGlobal("FormData", nodeFormData);
    vi.stubGlobal("Blob", NodeBlob);
    vi.stubGlobal("File", NodeFile);
  });
  const withPhoto = { ...account, avatarUrl: "/api/v1/users/me/avatar?v=new" };

  // The button opens the hidden file input; the test hands the file to that input directly.
  function choose(file: File) {
    const input = screen
      .getByRole("region", { name: "Profile photo" })
      .querySelector<HTMLInputElement>("input[type=file]")!;
    fireEvent.change(input, { target: { files: [file] } });
  }

  it("crops the chosen photo, uploads the square and shows it in the header", async () => {
    vi.mocked(getCurrentUser).mockResolvedValueOnce({ ...account, avatarUrl: null }).mockResolvedValue(withPhoto);
    vi.mocked(cropToSquare).mockResolvedValue(cropped);
    vi.mocked(uploadAvatar).mockResolvedValue(withPhoto);
    renderAccount();
    await openEditor();
    const card = await section("Profile photo");
    expect(card.getByRole("button", { name: "Upload photo" })).toBeInTheDocument();
    expect(card.queryByRole("button", { name: "Remove photo" })).not.toBeInTheDocument();

    choose(photo);
    await card.findByAltText("Photo to crop");
    fireEvent.change(card.getByLabelText("Zoom"), { target: { value: "2" } });
    fireEvent.click(card.getByRole("button", { name: "Save photo" }));

    expect(await card.findByText("Photo saved")).toBeInTheDocument();
    expect(card.getByRole("status")).toHaveFocus();
    expect(cropToSquare).toHaveBeenCalledWith(expect.any(HTMLImageElement), CROPPED_AREA);
    expect(await (vi.mocked(uploadAvatar).mock.calls[0][0] as Blob).text()).toBe("cropped png");
    expect(card.queryByLabelText("Zoom")).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
    await screen.findByRole("button", { name: "Change photo" });
    // The open editor hides the rest of the page from assistive technology.
    expect(screen.getByRole("link", { name: "Your account", hidden: true }).querySelector("img"))
      .toHaveAttribute("src", "/api/v1/users/me/avatar?v=new");
  });

  it("keeps the cropper and the current photo when the storage is down", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(withPhoto);
    vi.mocked(cropToSquare).mockResolvedValue(cropped);
    vi.mocked(uploadAvatar).mockRejectedValue(
      new HttpError(503, "Image storage is unavailable. Try again later."),
    );
    renderAccount();
    await openEditor();
    const card = await section("Profile photo");

    choose(photo);
    await card.findByAltText("Photo to crop");
    fireEvent.click(card.getByRole("button", { name: "Save photo" }));

    expect(await card.findByRole("alert")).toHaveTextContent("Image storage is unavailable. Try again later.");
    expect(card.getByRole("alert")).toHaveFocus();
    expect(card.getByRole("button", { name: "Save photo" })).toBeEnabled();

    fireEvent.click(card.getByRole("button", { name: "Cancel" }));
    expect(card.getByRole("button", { name: "Change photo" })).toBeInTheDocument();
    expect(card.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("removes the photo and shows the initials again", async () => {
    vi.mocked(getCurrentUser).mockResolvedValueOnce(withPhoto).mockResolvedValue({ ...account, avatarUrl: null });
    vi.mocked(removeAvatar).mockResolvedValue({ ...account, avatarUrl: null });
    renderAccount();
    await openEditor();
    const card = await section("Profile photo");

    fireEvent.click(card.getByRole("button", { name: "Remove photo" }));

    expect(await card.findByText("Photo removed")).toBeInTheDocument();
    expect(removeAvatar).toHaveBeenCalled();
    expect(await card.findByRole("button", { name: "Upload photo" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Your account", hidden: true })).toHaveTextContent("A");
  });

  it("refuses files that are not photos without sending anything", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    renderAccount();
    await openEditor();
    const card = await section("Profile photo");

    choose(new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" }));

    expect(card.getByRole("alert")).toHaveTextContent("Choose a PNG, JPEG or WebP image.");
    expect(card.queryByLabelText("Zoom")).not.toBeInTheDocument();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(uploadAvatar).not.toHaveBeenCalled();
  });

  it("says when the chosen file cannot be read as an image", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    renderAccount();
    await openEditor();
    const card = await section("Profile photo");

    choose(new File(["not really"], "broken.png", { type: "image/png" }));
    fireEvent.error(await card.findByAltText("Photo to crop"));

    expect(card.getByRole("alert")).toHaveTextContent("This image could not be read. Choose another one.");
    expect(card.getByRole("button", { name: "Upload photo" })).toBeInTheDocument();
  });
});

describe("account deletion", () => {
  it("opens confirmation, closes on Escape restoring focus, handles wrong password and redirects on success", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(deleteOwnAccount)
      .mockRejectedValueOnce(new HttpError(400, "Current password is incorrect"))
      .mockResolvedValueOnce(undefined);
    renderAccount("/account/settings");
    const card = await section("Delete account");

    fireEvent.click(card.getByRole("button", { name: "Delete account" }));
    const passwordInput = card.getByLabelText("Current password");
    fireEvent.keyDown(passwordInput, { key: "Escape" });
    expect(card.getByRole("button", { name: "Delete account" })).toHaveFocus();

    fireEvent.click(card.getByRole("button", { name: "Delete account" }));
    fill(card.getByLabelText("Current password"), "wrong secret");
    fireEvent.click(card.getByRole("button", { name: "Confirm deletion" }));

    expect(await card.findByRole("alert")).toHaveTextContent("Current password is incorrect");
    expect(card.getByRole("alert")).toHaveFocus();
    expect(card.getByLabelText("Current password")).toHaveValue("");

    // Canceling and reopening clears the previous attempt's error.
    fireEvent.click(card.getByRole("button", { name: "Cancel" }));
    fireEvent.click(card.getByRole("button", { name: "Delete account" }));
    expect(card.queryByRole("alert")).not.toBeInTheDocument();

    fill(card.getByLabelText("Current password"), "my current secret");
    fireEvent.click(card.getByRole("button", { name: "Confirm deletion" }));

    expect(await screen.findByText("Login page")).toBeInTheDocument();
    expect(deleteOwnAccount).toHaveBeenLastCalledWith("my current secret");
  });

  it("explains that the sole administrator cannot be deleted and hides the delete trigger", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({ ...account, role: "ADMIN" });
    renderAccount("/account/settings");
    const card = await section("Delete account");

    expect(card.getByText("The sole administrator account cannot be deleted.")).toBeInTheDocument();
    expect(card.queryByRole("button", { name: "Delete account" })).not.toBeInTheDocument();
  });
});

describe("follow lists privacy setting and profile counts", () => {
  it("toggles follow list visibility in settings, shows Saved, and surfaces errors", async () => {
    let current = { ...account, followListsPublic: false };
    vi.mocked(getCurrentUser).mockImplementation(async () => current);
    vi.mocked(updateProfile)
      .mockImplementationOnce(async (patch) => {
        current = {
          ...current,
          followListsPublic: Boolean(patch.followListsPublic),
        };
        return current;
      })
      .mockRejectedValueOnce(new HttpError(500, "Unavailable"));

    renderAccount("/account/settings");
    const card = await section("Followers and following");
    const toggle = card.getByRole("switch", {
      name: "Followers and following",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");

    fireEvent.click(toggle);
    expect(await card.findByText("Saved")).toBeInTheDocument();
    expect(updateProfile).toHaveBeenCalledWith({ followListsPublic: true });
    await waitFor(() =>
      expect(toggle).toHaveAttribute("aria-checked", "true"),
    );

    fireEvent.click(toggle);
    expect(await card.findByRole("alert")).toHaveTextContent(
      "Could not update privacy setting",
    );
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  it("shows clickable inline followers and following links on /account", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(account);
    vi.mocked(getPublicProfile).mockResolvedValue({
      username: account.username,
      displayName: account.displayName,
      bio: account.bio,
      avatarUrl: account.avatarUrl,
      createdAt: account.createdAt,
      followersCount: 9,
      followingCount: 3,
      followListsPublic: false,
    });

    renderAccount("/account");

    const followersLink = await screen.findByRole("link", {
      name: /9 followers/i,
    });
    const followingLink = screen.getByRole("link", { name: /3 following/i });
    expect(followersLink).toHaveAttribute("href", "/users/alice/followers");
    expect(followingLink).toHaveAttribute("href", "/users/alice/following");
  });
});
