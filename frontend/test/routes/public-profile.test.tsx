import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicProfileDTO } from "~/features/auth/model/PublicProfileDTO";
import { getPublicActivity } from "~/features/profile/api/activity-service";
import type { PublicProjectDTO } from "~/features/projects/model/PublicProjectDTO";
import { getPublicGraph } from "~/features/scenario-canvas/api/graph-service";
import PublicProfileRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/public-profile";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

const getPublicProfileMock = vi.fn();
const getUserFollowMock = vi.fn();
const followUserMock = vi.fn();
const unfollowUserMock = vi.fn();
const getPublicProjectsMock = vi.fn();
const getPublicPinnedProjectsMock = vi.fn();

vi.mock("~/features/auth/api/public-profile-service", () => ({
  getPublicProfile: (...args: unknown[]) => getPublicProfileMock(...args),
  getUserFollow: (...args: unknown[]) => getUserFollowMock(...args),
  followUser: (...args: unknown[]) => followUserMock(...args),
  unfollowUser: (...args: unknown[]) => unfollowUserMock(...args),
}));

vi.mock("~/features/projects/api/project-service", () => ({
  getPublicProjects: (...args: unknown[]) => getPublicProjectsMock(...args),
  getPublicPinnedProjects: (...args: unknown[]) =>
    getPublicPinnedProjectsMock(...args),
}));

vi.mock("~/features/profile/api/activity-service");
vi.mock("~/features/scenario-canvas/api/graph-service");

const aliceProfile: PublicProfileDTO = {
  username: "alice",
  displayName: "Alice Author",
  bio: "I break caches so you do not have to.",
  avatarUrl: "/api/v1/public/users/alice/avatar?v=123",
  createdAt: "2026-10-01T10:00:00Z",
  followersCount: 7,
  followingCount: 4,
  followListsPublic: false,
};

function project(id: number, name: string): PublicProjectDTO {
  return {
    id,
    name,
    description: "Published topology",
    visibility: "PUBLIC",
    publishedAt: "2026-10-20T10:00:00Z",
    coverScenarioId: null,
    shownScenario: null,
    coverUrl: null,
    author: { username: "alice", displayName: "Alice Author" },
    starCount: id,
    recentStarCount: 0,
    createdAt: "2026-10-19T10:00:00Z",
    updatedAt: "2026-10-20T10:00:00Z",
  };
}

function pageOf(
  content: PublicProjectDTO[],
  totalElements = content.length,
  number = 0,
): PageDTO<PublicProjectDTO> {
  return {
    content,
    page: {
      size: 10,
      number,
      totalElements,
      totalPages: Math.ceil(totalElements / 10),
    },
  };
}

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function PublicProfileTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;

  return <PublicProfileRoute loaderData={loaderData} />;
}

function renderPublicProfile(
  path = "/users/alice",
  viewer: {
    username: string;
    displayName: string;
    avatarUrl: string | null;
    role: "USER" | "ADMIN";
  } | null = null,
) {
  const router = createMemoryRouter(
    [
      {
        id: "routes/public-layout",
        loader: () => ({ user: viewer }),
        Component: Outlet,
        children: [
          {
            path: "/users/:username",
            loader: clientLoader as never,
            Component: PublicProfileTestRoute,
            ErrorBoundary,
          },
          { path: "/discover", Component: () => <p>Discover page</p> },
          {
            path: "/discover/:projectId",
            Component: () => <p>Public project</p>,
          },
          { path: "/login", Component: () => <p>Login page</p> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

describe("PublicProfileRoute", () => {
  beforeEach(() => {
    vi.mocked(getPublicGraph).mockRejectedValue(new HttpError(500, "no"));
    getPublicPinnedProjectsMock.mockResolvedValue([]);
    vi.mocked(getPublicActivity).mockResolvedValue({
      from: "2025-12-22",
      to: "2026-12-22",
      days: [{ date: "2026-12-01", projects: 0, scenarios: 2, runs: 1 }],
    });
  });

  afterEach(() => {
    activeRouters.splice(0).forEach((router) => router.dispose());
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders visible profile fields, real avatar, pagination and no private controls", async () => {
    const firstPage = pageOf(
      Array.from({ length: 10 }, (_, i) => project(i + 1, `Public lab ${i + 1}`)),
      11,
      0,
    );
    const secondPage = pageOf([project(11, "Public lab 11")], 11, 1);

    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(secondPage);

    renderPublicProfile("/users/alice");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Alice Author" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("@alice").length).toBeGreaterThan(0);
    expect(
      screen.getByText("I break caches so you do not have to."),
    ).toBeInTheDocument();
    expect(screen.getByText("11").parentElement).toHaveTextContent(
      "11 public projects",
    );
    expect(
      screen.getByText("1 run and 2 new scenarios in the last year."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Pinned projects" }),
    ).not.toBeInTheDocument();

    const avatarImg = document.querySelector("img");
    expect(avatarImg).not.toBeNull();
    expect(avatarImg?.getAttribute("src")).toBe(aliceProfile.avatarUrl);

    expect(screen.getByText("Public lab 1")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Showing 10 of 11");
    expect(
      screen.queryByRole("button", { name: /edit/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More results" }));
    expect(await screen.findByText("Public lab 11")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Showing 11 of 11");
  });

  it("shows the design of each project, and says when it has none or it cannot be read", async () => {
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockResolvedValue(
      pageOf([
        { ...project(1, "Drawn lab"), coverScenarioId: 10 },
        { ...project(2, "Lost lab"), coverScenarioId: 20 },
        project(3, "Empty lab"),
      ]),
    );
    vi.mocked(getPublicGraph).mockImplementation(async (projectId) => {
      if (projectId === "2") throw new HttpError(500, "no");
      return {
        components: [
          {
            key: "api",
            templateKey: "http-service",
            name: "API",
            type: "HTTP_SERVICE",
            position: { x: 0, y: 0 },
            parameters: {},
          },
        ],
        connections: [],
        workload: {
          targetKey: "api",
          profile: "CONSTANT_HTTP",
          parameters: { requestsPerSecond: 20 },
        },
      } as never;
    });
    renderPublicProfile();

    const drawn = await screen.findByRole("link", { name: /Drawn lab/ });
    expect(drawn).toHaveAttribute("href", "/discover/1");
    expect(await within(drawn).findByText("20 req/s")).toBeInTheDocument();
    expect(drawn).not.toHaveTextContent("Alice Author");
    // Pointing at a design sets its requests moving, unless the person asked for less motion.
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    fireEvent.focus(drawn);
    fireEvent.pointerLeave(drawn);
    expect(
      await screen.findByText("This design could not be loaded"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Empty lab/ }),
    ).toHaveTextContent("Nothing on the canvas yet");
  });

  it("renders initials fallback when avatar is missing and empty state when no projects are published", async () => {
    getPublicProfileMock.mockResolvedValue({
      username: "bob",
      displayName: "Bob Builder",
      bio: null,
      avatarUrl: null,
    });
    getPublicProjectsMock.mockResolvedValue(pageOf([]));

    renderPublicProfile("/users/bob");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Bob Builder" }),
    ).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("BB")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "No public projects yet" }),
    ).toBeInTheDocument();
  });

  it("shows the pinned projects once when there is nothing else published", async () => {
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockResolvedValue(pageOf([project(1, "Only lab")]));
    getPublicPinnedProjectsMock.mockResolvedValue([project(1, "Only lab")]);
    renderPublicProfile();

    expect(
      await screen.findByRole("region", { name: "Pinned projects" }),
    ).toHaveTextContent("Only lab");
    expect(screen.getAllByRole("link", { name: /Only lab/ })).toHaveLength(1);
    expect(
      screen.queryByRole("region", { name: /(More|Published) projects/ }),
    ).not.toBeInTheDocument();
  });

  it("lists the other projects under the pinned ones without repeating them, on every page", async () => {
    const labs = Array.from({ length: 12 }, (_, i) => project(i + 1, `Lab ${i + 1}.`));
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockImplementation(async ({ page }) =>
      pageOf(labs.slice(page * 10, page * 10 + 10), 12, page),
    );
    getPublicPinnedProjectsMock.mockResolvedValue([labs[1], labs[10]]);
    renderPublicProfile();

    const more = within(
      await screen.findByRole("region", { name: "More projects" }),
    );
    expect(more.getAllByRole("listitem")).toHaveLength(9);
    expect(more.queryByText("Lab 2.")).not.toBeInTheDocument();
    expect(more.getByRole("status")).toHaveTextContent("Showing 9 of 10");
    expect(screen.getByText("12").parentElement).toHaveTextContent(
      "12 public projects",
    );

    fireEvent.click(more.getByRole("button", { name: "More results" }));
    expect(await more.findByText("Lab 12.")).toBeInTheDocument();
    expect(more.queryByText("Lab 11.")).not.toBeInTheDocument();
    expect(more.getByRole("status")).toHaveTextContent("Showing 10 of 10");
  });

  it("offers no more results when only pinned projects are left", async () => {
    const labs = Array.from({ length: 11 }, (_, i) => project(i + 1, `Lab ${i + 1}.`));
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockResolvedValue(pageOf(labs.slice(0, 10), 11));
    getPublicPinnedProjectsMock.mockResolvedValue([labs[10]]);
    renderPublicProfile();

    expect(await screen.findByText("Showing 10 of 10")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "More results" }),
    ).not.toBeInTheDocument();
  });

  it("finds the pinned projects too when searching", async () => {
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockResolvedValue(pageOf([project(1, "Redis lab")]));
    getPublicPinnedProjectsMock.mockResolvedValue([project(1, "Redis lab")]);
    renderPublicProfile("/users/alice?q=redis");

    expect(
      await screen.findByRole("region", { name: "Published projects" }),
    ).toHaveTextContent("Redis lab");
  });

  it("draws and names the scenario a search finds instead of the cover", async () => {
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockResolvedValue(
      pageOf([
        {
          ...project(1, "Redis lab"),
          coverScenarioId: 10,
          shownScenario: { id: 15, name: "Orders queue" },
        },
      ]),
    );
    renderPublicProfile("/users/alice?q=orders");

    expect(await screen.findByText("Orders queue")).toBeInTheDocument();
    expect(getPublicGraph).toHaveBeenCalledWith("1", "15");
    expect(getPublicGraph).not.toHaveBeenCalledWith("1", "10");
  });

  it("ignores trending sort on public profiles and does not offer Trending in the sort menu", async () => {
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockResolvedValue(pageOf([project(1, "Redis lab")]));
    renderPublicProfile("/users/alice?sort=trending");

    expect(await screen.findByText("Redis lab")).toBeInTheDocument();
    expect(getPublicProjectsMock).toHaveBeenCalledWith(
      expect.objectContaining({ author: "alice", sort: "recent" }),
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Sort by" }));
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).not.toContain("Trending");
  });

  it("still opens without the activity or the pinned projects, and counts every project while searching", async () => {
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockImplementation(async ({ q }) =>
      q
        ? pageOf([project(1, "Redis lab")])
        : pageOf([project(1, "Redis lab"), project(2, "Other lab")]),
    );
    getPublicPinnedProjectsMock.mockRejectedValue(new HttpError(500, "no"));
    vi.mocked(getPublicActivity).mockRejectedValue(new HttpError(500, "no"));
    renderPublicProfile("/users/alice?q=redis");

    expect(await screen.findByText("Redis lab")).toBeInTheDocument();
    expect(screen.getByText("2").parentElement).toHaveTextContent(
      "2 public projects",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This activity could not be loaded",
    );
  });

  it("shows filtered empty state and clear filters link when search has no matches", async () => {
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockResolvedValue(pageOf([]));

    renderPublicProfile("/users/alice?q=redis");

    expect(
      await screen.findByRole("heading", {
        name: "No matching public projects",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Clear filters" })).toHaveAttribute(
      "href",
      "/users/alice",
    );
  });

  it("renders not found state when profile does not exist or is inactive", async () => {
    getPublicProfileMock.mockRejectedValue(
      new HttpError(404, "User not found"),
    );
    getPublicProjectsMock.mockResolvedValue(pageOf([]));

    renderPublicProfile("/users/inactive");

    expect(
      await screen.findByRole("heading", { name: "Profile not found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to Discover" }),
    ).toHaveAttribute("href", "/discover");
  });

  it("renders error state with retry action when loading fails", async () => {
    getPublicProfileMock
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(aliceProfile);
    getPublicProjectsMock
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(pageOf([]));

    renderPublicProfile("/users/alice");

    expect(
      await screen.findByRole("heading", { name: "Profile unavailable" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Alice Author" }),
    ).toBeInTheDocument();
  });

  it("sorts public profile projects by most stars", async () => {
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockResolvedValue(pageOf([project(1, "Cache lab")]));

    renderPublicProfile("/users/alice");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Alice Author" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox", { name: "Sort by" }));
    const mostStars = await screen.findByRole("option", { name: "Most stars" });
    fireEvent.pointerDown(mostStars);
    fireEvent.click(mostStars);

    await vi.waitFor(() =>
      expect(getPublicProjectsMock).toHaveBeenLastCalledWith({
        author: "alice",
        page: 0,
        q: "",
        sort: "stars",
      }),
    );
  });

  it("shows plain static counts, Joined date, and updates follower count after Follow for another signed-in viewer", async () => {
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockResolvedValue(pageOf([]));
    getUserFollowMock.mockResolvedValue({
      followersCount: 7,
      following: false,
    });
    followUserMock.mockResolvedValue({
      followersCount: 8,
      following: true,
    });

    renderPublicProfile("/users/alice", {
      username: "bob",
      displayName: "Bob",
      avatarUrl: null,
      role: "USER",
    });

    expect(
      await screen.findByText(/Joined (1 )?Oct(ober)? 2026/i),
    ).toBeInTheDocument();
    expect(screen.getByText("7").parentElement).toHaveTextContent(
      "7 followers",
    );
    expect(
      screen.queryByRole("link", { name: /followers/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /following/i }),
    ).not.toBeInTheDocument();

    const followButton = screen.getByRole("button", {
      name: "Follow Alice Author",
    });
    await vi.waitFor(() =>
      expect(followButton).toHaveAttribute("aria-disabled", "false"),
    );
    fireEvent.click(followButton);

    await vi.waitFor(() =>
      expect(followButton).toHaveAttribute("aria-pressed", "true"),
    );
    expect(screen.getByText("8").parentElement).toHaveTextContent(
      "8 followers",
    );
  });

  it("shows clickable count links and hides the Follow button on the viewer's own public profile", async () => {
    getPublicProfileMock.mockResolvedValue(aliceProfile);
    getPublicProjectsMock.mockResolvedValue(pageOf([]));

    renderPublicProfile("/users/alice", {
      username: "alice",
      displayName: "Alice Author",
      avatarUrl: null,
      role: "USER",
    });

    expect(
      await screen.findByRole("link", { name: /7 followers/i }),
    ).toHaveAttribute("href", "/users/alice/followers");
    expect(
      screen.getByRole("link", { name: /4 following/i }),
    ).toHaveAttribute("href", "/users/alice/following");
    expect(
      screen.queryByRole("button", { name: /Follow Alice Author/i }),
    ).not.toBeInTheDocument();
    expect(getUserFollowMock).not.toHaveBeenCalled();
  });
});
