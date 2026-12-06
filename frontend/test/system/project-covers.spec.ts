import { expect, test, type Page } from "@playwright/test";

const suffix = Date.now().toString(36);

async function register(page: Page, name: string) {
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill(`Cover ${name}`);
  await page.getByLabel("Username", { exact: true }).fill(`cov_${name}_${suffix}`);
  await page.getByLabel("Email", { exact: true }).fill(`cov.${name}.${suffix}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill("A secure browser password 2026!");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/");
}

async function csrfHeader(page: Page) {
  return {
    "X-XSRF-TOKEN": (await page.context().cookies()).find(
      (cookie) => cookie.name === "XSRF-TOKEN",
    )!.value,
  };
}

test("generates automatic project covers on editor Save, switches with Use as cover, handles load failure, and enforces visibility", async ({
  browser,
  page,
}, testInfo) => {
  let projectId = "";
  let firstScenarioId = "";
  let secondScenarioId = "";
  let firstCoverSrc = "";
  let secondCoverSrc = "";

  await test.step("Create project with two scenarios: first is default cover and shows logo while empty", async () => {
    await register(page, "owner");

    const projectRes = await page.request.post("/api/v1/projects", {
      data: { name: "Cover topology", description: "Automatic cover demo." },
      headers: await csrfHeader(page),
    });
    expect(projectRes.status()).toBe(201);
    projectId = String((await projectRes.json()).id);

    await page.goto(`/projects/${projectId}`);
    const coverRegion = page.getByRole("region", { name: "Project cover" });
    await expect(coverRegion.locator("img")).toHaveCount(0);
    await expect(coverRegion.locator("svg")).toHaveCount(1);
    await expect(page.locator('input[type="file"]')).toHaveCount(0);

    const firstRes = await page.request.post(`/api/v1/projects/${projectId}/scenarios`, {
      data: { name: "Primary graph", description: "Selected first by default." },
      headers: await csrfHeader(page),
    });
    expect(firstRes.status()).toBe(201);
    firstScenarioId = String((await firstRes.json()).id);

    const secondRes = await page.request.post(`/api/v1/projects/${projectId}/scenarios`, {
      data: { name: "Alternate graph", description: "Can be chosen as cover." },
      headers: await csrfHeader(page),
    });
    expect(secondRes.status()).toBe(201);
    secondScenarioId = String((await secondRes.json()).id);

    await page.reload();
    await expect(coverRegion.locator("img")).toHaveCount(0);
    const scenariosRegion = page.getByRole("region", { name: "Scenarios" });
    await expect(scenariosRegion.getByText("Cover", { exact: true })).toHaveCount(1);
    await expect(scenariosRegion.getByRole("button", { name: "Use as cover" })).toHaveCount(1);
  });

  await test.step("Edit selected scenario in the canvas: unsaved changes do not create a cover until Save succeeds", async () => {
    await page.goto(`/projects/${projectId}/scenarios/${firstScenarioId}`);
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await page.getByRole("button", { name: "Add Redis" }).click();

    // Unsaved local changes must not create a cover yet.
    const beforeSave = await page.request.get(`/api/v1/projects/${projectId}`);
    expect((await beforeSave.json()).coverUrl).toBeNull();

    // Save through the real editor Save button.
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible();

    await page.goto(`/projects/${projectId}`);
    const coverImg = page.getByRole("region", { name: "Project cover" }).locator("img");
    await expect(coverImg).toBeVisible();
    await expect(coverImg).toHaveAttribute(
      "src",
      new RegExp(`^/api/v1/projects/${projectId}/cover\\?v=[0-9a-f-]{36}$`),
    );
    firstCoverSrc = (await coverImg.getAttribute("src"))!;
    await expect
      .poll(() => coverImg.evaluate((element: HTMLImageElement) => element.naturalWidth))
      .toBe(800);

    const response = await page.request.get(firstCoverSrc);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("image/svg+xml");
    expect(response.headers()["content-security-policy"]).toContain("sandbox");
    const svg = await response.text();
    expect(svg).toContain("prefers-color-scheme: dark");
    expect(svg).toContain("HTTP Service");

    // Saving the non-selected scenario through the editor leaves the cover unchanged.
    await page.goto(`/projects/${projectId}/scenarios/${secondScenarioId}`);
    await page.getByRole("button", { name: "Add PostgreSQL" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible();

    await page.goto(`/projects/${projectId}`);
    await expect(coverImg).toHaveAttribute("src", firstCoverSrc);
  });

  await test.step("Switch representative scenario with Use as cover and verify persistence across reload and project list", async () => {
    await page.getByRole("button", { name: "Use as cover" }).click();
    await expect(page.getByText("Project cover updated")).toBeVisible();

    const coverImg = page.getByRole("region", { name: "Project cover" }).locator("img");
    await expect(coverImg).not.toHaveAttribute("src", firstCoverSrc);
    secondCoverSrc = (await coverImg.getAttribute("src"))!;
    await expect
      .poll(() => coverImg.evaluate((element: HTMLImageElement) => element.naturalWidth))
      .toBe(800);

    await page.reload();
    await expect(coverImg).toHaveAttribute("src", secondCoverSrc);
    await testInfo.attach("project-cover-selected.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.goto("/projects");
    const projectCard = page.getByRole("link", { name: /Cover topology/ });
    await expect(projectCard.locator("img")).toHaveAttribute("src", secondCoverSrc);
  });

  await test.step("Simulate cover image outage in browser and verify adapted logo fallback", async () => {
    await page.route(`**/api/v1/projects/${projectId}/cover*`, (route) =>
      route.fulfill({ status: 503, contentType: "application/problem+json", body: "{}" }),
    );
    await page.goto(`/projects/${projectId}`);
    const coverRegion = page.getByRole("region", { name: "Project cover" });
    await expect(coverRegion.locator("img")).toHaveCount(0);
    await expect(coverRegion.locator("svg")).toHaveCount(1);
    await page.unroute(`**/api/v1/projects/${projectId}/cover*`);
  });

  await test.step("Publish project so visitors see public cover in Discover, then hide on withdrawal", async () => {
    await page.goto(`/projects/${projectId}`);
    await page.getByRole("button", { name: "Publish project" }).click();
    await expect(page.getByText("Project published")).toBeVisible();

    const visitor = await browser.newPage({
      baseURL: testInfo.project.use.baseURL,
    });
    await visitor.goto(`/discover/${projectId}`);
    const publicImg = visitor.locator("main img").first();
    await expect(publicImg).toBeVisible();
    const publicSrc = (await publicImg.getAttribute("src"))!;
    expect(publicSrc).toMatch(
      new RegExp(`^/api/v1/public/projects/${projectId}/cover\\?v=[0-9a-f-]{36}$`),
    );
    await expect
      .poll(() => publicImg.evaluate((element: HTMLImageElement) => element.naturalWidth))
      .toBe(800);

    await page.getByRole("button", { name: "Make private" }).click();
    await expect(page.getByText("Project is now private")).toBeVisible();

    expect((await visitor.request.get(publicSrc)).status()).toBe(404);
    await visitor.close();
  });
});
