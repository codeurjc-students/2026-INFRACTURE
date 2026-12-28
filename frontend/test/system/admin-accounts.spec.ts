import { expect, test, type Page } from "@playwright/test";

const ADMIN_EMAIL = "admin@example.com";
const ADMIN_PASSWORD = "A secure initial admin 2026!";

const SQUARE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAAAAADmVT4XAAABEklEQVR42u3O4UZDAQCA0Wsyk8xkkslMkslMJjOZTCaZZDKTZJJkMjOZmZnJzEwmSTJJkkmSTJIkyWSSJDMzmcxMkklmMjOzx+jPd57gCIKoSyzp7pHKeuV9/YoBpWpwaFg9otGO6sb0hnHjhGnSPDVtmZm1ztns8wuLjqXllVXnmsvtWff6/IFgaCMcicY241vbO7t7if2Dw6Pj5Mnp2flF6vLq+ub27v4h/Zh5en55fcvm8oX34kepXPn8+q7+/Nbqf41mqy0QIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBP470AF7D8HSZO7hZAAAAABJRU5ErkJggg==",
  "base64",
);

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
}

test("admin modifies an account's display name and removes its avatar while ordinary users are denied", async ({
  browser,
  page,
}, testInfo) => {
  const suffix = Date.now().toString(36);
  const member = {
    displayName: "Target Member",
    username: `adm_ui_${suffix}`,
    email: `adm.ui.${suffix}@example.test`,
    password: "A secure browser password 2026!",
  };

  await test.step("Register ordinary account, upload avatar, and confirm admin page is denied", async () => {
    await page.goto("/register");
    await page.getByLabel("Name", { exact: true }).fill(member.displayName);
    await page.getByLabel("Username", { exact: true }).fill(member.username);
    await page.getByLabel("Email", { exact: true }).fill(member.email);
    await page.getByLabel("Password", { exact: true }).fill(member.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL("/account/verify-email");

    // Upload avatar via own account page.
    await page.goto("/account");
    await page.getByRole("button", { name: "Edit profile" }).click();
    await page.locator('input[type="file"]').setInputFiles({
      name: "avatar.png",
      mimeType: "image/png",
      buffer: SQUARE_PNG,
    });
    await page.getByRole("button", { name: "Save photo" }).click();
    await expect(page.getByText("Photo saved")).toBeVisible();

    // Ordinary user cannot see Admin panel link in profile or navbar and gets access denied on /admin/accounts and direct API calls.
    await expect(page.getByRole("link", { name: /admin/i })).toHaveCount(0);
    await page.goto("/admin/accounts");
    await expect(
      page.getByRole("heading", { name: "Administrator access required" }),
    ).toBeVisible();
    expect((await page.request.get("/api/v1/admin/users")).status()).toBe(403);

    const meResponse = await page.request.get("/api/v1/users/me");
    const { id: memberId } = (await meResponse.json()) as { id: number };
    await page.request.get("/api/v1/auth/csrf");
    const xsrf = (await page.context().cookies()).find(
      (cookie) => cookie.name === "XSRF-TOKEN",
    )?.value;
    expect(xsrf).toBeTruthy();

    expect(
      (
        await page.request.patch(`/api/v1/admin/users/${memberId}`, {
          headers: { "X-XSRF-TOKEN": xsrf! },
          data: { displayName: "Hijacked Name" },
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.delete(`/api/v1/admin/users/${memberId}/avatar`, {
          headers: { "X-XSRF-TOKEN": xsrf! },
        })
      ).status(),
    ).toBe(403);
    const unchangedMe = (await (
      await page.request.get("/api/v1/users/me")
    ).json()) as { displayName: string; avatarUrl: string | null };
    expect(unchangedMe.displayName).toBe(member.displayName);
    expect(unchangedMe.avatarUrl).not.toBeNull();
  });

  await test.step("Administrator searches, edits display name and removes avatar with confirmation", async () => {
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();

    try {
      await signIn(adminPage, ADMIN_EMAIL, ADMIN_PASSWORD);
      await adminPage.getByRole("link", { name: "Open your projects" }).click();
      await expect(adminPage).toHaveURL("/projects");
      await expect(
        adminPage.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /admin/i }),
      ).toHaveCount(0);
      await adminPage.getByRole("link", { name: "Your account" }).click();
      await expect(adminPage).toHaveURL("/account");
      await adminPage.getByRole("link", { name: "Admin panel", exact: true }).click();
      await expect(adminPage).toHaveURL("/admin/accounts");
      await expect(
        adminPage.getByRole("heading", { name: "Account administration" }),
      ).toBeVisible();

      await adminPage.getByLabel("Search accounts").fill(member.username);
      await expect(adminPage).toHaveURL(new RegExp(`q=${member.username}`));
      // The list is drawn again after the address changes, and a click on the old one is lost.
      await expect(
        adminPage.getByRole("article", { name: /^Account / }),
      ).toHaveCount(1);
      const row = adminPage.getByRole("article", {
        name: `Account ${member.username}`,
      });
      await expect(row).toBeVisible();

      await row.getByRole("button", { name: "Edit display name" }).click();
      await row.getByLabel("Display name").fill("Moderated Member");
      await row.getByRole("button", { name: "Save name" }).click();
      await expect(row.getByText("Display name saved.")).toBeVisible();
      await expect(
        row.getByRole("heading", { name: "Moderated Member" }),
      ).toBeVisible();

      await row.getByRole("button", { name: "Remove photo" }).click();
      await row.getByRole("button", { name: "Confirm removal" }).click();
      await expect(row.getByText("Profile photo removed.")).toBeVisible();
      await expect(row.getByRole("button", { name: "Remove photo" })).toHaveCount(0);

      await testInfo.attach("admin-accounts.png", {
        body: await adminPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    } finally {
      await adminContext.close();
    }
  });

  await test.step("Owner sees updated display name and removed avatar on their account page", async () => {
    await page.goto("/account");
    await expect(
      page.getByRole("heading", { level: 1, name: "Moderated Member" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Edit profile" }).click();
    await expect(
      page.getByRole("button", { name: "Upload photo" }),
    ).toBeVisible();
  });
});

test("admin deactivates and reactivates a published, executing account with revocation, hiding, Stop and sole-admin protection", async ({
  browser,
  page,
}, testInfo) => {
  const suffix = Date.now().toString(36);
  const member = {
    displayName: "Published Author",
    username: `deact_ui_${suffix}`,
    email: `deact.ui.${suffix}@example.test`,
    password: "A secure browser password 2026!",
  };

  let publicProjectId = 0;
  let privateProjectId = 0;
  let scenarioId = 0;
  let executionId = 0;
  let finished = false;

  const csrf = async () => {
    await page.request.get("/api/v1/auth/csrf");
    const token = (await page.context().cookies()).find(
      (cookie) => cookie.name === "XSRF-TOKEN",
    )?.value;
    expect(token).toBeTruthy();
    return token!;
  };

  await test.step("Register user, create one public and one private project, and run a scenario", async () => {
    await page.goto("/register");
    await page.getByLabel("Name", { exact: true }).fill(member.displayName);
    await page.getByLabel("Username", { exact: true }).fill(member.username);
    await page.getByLabel("Email", { exact: true }).fill(member.email);
    await page.getByLabel("Password", { exact: true }).fill(member.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL("/account/verify-email");

    const pubResp = await page.request.post("/api/v1/projects", {
      headers: { "X-XSRF-TOKEN": await csrf() },
      data: { name: `Public-${suffix}`, description: "Published before deactivation" },
    });
    expect(pubResp.status()).toBe(201);
    publicProjectId = ((await pubResp.json()) as { id: number }).id;

    const visResp = await page.request.put(
      `/api/v1/projects/${publicProjectId}/visibility`,
      {
        headers: { "X-XSRF-TOKEN": await csrf() },
        data: { visibility: "PUBLIC" },
      },
    );
    expect(visResp.status()).toBe(200);

    const privResp = await page.request.post("/api/v1/projects", {
      headers: { "X-XSRF-TOKEN": await csrf() },
      data: { name: `Private-${suffix}`, description: "Stays private after reactivation" },
    });
    expect(privResp.status()).toBe(201);
    privateProjectId = ((await privResp.json()) as { id: number }).id;

    const scenarioResp = await page.request.post(
      `/api/v1/projects/${privateProjectId}/scenarios`,
      {
        headers: { "X-XSRF-TOKEN": await csrf() },
        data: { name: `Running-${suffix}`, description: "" },
      },
    );
    expect(scenarioResp.status()).toBe(201);
    scenarioId = ((await scenarioResp.json()) as { id: number }).id;
    const graphResp = await page.request.put(
      `/api/v1/projects/${privateProjectId}/scenarios/${scenarioId}/graph`,
      {
        headers: { "X-XSRF-TOKEN": await csrf() },
        data: {
          revision: 1,
          components: [
            {
              key: crypto.randomUUID(),
              templateKey: "http-service",
              name: "orders-api",
              position: { x: 80, y: 120 },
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
      },
    );
    expect(graphResp.status()).toBe(200);
    const runResp = await page.request.post(
      `/api/v1/projects/${privateProjectId}/scenarios/${scenarioId}/executions`,
      {
        headers: { "X-XSRF-TOKEN": await csrf() },
        data: { revision: 2 },
      },
    );
    expect(runResp.status()).toBe(202);
    executionId = ((await runResp.json()) as { id: number }).id;

    await page.goto(`/users/${member.username}`);
    await expect(page.getByText(`Public-${suffix}`)).toBeVisible();
  });

  const preDeactivationCookies = await page.context().cookies();

  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();

  try {
    await test.step("Sole admin cannot be deactivated via UI or direct API", async () => {
      await signIn(adminPage, ADMIN_EMAIL, ADMIN_PASSWORD);
      // Searched, because the first page may not reach it once other tests have added accounts.
      await adminPage.goto("/admin/accounts?q=infracture_admin");
      await expect(
        adminPage.getByRole("heading", { name: "Account administration" }),
      ).toBeVisible();

      const adminRow = adminPage.getByRole("article", {
        name: "Account infracture_admin",
      });
      await expect(adminRow).toBeVisible();
      const soleAdminDeactivate = adminRow.getByRole("button", {
        name: "Deactivate infracture_admin",
      });
      await expect(soleAdminDeactivate).toHaveAttribute("aria-disabled", "true");
      await soleAdminDeactivate.click({ force: true });
      await expect(adminRow.getByRole("alert")).toContainText(
        "The sole administrator account cannot be deactivated or deleted.",
      );
      const soleAdminDelete = adminRow.getByRole("button", {
        name: "Delete infracture_admin",
      });
      await expect(soleAdminDelete).toHaveAttribute("aria-disabled", "true");
      await soleAdminDelete.click({ force: true });
      await expect(adminRow.getByRole("alert")).toContainText(
        "The sole administrator account cannot be deactivated or deleted.",
      );

      const adminMe = (await (
        await adminPage.request.get("/api/v1/users/me")
      ).json()) as { id: number };
      await adminPage.request.get("/api/v1/auth/csrf");
      const adminXsrf = (await adminPage.context().cookies()).find(
        (cookie) => cookie.name === "XSRF-TOKEN",
      )?.value;
      const directAdminDeact = await adminPage.request.post(
        `/api/v1/admin/users/${adminMe.id}/deactivate`,
        { headers: { "X-XSRF-TOKEN": adminXsrf! } },
      );
      expect(directAdminDeact.status()).toBe(409);
      await adminPage.request.get("/api/v1/auth/csrf");
      const adminDeleteXsrf = (await adminPage.context().cookies()).find(
        (cookie) => cookie.name === "XSRF-TOKEN",
      )?.value;
      const directAdminDelete = await adminPage.request.delete(
        `/api/v1/admin/users/${adminMe.id}`,
        { headers: { "X-XSRF-TOKEN": adminDeleteXsrf! } },
      );
      expect(directAdminDelete.status()).toBe(409);
    });

    await test.step("Admin deactivates ordinary user; the active execution stops and sessions, login and public pages are invalidated", async () => {
      await adminPage.getByLabel("Search accounts").fill(member.username);
      await expect(adminPage).toHaveURL(new RegExp(`q=${member.username}`));
      // The list is drawn again after the address changes, and a click on the old one is lost.
      await expect(
        adminPage.getByRole("article", { name: /^Account / }),
      ).toHaveCount(1);
      const row = adminPage.getByRole("article", {
        name: `Account ${member.username}`,
      });
      await expect(row).toBeVisible();

      // The row asks for the account until the cleanup ends. The answer waits here, so the progress and the
      // message that follows it, both short, are seen on any machine.
      let showCleanup = () => {};
      const progressSeen = new Promise<void>((resolve) => {
        showCleanup = resolve;
      });
      await adminPage.route("**/api/v1/admin/users/*", async (route) => {
        if (route.request().method() === "GET") await progressSeen;
        await route.continue();
      });

      await row
        .getByRole("button", { name: `Deactivate ${member.username}` })
        .click();
      await row.getByRole("button", { name: "Confirm deactivation" }).click();
      await expect(row.getByText("Inactive", { exact: true })).toBeVisible();
      await expect(
        row.getByText(/Account deactivated\. .*Cleanup is still in progress/),
      ).toBeVisible();
      await expect(row.getByText("Account deactivated.", { exact: true })).toHaveCount(0);

      await testInfo.attach("admin-account-deactivation-cleanup.png", {
        body: await adminPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      const cleaned = expect(
        row.getByText("Active execution stopped and cleaned up."),
      ).toBeVisible({ timeout: 20_000 });
      showCleanup();
      await cleaned;
      await expect(row.getByText(/Cleanup is still in progress/)).toHaveCount(0);

      expect((await page.request.get("/api/v1/users/me")).status()).toBe(401);
      expect(
        (await page.request.get(`/api/v1/public/users/${member.username}`)).status(),
      ).toBe(404);
      expect(
        (await page.request.get(`/api/v1/public/projects/${publicProjectId}`)).status(),
      ).toBe(404);

      await page.goto("/login");
      await page.getByLabel("Email", { exact: true }).fill(member.email);
      await page.getByLabel("Password", { exact: true }).fill(member.password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByLabel("Password", { exact: true }))
        .toHaveAccessibleDescription("Error: That email and password don't match.");
    });

    await test.step("Admin reactivates user; old tokens stay dead, fresh login works, private project stays private", async () => {
      const row = adminPage.getByRole("article", {
        name: `Account ${member.username}`,
      });
      await row
        .getByRole("button", { name: `Reactivate ${member.username}` })
        .click();
      await expect(row.getByText("Active", { exact: true })).toBeVisible();
      await expect(
        row.getByText("Account reactivated. The user must sign in again."),
      ).toBeVisible();

      const replayContext = await browser.newContext();
      try {
        await replayContext.addCookies(preDeactivationCookies);
        expect(
          (await replayContext.request.get("/api/v1/users/me")).status(),
        ).toBe(401);
      } finally {
        await replayContext.close();
      }

      expect(
        (await page.request.get(`/api/v1/public/projects/${publicProjectId}`)).status(),
      ).toBe(200);
      expect(
        (await page.request.get(`/api/v1/public/projects/${privateProjectId}`)).status(),
      ).toBe(404);

      await signIn(page, member.email, member.password);
      await page.goto("/projects");
      await expect(page.getByText(`Public-${suffix}`)).toBeVisible();
      await expect(page.getByText(`Private-${suffix}`)).toBeVisible();

      await page.goto(
        `/projects/${privateProjectId}/scenarios/${scenarioId}/executions`,
      );
      await expect(
        page.getByRole("heading", { level: 1, name: `Running-${suffix}` }),
      ).toBeVisible();
      await expect(
        page.getByText("Interrupted by account deactivation").first(),
      ).toBeVisible();

      // The other specs share this database and count every published project.
      const withdrawn = await page.request.put(
        `/api/v1/projects/${publicProjectId}/visibility`,
        {
          headers: { "X-XSRF-TOKEN": await csrf() },
          data: { visibility: "PRIVATE" },
        },
      );
      expect(withdrawn.status()).toBe(200);
    });
    finished = true;
  } finally {
    // Only one experiment runs at a time: one left by a failure would also fail the retry and other tests.
    if (!finished) {
      await page.request.post(
        `/api/v1/projects/${privateProjectId}/scenarios/${scenarioId}/executions/${executionId}/stop`,
        { headers: { "X-XSRF-TOKEN": await csrf() } },
      );
    }
    await adminContext.close();
  }
});

test("admin permanently deletes a published account with avatar and projects while preserving other accounts and the catalogue", async ({
  browser,
  page,
}, testInfo) => {
  const suffix = Date.now().toString(36);
  const victim = {
    displayName: "Doomed Author",
    username: `del_ui_${suffix}`,
    email: `del.ui.${suffix}@example.test`,
    password: "A secure browser password 2026!",
  };
  const keeper = {
    displayName: "Kept Author",
    username: `keep_ui_${suffix}`,
    email: `keep.ui.${suffix}@example.test`,
    password: "A secure browser password 2026!",
  };

  let victimProjectId = 0;

  const csrfOf = async (targetPage: Page) => {
    await targetPage.request.get("/api/v1/auth/csrf");
    const token = (await targetPage.context().cookies()).find(
      (cookie) => cookie.name === "XSRF-TOKEN",
    )?.value;
    expect(token).toBeTruthy();
    return token!;
  };

  const keeperContext = await browser.newContext();
  const keeperPage = await keeperContext.newPage();
  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();

  try {
    await test.step("Prepare victim and keeper accounts with avatar and published projects", async () => {
      await page.goto("/register");
      await page.getByLabel("Name", { exact: true }).fill(victim.displayName);
      await page.getByLabel("Username", { exact: true }).fill(victim.username);
      await page.getByLabel("Email", { exact: true }).fill(victim.email);
      await page.getByLabel("Password", { exact: true }).fill(victim.password);
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page).toHaveURL("/account/verify-email");

      await page.goto("/account");
      await page.getByRole("button", { name: "Edit profile" }).click();
      await page.locator('input[type="file"]').setInputFiles({
        name: "avatar.png",
        mimeType: "image/png",
        buffer: SQUARE_PNG,
      });
      await page.getByRole("button", { name: "Save photo" }).click();
      await expect(page.getByText("Photo saved")).toBeVisible();

      const projectResp = await page.request.post("/api/v1/projects", {
        headers: { "X-XSRF-TOKEN": await csrfOf(page) },
        data: { name: `Doomed-${suffix}`, description: "Deleted with account" },
      });
      expect(projectResp.status()).toBe(201);
      victimProjectId = ((await projectResp.json()) as { id: number }).id;
      const publishResp = await page.request.put(
        `/api/v1/projects/${victimProjectId}/visibility`,
        {
          headers: { "X-XSRF-TOKEN": await csrfOf(page) },
          data: { visibility: "PUBLIC" },
        },
      );
      expect(publishResp.status()).toBe(200);

      await keeperPage.goto("/register");
      await keeperPage
        .getByLabel("Name", { exact: true })
        .fill(keeper.displayName);
      await keeperPage
        .getByLabel("Username", { exact: true })
        .fill(keeper.username);
      await keeperPage.getByLabel("Email", { exact: true }).fill(keeper.email);
      await keeperPage
        .getByLabel("Password", { exact: true })
        .fill(keeper.password);
      await keeperPage.getByRole("button", { name: "Create account" }).click();
      await expect(keeperPage).toHaveURL("/account/verify-email");

      const keeperProjectResp = await keeperPage.request.post(
        "/api/v1/projects",
        {
          headers: { "X-XSRF-TOKEN": await csrfOf(keeperPage) },
          data: { name: `Kept-${suffix}`, description: "Must survive" },
        },
      );
      expect(keeperProjectResp.status()).toBe(201);
    });

    await test.step("Admin confirms deletion; victim disappears, sessions and publications end, keeper and catalogue stay intact", async () => {
      await signIn(adminPage, ADMIN_EMAIL, ADMIN_PASSWORD);
      const templatesBefore = (await (
        await adminPage.request.get("/api/v1/component-templates")
      ).json()) as {
        content: { key: string }[];
        page: { totalElements: number };
      };
      await adminPage.goto(`/admin/accounts?q=${victim.username}`);
      const row = adminPage.getByRole("article", {
        name: `Account ${victim.username}`,
      });
      await expect(row).toBeVisible();

      await row
        .getByRole("button", { name: `Delete ${victim.username}` })
        .click();
      await expect(
        row.getByText(
          /profile, avatar, projects, scenarios and execution history will be permanently removed/i,
        ),
      ).toBeVisible();
      await testInfo.attach("admin-account-delete-confirm.png", {
        body: await adminPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await row.getByRole("button", { name: "Confirm deletion" }).click();

      await expect(row).toHaveCount(0);
      await expect(
        adminPage.getByText(`Deleted @${victim.username}.`),
      ).toBeVisible({ timeout: 30_000 });
      await testInfo.attach("admin-account-deleted.png", {
        body: await adminPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });

      expect((await page.request.get("/api/v1/users/me")).status()).toBe(401);
      expect(
        (await page.request.get(`/api/v1/public/users/${victim.username}`)).status(),
      ).toBe(404);
      expect(
        (await page.request.get(`/api/v1/public/projects/${victimProjectId}`)).status(),
      ).toBe(404);

      // Keeper's account, private project and shared catalogue templates remain intact.
      await keeperPage.goto("/projects");
      await expect(keeperPage.getByText(`Kept-${suffix}`)).toBeVisible();
      const templatesAfter = (await (
        await adminPage.request.get("/api/v1/component-templates")
      ).json()) as {
        content: { key: string }[];
        page: { totalElements: number };
      };
      expect(templatesAfter.page.totalElements).toBe(
        templatesBefore.page.totalElements,
      );
      expect(templatesAfter.content.map((t) => t.key)).toEqual(
        templatesBefore.content.map((t) => t.key),
      );
    });
  } finally {
    await keeperContext.close();
    await adminContext.close();
  }
});
