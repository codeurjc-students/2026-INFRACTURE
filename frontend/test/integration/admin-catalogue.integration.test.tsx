import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  getAdminComponentTemplates,
  updateAdminComponentTemplate,
} from "~/features/admin/api/admin-catalogue-service";
import { login, logout, register } from "~/features/auth/api/auth-service";
import {
  getComponentContracts,
  getComponentTemplates,
} from "~/features/component-catalogue/api/component-template-service";
import { clientLoader as adminCatalogueLoader } from "~/routes/admin-catalogue";

const ADMIN_EMAIL = "admin@example.com";
const ADMIN_PASSWORD = "A secure initial admin 2026!";

const nodeFetch = globalThis.fetch;
const cookies = new Map<string, string>();
const suffix = Date.now().toString(36);
const ordinary = {
  username: `catit_${suffix}`,
  displayName: "Catalogue Integration User",
  email: `catit.${suffix}@example.test`,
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

describe("admin catalogue client against the real API", () => {
  it("exposes public contracts, denies ordinary users, and lets admins rename and toggle template availability", async () => {
    // Public contracts endpoint is available anonymously before sign-in.
    const publicContracts = await getComponentContracts();
    expect(publicContracts.map((contract) => contract.type)).toEqual([
      "HTTP_SERVICE",
      "WORKER",
      "POSTGRESQL",
      "REDIS",
      "RABBITMQ",
      "LOAD_BALANCER",
    ]);

    await register(ordinary);
    await login(ordinary.email, ordinary.password);

    const ordinaryLoaderResult = await adminCatalogueLoader({
      request: new Request(
        new URL("/admin/catalogue", window.location.origin),
      ),
    } as never);
    expect(ordinaryLoaderResult).toEqual({ forbidden: true });
    await expect(getAdminComponentTemplates()).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      updateAdminComponentTemplate("redis", { enabled: false }),
    ).rejects.toMatchObject({ status: 403 });

    await logout();

    await login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const loaded = await adminCatalogueLoader({
      request: new Request(
        new URL("/admin/catalogue", window.location.origin),
      ),
    } as never);
    expect(loaded.forbidden).toBe(false);
    if (!loaded.forbidden) {
      expect(loaded.templates.map((item) => item.key)).toEqual(
        expect.arrayContaining([
          "http-service",
          "load-balancer",
          "postgresql",
          "rabbitmq",
          "redis",
          "worker",
        ]),
      );
    }

    try {
      await expect(
        updateAdminComponentTemplate("redis", { name: "   " }),
      ).rejects.toMatchObject({ status: 400 });

      const disabled = await updateAdminComponentTemplate("redis", {
        name: "Primary Cache",
        enabled: false,
      });
      expect(disabled).toMatchObject({
        key: "redis",
        name: "Primary Cache",
        type: "REDIS",
        enabled: false,
      });

      const catalogueWhileDisabled = await getComponentTemplates(0, 100);
      expect(
        catalogueWhileDisabled.content.find((item) => item.key === "redis"),
      ).toBeUndefined();

      // Type contracts stay available while template is disabled.
      const contractsWhileDisabled = await getComponentContracts();
      expect(
        contractsWhileDisabled.find((contract) => contract.type === "REDIS"),
      ).toBeDefined();

      const restored = await updateAdminComponentTemplate("redis", {
        name: "Redis",
        enabled: true,
      });
      expect(restored).toMatchObject({
        key: "redis",
        name: "Redis",
        enabled: true,
      });

      const catalogueAfterEnable = await getComponentTemplates(0, 100);
      expect(
        catalogueAfterEnable.content.find((item) => item.key === "redis"),
      ).toMatchObject({
        key: "redis",
        name: "Redis",
      });
    } finally {
      await updateAdminComponentTemplate("redis", {
        name: "Redis",
        enabled: true,
      });
    }
  });
});
