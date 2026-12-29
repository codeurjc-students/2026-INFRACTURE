import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { login } from "~/features/auth/api/auth-service";
import {
  changeProjectVisibility,
  createProject,
  getProject,
} from "~/features/projects/api/project-service";
import {
  cloneScenario,
  createScenario,
  getScenario,
  updateScenario,
} from "~/features/projects/api/scenario-service";
import { getGraph, saveGraph } from "~/features/scenario-canvas/api/graph-service";
import { clientAction as logoutAction } from "~/routes/logout";
import { clientAction as registerAction } from "~/routes/register";
import { clientLoader as scenarioLoader } from "~/routes/scenario";

const nodeFetch = globalThis.fetch;
const cookies = new Map<string, string>();
const suffix = Date.now().toString(36);

function account(name: string) {
  return {
    username: `cl_${name}_${suffix}`,
    displayName: `Clone ${name}`,
    email: `clone.${name}.${suffix}@example.test`,
    password: "A secure integration password 2026!",
  };
}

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

function submit(path: string, fields: Record<string, string>) {
  const body = new FormData();
  Object.entries(fields).forEach(([name, value]) => body.set(name, value));
  return {
    request: new Request(new URL(path, window.location.origin), {
      method: "POST",
      body,
    }),
  };
}

async function signUpAndLogin(user: ReturnType<typeof account>) {
  await registerAction(
    submit("/register", user) as Parameters<typeof registerAction>[0],
  );
  await login(user.email, user.password);
}

describe("scenario clone integration against real backend", () => {
  it("clones a public scenario into a new private project and opens the editable result with new component keys", async () => {
    const alice = account("alice");
    const bob = account("bob");

    await signUpAndLogin(alice);
    const sourceProject = await createProject({
      name: "Cache Workshop",
      description: "Public cache demo",
    });
    const sourceScenario = await createScenario(String(sourceProject.id), {
      name: "Read-heavy baseline",
      description: "HTTP service backed by Redis",
    });

    const apiKey = crypto.randomUUID();
    const cacheKey = crypto.randomUUID();
    await saveGraph(String(sourceProject.id), String(sourceScenario.id), {
      revision: 1,
      components: [
        {
          key: apiKey,
          templateKey: "http-service",
          name: "orders-api",
          position: { x: 120, y: 100 },
          profile: "CACHE_ASIDE",
          parameters: { responseDelayMs: 25 },
        },
        {
          key: cacheKey,
          templateKey: "redis",
          name: "orders-cache",
          position: { x: 400, y: 100 },
          profile: "DEFAULT",
          parameters: {},
        },
      ],
      connections: [{ sourceKey: apiKey, port: "cache", targetKey: cacheKey }],
      workload: {
        targetKey: apiKey,
        profile: "REPEATED_READ",
        parameters: { requestsPerSecond: 15 },
        seed: 42,
        position: { x: 20, y: 100 },
      },
    });
    await changeProjectVisibility(String(sourceProject.id), "PUBLIC");

    // Duplicate own scenario into the same project first.
    const ownDuplicate = await cloneScenario(
      String(sourceProject.id),
      String(sourceScenario.id),
      {
        targetProjectId: sourceProject.id,
        name: "Read-heavy baseline (copy)",
        description: "Own branch",
      },
    );
    expect(ownDuplicate.projectId).toBe(sourceProject.id);
    expect(ownDuplicate.scenario.name).toBe("Read-heavy baseline (copy)");

    // Switch to Bob and clone Alice's public scenario into a new private project.
    await logoutAction();
    await signUpAndLogin(bob);

    const cloned = await cloneScenario(
      String(sourceProject.id),
      String(sourceScenario.id),
      {
        newProjectName: "Bob Cache Fork",
        newProjectDescription: "Independent experiment",
        name: "Read-heavy baseline",
        description: "HTTP service backed by Redis",
      },
    );

    expect(cloned.projectId).not.toBe(sourceProject.id);
    const bobProject = await getProject(String(cloned.projectId));
    expect(bobProject.visibility).toBe("PRIVATE");
    expect(bobProject.coverScenarioId).toBe(cloned.scenario.id);
    expect(bobProject.coverUrl).toBeTruthy();

    // Open the copy through the real editor loader and verify independent keys.
    const loaded = await scenarioLoader({
      params: {
        projectId: String(cloned.projectId),
        scenarioId: String(cloned.scenario.id),
      },
    } as Parameters<typeof scenarioLoader>[0]);
    expect(loaded.scenario.name).toBe("Read-heavy baseline");
    expect(loaded.graph.components).toHaveLength(2);
    expect(loaded.graph.components.map((c) => c.key)).not.toContain(apiKey);
    expect(loaded.graph.components.map((c) => c.key)).not.toContain(cacheKey);
    expect(loaded.graph.connections).toHaveLength(1);
    expect(loaded.graph.workload?.profile).toBe("REPEATED_READ");

    // Unpublish and rename Alice's original; Bob's copy remains readable and unchanged.
    await logoutAction();
    await login(alice.email, alice.password);
    await changeProjectVisibility(String(sourceProject.id), "PRIVATE");
    await updateScenario(String(sourceProject.id), String(sourceScenario.id), {
      name: "Renamed original",
      description: "",
    });

    await logoutAction();
    await login(bob.email, bob.password);
    const bobScenario = await getScenario(
      String(cloned.projectId),
      String(cloned.scenario.id),
    );
    const bobGraph = await getGraph(
      String(cloned.projectId),
      String(cloned.scenario.id),
    );
    expect(bobScenario.name).toBe("Read-heavy baseline");
    expect(bobGraph.components).toHaveLength(2);
  });
});
