import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { getAdminUsers } from "~/features/admin/api/admin-user-service";
import { login, logout, register } from "~/features/auth/api/auth-service";
import { createProject, getProject } from "~/features/projects/api/project-service";
import { apiFetch, HttpError } from "~/shared/api/api-fetch";

const nodeFetch = globalThis.fetch;
const cookies = new Map<string, string>();
const suffix = Date.now().toString(36);

function clearSession() {
  cookies.clear();
  for (const name of ["XSRF-TOKEN", "AuthToken", "RefreshToken"]) {
    document.cookie = `${name}=; Max-Age=0; path=/`;
  }
}

beforeAll(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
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
  });
});

afterAll(() => {
  clearSession();
  vi.unstubAllGlobals();
});

describe("real client HTTP error contract", () => {
  it("distinguishes 401, 403, 404 unknown route, and 404 foreign private resource", async () => {
    clearSession();

    // Unauthenticated unknown API route -> 401 ProblemDetail
    await expect(apiFetch("/api/v1/does-not-exist")).rejects.toMatchObject({
      name: "HttpError",
      status: 401,
      message: "Authentication is required.",
    });

    // Register owner and create a private project.
    const owner = {
      username: `eh_own_${suffix}`,
      displayName: "Error Owner",
      email: `eh.own.${suffix}@example.test`,
      password: "A secure integration password 2026!",
    };
    await register(owner);
    await login(owner.email, owner.password);
    const privateProject = await createProject({
      name: "Hidden Lab",
      description: "Private project for 404 distinction",
    });
    await logout();
    clearSession();

    // Register second ordinary user.
    const other = {
      username: `eh_oth_${suffix}`,
      displayName: "Error Other",
      email: `eh.oth.${suffix}@example.test`,
      password: "A secure integration password 2026!",
    };
    await register(other);
    await login(other.email, other.password);

    // Authenticated unknown API route -> 404 ProblemDetail
    await expect(apiFetch("/api/v1/does-not-exist")).rejects.toMatchObject({
      name: "HttpError",
      status: 404,
      message: "The requested resource does not exist.",
    });

    // Admin endpoint as ordinary user -> 403 ProblemDetail
    await expect(getAdminUsers()).rejects.toMatchObject({
      name: "HttpError",
      status: 403,
      message: "You do not have permission to perform this action.",
    });

    // Foreign private project vs nonexistent project -> indistinguishable 404 HttpError
    let foreignError: unknown;
    let missingError: unknown;
    try {
      await getProject(String(privateProject.id));
    } catch (error) {
      foreignError = error;
    }
    try {
      await getProject("9999999");
    } catch (error) {
      missingError = error;
    }
    expect(foreignError).toBeInstanceOf(HttpError);
    expect(missingError).toBeInstanceOf(HttpError);
    expect((foreignError as HttpError).status).toBe(404);
    expect((missingError as HttpError).status).toBe(404);
    expect((foreignError as HttpError).message).toBe(
      (missingError as HttpError).message,
    );
  });
});
