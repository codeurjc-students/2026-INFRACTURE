import { afterEach, expect, it, vi } from "vitest";
import {
  getOwnActivity,
  getPublicActivity,
} from "~/features/profile/api/activity-service";

afterEach(() => vi.unstubAllGlobals());

it("asks for the own days in the zone of the browser and for the public ones without it", async () => {
  const activity = { from: "2025-12-22", to: "2026-12-22", days: [] };
  const fetch = vi.fn().mockImplementation(async () => Response.json(activity));
  vi.stubGlobal("fetch", fetch);

  await expect(getOwnActivity()).resolves.toEqual(activity);
  await expect(getPublicActivity("alice")).resolves.toEqual(activity);

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    `/api/v1/users/me/activity?${new URLSearchParams({ zone })}`,
    "/api/v1/public/users/alice/activity",
  ]);
});
