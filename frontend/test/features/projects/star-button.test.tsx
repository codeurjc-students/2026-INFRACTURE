import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getProjectStar,
  starProject,
  unstarProject,
} from "~/features/projects/api/project-service";
import StarButton, {
  RailStarAction,
  StarCount,
  useProjectStarState,
} from "~/features/projects/components/star-button";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/projects/api/project-service");

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function LoginEcho() {
  const { search } = useLocation();
  return <p>Login {new URLSearchParams(search).get("redirectTo")}</p>;
}

function StarButtonHarness(props: {
  projectId: number;
  projectName: string;
  initialCount: number;
  signedIn: boolean;
  canStar: boolean;
}) {
  const state = useProjectStarState({
    projectId: props.projectId,
    initialCount: props.initialCount,
    enabled: props.signedIn && props.canStar,
  });
  return <StarButton {...props} state={state} />;
}

function renderWithRouter(element: React.ReactElement) {
  const router = createMemoryRouter(
    [
      { path: "/discover/7", element },
      { path: "/login", Component: LoginEcho },
    ],
    { initialEntries: ["/discover/7"] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("StarButton", () => {
  it("loads star state, toggles with keyboard/click while preserving focus, and blocks duplicate requests while pending", async () => {
    vi.mocked(getProjectStar).mockResolvedValue({ starCount: 5, starred: false });
    let resolveStar!: (value: { starCount: number; starred: boolean }) => void;
    vi.mocked(starProject).mockImplementation(
      () => new Promise((resolve) => (resolveStar = resolve)),
    );
    vi.mocked(unstarProject).mockResolvedValue({ starCount: 5, starred: false });

    renderWithRouter(
      <StarButtonHarness
        projectId={7}
        projectName="Cache lab"
        initialCount={5}
        signedIn
        canStar
      />,
    );

    const button = await screen.findByRole("button", {
      name: "Star Cache lab, 5 stars",
    });
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    expect(button).toHaveAttribute("aria-pressed", "false");

    button.focus();
    expect(button).toHaveFocus();

    // First click starts request; second click while pending must be ignored and focus must stay.
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(starProject).toHaveBeenCalledTimes(1);

    resolveStar({ starCount: 6, starred: true });
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "true"));
    expect(button).toHaveAccessibleName("Star Cache lab, 6 stars");
    expect(button).toHaveFocus();

    // Unstar updates back to unpressed and keeps focus.
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "false"));
    expect(button).toHaveAccessibleName("Star Cache lab, 5 stars");
    expect(unstarProject).toHaveBeenCalledWith("7");
    expect(button).toHaveFocus();
  });

  it("keeps keyboard focus and shows an inline error when toggling fails", async () => {
    vi.mocked(getProjectStar).mockResolvedValue({ starCount: 2, starred: false });
    vi.mocked(starProject).mockRejectedValue(new HttpError(404, "Project not found"));

    renderWithRouter(
      <StarButtonHarness
        projectId={7}
        projectName="Cache lab"
        initialCount={2}
        signedIn
        canStar
      />,
    );

    const button = await screen.findByRole("button", {
      name: "Star Cache lab, 2 stars",
    });
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    button.focus();
    fireEvent.click(button);

    expect(
      await screen.findByText("This project is no longer public."),
    ).toBeInTheDocument();
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveFocus();
  });

  it("redirects an expired session (401) to login preserving the project URL", async () => {
    vi.mocked(getProjectStar).mockResolvedValue({ starCount: 2, starred: false });
    vi.mocked(starProject).mockRejectedValue(
      new HttpError(401, "Authentication is required."),
    );

    renderWithRouter(
      <StarButtonHarness
        projectId={7}
        projectName="Cache lab"
        initialCount={2}
        signedIn
        canStar
      />,
    );

    const button = await screen.findByRole("button", {
      name: "Star Cache lab, 2 stars",
    });
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    fireEvent.click(button);

    expect(await screen.findByText("Login /discover/7")).toBeInTheDocument();
  });

  it("links visitors to sign in and return to the same project without calling authenticated endpoints", () => {
    renderWithRouter(
      <StarButtonHarness
        projectId={7}
        projectName="Cache lab"
        initialCount={1}
        signedIn={false}
        canStar={false}
      />,
    );

    const link = screen.getByRole("link", {
      name: "Sign in to star Cache lab, 1 star",
    });
    expect(link).toHaveAttribute(
      "href",
      "/login?redirectTo=%2Fdiscover%2F7",
    );
    expect(getProjectStar).not.toHaveBeenCalled();
  });

  it("renders a read-only counter for own public projects without calling getProjectStar", () => {
    renderWithRouter(
      <StarButtonHarness
        projectId={7}
        projectName="Cache lab"
        initialCount={12}
        signedIn
        canStar={false}
      />,
    );

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("12 stars")).toBeInTheDocument();
    expect(getProjectStar).not.toHaveBeenCalled();
  });

  it("renders RailStarAction fetching only when active, preserving state when scrolled away, and showing errors", async () => {
    vi.mocked(getProjectStar).mockResolvedValue({ starCount: 4, starred: true });
    vi.mocked(unstarProject).mockRejectedValue(
      new HttpError(500, "Server error"),
    );

    render(
      <RouterProvider
        router={createMemoryRouter([
          {
            path: "/discover",
            element: (
              <RailStarAction
                projectId={7}
                projectName="Cache lab"
                initialCount={4}
                signedIn
                canStar
                active={false}
              />
            ),
          },
        ], { initialEntries: ["/discover"] })}
      />,
    );
    expect(getProjectStar).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Star Cache lab, 4 stars" }),
    ).toHaveAttribute("aria-disabled", "true");
    cleanup();

    // Activate, load starred=true, then deactivate and confirm state stays true.
    let toggleActive!: (next: boolean) => void;
    function Harness() {
      const [active, setActive] = useState(true);
      toggleActive = setActive;
      return (
        <RailStarAction
          projectId={7}
          projectName="Cache lab"
          initialCount={4}
          signedIn
          canStar
          active={active}
        />
      );
    }
    const router = createMemoryRouter(
      [{ path: "/discover", Component: Harness }],
      { initialEntries: ["/discover"] },
    );
    activeRouters.push(router);
    render(<RouterProvider router={router} />);

    await waitFor(() => expect(getProjectStar).toHaveBeenCalledWith("7"));
    const railButton = screen.getByRole("button", {
      name: "Star Cache lab, 4 stars",
    });
    await waitFor(() =>
      expect(railButton).toHaveAttribute("aria-pressed", "true"),
    );
    expect(railButton).toHaveAttribute("aria-disabled", "false");

    // Failed toggle surfaces an error notice in the rail.
    fireEvent.click(railButton);
    expect(await screen.findByText("Could not update star")).toBeInTheDocument();
    expect(railButton).toHaveAttribute("aria-pressed", "true");

    // Scrolling away (active: true -> false) keeps the loaded starred state intact.
    await act(async () => toggleActive(false));
    expect(railButton).toHaveAttribute("aria-pressed", "true");
  });

  it("renders StarCount with singular and plural accessible labels", () => {
    const { rerender } = render(<StarCount count={1} />);
    expect(screen.getByText("1 star")).toBeInTheDocument();
    rerender(<StarCount count={0} />);
    expect(screen.getByText("0 stars")).toBeInTheDocument();
  });
});
