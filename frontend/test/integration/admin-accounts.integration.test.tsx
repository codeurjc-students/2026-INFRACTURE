import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  deactivateAdminUser,
  deleteAdminUser,
  getAdminUser,
  getAdminUserDeletions,
  getAdminUsers,
  reactivateAdminUser,
  removeAdminUserAvatar,
  updateAdminUserDisplayName,
} from "~/features/admin/api/admin-user-service";
import {
  getCurrentUser,
  login,
  logout,
  register,
  uploadAvatar,
} from "~/features/auth/api/auth-service";
import { clientLoader as adminAccountsLoader } from "~/routes/admin-accounts";

const ADMIN_EMAIL = "admin@example.com";
const ADMIN_PASSWORD = "A secure initial admin 2026!";

const SQUARE_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAAAAADmVT4XAAABEklEQVR42u3O4UZDAQCA0Wsyk8xkkslMkslMJjOZTCaZZDKTZJJkMjOZmZnJzEwmSTJJkkmSTJIkyWSSJDMzmcxMkklmMjOzx+jPd57gCIKoSyzp7pHKeuV9/YoBpWpwaFg9otGO6sb0hnHjhGnSPDVtmZm1ztns8wuLjqXllVXnmsvtWff6/IFgaCMcicY241vbO7t7if2Dw6Pj5Mnp2flF6vLq+ub27v4h/Zh5en55fcvm8oX34kepXPn8+q7+/Nbqf41mqy0QIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBP470AF7D8HSZO7hZAAAAABJRU5ErkJggg==";

const nodeFetch = globalThis.fetch;
const cookies = new Map<string, string>();
const suffix = Date.now().toString(36);
const target = {
  username: `admit_${suffix}`,
  displayName: "Admin Integration Target",
  email: `admit.${suffix}@example.test`,
  password: "A secure integration password 2026!",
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

const NodeFormData = (await new Response(new URLSearchParams()).formData())
  .constructor as typeof FormData;

describe("admin account client against the real API", () => {
  it("denies ordinary accounts and lets the administrator list, rename and remove avatars", async () => {
    const created = await register(target);
    await login(target.email, target.password);

    vi.stubGlobal("FormData", NodeFormData);
    vi.stubGlobal("Blob", NodeBlob);
    vi.stubGlobal("File", NodeFile);
    const withAvatar = await uploadAvatar(
      new NodeBlob([Buffer.from(SQUARE_PNG, "base64")], {
        type: "image/png",
      }) as Blob,
    );
    expect(withAvatar.avatarUrl).toMatch(/^\/api\/v1\/users\/me\/avatar\?v=/);

    // Ordinary user loader returns forbidden without calling admin API; direct call returns 403.
    const ordinaryResult = await adminAccountsLoader({
      request: new Request(new URL("/admin/accounts", window.location.origin)),
    } as never);
    expect(ordinaryResult).toEqual({ forbidden: true });
    await expect(getAdminUsers()).rejects.toMatchObject({ status: 403 });

    await logout();

    // Admin signs in and manages the target account.
    await login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const loaded = await adminAccountsLoader({
      request: new Request(
        new URL(`/admin/accounts?q=${target.username}`, window.location.origin),
      ),
    } as never);
    expect(loaded.forbidden).toBe(false);
    if (!loaded.forbidden) {
      expect(loaded.accounts.content).toHaveLength(1);
      expect(loaded.accounts.content[0].avatarUrl).toMatch(
        new RegExp(`^/api/v1/admin/users/${created.id}/avatar\\?v=`),
      );
    }

    const renamed = await updateAdminUserDisplayName(
      created.id,
      "Moderated Integration",
    );
    expect(renamed.displayName).toBe("Moderated Integration");
    expect(renamed.username).toBe(target.username);
    expect(renamed.email).toBe(target.email);
    expect(renamed.role).toBe("USER");

    const cleared = await removeAdminUserAvatar(created.id);
    expect(cleared.avatarUrl).toBeNull();

    await logout();

    // Owner sees updated display name and no avatar.
    await login(target.email, target.password);
    await expect(getCurrentUser()).resolves.toMatchObject({
      displayName: "Moderated Integration",
      avatarUrl: null,
    });

    // Save owner cookies before deactivation to confirm they stay invalid after reactivation.
    const preDeactivationCookies = new Map(cookies);
    await logout();

    await login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const adminMe = await getCurrentUser();
    await expect(deactivateAdminUser(adminMe.id)).rejects.toMatchObject({
      status: 409,
    });

    const deactivated = await deactivateAdminUser(created.id);
    expect(deactivated.active).toBe(false);
    expect(deactivated.activeExecution).toBeNull();
    await expect(getAdminUser(created.id)).resolves.toMatchObject({
      id: created.id,
      active: false,
      activeExecution: null,
    });

    const adminCookies = new Map(cookies);
    restoreCookies(preDeactivationCookies);
    await expect(getCurrentUser()).rejects.toMatchObject({ status: 401 });

    clearCookies();
    await expect(login(target.email, target.password)).rejects.toMatchObject({
      status: 401,
    });

    restoreCookies(adminCookies);
    const reactivated = await reactivateAdminUser(created.id);
    expect(reactivated.active).toBe(true);
    expect(reactivated.activeExecution).toBeNull();

    restoreCookies(preDeactivationCookies);
    await expect(getCurrentUser()).rejects.toMatchObject({ status: 401 });

    clearCookies();
    await login(target.email, target.password);
    await expect(getCurrentUser()).resolves.toMatchObject({
      id: created.id,
      active: true,
      displayName: "Moderated Integration",
    });

    // Ordinary user cannot delete own account via admin endpoint.
    await expect(deleteAdminUser(created.id)).rejects.toMatchObject({
      status: 403,
    });
    await logout();

    // Admin cannot delete sole administrator (409), can delete ordinary account and observe completion.
    await login(ADMIN_EMAIL, ADMIN_PASSWORD);
    await expect(deleteAdminUser(adminMe.id)).rejects.toMatchObject({
      status: 409,
    });

    await deleteAdminUser(created.id);
    await expect(getAdminUser(created.id)).rejects.toMatchObject({
      status: 404,
    });

    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const pending = await getAdminUserDeletions();
      if (!pending.some((item) => item.id === created.id)) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(
      (await getAdminUserDeletions()).some((item) => item.id === created.id),
    ).toBe(false);
    const afterDelete = await getAdminUsers({ q: target.username });
    expect(afterDelete.content).toHaveLength(0);
  });
});

function clearCookies() {
  cookies.clear();
  document.cookie = "XSRF-TOKEN=; Max-Age=0; Path=/";
}

function restoreCookies(snapshot: Map<string, string>) {
  clearCookies();
  for (const [name, value] of snapshot) {
    cookies.set(name, value);
    if (name === "XSRF-TOKEN") {
      document.cookie = `XSRF-TOKEN=${value}; Path=/`;
    }
  }
}
