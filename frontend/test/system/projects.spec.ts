import { expect, test, type Page } from "@playwright/test";

const suffix = Date.now().toString(36);

function account(name: string) {
  return {
    displayName: `Projects ${name}`,
    username: `pr_${name}_${suffix}`,
    email: `pr.${name}.${suffix}@example.test`,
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
  await expect(page).toHaveURL("/");
}

test("creates, edits and reopens a private project that another account cannot read", async ({
  browser,
  page,
}, testInfo) => {
  let projectUrl = "";

  await test.step("Create a project from the empty list", async () => {
    await register(page, account("owner"));
    await page.getByRole("link", { name: "Open your projects" }).click();

    await expect(
      page.getByRole("heading", { name: "Nothing here to break yet" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Create your first project" }).click();
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByText("Enter a name for the project.")).toBeVisible();

    await page.getByLabel("Name").fill("Cache lab");
    await page.getByLabel("Description").fill("Redis in front of PostgreSQL.");
    await page.getByRole("button", { name: "Create project" }).click();

    await expect(page).toHaveURL(/\/projects\/\d+$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Cache lab" }),
    ).toBeVisible();
    projectUrl = new URL(page.url()).pathname;
  });

  await test.step("Edit the name and description, then reopen the project", async () => {
    await page.getByRole("button", { name: "Edit details" }).click();
    await page.getByLabel("Name").fill("Cache drill");
    await page
      .getByLabel("Description")
      .fill("What happens without the cache?");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page.getByText("Changes saved")).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: "Cache drill" }),
    ).toBeVisible();
    await expect(
      page.getByText("What happens without the cache?"),
    ).toBeVisible();
    await testInfo.attach("project.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Browse more than ten projects", async () => {
    for (let index = 1; index <= 10; index++) {
      const response = await page.request.post("/api/v1/projects", {
        data: { name: `Project ${index}`, description: "" },
        headers: {
          "X-XSRF-TOKEN": (await page.context().cookies()).find(
            (c) => c.name === "XSRF-TOKEN",
          )!.value,
        },
      });
      expect(response.status()).toBe(201);
    }

    await page.goto("/projects");
    const cards = page.getByRole("main").getByRole("list").getByRole("link");
    await expect(cards).toHaveCount(10);
    await expect(page.getByRole("status")).toHaveText("Showing 10 of 11");
    await page.getByRole("button", { name: "More results" }).click();
    await expect(cards).toHaveCount(11);
    await expect(cards.last()).toContainText("Cache drill");
    await testInfo.attach("projects.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Another account and a visitor cannot open the project", async () => {
    const visitor = await browser.newPage({
      baseURL: testInfo.project.use.baseURL,
    });
    await visitor.goto(projectUrl);
    await expect(visitor).toHaveURL(
      `/login?redirectTo=${encodeURIComponent(projectUrl)}`,
    );

    await register(visitor, account("other"));
    await visitor.goto(projectUrl);
    await expect(
      visitor.getByRole("heading", { name: "Project not found" }),
    ).toBeVisible();
    await visitor.goto("/projects");
    await expect(
      visitor.getByRole("heading", { name: "Nothing here to break yet" }),
    ).toBeVisible();
    await visitor.close();
  });
});

test("creates, renames and reopens empty scenarios that another account cannot open", async ({
  browser,
  page,
}, testInfo) => {
  let scenarioUrl = "";
  const scenarios = page
    .getByRole("region", { name: "Scenarios" })
    .getByRole("list")
    .getByRole("link");

  async function post(path: string, name: string) {
    const response = await page.request.post(path, {
      data: { name, description: "" },
      headers: {
        "X-XSRF-TOKEN": (await page.context().cookies()).find(
          (c) => c.name === "XSRF-TOKEN",
        )!.value,
      },
    });
    expect(response.status()).toBe(201);
    return response.json();
  }

  await test.step("Create two empty scenarios in a project", async () => {
    await register(page, account("scenarios"));
    const project = await post("/api/v1/projects", "Cache lab");
    await page.goto(`/projects/${project.id}`);

    await expect(
      page.getByRole("heading", { name: "No scenarios yet" }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Create your first scenario" })
      .click();
    await page.getByLabel("Name").fill("Cold cache");
    await page.getByRole("button", { name: "Create scenario" }).click();

    await expect(page).toHaveURL(/\/projects\/\d+\/scenarios\/\d+$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Cold cache" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "No components yet" }),
    ).toBeVisible();
    scenarioUrl = new URL(page.url()).pathname;

    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Cache lab" })
      .click();
    await page.getByRole("link", { name: "New scenario" }).click();
    await page.getByLabel("Name").fill("Warm cache");
    await page.getByRole("button", { name: "Create scenario" }).click();
    await expect(page).toHaveURL(/\/scenarios\/\d+$/);
    expect(new URL(page.url()).pathname).not.toBe(scenarioUrl);
    await expect(
      page.getByRole("heading", { level: 1, name: "Warm cache" }),
    ).toBeVisible();
  });

  await test.step("Rename one scenario and reopen both", async () => {
    await page.goto(scenarioUrl);
    await page.getByRole("button", { name: "Details" }).click();
    await page.getByLabel("Name").fill("Cold start");
    await page.getByLabel("Description").fill("Redis starts empty.");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Changes saved")).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: "Cold start" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Details" }).click();
    await expect(page.getByLabel("Description")).toHaveValue(
      "Redis starts empty.",
    );
    await testInfo.attach("scenario.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Cache lab" })
      .click();
    await expect(scenarios).toHaveCount(2);
    await scenarios.filter({ hasText: "Warm cache" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Warm cache" }),
    ).toBeVisible();
  });

  await test.step("Browse more than ten scenarios", async () => {
    const projectPath = scenarioUrl.replace(/\/scenarios\/\d+$/, "");
    for (let index = 1; index <= 9; index++) {
      await post(`/api/v1${projectPath}/scenarios`, `Scenario ${index}`);
    }

    await page.goto(projectPath);
    await expect(scenarios).toHaveCount(10);
    await page.getByRole("button", { name: "More results" }).click();
    await expect(scenarios).toHaveCount(11);
    await expect(scenarios.last()).toContainText("Cold start");
    await testInfo.attach("scenarios.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Another account cannot open the scenario", async () => {
    const other = await browser.newPage({
      baseURL: testInfo.project.use.baseURL,
    });
    await register(other, account("intruder"));
    await other.goto(scenarioUrl);
    await expect(
      other.getByRole("heading", { name: "Scenario not found" }),
    ).toBeVisible();
    await other.close();
  });
});

test("owner publishes, visitor discovers with pagination and search, and withdrawal hides direct access", async ({
  browser,
  page,
}, testInfo) => {
  const owner = account("pub");
  let publishedProjectId = "";

  async function csrfHeader() {
    return {
      "X-XSRF-TOKEN": (await page.context().cookies()).find(
        (c) => c.name === "XSRF-TOKEN",
      )!.value,
    };
  }

  await test.step("Owner creates and publishes eleven projects", async () => {
    await register(page, owner);

    const created = await page.request.post("/api/v1/projects", {
      data: {
        name: "Edge cache lab",
        description: "Redis read-through architecture.",
      },
      headers: await csrfHeader(),
    });
    expect(created.status()).toBe(201);
    const mainProject = await created.json();
    publishedProjectId = String(mainProject.id);

    await page.goto(`/projects/${publishedProjectId}`);
    await page.getByRole("button", { name: "Publish project" }).click();
    await expect(page.getByText("Project published")).toBeVisible();
    await expect(
      page.getByRole("link", { name: /View public page/ }),
    ).toBeVisible();

    for (let index = 1; index <= 10; index++) {
      const res = await page.request.post("/api/v1/projects", {
        data: { name: `Public lab ${index}`, description: "Shared topology" },
        headers: await csrfHeader(),
      });
      expect(res.status()).toBe(201);
      const item = await res.json();
      const pub = await page.request.put(
        `/api/v1/projects/${item.id}/visibility`,
        {
          data: { visibility: "PUBLIC" },
          headers: await csrfHeader(),
        },
      );
      expect(pub.status()).toBe(200);
    }
  });

  const visitor = await browser.newPage({
    baseURL: testInfo.project.use.baseURL,
  });

  await test.step("Visitor opens Landing, browses Discover with More results and filters", async () => {
    await visitor.goto("/");
    await expect(visitor.getByText("0.1.0 in development")).toBeVisible();
    await visitor.getByRole("link", { name: "Discover projects" }).click();
    await expect(visitor).toHaveURL("/discover");

    const cards = visitor.getByRole("main").getByRole("list").getByRole("link");
    await expect(cards).toHaveCount(10);
    await visitor.getByRole("button", { name: "More results" }).click();
    await expect(cards).toHaveCount(11);

    await visitor.getByLabel("Search projects").fill("Edge cache");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("Edge cache lab");
    await cards.first().click();

    await expect(visitor).toHaveURL(`/discover/${publishedProjectId}`);
    await expect(
      visitor.getByRole("heading", { level: 1, name: "Edge cache lab" }),
    ).toBeVisible();
    await expect(
      visitor.getByText(`${owner.displayName} (@${owner.username})`),
    ).toBeVisible();
    await expect(
      visitor.getByRole("button", { name: "Edit details" }),
    ).toHaveCount(0);
    await expect(visitor.getByText(owner.email)).toHaveCount(0);
  });

  await test.step("Owner withdraws project and visitor reload gets not found", async () => {
    await page.goto(`/projects/${publishedProjectId}`);
    await page.getByRole("button", { name: "Make private" }).click();
    await expect(page.getByText("Project is now private")).toBeVisible();

    await visitor.reload();
    await expect(
      visitor.getByRole("heading", { name: "Project not found" }),
    ).toBeVisible();
    await visitor.close();
  });
});

test("visitor opens a public profile without a session, sees avatar and published projects only, and gets not found for missing profiles", async ({
  browser,
  page,
}, testInfo) => {
  const author = account("profile");
  let firstPublicId = "";

  async function csrfHeader() {
    return {
      "X-XSRF-TOKEN": (await page.context().cookies()).find(
        (c) => c.name === "XSRF-TOKEN",
      )!.value,
    };
  }

  await test.step("Author registers, uploads an avatar, publishes eleven projects and keeps one private", async () => {
    await register(page, author);

    const pngDataUrl = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 256;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#1d4ed8";
      context.fillRect(0, 0, 256, 256);
      return canvas.toDataURL("image/png");
    });
    const pngBuffer = Buffer.from(pngDataUrl.split(",")[1], "base64");

    const uploadResponse = await page.request.put("/api/v1/users/me/avatar", {
      multipart: {
        file: {
          name: "avatar.png",
          mimeType: "image/png",
          buffer: pngBuffer,
        },
      },
      headers: await csrfHeader(),
    });
    expect(uploadResponse.status()).toBe(200);

    const privateRes = await page.request.post("/api/v1/projects", {
      data: { name: "Author secret lab", description: "Must stay private" },
      headers: await csrfHeader(),
    });
    expect(privateRes.status()).toBe(201);

    for (let index = 1; index <= 11; index++) {
      const created = await page.request.post("/api/v1/projects", {
        data: {
          name:
            index === 11
              ? "Profile edge lab"
              : `Author public ${String(index).padStart(2, "0")}`,
          description: "Public profile project",
        },
        headers: await csrfHeader(),
      });
      expect(created.status()).toBe(201);
      const item = await created.json();
      if (index === 11) {
        firstPublicId = String(item.id);
      }
      const pub = await page.request.put(
        `/api/v1/projects/${item.id}/visibility`,
        {
          data: { visibility: "PUBLIC" },
          headers: await csrfHeader(),
        },
      );
      expect(pub.status()).toBe(200);
    }
  });

  const visitor = await browser.newPage({
    baseURL: testInfo.project.use.baseURL,
  });

  await test.step("Visitor opens public project, navigates to author profile and browses published projects", async () => {
    await visitor.goto(`/discover/${firstPublicId}`);
    await visitor
      .getByRole("link", { name: `${author.displayName} (@${author.username})` })
      .click();

    await expect(visitor).toHaveURL(`/users/${author.username}`);
    await expect(
      visitor.getByRole("heading", { level: 1, name: author.displayName }),
    ).toBeVisible();
    await expect(visitor.getByText(author.email)).toHaveCount(0);

    const avatarImg = visitor.locator("header img").first();
    await expect(avatarImg).toBeVisible();
    const naturalWidth = await avatarImg.evaluate(
      (img: HTMLImageElement) => img.naturalWidth,
    );
    expect(naturalWidth).toBeGreaterThan(0);

    const cards = visitor.getByRole("main").getByRole("list").getByRole("link");
    await expect(cards).toHaveCount(10);
    await expect(visitor.getByText("Author secret lab")).toHaveCount(0);

    await visitor.getByRole("button", { name: "More results" }).click();
    await expect(cards).toHaveCount(11);
    await expect(visitor.getByText("Author secret lab")).toHaveCount(0);

    await visitor.getByLabel("Search published projects").fill("Profile edge");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("Profile edge lab");

    await testInfo.attach("public-profile.png", {
      body: await visitor.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await visitor.goto(`/users/missing_author_${suffix}`);
    await expect(
      visitor.getByRole("heading", { name: "Profile not found" }),
    ).toBeVisible();
    await visitor.close();
  });
});
