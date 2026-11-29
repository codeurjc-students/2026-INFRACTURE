import { afterEach, describe, expect, it, vi } from "vitest";
import { getPublicProfile } from "~/features/auth/api/public-profile-service";

describe("public-profile-service", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads a public profile by encoded username", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          username: "alice",
          displayName: "Alice",
          avatarUrl: "/api/v1/public/users/alice/avatar?v=abc",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const profile = await getPublicProfile("alice");

    expect(profile.username).toBe("alice");
    expect(profile.avatarUrl).toBe("/api/v1/public/users/alice/avatar?v=abc");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/public/users/alice",
      expect.any(Object),
    );
  });
});
