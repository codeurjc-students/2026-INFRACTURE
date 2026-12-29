import { expect, test, type Page } from "@playwright/test";

const suffix = Date.now().toString(36);

function account(name: string) {
  return {
    displayName: `Clone ${name}`,
    username: `cl_${name}_${suffix}`,
    email: `cl.${name}.${suffix}@example.test`,
    password: "A secure browser password 2026!",
  };
}

async function register(page: Page, user: ReturnType<typeof account>) {
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill(user.displayName);
  await page.getByLabel("Username", { exact: true }).fill(user.username);
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/account/verify-email");
  await page.getByRole("link", { name: "Verify later" }).click();
  await expect(page).toHaveURL("/");
}

async function xsrf(page: Page) {
  await page.request.get("/api/v1/auth/csrf");
  return (await page.context().cookies()).find((c) => c.name === "XSRF-TOKEN")!
    .value;
}

async function apiPost(page: Page, path: string, data: unknown) {
  const res = await page.request.post(path, {
    data,
    headers: { "X-XSRF-TOKEN": await xsrf(page) },
  });
  expect(res.ok(), `POST ${path} failed (${res.status()})`).toBeTruthy();
  return res.json();
}

async function apiPut(page: Page, path: string, data: unknown) {
  const res = await page.request.put(path, {
    data,
    headers: { "X-XSRF-TOKEN": await xsrf(page) },
  });
  expect(res.ok(), `PUT ${path} failed (${res.status()})`).toBeTruthy();
  return res.json();
}

test("clones a public scenario after visitor sign-in, duplicates own scenario, and stays independent after unpublish", async ({
  browser,
  page,
}, testInfo) => {
  const alice = account("alice");
  const bob = account("bob");
  let publicProjectId = 0;
  let publicScenarioId = 0;

  await test.step("Alice publishes a drawn scenario and duplicates it in her own project", async () => {
    await register(page, alice);
    const project = await apiPost(page, "/api/v1/projects", {
      name: "Cache Workshop",
      description: "Public cache architecture",
    });
    publicProjectId = project.id;
    const scenario = await apiPost(
      page,
      `/api/v1/projects/${publicProjectId}/scenarios`,
      { name: "Read baseline", description: "HTTP + Redis" },
    );
    publicScenarioId = scenario.id;

    const apiKey = crypto.randomUUID();
    const cacheKey = crypto.randomUUID();
    await apiPut(
      page,
      `/api/v1/projects/${publicProjectId}/scenarios/${publicScenarioId}/graph`,
      {
        revision: 1,
        components: [
          {
            key: apiKey,
            templateKey: "http-service",
            name: "orders-api",
            position: { x: 120, y: 120 },
            profile: "CACHE_ASIDE",
            parameters: { responseDelayMs: 25 },
          },
          {
            key: cacheKey,
            templateKey: "redis",
            name: "orders-cache",
            position: { x: 420, y: 120 },
            profile: "DEFAULT",
            parameters: {},
          },
        ],
        connections: [{ sourceKey: apiKey, port: "cache", targetKey: cacheKey }],
        workload: null,
      },
    );
    await apiPut(page, `/api/v1/projects/${publicProjectId}/visibility`, {
      visibility: "PUBLIC",
    });

    // Duplicate own scenario from ScenarioMenu on the project page.
    await page.goto(`/projects/${publicProjectId}`);
    await page
      .getByRole("button", { name: "More options for Read baseline" })
      .click();
    await page.getByRole("menuitem", { name: "Duplicate…" }).click();
    const dialog = page.getByRole("dialog", { name: "Duplicate scenario" });
    await expect(dialog.getByLabel("Scenario name")).toHaveValue(
      "Read baseline (copy)",
    );
    await dialog.getByRole("button", { name: "Duplicate" }).click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${publicProjectId}/scenarios/\\d+$`),
    );
    await expect(
      page.getByRole("heading", { level: 1, name: "Read baseline (copy)" }),
    ).toBeVisible();
  });

  // Register Bob ahead of time in a clean context, then test visitor -> sign in -> return to same scenario.
  const bobContext = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  const bobPage = await bobContext.newPage();
  const bobPublicProjectName = "Bob Public Target";

  try {
    await test.step("Prepare Bob account with one existing public project, then sign out", async () => {
      await register(bobPage, bob);
      const bobPub = await apiPost(bobPage, "/api/v1/projects", {
        name: bobPublicProjectName,
        description: "",
      });
      await apiPut(bobPage, `/api/v1/projects/${bobPub.id}/visibility`, {
        visibility: "PUBLIC",
      });
      await bobPage.request.post("/api/v1/auth/logout", {
        headers: { "X-XSRF-TOKEN": await xsrf(bobPage) },
      });
    });

    let copiedUrl = "";
    await test.step("Visitor clicks Clone, signs in, returns to the same scenario, sees public warning, and clones into a new private project", async () => {
      const targetPath = `/discover/${publicProjectId}/scenarios/${publicScenarioId}`;
      await bobPage.goto(targetPath);
      await bobPage
        .getByRole("link", { name: "Sign in to clone Read baseline" })
        .click();
      await expect(bobPage).toHaveURL(/\/login\?redirectTo=/);

      await bobPage.getByLabel("Email", { exact: true }).fill(bob.email);
      await bobPage.getByLabel("Password", { exact: true }).fill(bob.password);
      await bobPage.getByRole("button", { name: "Sign in" }).click();
      await expect(bobPage).toHaveURL(targetPath);

      await bobPage.getByRole("button", { name: "Clone Read baseline" }).click();
      const dialog = bobPage.getByRole("dialog", { name: "Clone scenario" });
      await expect(dialog).toBeVisible();

      // Selecting an existing public project shows the concise amber Discover warning.
      await dialog
        .getByRole("radio", { name: `${bobPublicProjectName}, public` })
        .click();
      await expect(
        dialog.getByText("Public · visible on Discover"),
      ).toBeVisible();

      await testInfo.attach("clone-dialog-public-warning.png", {
        body: await bobPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });

      // Switch back to New private project and clone.
      await dialog.getByRole("radio", { name: "New private project" }).click();
      await expect(
        dialog.getByText("Public · visible on Discover"),
      ).toHaveCount(0);
      await dialog.getByLabel("Project name").fill("Bob Cloned Lab");
      await dialog.getByLabel("Scenario name").fill("My Cloned Cache");
      await dialog.getByRole("button", { name: "Clone" }).click();

      await expect(bobPage).toHaveURL(/\/projects\/\d+\/scenarios\/\d+$/);
      copiedUrl = new URL(bobPage.url()).pathname;
      await expect(
        bobPage.getByRole("heading", { level: 1, name: "My Cloned Cache" }),
      ).toBeVisible();
      await testInfo.attach("cloned-scenario-editor.png", {
        body: await bobPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });

    await test.step("Unpublishing the original leaves Bob's private copy intact with its cover", async () => {
      await apiPut(page, `/api/v1/projects/${publicProjectId}/visibility`, {
        visibility: "PRIVATE",
      });

      await bobPage.goto(copiedUrl);
      await expect(
        bobPage.getByRole("heading", { level: 1, name: "My Cloned Cache" }),
      ).toBeVisible();

      // Check new project is Private and has its generated SVG cover.
      const clonedProjectId = copiedUrl.split("/")[2];
      const projectJson = await (
        await bobPage.request.get(`/api/v1/projects/${clonedProjectId}`)
      ).json();
      expect(projectJson.visibility).toBe("PRIVATE");
      expect(projectJson.coverUrl).toBeTruthy();
    });
  } finally {
    await bobContext.close();
  }
});
