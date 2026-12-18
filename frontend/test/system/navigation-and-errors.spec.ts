import { expect, test, type Page } from "@playwright/test";

const suffix = Date.now().toString(36);
const PASSWORD = "A secure browser password 2026!";

function account(tag: string) {
  return {
    displayName: `Nav ${tag}`,
    username: `nav_${tag}_${suffix}`,
    email: `nav.${tag}.${suffix}@example.test`,
    password: PASSWORD,
  };
}

async function register(page: Page, user: ReturnType<typeof account>) {
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill(user.displayName);
  await page.getByLabel("Username", { exact: true }).fill(user.username);
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/");
}

async function signInAsAdmin(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@example.com");
  await page
    .getByLabel("Password", { exact: true })
    .fill("A secure initial admin 2026!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function expectInsideViewport(
  page: Page,
  locator: ReturnType<Page["locator"]>,
) {
  const viewport = page.viewportSize()!;
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
}

test("connects actor navigation, recovers from 404, 403 and 500 errors, and preserves session", async ({
  page,
}, testInfo) => {
  const user = account("errors");

  await test.step("Register and verify Landing links for a signed-in user", async () => {
    await register(page, user);
    await expect(
      page.getByRole("link", { name: "Open your projects" }),
    ).toHaveAttribute("href", "/projects");
    await expect(
      page.getByRole("link", { name: "Execution history" }),
    ).toHaveAttribute("href", "/history");
    await expect(
      page.getByRole("link", { name: "Discover projects" }),
    ).toHaveAttribute("href", "/discover");
    await expect(
      page.getByRole("link", { name: "Open component catalogue" }),
    ).toHaveAttribute("href", "/catalogue");
    await expect(
      page.getByRole("link", { name: "Administration" }),
    ).toHaveCount(0);
  });

  await test.step("Unknown SPA URL shows styled 404 with Main navigation and signed-in avatar", async () => {
    await page.goto("/no-such-route-120");
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" }),
    ).toBeVisible();
    await expect(page.getByText("404", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Main" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Your account" }),
    ).toBeVisible();

    await testInfo.attach("unknown-route-404.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page
      .getByRole("main")
      .getByRole("link", { name: "Component catalogue" })
      .click();
    await expect(page).toHaveURL("/catalogue");
    await expect(
      page.getByRole("heading", { level: 1, name: "Component catalogue" }),
    ).toBeVisible();
  });

  await test.step("Ordinary user visiting /admin/accounts gets styled 403 and recovers to Projects", async () => {
    await page.goto("/admin/accounts");
    await expect(
      page.getByRole("heading", { name: "Administrator access required" }),
    ).toBeVisible();
    await expect(page.getByText("403", { exact: true })).toBeVisible();

    await testInfo.attach("access-denied-403.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.getByRole("link", { name: "Back to projects" }).click();
    await expect(page).toHaveURL("/projects");
  });

  await test.step("Injected 500 server failure on /projects shows recoverable error and retries cleanly", async () => {
    let failOnce = true;
    await page.route("**/api/v1/projects*", (route) => {
      if (failOnce && route.request().method() === "GET") {
        failOnce = false;
        return route.fulfill({
          status: 500,
          contentType: "application/problem+json",
          body: JSON.stringify({
            status: 500,
            detail: "An unexpected error occurred.",
          }),
        });
      }
      return route.continue();
    });

    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Projects unavailable" }),
    ).toBeVisible();
    await expect(page.getByRole("alert")).toContainText(
      "Your projects could not be loaded.",
    );

    await testInfo.attach("server-error-500.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(
      page.getByRole("heading", { name: "Nothing here to break yet" }),
    ).toBeVisible();
    await page.unroute("**/api/v1/projects*");
  });
});

test("supports narrow mobile widths and keyboard navigation across header, catalogue and scenario canvas", async ({
  page,
}, testInfo) => {
  await test.step("Admin header fits at 360px, 390px and 640px without hiding Component catalogue or overflowing", async () => {
    await signInAsAdmin(page);
    await expect(
      page.getByRole("link", { name: "Administration" }),
    ).toHaveAttribute("href", "/admin/accounts");

    await page.goto("/catalogue");
    const mainNav = page.getByRole("navigation", { name: "Main" });

    for (const width of [360, 390, 640]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalOverflow(page);
      for (const name of [
        "Discover",
        "Projects",
        "History",
        "Admin",
        "Component catalogue",
      ]) {
        const link = mainNav.getByRole("link", { name, exact: true });
        await expect(link).toBeVisible();
        await expectInsideViewport(page, link);
      }
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await testInfo.attach("mobile-catalogue-390.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Mobile scenario canvas supports keyboard add, inspector editing, Save and Escape without overflow", async () => {
    const csrfHeader = async () => ({
      "X-XSRF-TOKEN": (await page.context().cookies()).find(
        (c) => c.name === "XSRF-TOKEN",
      )!.value,
    });
    const projectRes = await page.request.post("/api/v1/projects", {
      data: { name: `Mobile Lab ${suffix}`, description: "" },
      headers: await csrfHeader(),
    });
    expect(projectRes.status()).toBe(201);
    const project = await projectRes.json();

    const scenarioRes = await page.request.post(
      `/api/v1/projects/${project.id}/scenarios`,
      {
        data: { name: "Mobile Canvas", description: "" },
        headers: await csrfHeader(),
      },
    );
    expect(scenarioRes.status()).toBe(201);
    const scenario = await scenarioRes.json();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Mobile Canvas" }),
    ).toBeVisible();

    for (const width of [360, 390, 640]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalOverflow(page);
      for (const name of ["Load", "Details", "Saved", "Run"]) {
        await expectInsideViewport(
          page,
          page.getByRole("button", { name, exact: true }),
        );
      }
      const titleBox = await page
        .getByRole("heading", { level: 1, name: "Mobile Canvas" })
        .boundingBox();
      expect(titleBox).not.toBeNull();
      expect(titleBox!.width).toBeGreaterThanOrEqual(100);
    }

    await page.setViewportSize({ width: 390, height: 844 });

    // Add a component with a missing required dependency (Redis without database? No, HTTP CACHE_ASIDE without cache)
    // so an Issues button appears in the header, and verify the title still stays readable at 390px.
    const addHttp = page.getByRole("button", { name: "Add HTTP Service" });
    await addHttp.focus();
    await page.keyboard.press("Enter");

    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await expect(inspector).toBeVisible();
    await inspector.getByLabel("Name").fill("Mobile API");
    await inspector.getByLabel("Profile").click();
    await page.getByRole("option", { name: "CACHE_ASIDE" }).click();

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: /issue/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const titleWithIssueBox = await page
      .getByRole("heading", { level: 1, name: "Mobile Canvas" })
      .boundingBox();
    expect(titleWithIssueBox).not.toBeNull();
    expect(titleWithIssueBox!.width).toBeGreaterThanOrEqual(100);

    await testInfo.attach("mobile-canvas-390.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    // Reload deep route and verify persisted component + session.
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: "Mobile Canvas" }),
    ).toBeVisible();
    await expect(page.getByText("Mobile API")).toBeVisible();

    // Open Details via keyboard, verify Escape inside textarea keeps text, and Close restores focus.
    const detailsBtn = page.getByRole("button", { name: "Details" });
    await detailsBtn.focus();
    await page.keyboard.press("Enter");
    const detailsInspector = page.getByRole("complementary", {
      name: "Inspector",
    });
    const description = detailsInspector.getByLabel("Description");
    await description.fill("Keep draft on Escape");
    await page.keyboard.press("Escape");
    await expect(detailsInspector).toBeVisible();
    await expect(description).toHaveValue("Keep draft on Escape");

    await detailsInspector.getByRole("button", { name: "Close details" }).click();
    await expect(detailsInspector).toHaveCount(0);
    await expect(detailsBtn).toBeFocused();
  });

  await test.step("Remaining screens fit at 390px without overflow and support keyboard interaction", async () => {
    await page.setViewportSize({ width: 390, height: 844 });

    // 1. Discover
    await page.goto("/discover");
    await expect(
      page.getByRole("heading", { level: 1, name: "Discover" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const discoverSearch = page.getByPlaceholder("Search published projects…");
    await discoverSearch.focus();
    await page.keyboard.type("Mobile");
    await page.keyboard.press("Enter");
    await expect(discoverSearch).toHaveValue("Mobile");
    await expect(
      page.getByRole("heading", { name: "No matching public projects" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("mobile-discover-390.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    // 2. Projects list -> Project detail -> Scenario canvas via keyboard Enter
    await page.goto("/projects");
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("mobile-projects-390.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    const projectLink = page.getByRole("link", {
      name: new RegExp(`Mobile Lab ${suffix}`),
    });
    await projectLink.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { level: 1, name: `Mobile Lab ${suffix}` }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("mobile-project-detail-390.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    const scenarioLink = page.getByRole("link", { name: /Mobile Canvas/ });
    await scenarioLink.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { level: 1, name: "Mobile Canvas" }),
    ).toBeVisible();

    // 3. Execution history (keyboard select filter updates URL and trigger)
    await page.goto("/history");
    await expect(
      page.getByRole("heading", { level: 1, name: "Execution history" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const resultFilter = page.getByRole("combobox", { name: "Result" });
    await resultFilter.focus();
    await page.keyboard.press("Enter");
    const failedOption = page.getByRole("option", { name: "Failed" });
    await expect(failedOption).toBeVisible();
    for (let step = 0; step < 5; step++) {
      const active = await failedOption.evaluate(
        (el) =>
          el.hasAttribute("data-highlighted") || document.activeElement === el,
      );
      if (active) break;
      await page.keyboard.press("ArrowDown");
    }
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/result=FAILED/);
    await expect(resultFilter).toContainText("Failed");
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("mobile-history-390.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    // 4. Administration panels (accounts, projects, catalogue)
    await page.goto("/admin/accounts");
    await expect(
      page.getByRole("heading", { level: 1, name: "Account administration" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const accountSearch = page.getByLabel("Search accounts");
    await accountSearch.focus();
    await page.keyboard.type("admin");
    await expect(accountSearch).toHaveValue("admin");
    await expect(page.getByText("admin@example.com")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("mobile-admin-accounts-390.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.goto("/admin/projects");
    await expect(
      page.getByRole("heading", { level: 1, name: "Project administration" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const adminProjectSearch = page.getByLabel("Search projects");
    await adminProjectSearch.focus();
    await page.keyboard.type(`Mobile Lab ${suffix}`);
    await expect(adminProjectSearch).toHaveValue(`Mobile Lab ${suffix}`);
    await expect(page.getByText(`Mobile Lab ${suffix}`)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("mobile-admin-projects-390.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.goto("/admin/catalogue");
    await expect(
      page.getByRole("heading", { level: 1, name: "Catalogue administration" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const firstTemplateRow = page
      .getByRole("main")
      .getByRole("listitem")
      .first();
    const firstTemplateEdit = firstTemplateRow.getByRole("button", {
      name: /^Edit name of /,
    });
    await firstTemplateEdit.focus();
    await page.keyboard.press("Enter");
    const nameInput = firstTemplateRow.getByRole("textbox", {
      name: "Template name",
    });
    await expect(nameInput).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(nameInput).toHaveCount(0);
    await expect(firstTemplateEdit).toBeFocused();
    await testInfo.attach("mobile-admin-catalogue-390.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });
});
