import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "~/features/auth/api/auth-service";
import { getPublicProfile } from "~/features/auth/api/public-profile-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import {
  getProjectStar,
  getPublicProjects,
} from "~/features/projects/api/project-service";
import { getPublicScenarios } from "~/features/projects/api/scenario-service";
import type { PublicProjectDTO } from "~/features/projects/model/PublicProjectDTO";
import { getPublicGraph } from "~/features/scenario-canvas/api/graph-service";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import DiscoverRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/discover";
import { shouldRevalidate } from "~/routes/public-layout";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

vi.mock("~/features/auth/api/auth-service");
vi.mock("~/features/auth/api/public-profile-service");
vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");
vi.mock("~/features/scenario-canvas/api/graph-service");

// jsdom has no layout: the feed is told which design is in view.
let bringIntoView = (index: number) => void index;

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(report: IntersectionObserverCallback) {
        bringIntoView = (index) => {
          const target = document.querySelector(`[data-index="${index}"]`)!;
          act(() => report([{ isIntersecting: true, target } as never], this as never));
        };
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollTo = vi.fn() as never;
  vi.mocked(getProjectStar).mockResolvedValue({ starCount: 3, starred: false });
  vi.mocked(getPublicGraph).mockResolvedValue(graph);
  vi.mocked(getPublicScenarios).mockResolvedValue({
    content: [],
    page: { size: 10, number: 0, totalElements: 0, totalPages: 0 },
  });
});

const graph = {
  revision: 1,
  components: ["HTTP_SERVICE", "REDIS"].map((type, index) => ({
    key: `key-${index}`,
    type,
    name: type.toLowerCase(),
    position: { x: index * 300, y: 0 },
    profile: "DEFAULT",
    parameters: {},
  })),
  connections: [],
  workload: null,
} as unknown as PublicScenarioGraphDTO;

function publicProject(id: number): PublicProjectDTO {
  return {
    id,
    name: `Public Lab ${id}`,
    description: id === 1 ? "Redis in front of PostgreSQL." : null,
    visibility: "PUBLIC",
    publishedAt: "2026-10-20T10:00:00Z",
    coverScenarioId: id * 10,
    shownScenario: { id: id * 10, name: "Cover" },
    coverUrl: null,
    author: {
      username: `author_${id}`,
      displayName: `Author ${id}`,
    },
    starCount: id,
    recentStarCount: 0,
    createdAt: "2026-10-19T10:00:00Z",
    updatedAt: "2026-10-20T10:00:00Z",
  };
}

function pageOf(
  ids: number[],
  number: number,
  totalElements: number,
): PageDTO<PublicProjectDTO> {
  return {
    content: ids.map(publicProject),
    page: {
      size: 10,
      number,
      totalElements,
      totalPages: Math.ceil(totalElements / 10),
    },
  };
}

const firstTen = Array.from({ length: 10 }, (_, index) => 12 - index);
const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function DiscoverTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;

  return <DiscoverRoute loaderData={loaderData} />;
}

function renderDiscover(options: { path?: string; user?: UserDTO | null } = {}) {
  const router = createMemoryRouter(
    [
      {
        id: "routes/public-layout",
        loader: () => ({ user: options.user ?? null }),
        Component: Outlet,
        children: [
          {
            path: "/discover",
            loader: clientLoader as never,
            Component: DiscoverTestRoute,
            ErrorBoundary,
          },
          {
            path: "/discover/:projectId",
            loader: () =>
              new Promise((resolve) => setTimeout(resolve, 400, null)),
            Component: () => <p>Public project detail</p>,
          },
          { path: "/login", Component: () => <p>Login page</p> },
        ],
      },
    ],
    { initialEntries: [options.path ?? "/discover"] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
  return router;
}

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe("discover route", () => {
  it("shows one design at a time, loads the drawings nearby and asks for more near the end", async () => {
    vi.mocked(getPublicProjects)
      .mockResolvedValueOnce(pageOf(firstTen, 0, 12))
      .mockResolvedValueOnce(pageOf([3, 2, 1], 1, 13));
    renderDiscover();

    expect(await screen.findByRole("heading", { level: 1, name: "Discover" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "For you" })).toHaveAttribute("aria-selected", "true");
    const first = screen.getByRole("region", { name: "Public Lab 12" });
    expect(within(first).getByRole("link", { name: "Public Lab 12" })).toHaveAttribute("href", "/discover/12");
    expect(within(first).getByRole("link", { name: "Author 12" })).toHaveAttribute("href", "/users/author_12");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(screen.queryByRole("link", { name: "Projects" })).not.toBeInTheDocument();
    await waitFor(() => expect(getPublicGraph).toHaveBeenCalledTimes(2));
    expect(getPublicGraph).toHaveBeenCalledWith("12", "120");
    expect(getPublicProjects).toHaveBeenCalledTimes(1);

    bringIntoView(8);

    // The page moved while it was read: the design already shown is not repeated.
    expect(await screen.findByRole("region", { name: "Public Lab 1" })).toBeInTheDocument();
    expect(screen.getAllByRole("region", { name: "Public Lab 3" })).toHaveLength(1);
    expect(getPublicProjects).toHaveBeenLastCalledWith({ page: 1, q: "", sort: "recent", blocks: [] });
  });

  it("keeps the feed when the next designs fail to load and asks again only on request", async () => {
    vi.mocked(getPublicProjects)
      .mockResolvedValueOnce(pageOf(firstTen, 0, 11))
      .mockRejectedValueOnce(new HttpError(500, "Unavailable"))
      .mockResolvedValueOnce(pageOf([1], 1, 11));
    renderDiscover();
    await screen.findByRole("region", { name: "Public Lab 12" });

    bringIntoView(9);

    expect(await screen.findByText("Could not load more designs")).toBeInTheDocument();
    expect(getPublicProjects).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Public Lab 1" })).toBeInTheDocument();
  });

  it("adds up blocks chosen faster than the results load", async () => {
    vi.mocked(getPublicProjects).mockResolvedValueOnce(pageOf(firstTen, 0, 12));
    const router = renderDiscover();
    await screen.findByRole("region", { name: "Public Lab 12" });
    let finish: (page: PageDTO<PublicProjectDTO>) => void = () => {};
    vi.mocked(getPublicProjects).mockImplementation(() => new Promise((resolve) => (finish = resolve)));

    fireEvent.click(screen.getByRole("button", { name: "Add HTTP Service" }));
    fireEvent.click(screen.getByRole("button", { name: "Add HTTP Service" }));

    expect(screen.getAllByRole("button", { name: "Remove HTTP Service" })).toHaveLength(2);
    await act(async () => finish(pageOf([4], 0, 1)));
    expect(await screen.findByRole("region", { name: "Public Lab 4" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Public Lab 12" })).not.toBeInTheDocument();
    expect(router.state.location.search).toBe("?blocks=HTTP_SERVICE&blocks=HTTP_SERVICE");
    expect(getPublicProjects).toHaveBeenLastCalledWith({
      page: 0,
      q: "",
      sort: "recent",
      blocks: ["HTTP_SERVICE", "HTTP_SERVICE"],
    });
  });

  it("keeps the blocks added while a search is waiting to run", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([12], 0, 1));
    const router = renderDiscover({ path: "/discover?view=search" });

    fireEvent.change(await screen.findByLabelText("Search projects"), { target: { value: "Lab" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Redis" }));

    await waitFor(() => expect(router.state.location.search).toBe("?view=search&q=Lab&blocks=REDIS"));
    expect(screen.getByLabelText("Search projects")).toHaveValue("Lab");
  });

  it("keeps the sort chosen just before typing a search", async () => {
    vi.mocked(getPublicProjects).mockResolvedValueOnce(pageOf([12], 0, 1));
    const router = renderDiscover({ path: "/discover?view=search" });
    const search = await screen.findByLabelText("Search projects");
    vi.mocked(getPublicProjects).mockImplementation(() => new Promise(() => {}));

    fireEvent.click(screen.getByRole("combobox", { name: "Sort by" }));
    const highestLoad = await screen.findByRole("option", { name: "Highest load" });
    fireEvent.pointerDown(highestLoad);
    fireEvent.click(highestLoad);
    await waitFor(() => expect(router.state.navigation.location?.search).toBe("?view=search&sort=load"));
    fireEvent.change(search, { target: { value: "Lab" } });

    await waitFor(() => expect(router.state.navigation.location?.search).toBe("?view=search&q=Lab&sort=load"));
    expect(getPublicProjects).toHaveBeenLastCalledWith({ page: 0, q: "Lab", sort: "load", blocks: [] });
  });

  it("sorts Discover search by most stars and displays star counts without a Starred filter", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([12, 5], 0, 2));
    const router = renderDiscover({ path: "/discover?view=search" });

    expect(await screen.findByText("12 stars")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /starred/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox", { name: "Sort by" }));
    const mostStars = await screen.findByRole("option", { name: "Most stars" });
    fireEvent.pointerDown(mostStars);
    fireEvent.click(mostStars);

    await waitFor(() =>
      expect(router.state.location.search).toBe("?view=search&sort=stars"),
    );
    expect(getPublicProjects).toHaveBeenLastCalledWith({
      page: 0,
      q: "",
      sort: "stars",
      blocks: [],
    });
  });

  it("sorts Discover search by Trending (second option) and shows the 30-day gain cue only under Trending when positive", async () => {
    const trendingPage: PageDTO<PublicProjectDTO> = {
      content: [
        { ...publicProject(9), starCount: 9, recentStarCount: 2 },
        { ...publicProject(5), starCount: 15, recentStarCount: 0 },
      ],
      page: { size: 10, number: 0, totalElements: 2, totalPages: 1 },
    };
    vi.mocked(getPublicProjects).mockResolvedValue(trendingPage);
    const router = renderDiscover({ path: "/discover?view=search&sort=stars" });

    // Under Most stars, +2 in 30d must NOT appear even though recentStarCount is 2.
    expect(await screen.findByText("9 stars")).toBeInTheDocument();
    expect(screen.queryByText("+2 in 30d")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox", { name: "Sort by" }));
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Recently published",
      "Trending",
      "Most stars",
      "Name (A–Z)",
      "Highest load",
    ]);
    fireEvent.pointerDown(options[1]);
    fireEvent.click(options[1]);

    await waitFor(() =>
      expect(router.state.location.search).toBe("?view=search&sort=trending"),
    );
    expect(getPublicProjects).toHaveBeenLastCalledWith({
      page: 0,
      q: "",
      sort: "trending",
      blocks: [],
    });
    expect(await screen.findByText("+2 in 30d")).toBeInTheDocument();
    expect(screen.getByText("2 new in the last 30 days")).toBeInTheDocument();
    expect(screen.queryByText("+0 in 30d")).not.toBeInTheDocument();
  });

  it("keeps the search when its own tab is pressed and the focus when a block is removed", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([12], 0, 1));
    const router = renderDiscover({ path: "/discover?q=Lab&blocks=REDIS" });

    fireEvent.click(await screen.findByRole("tab", { name: "Search" }));
    expect(router.state.location.search).toBe("?q=Lab&blocks=REDIS");
    expect(router.state.navigation.state).toBe("idle");

    fireEvent.click(screen.getByRole("button", { name: "Remove Redis" }));
    expect(screen.getByRole("group", { name: "Chosen blocks" })).toHaveFocus();
    await waitFor(() => expect(router.state.location.search).toBe("?view=search&q=Lab"));
  });

  it("looks for designs similar to the one in view", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([12], 0, 1));
    const router = renderDiscover();

    const similar = await screen.findByRole("button", { name: "Similar" });
    await waitFor(() => expect(similar).toBeEnabled());
    fireEvent.click(similar);

    await waitFor(() => expect(router.state.location.search).toBe("?blocks=HTTP_SERVICE&blocks=REDIS"));
  });

  it("lists, searches and loads more in the search view", async () => {
    vi.mocked(getPublicProjects)
      .mockResolvedValueOnce(pageOf(firstTen, 0, 12))
      .mockResolvedValueOnce(pageOf([2, 1], 1, 12))
      .mockResolvedValueOnce(pageOf([1], 0, 1));
    renderDiscover({
      path: "/discover?view=search",
      user: { displayName: "Alice Smith", avatarUrl: null } as UserDTO,
    });

    expect(await screen.findByRole("link", { name: "Your account" })).toHaveTextContent("AS");
    const rows = within(screen.getByRole("list")).getAllByRole("link");
    expect(rows).toHaveLength(10);
    expect(rows[0]).toHaveAttribute("href", "/discover/12");
    expect(rows[0]).toHaveTextContent("20 Oct 2026");
    expect(await within(rows[0]).findByText("Uses HTTP Service, Redis")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More results" }));
    expect(await screen.findByText("Showing 12 of 12")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search projects"), { target: { value: "Redis" } });
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Public Lab 12" })).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { name: "Public Lab 1" })).toBeInTheDocument();
    expect(getPublicProjects).toHaveBeenLastCalledWith({ page: 0, q: "Redis", sort: "recent", blocks: [] });
  });

  it.each(["/discover?blocks=REDIS", "/discover?q=orders"])(
    "draws the scenario that %s finds instead of the cover, and says which one it is",
    async (path) => {
      const found = pageOf([12], 0, 1);
      found.content[0].shownScenario = { id: 125, name: "Orders queue" };
      vi.mocked(getPublicProjects).mockResolvedValue(found);
      // The first page of its scenarios does not reach the one that was found.
      vi.mocked(getPublicScenarios).mockResolvedValue({
        content: [{ id: 120, name: "Cover" } as never],
        page: { size: 10, number: 0, totalElements: 11, totalPages: 2 },
      });
      renderDiscover({ path });

      expect(await screen.findByText("Orders queue")).toBeInTheDocument();
      await waitFor(() => expect(getPublicGraph).toHaveBeenCalledWith("12", "125"));
      expect(getPublicGraph).not.toHaveBeenCalledWith("12", "120");
      expect(screen.getByRole("link", { name: /Public Lab 12/ })).toHaveAttribute("href", "/discover/12");
    },
  );

  it("does not name the scenario when it is the cover", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([12], 0, 1));
    renderDiscover({ path: "/discover?q=Lab" });

    expect(await screen.findByRole("link", { name: /Public Lab 12/ })).not.toHaveTextContent("Scenario");
  });

  it("marks a found project that has nothing on its canvas", async () => {
    vi.mocked(getPublicGraph).mockResolvedValue({ ...graph, components: [] });
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([12], 0, 1));
    renderDiscover({ path: "/discover?q=Lab" });

    expect(await screen.findByText("Empty")).toBeInTheDocument();
  });

  it("opens the clicked project even if the search has not run yet", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([12], 0, 1));
    renderDiscover({ path: "/discover?view=search" });

    fireEvent.change(await screen.findByLabelText("Search projects"), { target: { value: "Lab" } });
    fireEvent.click(screen.getByRole("link", { name: /Public Lab 12/ }));

    expect(await screen.findByText("Public project detail")).toBeInTheDocument();
  });

  it.each([
    ["/discover", "No designs yet. Published projects with something on their canvas appear here."],
    ["/discover?blocks=REDIS", "No design uses all of these blocks yet. Remove one from the tray."],
    ["/discover?view=search", "No public projects yet"],
    ["/discover?view=search&blocks=REDIS", "No matching public projects"],
    ["/discover?q=missing&sort=name", "No matching public projects"],
  ])("explains why %s is empty", async (path, text) => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([], 0, 0));
    renderDiscover({ path });

    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("clears the search and the blocks without leaving the list", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([], 0, 0));
    renderDiscover({ path: "/discover?q=missing&blocks=REDIS" });

    expect(await screen.findByRole("link", { name: "Clear filters" })).toHaveAttribute(
      "href",
      "/discover?view=search",
    );
  });

  it("recovers from a loading failure via retry", async () => {
    vi.mocked(getPublicProjects)
      .mockRejectedValueOnce(new HttpError(500, "Unavailable"))
      .mockResolvedValueOnce(pageOf([1], 0, 1));
    renderDiscover();

    expect(await screen.findByText("The projects could not be loaded")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("region", { name: "Public Lab 1" })).toBeInTheDocument();
  });

  it("skips revalidating the public layout session on GET navigations and revalidates on retry or mutations", () => {
    const discoverUrl = new URL("https://localhost/discover");
    const searchUrl = new URL("https://localhost/discover?q=cache");

    expect(
      shouldRevalidate({
        formMethod: undefined,
        formAction: undefined,
        currentUrl: discoverUrl,
        nextUrl: searchUrl,
      } as never),
    ).toBe(false);
    expect(
      shouldRevalidate({
        formMethod: "GET",
        formAction: "/discover",
        currentUrl: discoverUrl,
        nextUrl: searchUrl,
      } as never),
    ).toBe(false);
    expect(
      shouldRevalidate({
        formMethod: undefined,
        formAction: undefined,
        currentUrl: discoverUrl,
        nextUrl: new URL("https://localhost/discover"),
      } as never),
    ).toBe(true);
    expect(
      shouldRevalidate({
        formMethod: "POST",
        formAction: "/logout",
        currentUrl: discoverUrl,
        nextUrl: searchUrl,
      } as never),
    ).toBe(true);
  });

  it("hides Following toggle for visitors and redirects direct ?following=true URLs to login", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([1], 0, 1));
    vi.mocked(getCurrentUser).mockRejectedValue(
      new HttpError(401, "Authentication is required."),
    );

    renderDiscover({ path: "/discover?view=search" });
    expect(await screen.findByText("Public Lab 1")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Following" }),
    ).not.toBeInTheDocument();

    renderDiscover({ path: "/discover?view=search&following=true" });
    expect(await screen.findByText("Login page")).toBeInTheDocument();
  });

  it("toggles Following in place, resets PagedList, loads more with following=true, and shows guided empty state when following nobody", async () => {
    const signedInUser: UserDTO = {
      id: 7,
      username: "bob",
      displayName: "Bob",
      bio: null,
      email: "bob@example.com",
      emailVerified: true,
      followListsPublic: false,
      role: "USER",
      active: true,
      avatarUrl: null,
      createdAt: "2026-10-01T10:00:00Z",
      updatedAt: "2026-10-01T10:00:00Z",
    };
    vi.mocked(getCurrentUser).mockResolvedValue(signedInUser);
    vi.mocked(getPublicProjects)
      .mockResolvedValueOnce(pageOf([1, 2], 0, 2))
      .mockResolvedValueOnce(pageOf(firstTen, 0, 12))
      .mockResolvedValueOnce(pageOf([2, 1], 1, 12))
      .mockResolvedValueOnce(pageOf([], 0, 0));
    vi.mocked(getPublicProfile).mockResolvedValue({
      username: "bob",
      displayName: "Bob",
      bio: null,
      avatarUrl: null,
      createdAt: "2026-10-01T10:00:00Z",
      followersCount: 0,
      followingCount: 0,
      followListsPublic: false,
    });

    const router = renderDiscover({
      path: "/discover?view=search",
      user: signedInUser,
    });
    expect(await screen.findByText("Public Lab 1")).toBeInTheDocument();

    const followingButton = screen.getByRole("button", { name: "Following" });
    expect(followingButton).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(followingButton);

    expect(await screen.findByText("Public Lab 12")).toBeInTheDocument();
    expect(followingButton).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "More results" }));
    await waitFor(() =>
      expect(getPublicProjects).toHaveBeenLastCalledWith({
        page: 1,
        q: "",
        sort: "recent",
        blocks: [],
        following: true,
      }),
    );

    // Following nobody empty state.
    await act(async () => {
      await router.navigate("/discover?view=search&following=true&sort=name");
    });
    expect(
      await screen.findByText("Not following anyone yet"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Browse all projects" }),
    ).toHaveAttribute("href", "/discover?view=search");
  });
});
