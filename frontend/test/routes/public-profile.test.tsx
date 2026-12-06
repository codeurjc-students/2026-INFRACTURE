import { fireEvent, render, screen } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicProfileDTO } from "~/features/auth/model/PublicProfileDTO";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import PublicProfileRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/public-profile";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

const getPublicProfileMock = vi.fn();
const getPublicProjectsMock = vi.fn();

vi.mock("~/features/auth/api/public-profile-service", () => ({
  getPublicProfile: (...args: unknown[]) => getPublicProfileMock(...args),
}));

vi.mock("~/features/projects/api/project-service", () => ({
  getPublicProjects: (...args: unknown[]) => getPublicProjectsMock(...args),
}));

const aliceProfile: PublicProfileDTO = {
  username: "alice",
  displayName: "Alice Author",
  avatarUrl: "/api/v1/public/users/alice/avatar?v=123",
};

function project(id: number, name: string): ProjectDTO {
  return {
    id,
    name,
    description: "Published topology",
    visibility: "PUBLIC",
    publishedAt: "2026-10-20T10:00:00Z",
    coverScenarioId: null,
    coverUrl: null,
    author: { username: "alice", displayName: "Alice Author" },
    createdAt: "2026-10-19T10:00:00Z",
    updatedAt: "2026-10-20T10:00:00Z",
  };
}

function pageOf(
  content: ProjectDTO[],
  totalElements = content.length,
  number = 0,
): PageDTO<ProjectDTO> {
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

function renderPublicProfile(path = "/users/alice") {
  const router = createMemoryRouter(
    [
      {
        id: "routes/public-layout",
        loader: () => ({ user: null }),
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
        ],
      },
    ],
    { initialEntries: [path] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

describe("PublicProfileRoute", () => {
  afterEach(() => {
    activeRouters.splice(0).forEach((router) => router.dispose());
    vi.clearAllMocks();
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

  it("renders initials fallback when avatar is missing and empty state when no projects are published", async () => {
    getPublicProfileMock.mockResolvedValue({
      username: "bob",
      displayName: "Bob Builder",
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
});
