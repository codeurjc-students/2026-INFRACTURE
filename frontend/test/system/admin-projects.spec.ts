import { expect, test, type Page } from "@playwright/test";

const ADMIN_EMAIL = "admin@example.com";
const ADMIN_PASSWORD = "A secure initial admin 2026!";

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
}

async function apiWrite(
  page: Page,
  method: "post" | "put",
  url: string,
  data: unknown,
) {
  await page.request.get("/api/v1/auth/csrf");
  const token = (await page.context().cookies()).find(
    (cookie) => cookie.name === "XSRF-TOKEN",
  )?.value;
  expect(token).toBeTruthy();
  return page.request[method](url, {
    headers: { "X-XSRF-TOKEN": token! },
    data,
  });
}

test("admin inspects private projects read-only, unpublishes public ones and deletes projects/scenarios without gaining edit or execution powers", async ({
  browser,
  page,
}, testInfo) => {
  const suffix = Date.now().toString(36);
  const owner = {
    displayName: "Project Owner",
    username: `admproj_${suffix}`,
    email: `admproj.${suffix}@example.test`,
    password: "A secure browser password 2026!",
  };
  const privateName = `PrivVault ${suffix}`;
  const publicName = `PubDemo ${suffix}`;
  const keptName = `KeptLab ${suffix}`;
  let privateProjectId = 0;
  let privateScenarioId = 0;
  let publicProjectId = 0;

  await test.step("Ordinary user creates private, public and kept projects and is denied /admin/projects", async () => {
    await page.goto("/register");
    await page.getByLabel("Name", { exact: true }).fill(owner.displayName);
    await page.getByLabel("Username", { exact: true }).fill(owner.username);
    await page.getByLabel("Email", { exact: true }).fill(owner.email);
    await page.getByLabel("Password", { exact: true }).fill(owner.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL("/account/verify-email");

    const privRes = await apiWrite(page, "post", "/api/v1/projects", {
      name: privateName,
      description: "Confidential architecture",
    });
    expect(privRes.status()).toBe(201);
    privateProjectId = ((await privRes.json()) as { id: number }).id;

    const privScenRes = await apiWrite(
      page,
      "post",
      `/api/v1/projects/${privateProjectId}/scenarios`,
      { name: "Private Topology", description: "Internal graph" },
    );
    expect(privScenRes.status()).toBe(201);
    privateScenarioId = ((await privScenRes.json()) as { id: number }).id;

    const graphRes = await apiWrite(
      page,
      "put",
      `/api/v1/projects/${privateProjectId}/scenarios/${privateScenarioId}/graph`,
      {
        revision: 1,
        components: [
          {
            key: "11111111-1111-4111-8111-111111111111",
            templateKey: "http-service",
            name: "private-api",
            position: { x: 140, y: 140 },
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
      },
    );
    expect(graphRes.status()).toBe(200);

    const pubRes = await apiWrite(page, "post", "/api/v1/projects", {
      name: publicName,
      description: "Published showcase",
    });
    expect(pubRes.status()).toBe(201);
    publicProjectId = ((await pubRes.json()) as { id: number }).id;

    expect(
      (
        await apiWrite(
          page,
          "post",
          `/api/v1/projects/${publicProjectId}/scenarios`,
          { name: "Cover Scenario" },
        )
      ).status(),
    ).toBe(201);
    expect(
      (
        await apiWrite(
          page,
          "post",
          `/api/v1/projects/${publicProjectId}/scenarios`,
          { name: "Backup Scenario" },
        )
      ).status(),
    ).toBe(201);
    expect(
      (
        await apiWrite(
          page,
          "put",
          `/api/v1/projects/${publicProjectId}/visibility`,
          { visibility: "PUBLIC" },
        )
      ).status(),
    ).toBe(200);

    expect(
      (
        await apiWrite(page, "post", "/api/v1/projects", {
          name: keptName,
          description: "Must stay intact",
        })
      ).status(),
    ).toBe(201);

    // Ordinary user cannot open /admin/projects or call admin project APIs.
    await page.goto("/admin/projects");
    await expect(
      page.getByRole("heading", { name: "Administrator access required" }),
    ).toBeVisible();
    expect((await page.request.get("/api/v1/admin/projects")).status()).toBe(
      403,
    );
  });

  await test.step("Administrator inspects private project and graph read-only, unpublishes public project and deletes bounded resources", async () => {
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();

    try {
      await signIn(adminPage, ADMIN_EMAIL, ADMIN_PASSWORD);
      await adminPage.goto("/admin/projects");
      await expect(
        adminPage.getByRole("heading", { name: "Project administration" }),
      ).toBeVisible();

      // Search private project and inspect detail + read-only graph.
      await adminPage.getByLabel("Search projects").fill(privateName);
      await expect(adminPage).toHaveURL(/[?&]q=/);
      // The list is drawn again after the address changes, and a click on the old one is lost.
      await expect(
        adminPage.getByRole("link", { name: /^Inspect / }),
      ).toHaveCount(1);
      await expect(
        adminPage.getByRole("link", { name: `Inspect ${privateName}` }),
      ).toBeVisible();
      await adminPage.screenshot({
        path: testInfo.outputPath("1-admin-projects-list.png"),
        fullPage: true,
      });

      await adminPage
        .getByRole("link", { name: `Inspect ${privateName}` })
        .click();
      await expect(adminPage).toHaveURL(`/admin/projects/${privateProjectId}`);
      await expect(
        adminPage.getByRole("heading", { name: privateName }),
      ).toBeVisible();
      await expect(
        adminPage.getByText(/Only the owner can publish it/i),
      ).toBeVisible();
      await expect(
        adminPage.getByRole("button", { name: /publish|edit|run|stop/i }),
      ).toHaveCount(0);

      // Inspect private graph read-only.
      await adminPage
        .getByRole("link", { name: /Private Topology/ })
        .click();
      await expect(adminPage).toHaveURL(
        `/admin/projects/${privateProjectId}/scenarios/${privateScenarioId}`,
      );
      await expect(adminPage.getByText("Private · Read-only")).toBeVisible();
      await expect(adminPage.getByText("private-api")).toBeVisible();
      await expect(
        adminPage.getByRole("button", { name: /save|run|stop/i }),
      ).toHaveCount(0);
      await expect(
        adminPage.getByRole("link", { name: /history/i }),
      ).toHaveCount(0);
      await adminPage.screenshot({
        path: testInfo.outputPath("2-admin-private-scenario-readonly.png"),
        fullPage: true,
      });

      // Confirm admin cannot run or access history of another user's private scenario via API.
      expect(
        (
          await apiWrite(
            adminPage,
            "post",
            `/api/v1/projects/${privateProjectId}/scenarios/${privateScenarioId}/executions`,
            { revision: 2 },
          )
        ).status(),
      ).toBe(404);
      const historyData = (await (
        await adminPage.request.get(
          `/api/v1/executions?scenarioId=${privateScenarioId}`,
        )
      ).json()) as { content: unknown[] };
      expect(historyData.content).toEqual([]);

      // Unpublish public project without deactivating the owner account.
      await adminPage.goto(`/admin/projects/${publicProjectId}`);
      await expect(
        adminPage.getByRole("heading", { name: publicName }),
      ).toBeVisible();
      await adminPage.getByRole("button", { name: "Make private" }).click();
      await expect(
        adminPage.getByText("Project is now private"),
      ).toBeVisible();
      expect(
        (
          await adminPage.request.get(`/api/v1/public/projects/${publicProjectId}`)
        ).status(),
      ).toBe(404);

      // Delete cover scenario -> Backup Scenario becomes cover and Cover Scenario leaves the list and API.
      await adminPage
        .getByRole("button", { name: "Delete Cover Scenario" })
        .click();
      await adminPage
        .getByRole("group", { name: "Confirm deletion of Cover Scenario" })
        .getByRole("button", { name: "Confirm deletion" })
        .click();
      await expect(
        adminPage.getByRole("link", { name: /Cover Scenario/ }),
      ).toHaveCount(0);
      await expect(
        adminPage.getByText("Deleting Cover Scenario…"),
      ).toHaveCount(0, { timeout: 15_000 });
      await expect(
        adminPage.getByRole("link", { name: /Backup Scenario/ }),
      ).toBeVisible();
      await expect(adminPage.getByText("Cover", { exact: true })).toBeVisible();
      await expect
        .poll(
          async () =>
            (
              await adminPage.request.get(
                `/api/v1/admin/projects/${publicProjectId}/scenarios/deletions`,
              )
            ).json(),
          { timeout: 15_000 },
        )
        .toEqual([]);

      // Delete private project -> redirects to /admin/projects and completes without affecting owner or KeptLab.
      await adminPage.goto(`/admin/projects/${privateProjectId}`);
      await adminPage
        .getByRole("button", { name: `Delete ${privateName}` })
        .click();
      await adminPage
        .getByRole("group", { name: `Confirm deletion of ${privateName}` })
        .getByRole("button", { name: "Confirm deletion" })
        .click();
      await expect(adminPage).toHaveURL("/admin/projects");
      await expect(
        adminPage.getByRole("link", { name: `Inspect ${privateName}` }),
      ).toHaveCount(0);
      await expect(
        adminPage.getByText(`Deleting ${privateName} (@${owner.username})…`),
      ).toHaveCount(0, { timeout: 15_000 });
      await expect
        .poll(
          async () =>
            (
              await adminPage.request.get(
                `/api/v1/admin/projects/${privateProjectId}`,
              )
            ).status(),
          { timeout: 15_000 },
        )
        .toBe(404);

      // Owner account is still active and KeptLab still exists.
      await page.goto("/projects");
      await expect(page.getByRole("link", { name: new RegExp(keptName) })).toBeVisible();
    } finally {
      await adminContext.close();
    }
  });
});
