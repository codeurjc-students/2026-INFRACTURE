import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { login } from "~/features/auth/api/auth-service";
import { getPublicProfile } from "~/features/auth/api/public-profile-service";
import {
  clientAction as accountAction,
  clientLoader as accountLoader,
} from "~/routes/account";
import { clientLoader as publicProfileLoader } from "~/routes/public-profile";

import {
  changeProjectVisibility,
  getProject,
  getProjectDeletions,
  getProjectStar,
  getAllProjects,
  getPinnedProjects,
  getPublicPinnedProjects,
  getPublicProject,
  getPublicProjects,
  getPublicProjectStarHistory,
  getStarredProjects,
  selectProjectCoverScenario,
  starProject,
  unstarProject,
} from "~/features/projects/api/project-service";
import {
  getOwnActivity,
  getPublicActivity,
} from "~/features/profile/api/activity-service";
import {
  getAllScenarios,
  getPublicScenario,
  getPublicScenarios,
  getScenarioDeletions,
} from "~/features/projects/api/scenario-service";
import {
  getGraph,
  getPublicGraph,
  saveGraph,
} from "~/features/scenario-canvas/api/graph-service";
import {
  graphReducer,
  toCanvasState,
  toComponents,
  toSaveGraph,
} from "~/features/scenario-canvas/graph-reducer";
import { clientAction as logoutAction } from "~/routes/logout";
import { clientAction as createAction } from "~/routes/new-project";
import {
  clientAction as createScenarioAction,
  clientLoader as newScenarioLoader,
} from "~/routes/new-scenario";
import {
  clientAction as updateAction,
  clientLoader as projectLoader,
} from "~/routes/project";
import { clientLoader as publicProjectLoader } from "~/routes/public-project";
import { clientLoader as publicScenarioLoader } from "~/routes/public-scenario";
import { clientAction as registerAction } from "~/routes/register";
import {
  clientAction as updateScenarioAction,
  clientLoader as scenarioLoader,
} from "~/routes/scenario";

const nodeFetch = globalThis.fetch;
const cookies = new Map<string, string>();
const suffix = Date.now().toString(36);

function account(name: string) {
  return {
    username: `${name}_${suffix}`,
    displayName: `Projects ${name}`,
    email: `${name}.${suffix}@example.test`,
    password: "A secure integration password 2026!",
  };
}

beforeAll(() => {
  // Node has no cookie jar: keep the session and CSRF cookies between requests.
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

async function signUp(name: string) {
  const registered = await registerAction(
    submit("/register", account(name)) as never,
  );
  expect((registered as Response).headers.get("Location")).toBe(
    "/account/verify-email",
  );
}

async function create(name: string, description = "") {
  const created = (await createAction(
    submit("/projects/new", { name, description }) as never,
  )) as Response;
  const location = created.headers.get("Location")!;
  expect(location).toMatch(/^\/projects\/\d+$/);
  return location.split("/").pop()!;
}

async function createScenario(projectId: string, name: string) {
  const created = (await createScenarioAction({
    ...submit(`/projects/${projectId}/scenarios/new`, {
      name,
      description: "",
    }),
    params: { projectId },
  } as never)) as Response;
  const location = created.headers.get("Location")!;
  expect(location).toMatch(
    new RegExp(`^/projects/${projectId}/scenarios/\\d+$`),
  );
  return location.split("/").pop()!;
}

describe("projects client against the real API", () => {
  let projectId = "";
  let scenarioId = "";

  it("creates, edits and reopens a private project", async () => {
    await signUp("owner");

    projectId = await create("Cache lab", "Redis in front of PostgreSQL.");
    await expect(
      projectLoader({ params: { projectId } } as never),
    ).resolves.toMatchObject({
      project: {
        name: "Cache lab",
        description: "Redis in front of PostgreSQL.",
      },
    });

    await expect(
      updateAction({
        ...submit(`/projects/${projectId}`, {
          name: "Cache drill",
          description: "",
        }),
        params: { projectId },
      } as never),
    ).resolves.toEqual({ saved: true });

    await expect(
      projectLoader({ params: { projectId } } as never),
    ).resolves.toMatchObject({
      project: { name: "Cache drill", description: null },
    });
  });

  it("shows the backend validation message", async () => {
    const result = await createAction(
      submit("/projects/new", {
        name: "x".repeat(31),
        description: "",
      }) as never,
    );

    expect(result).toEqual({
      error: "Project name must contain at most 30 characters",
    });
  });

  it("lists every project, newest first", async () => {
    for (let index = 1; index <= 10; index++) {
      await create(`Project ${index}`);
    }

    const projects = await getAllProjects();

    expect(projects).toHaveLength(11);
    expect(projects.at(0)?.name).toBe("Project 10");
    expect(projects.at(-1)?.name).toBe("Cache drill");
  });

  it("pins public projects on the profile and shows them and their activity to others", async () => {
    const [last, previous] = await getAllProjects();
    const form = new URLSearchParams({ intent: "pin-projects" });
    form.append("projectId", String(previous.id));
    form.append("projectId", String(last.id));
    const pin = (body: URLSearchParams) =>
      accountAction({
        request: new Request(new URL("/account", window.location.origin), {
          method: "POST",
          body,
        }),
      });

    const notPublic = {
      pinError: "One of these projects is no longer public. Choose again.",
    };
    await expect(pin(form)).resolves.toEqual(notPublic);
    await changeProjectVisibility(String(last.id), "PUBLIC");
    await changeProjectVisibility(String(previous.id), "PUBLIC");
    await expect(pin(form)).resolves.toEqual({ pinned: true });

    const own = await accountLoader();
    expect(own.pinned?.map(({ id }) => id)).toEqual([previous.id, last.id]);
    expect(own.activity?.days.at(-1)).toMatchObject({ projects: 11, runs: 0 });
    const { username } = last.author;
    await expect(getPublicPinnedProjects(username)).resolves.toMatchObject([
      { id: previous.id },
      { id: last.id },
    ]);
    await changeProjectVisibility(String(previous.id), "PRIVATE");
    await expect(getPublicPinnedProjects(username)).resolves.toMatchObject([
      { id: last.id },
    ]);
    expect((await getOwnActivity()).days).toHaveLength(1);
    expect((await getPublicActivity(username)).days).toMatchObject([
      { projects: 1, scenarios: 0, runs: 0 },
    ]);
    const visited = await publicProfileLoader({
      params: { username },
      request: new Request(
        new URL(`/users/${username}?q=nothing`, window.location.origin),
      ),
    } as never);
    expect(visited).toMatchObject({ published: 1, projects: { content: [] } });

    form.append("projectId", "999999999");
    await expect(pin(form)).resolves.toEqual(notPublic);
    await expect(getPinnedProjects()).resolves.toHaveLength(1);
    await changeProjectVisibility(String(last.id), "PRIVATE");
  });

  it("creates, renames and reopens empty scenarios in the project", async () => {
    scenarioId = await createScenario(projectId, "Cold cache");
    const otherId = await createScenario(projectId, "Warm cache");

    await expect(
      updateScenarioAction({
        ...submit(`/projects/${projectId}/scenarios/${scenarioId}`, {
          name: "Cold start",
          description: "Empty Redis.",
        }),
        params: { projectId, scenarioId },
      } as never),
    ).resolves.toEqual({ saved: true });

    await expect(
      scenarioLoader({ params: { projectId, scenarioId } } as never),
    ).resolves.toMatchObject({
      scenario: {
        name: "Cold start",
        description: "Empty Redis.",
        revision: 1,
      },
    });
    await expect(
      scenarioLoader({ params: { projectId, scenarioId: otherId } } as never),
    ).resolves.toMatchObject({ scenario: { name: "Warm cache" } });
    const scenarios = await getAllScenarios(projectId);
    expect(scenarios.map((scenario) => scenario.name)).toEqual([
      "Warm cache",
      "Cold start",
    ]);
  });

  it("saves and reopens the scenario graph, and rejects a stale revision", async () => {
    const loaded = await scenarioLoader({
      params: { projectId, scenarioId },
    } as never);
    expect(loaded.graph).toEqual({
      revision: 1,
      components: [],
      connections: [],
      issues: [
        expect.objectContaining({
          severity: "ERROR",
          code: "EMPTY_SCENARIO",
          target: { kind: "SCENARIO", key: null },
        }),
      ],
      workload: null,
    });
    const http = loaded.templates.find(
      (template) => template.key === "http-service",
    )!;
    const redis = loaded.templates.find(
      (template) => template.key === "redis",
    )!;

    let canvas = toCanvasState(loaded.graph);
    for (const key of [crypto.randomUUID(), crypto.randomUUID()]) {
      canvas = graphReducer(canvas, {
        type: "added",
        key,
        template: http,
        position: { x: 40, y: 80 },
      });
    }
    const cacheKey = crypto.randomUUID();
    canvas = graphReducer(canvas, {
      type: "added",
      key: cacheKey,
      template: redis,
      position: { x: 400, y: 80 },
    });
    const api = canvas.nodes[0].id;
    const profile = (name: string) =>
      http.contract.profiles.find((candidate) => candidate.name === name)!;
    canvas = graphReducer(canvas, {
      type: "profileChanged",
      key: api,
      profile: profile("CACHE_ASIDE"),
    });
    const connection = { sourceKey: api, port: "cache", targetKey: cacheKey };
    canvas = graphReducer(canvas, { type: "connected", connection });
    canvas = graphReducer(canvas, {
      type: "parameterChanged",
      key: api,
      name: "responseDelayMs",
      value: 9000,
    });

    const saved = await saveGraph(
      projectId,
      scenarioId,
      toSaveGraph(canvas.nodes, canvas.edges, 1, null),
    );
    expect(saved.revision).toBe(2);
    expect(saved.issues).toEqual([
      expect.objectContaining({
        code: "PARAMETER_OUT_OF_RANGE",
        target: { kind: "COMPONENT", key: canvas.nodes[0].id },
        field: "responseDelayMs",
      }),
      expect.objectContaining({
        severity: "ERROR",
        code: "MISSING_CONNECTION",
        target: { kind: "COMPONENT", key: api },
        field: "database",
      }),
      expect.objectContaining({ severity: "WARNING", code: "NO_WORKLOAD" }),
    ]);

    const reopened = await scenarioLoader({
      params: { projectId, scenarioId },
    } as never);
    expect(reopened.graph.components).toEqual(toComponents(canvas.nodes));
    expect(reopened.graph.connections).toEqual([connection]);
    expect(reopened.scenario.revision).toBe(2);

    // A profile without the port keeps the arrow, and the backend reports it.
    canvas = graphReducer(toCanvasState(reopened.graph), {
      type: "profileChanged",
      key: api,
      profile: profile("STATELESS"),
    });
    const changed = await saveGraph(
      projectId,
      scenarioId,
      toSaveGraph(canvas.nodes, canvas.edges, 2, null),
    );
    expect(changed.connections).toEqual([connection]);
    expect(changed.issues).toContainEqual(
      expect.objectContaining({
        code: "UNKNOWN_PORT",
        target: { kind: "CONNECTION", key: `${api}:cache:${cacheKey}` },
      }),
    );

    await expect(
      saveGraph(projectId, scenarioId, toSaveGraph([], [], 1, null)),
    ).rejects.toMatchObject({ status: 409 });
    await expect(getGraph(projectId, scenarioId)).resolves.toMatchObject({
      revision: 3,
    });
  });

  it("rejects a save once the session ends and accepts the kept draft after signing in again", async () => {
    const latest = await getGraph(projectId, scenarioId);
    const draft = {
      revision: latest.revision,
      components: latest.components.map((component) => ({
        key: component.key,
        templateKey: component.templateKey,
        name: "Recovered",
        position: component.position,
        profile: component.profile,
        parameters: component.parameters,
      })),
      connections: latest.connections,
      workload: null,
    };

    await logoutAction();
    await expect(saveGraph(projectId, scenarioId, draft)).rejects.toMatchObject(
      {
        status: 401,
      },
    );

    const owner = account("owner");
    await login(owner.email, owner.password);
    const saved = await saveGraph(projectId, scenarioId, draft);
    expect(saved.revision).toBe(latest.revision + 1);
    expect(saved.components.map((component) => component.name)).toEqual(
      latest.components.map(() => "Recovered"),
    );
  });

  it("saves a load on a component and reopens it with the limits the backend publishes", async () => {
    const loaded = await scenarioLoader({
      params: { projectId, scenarioId },
    } as never);
    const constantHttp = loaded.workloadProfiles.find(
      (profile) => profile.name === "CONSTANT_HTTP",
    )!;
    expect(constantHttp.parameters).toContainEqual(
      expect.objectContaining({
        name: "requestsPerSecond",
        label: "Requests per second",
        unit: "req/s",
        min: 1,
        max: 50,
        defaultValue: 5,
      }),
    );
    const target = loaded.graph.components.find(
      (component) => component.type === "HTTP_SERVICE",
    )!;

    let canvas = toCanvasState(loaded.graph);
    canvas = graphReducer(canvas, {
      type: "workloadAdded",
      profile: constantHttp,
      seed: 7,
      position: { x: -400, y: 250 },
    });
    canvas = graphReducer(canvas, {
      type: "workloadTargetChanged",
      targetKey: target.key,
    });
    const saved = await saveGraph(
      projectId,
      scenarioId,
      toSaveGraph(canvas.nodes, canvas.edges, canvas.revision, canvas.workload),
    );

    expect(saved.workload).toEqual({
      targetKey: target.key,
      profile: "CONSTANT_HTTP",
      parameters: constantHttp.initialParameters,
      seed: 7,
      position: { x: -400, y: 250 },
    });
    expect(
      saved.issues.filter((issue) => issue.target.kind === "WORKLOAD"),
    ).toEqual([]);
    const reopened = await scenarioLoader({
      params: { projectId, scenarioId },
    } as never);
    expect(reopened.graph.workload).toEqual(saved.workload);
  });

  it("treats another account's project as not found", async () => {
    await logoutAction();
    await signUp("visitor");

    await expect(
      projectLoader({ params: { projectId } } as never),
    ).rejects.toMatchObject({
      init: { status: 404 },
    });
    await expect(
      newScenarioLoader({ params: { projectId } } as never),
    ).rejects.toMatchObject({ init: { status: 404 } });
    await expect(
      scenarioLoader({ params: { projectId, scenarioId } } as never),
    ).rejects.toMatchObject({ init: { status: 404 } });
    await expect(getProject(String(projectId))).rejects.toMatchObject({
      status: 404,
      message: "Project not found",
    });
    await expect(getAllProjects()).resolves.toEqual([]);
  });

  it("publishes a project, exposes only the public projection, and hides it after withdrawal", async () => {
    await logoutAction();
    const owner = account("owner");
    await login(owner.email, owner.password);

    const published = await changeProjectVisibility(projectId, "PUBLIC");
    expect(published.visibility).toBe("PUBLIC");
    expect(published.publishedAt).toBeTruthy();

    await logoutAction();

    const discovered = await getPublicProjects({ q: "Cache drill" });
    expect(discovered.content).toHaveLength(1);
    expect(discovered.content[0]).toMatchObject({
      id: Number(projectId),
      name: "Cache drill",
      author: {
        username: owner.username,
        displayName: owner.displayName,
      },
    });
    expect(discovered.content[0].author).not.toHaveProperty("email");
    expect(discovered.content[0]).not.toHaveProperty("scenarios");
    expect(discovered.content[0]).not.toHaveProperty("executions");

    const detail = await getPublicProject(projectId);
    expect(detail.author).toEqual({
      username: owner.username,
      displayName: owner.displayName,
    });

    const publicProjectData = await publicProjectLoader({
      params: { projectId },
    } as never);
    expect(publicProjectData.scenarios.map(({ scenario }) => scenario.name)).toEqual([
      "Cold start",
      "Warm cache",
    ]);

    const publicScenarioData = await publicScenarioLoader({
      params: { projectId, scenarioId },
    } as never);
    expect(publicScenarioData.scenario.name).toBe("Cold start");
    expect(publicScenarioData.graph.components).toHaveLength(3);
    expect(publicScenarioData.graph.connections).toHaveLength(1);
    expect(publicScenarioData.graph.workload).toMatchObject({
      profile: "CONSTANT_HTTP",
      seed: 7,
    });
    expect(publicScenarioData.graph).not.toHaveProperty("issues");
    expect(publicScenarioData.graph).not.toHaveProperty("executions");

    await login(owner.email, owner.password);
    const withdrawn = await changeProjectVisibility(projectId, "PRIVATE");
    expect(withdrawn.visibility).toBe("PRIVATE");
    expect(withdrawn.publishedAt).toBeNull();

    await logoutAction();
    await expect(getPublicProject(projectId)).rejects.toMatchObject({
      status: 404,
      message: "Project not found",
    });
    await expect(getPublicScenarios(projectId)).rejects.toMatchObject({
      status: 404,
      message: "Project not found",
    });
    await expect(
      getPublicScenario(projectId, scenarioId),
    ).rejects.toMatchObject({
      status: 404,
      message: "Project not found",
    });
    await expect(getPublicGraph(projectId, scenarioId)).rejects.toMatchObject({
      status: 404,
      message: "Project not found",
    });
    await expect(
      publicScenarioLoader({ params: { projectId, scenarioId } } as never),
    ).rejects.toMatchObject({ init: { status: 404 } });
  });

  it("loads a public profile, real avatar and paginated published projects without a session", async () => {
    const NodeFormData = (
      await new Response(new URLSearchParams()).formData()
    ).constructor as typeof FormData;
    const SQUARE_PNG =
      "iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAAAAADmVT4XAAABEklEQVR42u3O4UZDAQCA0Wsyk8xkkslMkslMJjOZTCaZZDKTZJJkMjOZmZnJzEwmSTJJkkmSTJIkyWSSJDMzmcxMkklmMjOzx+jPd57gCIKoSyzp7pHKeuV9/YoBpWpwaFg9otGO6sb0hnHjhGnSPDVtmZm1ztns8wuLjqXllVXnmsvtWff6/IFgaCMcicY241vbO7t7if2Dw6Pj5Mnp2flF6vLq+ub27v4h/Zh5en55fcvm8oX34kepXPn8+q7+/Nbqf41mqy0QIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBP470AF7D8HSZO7hZAAAAABJRU5ErkJggg==";

    const owner = account("owner");
    await login(owner.email, owner.password);
    await changeProjectVisibility(projectId, "PUBLIC");

    const originalFormData = globalThis.FormData;
    const originalBlob = globalThis.Blob;
    const originalFile = globalThis.File;
    vi.stubGlobal("FormData", NodeFormData);
    vi.stubGlobal("Blob", NodeBlob);
    vi.stubGlobal("File", NodeFile);
    try {
      const body = new NodeFormData();
      body.set("intent", "avatar");
      body.set(
        "avatar",
        new NodeBlob([Buffer.from(SQUARE_PNG, "base64")], {
          type: "image/png",
        }) as Blob,
        "avatar.png",
      );
      const uploaded = await accountAction({
        request: new Request(new URL("/account", window.location.origin), {
          method: "POST",
          body,
        }),
      } as never);
      expect(uploaded).toMatchObject({ saved: true });
    } finally {
      vi.stubGlobal("FormData", originalFormData);
      vi.stubGlobal("Blob", originalBlob);
      vi.stubGlobal("File", originalFile);
    }

    await logoutAction();

    const profile = await getPublicProfile(owner.username);
    expect(profile).toMatchObject({
      username: owner.username,
      displayName: owner.displayName,
    });
    expect(profile).not.toHaveProperty("email");
    expect(profile.avatarUrl).toMatch(
      new RegExp(`^/api/v1/public/users/${owner.username}/avatar\\?v=`),
    );

    const avatarResponse = await fetch(profile.avatarUrl!);
    expect(avatarResponse.status).toBe(200);
    expect(avatarResponse.headers.get("content-type")).toBe("image/png");

    const userProjects = await getPublicProjects({
      author: owner.username,
      q: "Cache drill",
      sort: "name",
    });
    expect(userProjects.content).toHaveLength(1);
    expect(userProjects.content[0].name).toBe("Cache drill");

    await expect(
      getPublicProfile(`missing_${suffix}`),
    ).rejects.toMatchObject({
      status: 404,
      message: "User not found",
    });

    await login(owner.email, owner.password);
    await changeProjectVisibility(projectId, "PRIVATE");
    await logoutAction();
  });

  it("generates and updates automatic project covers across selected and switched scenarios", async () => {
    const owner = account("owner");
    await login(owner.email, owner.password);

    const beforeSwitch = await getProject(projectId);
    expect(beforeSwitch.coverScenarioId).toBe(Number(scenarioId));
    expect(beforeSwitch.coverUrl).toMatch(
      new RegExp(`^/api/v1/projects/${projectId}/cover\\?v=[0-9a-f-]{36}$`),
    );

    const privateCover = await fetch(beforeSwitch.coverUrl!);
    expect(privateCover.status).toBe(200);
    expect(privateCover.headers.get("content-type")).toContain("image/svg+xml");

    // Publish and verify visitors can read the public cover URL.
    await changeProjectVisibility(projectId, "PUBLIC");
    await logoutAction();
    const publicDetail = await getPublicProject(projectId);
    expect(publicDetail.coverUrl).toMatch(
      new RegExp(
        `^/api/v1/public/projects/${projectId}/cover\\?v=[0-9a-f-]{36}$`,
      ),
    );
    const publicCover = await fetch(publicDetail.coverUrl!);
    expect(publicCover.status).toBe(200);
    expect(publicCover.headers.get("content-type")).toContain("image/svg+xml");

    // Switch cover to the second (empty) scenario -> coverUrl becomes null (logo fallback).
    await login(owner.email, owner.password);
    const scenarios = await getAllScenarios(projectId);
    const warmScenario = scenarios.find(
      (scenario) => scenario.name === "Warm cache",
    )!;
    const switchedToEmpty = await selectProjectCoverScenario(
      projectId,
      warmScenario.id,
    );
    expect(switchedToEmpty.coverScenarioId).toBe(warmScenario.id);
    expect(switchedToEmpty.coverUrl).toBeNull();

    // Switch back to the populated scenario -> fresh cover URL generated from persisted graph.
    const switchedBack = await selectProjectCoverScenario(
      projectId,
      Number(scenarioId),
    );
    expect(switchedBack.coverScenarioId).toBe(Number(scenarioId));
    expect(switchedBack.coverUrl).toMatch(
      new RegExp(`^/api/v1/projects/${projectId}/cover\\?v=[0-9a-f-]{36}$`),
    );

    await changeProjectVisibility(projectId, "PRIVATE");
    await logoutAction();
  });

  it("stars a project with a second account, refreshes an expired access token on reload, sorts Discover and lists in /account", async () => {
    const owner = account("owner");
    const starrer = account("starrer");
    await login(owner.email, owner.password);
    await changeProjectVisibility(projectId, "PUBLIC");
    await logoutAction();

    await registerAction(submit("/register", starrer) as never);

    await expect(getPublicProjectStarHistory(projectId)).resolves.toMatchObject(
      {
        grouping: "DAY",
        recentStars: 0,
        firstStarDate: null,
        points: [],
      },
    );

    await expect(starProject(projectId)).resolves.toEqual({
      starCount: 1,
      starred: true,
    });

    const historyAfterStar = await getPublicProjectStarHistory(projectId);
    expect(historyAfterStar.grouping).toBe("DAY");
    expect(historyAfterStar.recentStars).toBe(1);
    expect(historyAfterStar.firstStarDate).toBeTruthy();
    expect(historyAfterStar.points).toHaveLength(2);
    expect(historyAfterStar.points[0].total).toBe(0);
    expect(historyAfterStar.points[1]).toMatchObject({ added: 1, total: 1 });

    // Simulate an expired 5-minute access token while the refresh token is still valid.
    cookies.set("AuthToken", "expired.invalid.token");
    await expect(getProjectStar(projectId)).resolves.toEqual({
      starCount: 1,
      starred: true,
    });
    await expect(getPublicProject(projectId)).resolves.toMatchObject({
      id: Number(projectId),
      starCount: 1,
    });
    const sorted = await getPublicProjects({
      q: "Cache drill",
      sort: "stars",
    });
    expect(sorted.content[0]).toMatchObject({
      id: Number(projectId),
      starCount: 1,
      recentStarCount: 1,
    });
    const trending = await getPublicProjects({
      q: "Cache drill",
      sort: "trending",
    });
    expect(trending.content[0]).toMatchObject({
      id: Number(projectId),
      starCount: 1,
      recentStarCount: 1,
    });

    const ownAccount = await accountLoader({
      request: new Request(
        new URL("/account?sort=stars", window.location.origin),
      ),
    });
    expect(ownAccount.starredTotal).toBe(1);
    expect(ownAccount.starred?.content).toMatchObject([
      { id: Number(projectId), starCount: 1 },
    ]);

    await expect(unstarProject(projectId)).resolves.toEqual({
      starCount: 0,
      starred: false,
    });
    await expect(getPublicProjectStarHistory(projectId)).resolves.toMatchObject(
      {
        recentStars: 0,
        firstStarDate: null,
        points: [],
      },
    );
    await expect(getStarredProjects()).resolves.toMatchObject({ content: [] });
    await logoutAction();

    await login(owner.email, owner.password);
    await changeProjectVisibility(projectId, "PRIVATE");
    await logoutAction();
    await expect(getPublicProjectStarHistory(projectId)).rejects.toMatchObject({
      status: 404,
      message: "Project not found",
    });
  });

  it("deletes the cover scenario and keeps the other one as cover", async () => {
    const owner = account("owner");
    await login(owner.email, owner.password);

    await expect(
      updateAction({
        ...submit(`/projects/${projectId}`, {
          intent: "delete-scenario",
          scenarioId,
        }),
        params: { projectId },
      } as never),
    ).resolves.toBeNull();

    await expect(
      scenarioLoader({ params: { projectId, scenarioId } } as never),
    ).rejects.toMatchObject({ init: { status: 404 } });
    const left = await getAllScenarios(projectId);
    expect(left.map((scenario) => scenario.name)).toEqual([
      "Warm cache",
    ]);
    expect((await getProject(projectId)).coverScenarioId).toBe(
      left[0].id,
    );
    await vi.waitFor(
      async () => expect(await getScenarioDeletions(projectId)).toEqual([]),
      { timeout: 20_000, interval: 500 },
    );
  });

  it("deletes a project with its scenarios and leaves the others", async () => {
    const before = (await getAllProjects()).length;

    const deleted = (await updateAction({
      ...submit(`/projects/${projectId}`, { intent: "delete-project" }),
      params: { projectId },
    } as never)) as Response;

    expect(deleted.headers.get("Location")).toBe("/projects");
    await expect(getProject(projectId)).rejects.toMatchObject({ status: 404 });
    expect(await getAllProjects()).toHaveLength(before - 1);
    await vi.waitFor(
      async () => expect(await getProjectDeletions()).toEqual([]),
      { timeout: 20_000, interval: 500 },
    );
    await logoutAction();
  });
});
