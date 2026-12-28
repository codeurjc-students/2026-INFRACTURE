import { expect, test, type Page } from "@playwright/test";

const suffix = Date.now().toString(36);

async function register(page: Page, name: string) {
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill(`Cover ${name}`);
  await page.getByLabel("Username", { exact: true }).fill(`cov_${name}_${suffix}`);
  await page.getByLabel("Email", { exact: true }).fill(`cov.${name}.${suffix}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill("A secure browser password 2026!");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/account/verify-email");
  await page.getByRole("link", { name: "Verify later" }).click();
  await expect(page).toHaveURL("/");
}

async function csrfHeader(page: Page) {
  return {
    "X-XSRF-TOKEN": (await page.context().cookies()).find(
      (cookie) => cookie.name === "XSRF-TOKEN",
    )!.value,
  };
}

async function chooseVisibility(page: Page, value: "Public" | "Private") {
  await page.getByRole("button", { name: /^Visibility:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(`^${value}`) })
    .click();
}

// Public profiles draw the design of the scenario chosen as cover.
const ownerProfile = `/users/cov_owner_${suffix}`;

async function coverOf(page: Page, name: string) {
  await page.goto(ownerProfile);
  return page.getByRole("link", { name: new RegExp(name) });
}

// The image made on every save, which the administration shows.
async function coverImage(page: Page, projectId: string) {
  const response = await page.request.get(`/api/v1/public/projects/${projectId}`);
  return (await response.json()).coverUrl as string | null;
}

function widthOf(page: Page, src: string) {
  return page.evaluate(async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image.naturalWidth;
  }, src);
}

test("generates automatic project covers on editor Save, switches to another scenario, and enforces visibility", async ({
  browser,
  page,
}, testInfo) => {
  let projectId = "";
  let firstScenarioId = "";
  let secondScenarioId = "";
  let firstCoverSrc = "";
  let secondCoverSrc = "";

  await test.step("Create project with two scenarios: first is default cover and the profile says it is empty", async () => {
    await register(page, "owner");

    const projectRes = await page.request.post("/api/v1/projects", {
      data: { name: "Cover topology", description: "Automatic cover demo." },
      headers: await csrfHeader(page),
    });
    expect(projectRes.status()).toBe(201);
    projectId = String((await projectRes.json()).id);

    await page.goto(`/projects/${projectId}`);
    await chooseVisibility(page, "Public");
    await expect(page.getByText("Now public")).toBeVisible();
    const card = await coverOf(page, "Cover topology");
    await expect(card).toContainText("Nothing on the canvas yet");
    expect(await coverImage(page, projectId)).toBeNull();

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

    await page.goto(`/projects/${projectId}`);
    await page.getByRole("button", { name: "More options for Primary graph" }).click();
    await expect(
      page.getByRole("menuitemcheckbox", { name: "This is the cover" }),
    ).toBeChecked();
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

    const card = await coverOf(page, "Cover topology");
    await expect(card.locator(".piece")).toHaveCount(2);
    firstCoverSrc = (await coverImage(page, projectId))!;
    expect(firstCoverSrc).toMatch(
      new RegExp(`^/api/v1/public/projects/${projectId}/cover\\?v=[0-9a-f-]{36}$`),
    );
    expect(await widthOf(page, firstCoverSrc)).toBe(800);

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

    await page.goto(ownerProfile);
    await expect(card.locator(".piece")).toHaveCount(2);
    expect(await coverImage(page, projectId)).toBe(firstCoverSrc);
  });

  await test.step("Switch the representative scenario and verify persistence across reload", async () => {
    await page.goto(`/projects/${projectId}`);
    await page.getByRole("button", { name: "More options for Alternate graph" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Use as project cover" }).click();
    await expect(
      page.getByRole("menuitemcheckbox", { name: "This is the cover" }),
    ).toBeChecked();

    const card = await coverOf(page, "Cover topology");
    await expect(card.locator(".piece")).toHaveCount(1);
    secondCoverSrc = (await coverImage(page, projectId))!;
    expect(secondCoverSrc).not.toBe(firstCoverSrc);
    expect(await widthOf(page, secondCoverSrc)).toBe(800);

    await testInfo.attach("project-cover-selected.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("A visitor sees the public cover until the project is withdrawn", async () => {
    const visitor = await browser.newPage({
      baseURL: testInfo.project.use.baseURL,
    });
    const card = await coverOf(visitor, "Cover topology");
    await expect(card.locator(".piece")).toHaveCount(1);
    expect((await visitor.request.get(secondCoverSrc)).status()).toBe(200);

    await page.goto(`/projects/${projectId}`);
    await chooseVisibility(page, "Private");
    await expect(page.getByText("Hidden from Discover")).toBeVisible();

    expect((await visitor.request.get(secondCoverSrc)).status()).toBe(404);
    await visitor.reload();
    await expect(card).toHaveCount(0);
    await visitor.close();
  });
});
