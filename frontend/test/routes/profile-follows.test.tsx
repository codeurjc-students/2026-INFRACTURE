import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLoaderData } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getCurrentUser } from "~/features/auth/api/auth-service";
import {
  followUser,
  getPublicFollowers,
  getPublicFollowing,
  getPublicProfile,
  unfollowUser,
} from "~/features/auth/api/public-profile-service";
import type { FollowProfileItem } from "~/features/auth/model/FollowDTO";
import type { PublicProfileDTO } from "~/features/auth/model/PublicProfileDTO";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import ProfileFollowsPage, {
  loadProfileFollows,
  type FollowListTab,
  type ProfileFollowsLoaderData,
} from "~/features/profile/components/profile-follows-page";
import { HttpError } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";

vi.mock("~/features/auth/api/auth-service");
vi.mock("~/features/auth/api/public-profile-service");

const martaProfile: PublicProfileDTO = {
  username: "marta",
  displayName: "Marta Ruiz",
  bio: "Backend engineer.",
  avatarUrl: null,
  createdAt: "2026-10-01T10:00:00Z",
  followersCount: 2,
  followingCount: 3,
  followListsPublic: true,
};

const martaUser: UserDTO = {
  id: 1,
  username: "marta",
  displayName: "Marta Ruiz",
  bio: "Backend engineer.",
  email: "marta@example.com",
  emailVerified: true,
  followListsPublic: false,
  role: "USER",
  active: true,
  avatarUrl: null,
  createdAt: "2026-10-01T10:00:00Z",
  updatedAt: "2026-10-01T10:00:00Z",
};

function person(username: string, following: boolean): FollowProfileItem {
  return {
    id: username,
    username,
    displayName: username.toUpperCase(),
    avatarUrl: null,
    following,
  };
}

function pageOf(
  content: FollowProfileItem[],
  number = 0,
  totalElements = content.length,
  totalPages = 1,
): PageDTO<FollowProfileItem> {
  return {
    content,
    page: { size: 20, number, totalElements, totalPages },
  };
}

function FollowsRouteProbe() {
  const data = useLoaderData<ProfileFollowsLoaderData>();
  return (
    <ProfileFollowsPage
      key={`${data.profile.username}|${data.tab}`}
      data={data}
    />
  );
}

function renderFollows(tab: FollowListTab, username = "marta") {
  const router = createMemoryRouter(
    [
      {
        path: `/users/:username/${tab}`,
        loader: ({ params }) => loadProfileFollows(params.username!, tab),
        Component: FollowsRouteProbe,
      },
      {
        path: `/users/:username/${tab === "followers" ? "following" : "followers"}`,
        element: <p>Other tab</p>,
      },
      {
        path: "/users/:username",
        element: <p>Profile page</p>,
      },
      {
        path: "/account",
        element: <p>Own profile</p>,
      },
      {
        path: "/discover",
        element: <p>Discover</p>,
      },
      {
        path: "/login",
        element: <p>Login</p>,
      },
    ],
    { initialEntries: [`/users/${username}/${tab}`] },
  );
  return render(<RouterProvider router={router} />);
}

afterEach(() => {
  vi.resetAllMocks();
});

describe("ProfileFollowsPage", () => {
  it("refreshes the session before loading a private list so the owner can open it without any private badge", async () => {
    const order: string[] = [];
    vi.mocked(getCurrentUser).mockImplementation(async () => {
      order.push("me");
      return martaUser;
    });
    vi.mocked(getPublicProfile).mockResolvedValue({
      ...martaProfile,
      followListsPublic: false,
    });
    vi.mocked(getPublicFollowers).mockImplementation(async () => {
      order.push("followers");
      return pageOf([person("iker", true), person("marta", false)]);
    });

    renderFollows("followers");

    expect(await screen.findByText("@iker")).toBeInTheDocument();
    expect(order).toEqual(["me", "followers"]);
    expect(screen.queryByText(/only visible to you/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Follow IKER" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.queryByRole("button", { name: /MARTA/i }),
    ).not.toBeInTheDocument();
  });

  it("updates the Following tab count when the owner follows someone back from their Followers page", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(martaUser);
    vi.mocked(getPublicProfile).mockResolvedValue({
      ...martaProfile,
      followersCount: 1,
      followingCount: 3,
      followListsPublic: false,
    });
    vi.mocked(getPublicFollowers).mockResolvedValue(
      pageOf([person("iker", false)]),
    );
    vi.mocked(followUser).mockResolvedValue({
      followersCount: 1,
      following: true,
    });

    renderFollows("followers");

    const followingTab = await screen.findByRole("link", {
      name: /Following 3/i,
    });
    expect(followingTab).toBeInTheDocument();

    const followIker = screen.getByRole("button", { name: "Follow IKER" });
    fireEvent.click(followIker);
    await waitFor(() =>
      expect(followIker).toHaveAttribute("aria-pressed", "true"),
    );
    expect(
      screen.getByRole("link", { name: /Following 4/i }),
    ).toBeInTheDocument();
  });

  it("shows 'This list is private' with a link back to the profile on 403", async () => {
    vi.mocked(getCurrentUser).mockRejectedValue(new HttpError(401, "No session"));
    vi.mocked(getPublicProfile).mockResolvedValue({
      ...martaProfile,
      followListsPublic: false,
    });
    vi.mocked(getPublicFollowers).mockRejectedValue(
      new HttpError(403, "Forbidden"),
    );

    renderFollows("followers");

    expect(await screen.findByText("This list is private")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to profile" }),
    ).toHaveAttribute("href", "/users/marta");
  });

  it("links visitors clicking Follow in a public list back to that same list page", async () => {
    vi.mocked(getCurrentUser).mockRejectedValue(new HttpError(401, "No session"));
    vi.mocked(getPublicProfile).mockResolvedValue(martaProfile);
    vi.mocked(getPublicFollowers).mockResolvedValue(
      pageOf([person("iker", false)]),
    );

    renderFollows("followers");

    const followLink = await screen.findByRole("link", {
      name: "Sign in to follow IKER",
    });
    expect(followLink).toHaveAttribute(
      "href",
      "/login?redirectTo=%2Fusers%2Fmarta%2Ffollowers",
    );
  });

  it("keeps shifted accounts when the owner unfollows on page 0 and loads more", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(martaUser);
    vi.mocked(getPublicProfile).mockResolvedValue({
      ...martaProfile,
      followingCount: 3,
    });
    vi.mocked(getPublicFollowing)
      .mockResolvedValueOnce(
        pageOf([person("alice", true), person("bob", true)], 0, 3, 2),
      )
      // After unfollowing alice, page 0 now contains [bob, carol] and page 1 is empty (totalElements=2).
      .mockResolvedValueOnce(
        pageOf([person("bob", true), person("carol", true)], 0, 2, 1),
      )
      .mockResolvedValueOnce(pageOf([], 1, 2, 1));
    vi.mocked(unfollowUser).mockResolvedValue({
      followersCount: 0,
      following: false,
    });
    vi.mocked(followUser).mockResolvedValue({
      followersCount: 1,
      following: true,
    });

    renderFollows("following");

    const unfollowAlice = await screen.findByRole("button", {
      name: "Follow ALICE",
    });
    fireEvent.click(unfollowAlice);
    await waitFor(() =>
      expect(unfollowAlice).toHaveAttribute("aria-pressed", "false"),
    );

    const callsBeforeLoadMore = vi.mocked(getCurrentUser).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "More results" }));

    expect(await screen.findByText("@carol")).toBeInTheDocument();
    expect(vi.mocked(getCurrentUser).mock.calls.length).toBeGreaterThan(
      callsBeforeLoadMore,
    );
    expect(screen.getByText("@bob")).toBeInTheDocument();
    expect(screen.getByText("@alice")).toBeInTheDocument();
  });

  it("shows empty states with Discover link on own Following list", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(martaUser);
    vi.mocked(getPublicProfile).mockResolvedValue({
      ...martaProfile,
      followingCount: 0,
    });
    vi.mocked(getPublicFollowing).mockResolvedValue(pageOf([], 0, 0, 0));

    renderFollows("following");

    expect(
      await screen.findByText("Not following anyone yet"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Explore Discover" }),
    ).toHaveAttribute("href", "/discover");
  });
});
