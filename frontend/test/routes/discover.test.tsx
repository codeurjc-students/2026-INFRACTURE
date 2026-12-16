import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { UserDTO } from "~/features/auth/model/UserDTO";
import { getPublicProjects } from "~/features/projects/api/project-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import DiscoverRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/discover";
import { shouldRevalidate } from "~/routes/public-layout";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

vi.mock("~/features/projects/api/project-service");

function publicProject(id: number): ProjectDTO {
  return {
    id,
    name: `Public Lab ${id}`,
    description: id === 1 ? "Redis in front of PostgreSQL." : null,
    visibility: "PUBLIC",
    publishedAt: "2026-10-20T10:00:00Z",
    coverScenarioId: null,
    coverUrl: null,
    author: {
      username: `author_${id}`,
      displayName: `Author ${id}`,
    },
    createdAt: "2026-10-19T10:00:00Z",
    updatedAt: "2026-10-20T10:00:00Z",
  };
}

function pageOf(
  ids: number[],
  number: number,
  totalElements: number,
): PageDTO<ProjectDTO> {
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
}

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("discover route", () => {
  it("shows ten published projects initially, loads more results and shows visitor navigation", async () => {
    vi.mocked(getPublicProjects)
      .mockResolvedValueOnce(pageOf(firstTen, 0, 12))
      .mockResolvedValueOnce(pageOf([2, 1], 1, 12));
    renderDiscover();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Discover" }),
    ).toBeInTheDocument();
    const cards = within(screen.getByRole("list")).getAllByRole("link");
    expect(cards).toHaveLength(10);
    expect(cards[0]).toHaveAttribute("href", "/discover/12");
    expect(cards[0]).toHaveTextContent("Author 12");
    expect(cards[0]).toHaveTextContent("@author_12");
    expect(cards[0]).toHaveTextContent("Published 20 Oct 2026");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login",
    );
    expect(
      screen.queryByRole("link", { name: "Projects" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Showing 10 of 12");

    fireEvent.click(screen.getByRole("button", { name: "More results" }));

    expect(await screen.findByText("Showing 12 of 12")).toBeInTheDocument();
    expect(within(screen.getByRole("list")).getAllByRole("link")).toHaveLength(
      12,
    );
    expect(getPublicProjects).toHaveBeenNthCalledWith(2, {
      page: 1,
      q: "",
      sort: "recent",
    });
  });

  it("shows signed-in navigation when a session exists and resets results on search", async () => {
    vi.mocked(getPublicProjects)
      .mockResolvedValueOnce(pageOf([12, 11], 0, 2))
      .mockResolvedValueOnce(pageOf([1], 0, 1));
    renderDiscover({
      user: { displayName: "Alice Smith", avatarUrl: null } as UserDTO,
    });

    expect(
      await screen.findByRole("link", { name: "Your account" }),
    ).toHaveTextContent("AS");
    expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute(
      "href",
      "/projects",
    );

    fireEvent.change(screen.getByLabelText("Search projects"), {
      target: { value: "Redis" },
    });

    expect(
      await screen.findByRole("heading", { name: "Public Lab 1" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Public Lab 12" }),
    ).not.toBeInTheDocument();
    expect(getPublicProjects).toHaveBeenLastCalledWith({
      page: 0,
      q: "Redis",
      sort: "recent",
    });
  });

  it("opens the clicked project even if the search has not run yet", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([12], 0, 1));
    renderDiscover();

    fireEvent.change(await screen.findByLabelText("Search projects"), {
      target: { value: "Lab" },
    });
    fireEvent.click(screen.getByRole("link", { name: /Public Lab 12/ }));

    expect(
      await screen.findByText("Public project detail"),
    ).toBeInTheDocument();
  });

  it("shows distinct empty states for no public projects and no search matches", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([], 0, 0));
    renderDiscover();

    expect(
      await screen.findByRole("heading", { name: "No public projects yet" }),
    ).toBeInTheDocument();
  });

  it("shows a filtered empty state when search has no matches", async () => {
    vi.mocked(getPublicProjects).mockResolvedValue(pageOf([], 0, 0));
    renderDiscover({ path: "/discover?q=missing&sort=name" });

    expect(
      await screen.findByRole("heading", {
        name: "No matching public projects",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Clear filters" })).toHaveAttribute(
      "href",
      "/discover",
    );
  });

  it("recovers from a loading failure via retry", async () => {
    vi.mocked(getPublicProjects)
      .mockRejectedValueOnce(new HttpError(500, "Unavailable"))
      .mockResolvedValueOnce(pageOf([1], 0, 1));
    renderDiscover();

    expect(
      await screen.findByRole("heading", {
        name: "Public projects unavailable",
      }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { name: "Public Lab 1" }),
    ).toBeInTheDocument();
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
});
