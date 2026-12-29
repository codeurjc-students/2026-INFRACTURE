import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  getCurrentUser,
  login,
  logout,
  register,
  updateProfile,
} from "~/features/auth/api/auth-service";
import {
  followUser,
  getPublicFollowers,
  getPublicFollowing,
  getPublicProfile,
  getUserFollow,
  unfollowUser,
} from "~/features/auth/api/public-profile-service";
import {
  changeProjectVisibility,
  createProject,
  getPublicProjects,
} from "~/features/projects/api/project-service";
import { createScenario } from "~/features/projects/api/scenario-service";
import { saveGraph } from "~/features/scenario-canvas/api/graph-service";
import { HttpError } from "~/shared/api/api-fetch";

const nodeFetch = globalThis.fetch;
const cookies = new Map<string, string>();
const suffix = Date.now().toString(36);
const password = "A secure follow integration 2026!";

const author = {
  username: `fa_${suffix}`,
  displayName: "Follow Author",
  email: `fa.${suffix}@example.test`,
  password,
};

const follower = {
  username: `fb_${suffix}`,
  displayName: "Follow Reader",
  email: `fb.${suffix}@example.test`,
  password,
};

beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (cookies.size > 0) {
        headers.set(
          "Cookie",
          [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        );
      }
      const response = await nodeFetch(
        new URL(String(input), window.location.origin),
        { ...init, headers },
      );
      for (const setCookie of response.headers.getSetCookie()) {
        const pair = setCookie.split(";")[0];
        const name = pair.slice(0, pair.indexOf("="));
        const value = pair.slice(pair.indexOf("=") + 1);
        if (value) cookies.set(name, value);
        else cookies.delete(name);
        if (!/httponly/i.test(setCookie)) document.cookie = setCookie;
      }
      return response;
    },
  );
});

afterAll(() => vi.unstubAllGlobals());

describe("follow client against the real API", () => {
  it("persists follow state, privacy setting, public/private list reads, and Discover following filter", async () => {
    await register(author);
    await login(author.email, author.password);

    const project = await createProject({
      name: `Followed Redis ${suffix}`,
      description: "Published lab for follow integration",
    });
    const scenario = await createScenario(String(project.id), {
      name: "Main",
      description: "",
    });
    await saveGraph(String(project.id), String(scenario.id), {
      revision: 1,
      components: [
        {
          key: crypto.randomUUID(),
          templateKey: "redis",
          name: "Cache",
          position: { x: 100, y: 100 },
          profile: "DEFAULT",
          parameters: {},
        },
      ],
      connections: [],
      workload: null,
    });
    await changeProjectVisibility(String(project.id), "PUBLIC");

    // Lists default to private.
    const authorMe = await getCurrentUser();
    expect(authorMe.followListsPublic).toBe(false);
    await logout();

    await register(follower);
    await login(follower.email, follower.password);

    // Before following, Discover following filter returns 0 items.
    const emptyDiscover = await getPublicProjects({
      following: true,
      q: suffix,
    });
    expect(emptyDiscover.content).toHaveLength(0);

    // Follow persists across fresh reads.
    const followed = await followUser(author.username);
    expect(followed).toEqual({ followersCount: 1, following: true });
    await expect(getUserFollow(author.username)).resolves.toEqual({
      followersCount: 1,
      following: true,
    });

    const profileBeforePublic = await getPublicProfile(author.username);
    expect(profileBeforePublic.followersCount).toBe(1);
    expect(profileBeforePublic.followListsPublic).toBe(false);
    await expect(getPublicFollowers(author.username)).rejects.toMatchObject({
      status: 403,
    });

    // Discover following filter now returns the author's published project.
    const filteredDiscover = await getPublicProjects({
      following: true,
      q: suffix,
      sort: "recent",
    });
    expect(filteredDiscover.content.map((item) => item.id)).toContain(
      project.id,
    );

    // Author enables public lists and persists across getCurrentUser.
    await logout();
    await login(author.email, author.password);
    const updated = await updateProfile({ followListsPublic: true });
    expect(updated.followListsPublic).toBe(true);
    await expect(getCurrentUser()).resolves.toMatchObject({
      followListsPublic: true,
    });
    await logout();

    // Follower can now read author's followers list and unfollow cleanly.
    await login(follower.email, follower.password);
    const followersPage = await getPublicFollowers(author.username);
    expect(followersPage.content.map((p) => p.username)).toEqual([
      follower.username,
    ]);
    const ownFollowing = await getPublicFollowing(follower.username);
    expect(ownFollowing.content.map((p) => p.username)).toEqual([
      author.username,
    ]);

    const unfollowed = await unfollowUser(author.username);
    expect(unfollowed).toEqual({ followersCount: 0, following: false });
    await logout();

    // Signed-out Discover following=true is rejected with 401.
    await expect(
      getPublicProjects({ following: true }),
    ).rejects.toBeInstanceOf(HttpError);
  });
});
