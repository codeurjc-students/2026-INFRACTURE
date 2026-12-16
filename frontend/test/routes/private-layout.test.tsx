import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import PrivateLayout, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/private-layout";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/auth/api/auth-service");

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function renderPrivateRoute(initialPath = "/projects") {
  const router = createMemoryRouter(
    [
      {
        id: "routes/private-layout",
        loader: ({ request }) =>
          clientLoader({ request } as Parameters<typeof clientLoader>[0]),
        Component: PrivateLayout,
        ErrorBoundary,
        children: [
          {
            path: "/projects",
            Component: () => <h1>Projects loaded</h1>,
          },
        ],
      },
      {
        path: "/login",
        Component: () => <h1>Sign in page</h1>,
      },
      {
        path: "/",
        Component: () => <h1>Home page</h1>,
      },
    ],
    { initialEntries: [initialPath] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
  return router;
}

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("private layout", () => {
  it("shows a recoverable 500 error instead of redirecting to login when session check fails", async () => {
    vi.mocked(getCurrentUser)
      .mockRejectedValueOnce(new HttpError(500, "An unexpected error occurred."))
      .mockResolvedValueOnce({
        id: 1,
        username: "alice",
        displayName: "Alice",
        email: "alice@example.test",
        role: "USER",
      } as UserDTO);

    renderPrivateRoute("/projects");

    expect(
      await screen.findByRole("heading", { name: "Page unavailable" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This page could not be loaded right now. Try again in a moment.",
    );
    expect(screen.getByRole("link", { name: "Go to home" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(
      screen.queryByRole("heading", { name: "Sign in page" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: "Projects loaded" }),
    ).toBeInTheDocument();
  });

  it("redirects unauthenticated visitors to login preserving the target path", async () => {
    vi.mocked(getCurrentUser).mockRejectedValueOnce(
      new HttpError(401, "Authentication is required."),
    );

    const router = renderPrivateRoute("/projects");

    expect(
      await screen.findByRole("heading", { name: "Sign in page" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toBe("?redirectTo=%2Fprojects");
  });
});
