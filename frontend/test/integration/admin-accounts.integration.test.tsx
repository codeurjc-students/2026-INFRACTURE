import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  getAdminUsers,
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
  });
});
