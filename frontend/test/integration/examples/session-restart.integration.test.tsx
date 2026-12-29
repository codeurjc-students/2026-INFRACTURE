import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { getCurrentUser, logout } from "~/features/auth/api/auth-service";

const nodeFetch = globalThis.fetch;
const cookies = new Map<string, string>();

beforeAll(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookies.size > 0) {
      headers.set("Cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    const response = await nodeFetch(new URL(String(input), window.location.origin), { ...init, headers });
    for (const setCookie of response.headers.getSetCookie()) {
      const pair = setCookie.split(";")[0];
      const name = pair.slice(0, pair.indexOf("="));
      const value = pair.slice(pair.indexOf("=") + 1);
      if (value) cookies.set(name, value);
      else cookies.delete(name);
      if (!/httponly/i.test(setCookie)) document.cookie = setCookie;
    }
    return response;
  });
});

afterAll(() => vi.unstubAllGlobals());

describe("session continuity across backend restart", () => {
  const restartCookiesFile = process.env.INFRACTURE_RESTART_COOKIES_FILE;

  it("keeps the seeded administrator session valid after the backend restarts with the same signing key", async () => {
    if (!restartCookiesFile) {
      return;
    }
    const saved = JSON.parse(readFileSync(restartCookiesFile, "utf8")) as Record<string, string>;
    cookies.clear();
    Object.entries(saved).forEach(([name, value]) => cookies.set(name, value));

    await expect(getCurrentUser()).resolves.toMatchObject({
      username: "infracture_admin",
      email: "admin@example.com",
      role: "ADMIN",
    });
    await logout();
  });
});
