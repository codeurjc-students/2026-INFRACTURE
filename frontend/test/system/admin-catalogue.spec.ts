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

async function xsrfToken(page: Page) {
  let token = (await page.context().cookies()).find(
    (cookie) => cookie.name === "XSRF-TOKEN",
  )?.value;
  if (!token) {
    await page.request.get("/api/v1/auth/csrf");
    token = (await page.context().cookies()).find(
      (cookie) => cookie.name === "XSRF-TOKEN",
    )?.value;
  }
  expect(token).toBeTruthy();
  return token!;
}

async function publicTemplateNames(page: Page): Promise<string[]> {
  const response = await page.request.get(
    "/api/v1/component-templates?size=100",
  );
  expect(response.status()).toBe(200);
  const { content } = await response.json();
  return content.map((template: { name: string }) => template.name);
}

test("admin manages fixed catalogue names and reversible availability while keeping existing scenarios editable and publicly viewable", async ({
  browser,
  page,
}, testInfo) => {
  const suffix = Date.now().toString(36);
  const member = {
    displayName: "Catalogue Member",
    username: `cat_ui_${suffix}`,
    email: `cat.ui.${suffix}@example.test`,
    password: "A secure browser password 2026!",
  };
  const renamedHttp = `Edge HTTP ${suffix.slice(-4)}`;

  await test.step("Ordinary user is denied admin catalogue UI and direct API", async () => {
    await page.goto("/register");
    await page.getByLabel("Name", { exact: true }).fill(member.displayName);
    await page.getByLabel("Username", { exact: true }).fill(member.username);
    await page.getByLabel("Email", { exact: true }).fill(member.email);
    await page.getByLabel("Password", { exact: true }).fill(member.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL("/account/verify-email");
    await page.getByRole("link", { name: "Verify later" }).click();
    await expect(page).toHaveURL("/");

    await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
    await page.goto("/admin/catalogue");
    await expect(
      page.getByRole("heading", { name: "Administrator access required" }),
    ).toBeVisible();

    const xsrf = await xsrfToken(page);
    expect(
      (await page.request.get("/api/v1/admin/component-templates")).status(),
    ).toBe(403);
    expect(
      (
        await page.request.patch(
          "/api/v1/admin/component-templates/http-service",
          {
            headers: { "X-XSRF-TOKEN": xsrf },
            data: { enabled: false },
          },
        )
      ).status(),
    ).toBe(403);
  });

  let projectId = "";
  let scenarioId = "";
  let scenarioUrl = "";

  await test.step("User creates a public project and saves a scenario with an HTTP Service node", async () => {
    await page.goto("/projects/new");
    await page
      .getByLabel("Name", { exact: true })
      .fill(`Cat Lab ${suffix.slice(-4)}`);
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page).toHaveURL(/\/projects\/\d+$/);
    projectId = page.url().match(/\/projects\/(\d+)$/)![1];

    const xsrf = await xsrfToken(page);
    expect(
      (
        await page.request.put(`/api/v1/projects/${projectId}/visibility`, {
          headers: { "X-XSRF-TOKEN": xsrf },
          data: { visibility: "PUBLIC" },
        })
      ).status(),
    ).toBe(200);

    await page
      .getByRole("link", { name: "Create your first scenario" })
      .click();
    await page.getByLabel("Name", { exact: true }).fill("Availability Flow");
    await page.getByRole("button", { name: "Create scenario" }).click();
    await expect(page).toHaveURL(/\/projects\/\d+\/scenarios\/\d+$/);
    scenarioUrl = page.url();
    scenarioId = scenarioUrl.match(/\/scenarios\/(\d+)$/)![1];

    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await page.getByLabel("Profile").click();
    await page
      .getByRole("option", { name: "QUEUE_PRODUCER", exact: true })
      .click();
    await page.getByLabel("Response delay").fill("50");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  });

  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  const visitorContext = await browser.newContext();
  const visitorPage = await visitorContext.newPage();

  try {
    await test.step("Admin renames and disables HTTP Service in /admin/catalogue", async () => {
      await signIn(adminPage, ADMIN_EMAIL, ADMIN_PASSWORD);
      await adminPage.goto("/admin/accounts");
      await adminPage
        .getByRole("navigation", { name: "Administration sections" })
        .getByRole("link", { name: "Catalogue", exact: true })
        .click();
      await expect(adminPage).toHaveURL("/admin/catalogue");
      await expect(
        adminPage.getByRole("heading", { name: "Catalogue administration" }),
      ).toBeVisible();

      const httpRow = adminPage.getByRole("article", {
        name: "Template http-service",
      });
      await httpRow
        .getByRole("button", { name: "Edit name of HTTP Service" })
        .click();
      await httpRow.getByLabel("Template name").fill(renamedHttp);
      await httpRow.getByRole("button", { name: "Save name" }).click();
      await expect(httpRow.getByText("Name saved.")).toBeVisible();
      await expect(
        httpRow.getByRole("heading", { name: renamedHttp }),
      ).toBeVisible();

      await httpRow
        .getByRole("button", { name: `Disable ${renamedHttp}` })
        .click();
      await expect(httpRow.getByText("Disabled in catalogue.")).toBeVisible();
      await expect(httpRow.getByText("Disabled", { exact: true })).toBeVisible();

      await testInfo.attach("admin-catalogue.png", {
        body: await adminPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });

    await test.step("Disabled template disappears from catalogue and blocks new nodes while existing scenario stays editable and publicly viewable", async () => {
      // Disabled template is absent from the public API.
      const names = await publicTemplateNames(page);
      expect(names).toContain("Redis");
      expect(names).not.toContain(renamedHttp);

      // Existing scenario still opens, shows contract port label, disabled notice, and saves edits.
      await page.goto(scenarioUrl);
      await expect(
        page.getByRole("button", { name: `Add ${renamedHttp}` }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Add HTTP Service" }),
      ).toHaveCount(0);

      const node = page.getByRole("group", {
        name: "HTTP Service, HTTP Service",
      });
      await expect(node).toBeVisible();
      await expect(node.getByText("Publishes to")).toBeVisible();
      await node.click();

      const inspector = page.getByRole("complementary", { name: "Inspector" });
      await expect(
        inspector.getByText(/Disabled in catalogue/),
      ).toBeVisible();
      await expect(inspector.getByLabel("Profile")).toContainText(
        "QUEUE_PRODUCER",
      );
      await expect(inspector.getByLabel("Response delay")).toHaveValue("50");

      // Direct API attempt to add a NEW node of the disabled template fails with 400.
      const currentGraph = await (
        await page.request.get(
          `/api/v1/projects/${projectId}/scenarios/${scenarioId}/graph`,
        )
      ).json();
      const existingComponent = {
        key: currentGraph.components[0].key,
        templateKey: currentGraph.components[0].templateKey,
        name: currentGraph.components[0].name,
        position: currentGraph.components[0].position,
        profile: currentGraph.components[0].profile,
        parameters: currentGraph.components[0].parameters,
      };
      const xsrf = await xsrfToken(page);
      const addNewResponse = await page.request.put(
        `/api/v1/projects/${projectId}/scenarios/${scenarioId}/graph`,
        {
          headers: { "X-XSRF-TOKEN": xsrf },
          data: {
            revision: currentGraph.revision,
            components: [
              existingComponent,
              {
                key: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                templateKey: "http-service",
                name: "Blocked API",
                position: { x: 380, y: 120 },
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
      expect(addNewResponse.status()).toBe(400);
      expect((await addNewResponse.json()).detail).toMatch(/disabled/i);

      // Anonymous public viewer still renders the saved QUEUE_PRODUCER node with its real contract port label.
      await visitorPage.goto(
        `/discover/${projectId}/scenarios/${scenarioId}`,
      );
      await expect(
        visitorPage.getByRole("heading", { level: 1, name: "Availability Flow" }),
      ).toBeVisible();
      const visitorNode = visitorPage.getByRole("group", {
        name: "HTTP Service, HTTP Service",
      });
      await expect(visitorNode).toBeVisible();
      await expect(visitorNode.getByText("Publishes to")).toBeVisible();

      // Persist an out-of-range value (simulating an unconvertible migrated value) and reload.
      const outOfRangeXsrf = await xsrfToken(page);
      const outOfRangeResponse = await page.request.put(
        `/api/v1/projects/${projectId}/scenarios/${scenarioId}/graph`,
        {
          headers: { "X-XSRF-TOKEN": outOfRangeXsrf },
          data: {
            revision: currentGraph.revision,
            components: [
              {
                ...existingComponent,
                profile: "STATELESS",
                parameters: {
                  responseDelayMs: 9999,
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
      expect(outOfRangeResponse.status()).toBe(200);

      await page.reload();
      await expect(page.getByRole("button", { name: "Run" })).toBeDisabled();
      await page.getByRole("button", { name: /issues/i }).click();
      await expect(
        page.getByText("responseDelayMs must be between 0 and 5000"),
      ).toBeVisible();

      // Selecting the node shows the stored out-of-range value, disabled notice, and lets the owner fix it.
      await page
        .getByRole("group", { name: "HTTP Service, HTTP Service" })
        .click();
      await expect(
        inspector.getByText(/Disabled in catalogue/),
      ).toBeVisible();
      await expect(inspector.getByLabel("Response delay")).toHaveValue("9999");
      await expect(
        inspector.getByText("Use a value from 0 to 5000."),
      ).toBeVisible();

      // Fixing the out-of-range value saves cleanly, while Run stays blocked by TEMPLATE_DISABLED.
      await inspector.getByLabel("Response delay").fill("120");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();
      await expect(
        inspector.getByText(/uses disabled template/i),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Run" })).toBeDisabled();
    });

    await test.step("Admin re-enables and restores HTTP Service cleanly, unblocking Run", async () => {
      const httpRow = adminPage.getByRole("article", {
        name: "Template http-service",
      });
      await httpRow
        .getByRole("button", { name: `Enable ${renamedHttp}` })
        .click();
      await expect(httpRow.getByText("Enabled in catalogue.")).toBeVisible();

      await httpRow
        .getByRole("button", { name: `Edit name of ${renamedHttp}` })
        .click();
      await httpRow.getByLabel("Template name").fill("HTTP Service");
      await httpRow.getByRole("button", { name: "Save name" }).click();
      await expect(httpRow.getByText("Name saved.")).toBeVisible();

      // Reloading the scenario clears TEMPLATE_DISABLED and unlocks Run immediately.
      await page.goto(scenarioUrl);
      await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();

      expect(await publicTemplateNames(page)).toContain("HTTP Service");
    });
  } finally {
    // Always restore http-service and withdraw the temporary public project for subsequent specs.
    if (projectId) {
      const ownerXsrf = await xsrfToken(page).catch(() => null);
      if (ownerXsrf) {
        await page.request
          .put(`/api/v1/projects/${projectId}/visibility`, {
            headers: { "X-XSRF-TOKEN": ownerXsrf },
            data: { visibility: "PRIVATE" },
          })
          .catch(() => undefined);
      }
    }
    const xsrf = await xsrfToken(adminPage).catch(() => null);
    if (xsrf) {
      await adminPage.request
        .patch("/api/v1/admin/component-templates/http-service", {
          headers: { "X-XSRF-TOKEN": xsrf },
          data: { name: "HTTP Service", enabled: true },
        })
        .catch(() => undefined);
    }
    await visitorContext.close();
    await adminContext.close();
  }
});
