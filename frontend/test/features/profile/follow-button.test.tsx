import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  followUser,
  getUserFollow,
  unfollowUser,
} from "~/features/auth/api/public-profile-service";
import FollowButton from "~/features/profile/components/follow-button";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/auth/api/public-profile-service");

function LoginProbe() {
  const { search } = useLocation();
  return <p>Login {new URLSearchParams(search).get("redirectTo")}</p>;
}

function renderInRouter(element: React.ReactElement, initialPath = "/users/marta") {
  const router = createMemoryRouter(
    [
      { path: initialPath, element },
      { path: "/login", element: <LoginProbe /> },
    ],
    { initialEntries: [initialPath] },
  );
  return render(<RouterProvider router={router} />);
}

afterEach(() => {
  vi.resetAllMocks();
});

describe("FollowButton", () => {
  it("renders nothing on the viewer's own profile", () => {
    const { container } = renderInRouter(
      <FollowButton
        username="marta"
        displayName="Marta Ruiz"
        signedIn
        isSelf
        returnTo="/users/marta"
      />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(getUserFollow).not.toHaveBeenCalled();
  });

  it("links visitors to login returning to the same page without mutating", () => {
    renderInRouter(
      <FollowButton
        username="marta"
        displayName="Marta Ruiz"
        signedIn={false}
        isSelf={false}
        returnTo="/users/marta"
      />,
    );

    const link = screen.getByRole("link", {
      name: "Sign in to follow Marta Ruiz",
    });
    expect(link).toHaveAttribute("href", "/login?redirectTo=%2Fusers%2Fmarta");
    expect(getUserFollow).not.toHaveBeenCalled();
    expect(followUser).not.toHaveBeenCalled();
  });

  it("loads state, toggles follow/unfollow, announces aria-pressed and shows hover Unfollow only after pointer re-entry", async () => {
    vi.mocked(getUserFollow).mockResolvedValue({
      followersCount: 10,
      following: false,
    });
    vi.mocked(followUser).mockResolvedValue({
      followersCount: 11,
      following: true,
    });
    vi.mocked(unfollowUser).mockResolvedValue({
      followersCount: 10,
      following: false,
    });
    const onChanged = vi.fn();

    renderInRouter(
      <FollowButton
        username="marta"
        displayName="Marta Ruiz"
        signedIn
        isSelf={false}
        returnTo="/users/marta"
        onChanged={onChanged}
      />,
    );

    const button = screen.getByRole("button", { name: "Follow Marta Ruiz" });
    await waitFor(() =>
      expect(button).toHaveAttribute("aria-disabled", "false"),
    );
    expect(button).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "true"));
    expect(followUser).toHaveBeenCalledWith("marta");
    expect(onChanged).toHaveBeenLastCalledWith({
      followersCount: 11,
      following: true,
    });
    expect(button).toHaveTextContent("Following");

    // Hovering right after clicking still shows "Following" until pointer leaves and returns.
    fireEvent.mouseEnter(button);
    expect(button).toHaveTextContent("Following");
    fireEvent.mouseLeave(button);
    fireEvent.mouseEnter(button);
    expect(button).toHaveTextContent("Unfollow");

    fireEvent.click(button);
    await waitFor(() =>
      expect(button).toHaveAttribute("aria-pressed", "false"),
    );
    expect(unfollowUser).toHaveBeenCalledWith("marta");
    expect(onChanged).toHaveBeenLastCalledWith({
      followersCount: 10,
      following: false,
    });
  });

  it("skips initial fetch when initialFollowing is supplied and shows an inline error notice on failure", async () => {
    vi.mocked(followUser).mockRejectedValue(
      new HttpError(404, "User not found"),
    );

    renderInRouter(
      <FollowButton
        username="marta"
        displayName="Marta Ruiz"
        initialFollowing={false}
        signedIn
        isSelf={false}
        returnTo="/users/marta/followers"
        size="sm"
      />,
      "/users/marta/followers",
    );

    expect(getUserFollow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Follow Marta Ruiz" }));
    expect(
      await screen.findByText("Could not update follow"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("This account is no longer available."),
    ).toBeInTheDocument();
  });

  it("redirects to login when follow mutation receives 401", async () => {
    vi.mocked(followUser).mockRejectedValue(
      new HttpError(401, "Authentication is required."),
    );

    renderInRouter(
      <FollowButton
        username="marta"
        displayName="Marta Ruiz"
        initialFollowing={false}
        signedIn
        isSelf={false}
        returnTo="/users/marta/followers"
        size="sm"
      />,
      "/users/marta/followers",
    );

    fireEvent.click(screen.getByRole("button", { name: "Follow Marta Ruiz" }));
    expect(
      await screen.findByText("Login /users/marta/followers"),
    ).toBeInTheDocument();
  });
});
