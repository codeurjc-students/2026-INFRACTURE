import { fireEvent, render, screen } from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getPublicProject } from "~/features/projects/api/project-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import PublicProjectRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/public-project";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/projects/api/project-service");

const publicProject: ProjectDTO = {
  id: 7,
  name: "Cache lab",
  description: "Redis in front of PostgreSQL.",
  visibility: "PUBLIC",
  publishedAt: "2026-10-21T10:00:00Z",
  author: {
    username: "alice",
    displayName: "Alice",
  },
  createdAt: "2026-10-18T10:00:00Z",
  updatedAt: "2026-10-21T10:00:00Z",
};

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function PublicProjectTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;

  return <PublicProjectRoute loaderData={loaderData} />;
}

function renderPublicProject(id = "7") {
  const router = createMemoryRouter(
    [
      {
        id: "routes/public-layout",
        loader: () => ({ user: null }),
        Component: Outlet,
        children: [
          {
            path: "/discover/:projectId",
            loader: clientLoader as never,
            Component: PublicProjectTestRoute,
            ErrorBoundary,
          },
          { path: "/discover", Component: () => <p>Discover page</p> },
        ],
      },
    ],
    { initialEntries: [`/discover/${id}`] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("public project route", () => {
  it("shows public project details without owner controls or private data", async () => {
    vi.mocked(getPublicProject).mockResolvedValue(publicProject);
    renderPublicProject();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cache lab" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Redis in front of PostgreSQL."),
    ).toBeInTheDocument();
    expect(screen.getByText("Alice (@alice)")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Alice (@alice)" }),
    ).toHaveAttribute("href", "/users/alice");
    expect(screen.getByText("Published 21 Oct 2026")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit details" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Publish|Make private/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Run|Stop/ }),
    ).not.toBeInTheDocument();
  });

  it("shows not found for missing, private or malformed project ids", async () => {
    vi.mocked(getPublicProject).mockRejectedValue(
      new HttpError(404, "Project not found"),
    );
    renderPublicProject("99");

    expect(
      await screen.findByRole("heading", { name: "Project not found" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Discover" })).toHaveAttribute(
      "href",
      "/discover",
    );
  });

  it("treats malformed ids (400) as not found", async () => {
    vi.mocked(getPublicProject).mockRejectedValue(
      new HttpError(400, "Invalid id"),
    );
    renderPublicProject("not-a-number");

    expect(
      await screen.findByRole("heading", { name: "Project not found" }),
    ).toBeInTheDocument();
  });

  it("retries when loading fails with a server error", async () => {
    vi.mocked(getPublicProject)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(publicProject);
    renderPublicProject();

    expect(
      await screen.findByRole("heading", { name: "Project unavailable" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cache lab" }),
    ).toBeInTheDocument();
  });
});
