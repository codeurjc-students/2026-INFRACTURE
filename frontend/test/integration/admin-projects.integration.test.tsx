import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  deleteAdminProject,
  deleteAdminProjectScenario,
  getAdminProject,
  getAdminProjectDeletions,
  getAdminProjects,
  getAdminProjectScenario,
  getAdminProjectScenarioDeletions,
  getAdminProjectScenarioGraph,
  getAdminProjectScenarios,
  unpublishAdminProject,
} from "~/features/admin/api/admin-project-service";
import { login, logout, register } from "~/features/auth/api/auth-service";
import {
  changeProjectVisibility,
  createProject,
  getProject,
  getPublicProject,
} from "~/features/projects/api/project-service";
import { createScenario } from "~/features/projects/api/scenario-service";
import { saveGraph } from "~/features/scenario-canvas/api/graph-service";
import {
  getCurrentExecution,
  runScenario,
} from "~/features/scenario-canvas/api/execution-service";
import { clientLoader as adminProjectsLoader } from "~/routes/admin-projects";

const ADMIN_EMAIL = "admin@example.com";
const ADMIN_PASSWORD = "A secure initial admin 2026!";

const nodeFetch = globalThis.fetch;
const cookies = new Map<string, string>();
const suffix = Date.now().toString(36);
const owner = {
  username: `projadm_${suffix}`,
  displayName: "Project Admin Target",
  email: `projadm.${suffix}@example.test`,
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

async function waitUntil(
  check: () => Promise<boolean>,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for recoverable deletion to complete");
}

describe("admin project client against the real API", () => {
  it("distinguishes bounded admin project management from denied owner execution and ordinary-user access", async () => {
    await register(owner);
    await login(owner.email, owner.password);

    const privateProject = await createProject({
      name: `Priv ${suffix}`,
      description: "Owner private vault",
    });
    const privateScenario = await createScenario(String(privateProject.id), {
      name: "Vault Scenario",
      description: "Private topology",
    });
    await saveGraph(String(privateProject.id), String(privateScenario.id), {
      revision: 1,
      components: [
        {
          key: crypto.randomUUID(),
          templateKey: "http-service",
          name: "vault-api",
          position: { x: 100, y: 120 },
          profile: "STATELESS",
          parameters: {
            responseDelayMs: 0,
            responseJitterMs: 0,
            maxConcurrentRequests: 20,
            errorRatePercent: 0,
          },
        },
      ],
      connections: [],
      workload: null,
    });

    const publicProject = await createProject({
      name: `Pub ${suffix}`,
      description: "Shared demo",
    });
    const firstScenario = await createScenario(String(publicProject.id), {
      name: "Cover Scenario",
      description: "",
    });
    const secondScenario = await createScenario(String(publicProject.id), {
      name: "Backup Scenario",
      description: "",
    });
    await changeProjectVisibility(String(publicProject.id), "PUBLIC");

    // Ordinary user loader returns forbidden and direct admin API calls reject with 403.
    const denied = await adminProjectsLoader({
      request: new Request(new URL("/admin/projects", window.location.origin)),
    } as never);
    expect(denied).toEqual({ forbidden: true });
    await expect(getAdminProjects()).rejects.toMatchObject({ status: 403 });
    await expect(
      unpublishAdminProject(String(publicProject.id)),
    ).rejects.toMatchObject({ status: 403 });

    await logout();
    await login(ADMIN_EMAIL, ADMIN_PASSWORD);

    // Admin lists and filters private project with owner and visibility preserved.
    const listed = await getAdminProjects({
      q: suffix,
      visibility: "PRIVATE",
      sort: "name",
    });
    expect(listed.content.map((item) => item.id)).toContain(privateProject.id);
    const inspected = await getAdminProject(String(privateProject.id));
    expect(inspected.visibility).toBe("PRIVATE");
    expect(inspected.owner.username).toBe(owner.username);
    expect(inspected.coverUrl).toMatch(
      new RegExp(`^/api/v1/admin/projects/${privateProject.id}/cover\\?v=`),
    );

    const scenarios = await getAdminProjectScenarios(String(privateProject.id));
    expect(scenarios.content.map((item) => item.id)).toEqual([
      privateScenario.id,
    ]);
    const scenarioDetail = await getAdminProjectScenario(
      String(privateProject.id),
      String(privateScenario.id),
    );
    expect(scenarioDetail.name).toBe("Vault Scenario");

    const graph = await getAdminProjectScenarioGraph(
      String(privateProject.id),
      String(privateScenario.id),
    );
    expect(graph.components).toHaveLength(1);
    expect(graph.components[0].name).toBe("vault-api");

    // Admin CANNOT use owner project, Run or execution observation endpoints for another account.
    await expect(getProject(String(privateProject.id))).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      runScenario(String(privateProject.id), String(privateScenario.id), 2),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      getCurrentExecution(
        String(privateProject.id),
        String(privateScenario.id),
      ),
    ).rejects.toMatchObject({ status: 404 });

    // Admin unpublishes public project -> disappears from Discover immediately.
    const unpublished = await unpublishAdminProject(String(publicProject.id));
    expect(unpublished.visibility).toBe("PRIVATE");
    expect(unpublished.publishedAt).toBeNull();
    await expect(
      getPublicProject(String(publicProject.id)),
    ).rejects.toMatchObject({ status: 404 });

    // Admin deletes cover scenario -> cover switches to remaining scenario and deletion completes.
    await deleteAdminProjectScenario(
      String(publicProject.id),
      String(firstScenario.id),
    );
    const afterCoverDelete = await getAdminProject(String(publicProject.id));
    expect(afterCoverDelete.coverScenarioId).toBe(secondScenario.id);
    await waitUntil(async () => {
      const pending = await getAdminProjectScenarioDeletions(
        String(publicProject.id),
      );
      return pending.length === 0;
    });

    // Admin deletes private project -> recoverable deletion completes without touching publicProject.
    await deleteAdminProject(String(privateProject.id));
    await expect(
      getAdminProject(String(privateProject.id)),
    ).rejects.toMatchObject({ status: 404 });
    await waitUntil(async () => {
      const pending = await getAdminProjectDeletions();
      return !pending.some((item) => item.id === privateProject.id);
    });
    expect((await getAdminProject(String(publicProject.id))).id).toBe(
      publicProject.id,
    );
  });
});
