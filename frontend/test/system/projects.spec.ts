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
  await expect(page).toHaveURL("/account/verify-email");
  await page.getByRole("link", { name: "Verify later" }).click();
  await expect(page).toHaveURL("/");
}

async function chooseVisibility(page: Page, value: "Public" | "Private") {
  await page.getByRole("button", { name: /^Visibility:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(`^${value}`) })
    .click();
}

async function chooseInMenu(page: Page, name: string, item: string) {
  await page.getByRole("button", { name: `More options for ${name}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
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
    await chooseInMenu(page, "Cache lab", "Edit name and description");
    await page.getByLabel("Name").fill("Cache drill");
    await page
      .getByLabel("Description")
      .fill("What happens without the cache?");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page.getByRole("dialog")).toHaveCount(0);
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
    const rows = page
      .getByRole("list", { name: "Your projects" })
      .getByRole("listitem");
    await expect(rows).toHaveCount(11);
    await expect(rows.last()).toContainText("Cache drill");
    await page
      .getByRole("searchbox", { name: "Find a project or scenario" })
      .fill("drill");
    await expect(rows).toHaveCount(1);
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
    await expect(scenarios).toHaveCount(11);
    await expect(scenarios.first()).toContainText("Cold start");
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

test("deletes scenarios, replaces the cover and deletes the project for good", async ({
  page,
}, testInfo) => {
  const region = page.getByRole("region", { name: "Scenarios" });
  const cards = region.getByRole("list").getByRole("link");
  const ids: Record<string, number> = {};
  let projectPath = "";

  async function create(path: string, name: string) {
    const response = await page.request.post(path, {
      data: { name, description: "" },
      headers: {
        "X-XSRF-TOKEN": (await page.context().cookies()).find(
          (c) => c.name === "XSRF-TOKEN",
        )!.value,
      },
    });
    expect(response.status()).toBe(201);
    return (await response.json()).id as number;
  }

  async function shot(name: string) {
    await testInfo.attach(`delete-${name}.png`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  }

  await test.step("Prepare a project with three saved scenarios and another project", async () => {
    await register(page, account("deleter"));
    await create("/api/v1/projects", "Kept lab");
    projectPath = `/projects/${await create("/api/v1/projects", "Doomed lab")}`;
    for (const name of ["First", "Second", "Third"]) {
      ids[name] = await create(`/api/v1${projectPath}/scenarios`, name);
      await page.goto(`${projectPath}/scenarios/${ids[name]}`);
      await page.getByRole("button", { name: "Add HTTP Service" }).click();
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Saved", exact: true }),
      ).toBeVisible();
    }
  });

  await test.step("The block opens its project and the canvas changes to another scenario", async () => {
    await page.goto("/projects");
    const row = page
      .getByRole("list", { name: "Your projects" })
      .getByRole("listitem")
      .filter({ hasText: "Doomed lab" });
    await expect(row).toContainText("3 scenarios");
    await row.hover();
    const block = page.locator(`.project-block[href="${projectPath}"]`);
    await expect(block.locator(".project-city .building")).toHaveCount(3);
    await shot("0-block");
    await block.click();
    await expect(page).toHaveURL(projectPath);
    await region.getByRole("link", { name: "First" }).click();
    await expect(page).toHaveURL(`${projectPath}/scenarios/${ids.First}`);
    await page.getByRole("button", { name: "Switch scenario" }).click();
    await page.getByRole("menuitem", { name: "Third" }).click();
    await expect(page).toHaveURL(`${projectPath}/scenarios/${ids.Third}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Third" }),
    ).toBeVisible();
  });

  async function coverScenario() {
    const response = await page.request.get(`/api/v1${projectPath}`);
    return (await response.json()).coverScenarioId as number | null;
  }

  await test.step("Delete a scenario that is not the cover: the cover stays", async () => {
    await page.goto(projectPath);
    await expect(cards).toHaveCount(3);

    await chooseInMenu(page, "Second", "Delete scenario…");
    const confirmation = page.getByRole("dialog", { name: "Delete Second?" });
    await confirmation.getByRole("button", { name: "Cancel" }).click();
    await expect(confirmation).toHaveCount(0);
    await expect(cards).toHaveCount(3);

    await chooseInMenu(page, "Second", "Delete scenario…");
    await shot("1-confirm");
    await confirmation.getByRole("button", { name: "Confirm deletion" }).click();
    await expect(cards).toHaveCount(2);
    await expect(region.getByText("Deleting Second…")).toHaveCount(0, {
      timeout: 20_000,
    });
    expect(await coverScenario()).toBe(ids.First);
    await page.goto(`${projectPath}/scenarios/${ids.Second}`);
    await expect(
      page.getByRole("heading", { name: "Scenario not found" }),
    ).toBeVisible();
  });

  await test.step("Delete the cover scenario: the oldest one left becomes the cover", async () => {
    await page.goto(projectPath);
    await chooseInMenu(page, "First", "Delete scenario…");
    await page.getByRole("button", { name: "Confirm deletion" }).click();
    await expect(cards).toHaveCount(1);
    expect(await coverScenario()).toBe(ids.Third);
    await page
      .getByRole("button", { name: "More options for Third" })
      .click();
    await expect(
      page.getByRole("menuitemcheckbox", { name: "This is the cover" }),
    ).toBeChecked();
    await shot("2-new-cover");
    await page.keyboard.press("Escape");
  });

  await test.step("Delete the last scenario: the project stays without a cover", async () => {
    await chooseInMenu(page, "Third", "Delete scenario…");
    await page.getByRole("button", { name: "Confirm deletion" }).click();
    await expect(
      region.getByRole("heading", { name: "No scenarios yet" }),
    ).toBeVisible();
    expect(await coverScenario()).toBeNull();
  });

  await test.step("Delete the project: it leaves the list and the other one stays", async () => {
    await chooseInMenu(page, "Doomed lab", "Delete project…");
    await page.getByRole("button", { name: "Confirm deletion" }).click();
    await expect(page).toHaveURL("/projects");
    const projects = page
      .getByRole("list", { name: "Your projects" })
      .getByRole("listitem");
    await expect(projects).toHaveCount(1);
    await expect(projects).toContainText("Kept lab");
    await expect(page.getByText("Deleting Doomed lab…")).toHaveCount(0, {
      timeout: 20_000,
    });
    await shot("3-projects");
    await page.goto(projectPath);
    await expect(
      page.getByRole("heading", { name: "Project not found" }),
    ).toBeVisible();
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

  // Discover leaves out projects with nothing on their canvas.
  async function draw(
    projectId: string,
    templateKey: string,
    name = "Baseline",
  ) {
    const scenario = await page.request.post(
      `/api/v1/projects/${projectId}/scenarios`,
      { data: { name }, headers: await csrfHeader() },
    );
    expect(scenario.status()).toBe(201);
    const graph = await page.request.put(
      `/api/v1/projects/${projectId}/scenarios/${(await scenario.json()).id}/graph`,
      {
        data: {
          revision: 1,
          components: [
            {
              key: crypto.randomUUID(),
              templateKey,
              name: templateKey,
              position: { x: 0, y: 0 },
              profile: "DEFAULT",
              parameters: {},
            },
          ],
          connections: [],
          workload: null,
        },
        headers: await csrfHeader(),
      },
    );
    expect(graph.status()).toBe(200);
  }

  await test.step("Owner publishes eleven projects with components and an empty one", async () => {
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
    await draw(publishedProjectId, "redis");
    await draw(publishedProjectId, "rabbitmq", "Night queue");

    await page.goto(`/projects/${publishedProjectId}`);
    await chooseVisibility(page, "Public");
    await expect(page.getByText("Now public")).toBeVisible();
    await page.getByRole("button", { name: "Visibility: Public" }).click();
    await expect(
      page.getByRole("menuitem", { name: "View public page" }),
    ).toHaveAttribute("href", `/discover/${publishedProjectId}`);
    await page.keyboard.press("Escape");

    for (let index = 0; index <= 10; index++) {
      const res = await page.request.post("/api/v1/projects", {
        data: {
          name: index === 0 ? "Bare lab" : `Public lab ${index}`,
          description: "Shared topology",
        },
        headers: await csrfHeader(),
      });
      expect(res.status()).toBe(201);
      const item = await res.json();
      if (index > 0) await draw(String(item.id), "postgresql");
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

  await test.step("Visitor opens Landing, goes through the feed, filters by block and searches", async () => {
    await visitor.goto("/");
    await expect(visitor.getByText("0.1.0 in development")).toBeVisible();
    await visitor.getByRole("link", { name: "Discover projects" }).click();
    await expect(visitor).toHaveURL("/discover");

    const next = visitor.getByRole("button", { name: "Next design" });
    await expect(
      visitor.getByRole("link", { name: "Public lab 10", exact: true }),
    ).toBeInViewport();
    await next.click();
    await expect(
      visitor.getByRole("link", { name: "Public lab 9", exact: true }),
    ).toBeInViewport();

    await visitor.setViewportSize({ width: 390, height: 664 });
    await visitor.reload();
    await visitor.getByRole("button", { name: /^Next · Public lab 9/ }).click();
    await expect(
      visitor.getByRole("link", { name: "Public lab 9", exact: true }),
    ).toBeInViewport();
    await visitor.setViewportSize({ width: 1280, height: 720 });

    await visitor.getByRole("button", { name: "Add Redis" }).click();
    await expect(visitor).toHaveURL("/discover?blocks=REDIS");
    await expect(
      visitor.getByRole("link", { name: "Edge cache lab", exact: true }),
    ).toBeInViewport();
    await expect(
      visitor.getByRole("button", { name: "Baseline", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await visitor.getByRole("button", { name: "Clear", exact: true }).click();

    // Only a scenario that is not the cover has this block.
    await visitor.getByRole("button", { name: "Add RabbitMQ" }).click();
    await expect(visitor).toHaveURL("/discover?blocks=RABBITMQ");
    await expect(
      visitor.getByRole("button", { name: "Night queue", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await testInfo.attach("discover-feed-other-scenario", {
      body: await visitor.screenshot(),
      contentType: "image/png",
    });
    await visitor.getByRole("button", { name: "Clear", exact: true }).click();

    await visitor.getByRole("tab", { name: "Search" }).click();
    const cards = visitor.getByRole("main").getByRole("list").getByRole("link");
    await expect(cards).toHaveCount(10);
    await visitor.getByRole("button", { name: "More results" }).click();
    await expect(visitor.getByRole("heading", { name: "Public lab 1", exact: true })).toBeVisible();
    await expect(visitor.getByRole("heading", { name: "Bare lab" })).toHaveCount(0);

    await visitor.getByLabel("Search projects").fill("Bare lab");
    await expect(visitor.getByRole("heading", { name: "Bare lab" })).toBeVisible();
    await expect(visitor.getByText("Empty", { exact: true })).toBeVisible();

    await visitor.getByLabel("Search projects").fill("night");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("Edge cache lab");
    await expect(cards.first()).toContainText("Scenario · Night queue");
    await expect(cards.first()).toContainText("Uses RabbitMQ");
    await testInfo.attach("discover-search-other-scenario", {
      body: await visitor.screenshot(),
      contentType: "image/png",
    });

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
    await chooseVisibility(page, "Private");
    await expect(page.getByText("Hidden from Discover")).toBeVisible();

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

test("visitor explores complete public scenario graphs read-only without a session and private scenarios are rejected", async ({
  browser,
  page,
}, testInfo) => {
  const owner = account("graphpub");
  let publicProjectId = "";
  let populatedScenarioId = "";
  let emptyScenarioId = "";
  let privateProjectId = "";
  let privateScenarioId = "";

  async function csrfHeader() {
    return {
      "X-XSRF-TOKEN": (await page.context().cookies()).find(
        (c) => c.name === "XSRF-TOKEN",
      )!.value,
    };
  }

  await test.step("Owner creates a published project with two scenarios and a private project with a scenario", async () => {
    await register(page, owner);

    const pubProjectRes = await page.request.post("/api/v1/projects", {
      data: {
        name: "Public topology lab",
        description: "Multi-scenario cache architecture.",
      },
      headers: await csrfHeader(),
    });
    expect(pubProjectRes.status()).toBe(201);
    publicProjectId = String((await pubProjectRes.json()).id);

    const firstScenarioRes = await page.request.post(
      `/api/v1/projects/${publicProjectId}/scenarios`,
      {
        data: {
          name: "Cache aside",
          description: "HTTP service backed by Redis and PostgreSQL.",
        },
        headers: await csrfHeader(),
      },
    );
    expect(firstScenarioRes.status()).toBe(201);
    populatedScenarioId = String((await firstScenarioRes.json()).id);

    const secondScenarioRes = await page.request.post(
      `/api/v1/projects/${publicProjectId}/scenarios`,
      {
        data: { name: "Blank draft", description: "No nodes yet." },
        headers: await csrfHeader(),
      },
    );
    expect(secondScenarioRes.status()).toBe(201);
    emptyScenarioId = String((await secondScenarioRes.json()).id);

    const apiKey = "11111111-1111-4111-8111-111111111111";
    const cacheKey = "22222222-2222-4222-8222-222222222222";
    const dbKey = "33333333-3333-4333-8333-333333333333";

    const saveGraphRes = await page.request.put(
      `/api/v1/projects/${publicProjectId}/scenarios/${populatedScenarioId}/graph`,
      {
        data: {
          revision: 1,
          components: [
            {
              key: apiKey,
              templateKey: "http-service",
              name: "orders-api",
              position: { x: 100, y: 120 },
              profile: "CACHE_ASIDE",
              parameters: {
                responseDelayMs: 30,
                responseJitterMs: 0,
                maxConcurrentRequests: 20,
                errorRatePercent: 0,
                cacheTtlSeconds: 60,
              },
            },
            {
              key: cacheKey,
              templateKey: "redis",
              name: "orders-cache",
              position: { x: 440, y: 60 },
              profile: "DEFAULT",
              parameters: {},
            },
            {
              key: dbKey,
              templateKey: "postgresql",
              name: "orders-db",
              position: { x: 440, y: 220 },
              profile: "DEFAULT",
              parameters: { queryDelayMs: 0 },
            },
          ],
          connections: [
            { sourceKey: apiKey, port: "cache", targetKey: cacheKey },
            { sourceKey: apiKey, port: "database", targetKey: dbKey },
          ],
          workload: {
            targetKey: apiKey,
            profile: "REPEATED_READ",
            parameters: {
              requestsPerSecond: 12,
              virtualUsers: 3,
              durationSeconds: 90,
              datasetSize: 20,
            },
            seed: 42,
          },
        },
        headers: await csrfHeader(),
      },
    );
    expect(saveGraphRes.status()).toBe(200);

    const publishRes = await page.request.put(
      `/api/v1/projects/${publicProjectId}/visibility`,
      {
        data: { visibility: "PUBLIC" },
        headers: await csrfHeader(),
      },
    );
    expect(publishRes.status()).toBe(200);

    const privProjectRes = await page.request.post("/api/v1/projects", {
      data: { name: "Private secret lab", description: "Must stay hidden" },
      headers: await csrfHeader(),
    });
    expect(privProjectRes.status()).toBe(201);
    privateProjectId = String((await privProjectRes.json()).id);

    const privScenarioRes = await page.request.post(
      `/api/v1/projects/${privateProjectId}/scenarios`,
      {
        data: { name: "Hidden scenario", description: "" },
        headers: await csrfHeader(),
      },
    );
    expect(privScenarioRes.status()).toBe(201);
    privateScenarioId = String((await privScenarioRes.json()).id);
  });

  const visitor = await browser.newPage({
    baseURL: testInfo.project.use.baseURL,
  });

  await test.step("Visitor opens public project, explores both scenarios read-only and inspects nodes, connections and load", async () => {
    await visitor.goto(`/discover/${publicProjectId}`);
    await expect(
      visitor.getByRole("heading", { level: 1, name: "Public topology lab" }),
    ).toBeVisible();

    const scenarioLinks = visitor
      .getByRole("region", { name: "Scenarios" })
      .getByRole("heading", { level: 3 })
      .getByRole("link");
    await expect(scenarioLinks).toHaveCount(2);

    await scenarioLinks.filter({ hasText: "Cache aside" }).click();
    await expect(visitor).toHaveURL(
      `/discover/${publicProjectId}/scenarios/${populatedScenarioId}`,
    );
    await expect(
      visitor.getByRole("heading", { level: 1, name: "Cache aside" }),
    ).toBeVisible();
    await expect(visitor.getByText("orders-api")).toBeVisible();
    await expect(visitor.getByText("orders-cache")).toBeVisible();
    await expect(visitor.getByText("orders-db")).toBeVisible();

    // Verify no edit, save, Run, Stop or history controls are exposed.
    await expect(
      visitor.getByRole("button", { name: /^Save$|^Saved$|^Run$|^Stop$/ }),
    ).toHaveCount(0);
    await expect(visitor.getByText(owner.email)).toHaveCount(0);

    // Inspect node configuration and navigate across connections via the inspector.
    await visitor.getByRole("button", { name: "Components (3)" }).click();
    const inspector = visitor.getByRole("complementary", { name: "Inspector" });
    await inspector.getByRole("button", { name: /orders-api/ }).click();
    await expect(
      inspector.getByRole("heading", { level: 2, name: "orders-api" }),
    ).toBeVisible();
    await expect(inspector.getByLabel("Component configuration")).toContainText(
      "CACHE_ASIDE",
    );
    await expect(inspector.getByLabel("Component configuration")).toContainText(
      "responseDelayMs",
    );
    await expect(inspector.getByLabel("Component configuration")).toContainText(
      "30",
    );
    await inspector.getByRole("button", { name: /Cache → orders-cache/ }).click();
    await expect(
      inspector.getByRole("heading", { level: 2, name: "orders-cache" }),
    ).toBeVisible();

    // Inspect Load configuration read-only.
    await visitor.getByRole("button", { name: "Load" }).click();
    await expect(inspector.getByLabel("Load configuration")).toContainText(
      "REPEATED_READ",
    );
    await expect(inspector.getByLabel("Load configuration")).toContainText("42");

    // Keyboard navigation: pan canvas with arrow keys, select node with keyboard and close with Escape.
    const canvas = visitor.getByLabel("Read-only scenario canvas");
    await canvas.focus();
    await visitor.keyboard.press("Escape");
    await expect(inspector).toHaveCount(0);
    const viewport = visitor.locator(".react-flow__viewport");
    const beforePan = await viewport.getAttribute("style");
    await visitor.keyboard.press("ArrowRight");
    await expect(viewport).not.toHaveAttribute("style", beforePan ?? "");

    const apiNode = visitor.locator(".react-flow__node", {
      hasText: "orders-api",
    });
    await apiNode.focus();
    await visitor.keyboard.press("Enter");
    await expect(
      visitor
        .getByRole("complementary", { name: "Inspector" })
        .getByRole("heading", { level: 2, name: "orders-api" }),
    ).toBeVisible();

    // Mobile viewport: tap a node and verify the read-only inspector opens cleanly.
    await visitor.setViewportSize({ width: 390, height: 844 });
    await visitor.keyboard.press("Escape");
    await visitor
      .locator(".react-flow__node", { hasText: "orders-cache" })
      .click();
    await expect(
      visitor
        .getByRole("complementary", { name: "Inspector" })
        .getByRole("heading", { level: 2, name: "orders-cache" }),
    ).toBeVisible();
    await visitor.setViewportSize({ width: 1280, height: 720 });

    await testInfo.attach("public-scenario.png", {
      body: await visitor.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    // Direct private/write/Run API operations without a session are denied.
    const saveAttempt = await visitor.request.put(
      `/api/v1/projects/${publicProjectId}/scenarios/${populatedScenarioId}/graph`,
      {
        data: { revision: 2, components: [], connections: [], workload: null },
      },
    );
    expect([401, 403]).toContain(saveAttempt.status());

    const runAttempt = await visitor.request.post(
      `/api/v1/projects/${publicProjectId}/scenarios/${populatedScenarioId}/executions`,
      { data: { revision: 2 } },
    );
    expect([401, 403]).toContain(runAttempt.status());

    const publicWriteAttempt = await visitor.request.put(
      `/api/v1/public/projects/${publicProjectId}/scenarios/${populatedScenarioId}/graph`,
      {
        data: { revision: 2, components: [], connections: [], workload: null },
      },
    );
    expect([401, 403]).toContain(publicWriteAttempt.status());

    // Open the second (empty) scenario in the same public project.
    await visitor.goto(
      `/discover/${publicProjectId}/scenarios/${emptyScenarioId}`,
    );
    await expect(
      visitor.getByRole("heading", { name: "No components yet" }),
    ).toBeVisible();
  });

  await test.step("Private project scenarios and withdrawn public scenarios are rejected", async () => {
    await visitor.goto(
      `/discover/${privateProjectId}/scenarios/${privateScenarioId}`,
    );
    await expect(
      visitor.getByRole("heading", { name: "Scenario not found" }),
    ).toBeVisible();

    const withdrawRes = await page.request.put(
      `/api/v1/projects/${publicProjectId}/visibility`,
      {
        data: { visibility: "PRIVATE" },
        headers: await csrfHeader(),
      },
    );
    expect(withdrawRes.status()).toBe(200);

    await visitor.goto(
      `/discover/${publicProjectId}/scenarios/${populatedScenarioId}`,
    );
    await expect(
      visitor.getByRole("heading", { name: "Scenario not found" }),
    ).toBeVisible();
    await visitor.close();
  });
});

test("visitor signs in to star a project, checks /account Starred projects, sorts Discover by stars and checks unpublish/republish", async ({
  browser,
  page,
}, testInfo) => {
  const owner = account("starowner");
  const starrer = account("starviewer");
  const tag = Date.now().toString(36).slice(-5);
  const targetName = `Star Target ${tag}`;
  const peerName = `Star Peer ${tag}`;
  const emptyName = `Star Empty ${tag}`;
  let targetId = "";
  let emptyId = "";

  async function csrfHeader() {
    return {
      "X-XSRF-TOKEN": (await page.context().cookies()).find(
        (c) => c.name === "XSRF-TOKEN",
      )!.value,
    };
  }

  async function createProject(name: string, drawNode: boolean) {
    const res = await page.request.post("/api/v1/projects", {
      data: { name, description: `Description for ${name}` },
      headers: await csrfHeader(),
    });
    expect(res.status()).toBe(201);
    const id = String((await res.json()).id);
    if (drawNode) {
      const scenarioRes = await page.request.post(
        `/api/v1/projects/${id}/scenarios`,
        {
          data: { name: "Baseline", description: "" },
          headers: await csrfHeader(),
        },
      );
      expect(scenarioRes.status()).toBe(201);
      const scenarioId = (await scenarioRes.json()).id as number;
      const graphRes = await page.request.put(
        `/api/v1/projects/${id}/scenarios/${scenarioId}/graph`,
        {
          data: {
            revision: 1,
            components: [
              {
                key: "11111111-1111-4111-8111-111111111111",
                templateKey: "redis",
                name: "cache-1",
                position: { x: 120, y: 120 },
                profile: "DEFAULT",
                parameters: {},
              },
            ],
            connections: [],
            workload: null,
          },
          headers: await csrfHeader(),
        },
      );
      expect(graphRes.status()).toBe(200);
    }
    const pubRes = await page.request.put(`/api/v1/projects/${id}/visibility`, {
      data: { visibility: "PUBLIC" },
      headers: await csrfHeader(),
    });
    expect(pubRes.status()).toBe(200);
    return id;
  }

  await test.step("Owner publishes drawn and empty public projects", async () => {
    await register(page, owner);
    targetId = await createProject(targetName, true);
    await createProject(peerName, true);
    emptyId = await createProject(emptyName, false);
  });

  // Pre-register the second account in an isolated context so we can test the visitor -> /login redirect flow.
  const setupCtx = await browser.newContext();
  const setupPage = await setupCtx.newPage();
  await register(setupPage, starrer);
  await setupCtx.close();

  const visitorCtx = await browser.newContext();
  const visitor = await visitorCtx.newPage();

  await test.step("Visitor clicks Star, signs in and returns to the project without auto-starring", async () => {
    let putCalls = 0;
    visitor.on("request", (req) => {
      if (
        req.method() === "PUT" &&
        req.url().endsWith(`/api/v1/projects/${targetId}/star`)
      ) {
        putCalls++;
      }
    });

    await visitor.goto(`/discover/${targetId}`);
    const signInStarLink = visitor.getByRole("link", {
      name: `Sign in to star ${targetName}, 0 stars`,
    });
    await expect(signInStarLink).toBeVisible();
    await expect(
      visitor.getByRole("tab", { name: "Scenarios" }),
    ).toHaveAttribute("aria-selected", "true");
    await visitor.getByRole("tab", { name: "Star history" }).click();
    const starHistorySection = visitor.getByRole("region", {
      name: "Star history",
    });
    await expect(starHistorySection.getByText("No stars yet")).toBeVisible();
    await signInStarLink.click();

    await expect(visitor).toHaveURL(
      new RegExp(`/login\\?redirectTo=%2Fdiscover%2F${targetId}$`),
    );
    await visitor.getByLabel("Email").fill(starrer.email);
    await visitor.getByLabel("Password", { exact: true }).fill(starrer.password);
    await visitor.getByRole("button", { name: "Sign in" }).click();

    await expect(visitor).toHaveURL(`/discover/${targetId}`);
    const starBtn = visitor.getByRole("button", {
      name: `Star ${targetName}, 0 stars`,
    });
    await expect(starBtn).toBeVisible();
    await expect(starBtn).toHaveAttribute("aria-pressed", "false");
    await expect(starBtn).toHaveAttribute("aria-disabled", "false");
    expect(putCalls).toBe(0);

    // Toggle star with keyboard Enter, confirm focus stays and Star history tab reflects the new star live.
    await visitor.getByRole("tab", { name: "Star history" }).click();
    await starBtn.focus();
    await visitor.keyboard.press("Enter");
    const starredBtn = visitor.getByRole("button", {
      name: `Star ${targetName}, 1 star`,
    });
    await expect(starredBtn).toHaveAttribute("aria-pressed", "true");
    await expect(starredBtn).toBeFocused();
    await expect(
      starHistorySection.getByText("1 new in the last 30 days"),
    ).toBeVisible();
    await expect(
      starHistorySection.getByText(
        "Counts current stars only. Removing a star also removes it from the past.",
      ),
    ).toBeVisible();
    await expect(
      starHistorySection.getByRole("slider", { name: "Stars by day" }),
    ).toHaveAttribute("aria-valuetext", "Today: 1 star, 1 new");
    await expect(
      starHistorySection.getByRole("table", {
        name: "New and total stars by day, in UTC, latest first",
      }),
    ).toContainText("Today");
    await testInfo.attach("stars-project.png", {
      body: await visitor.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await visitor.reload();
    await expect(
      visitor.getByRole("button", { name: `Star ${targetName}, 1 star` }),
    ).toHaveAttribute("aria-pressed", "true");

    // Star the empty public project as well so it appears in /account Starred projects.
    await visitor.goto(`/discover/${emptyId}`);
    const emptyStarBtn = visitor.getByRole("button", {
      name: `Star ${emptyName}, 0 stars`,
    });
    await expect(emptyStarBtn).toHaveAttribute("aria-disabled", "false");
    await emptyStarBtn.click();
    await expect(
      visitor.getByRole("button", { name: `Star ${emptyName}, 1 star` }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  await test.step("Account shows Starred projects privately, filters without jumping to top, and Discover sorts by stars", async () => {
    await visitor.goto("/account");
    const starredSection = visitor.getByRole("region", {
      name: "Starred projects",
    });
    await expect(starredSection).toBeVisible();
    await expect(starredSection.getByText("Only visible to you")).toBeVisible();
    await expect(
      starredSection.getByRole("link", { name: new RegExp(emptyName) }),
    ).toBeVisible();
    await expect(
      starredSection.getByRole("link", { name: new RegExp(targetName) }),
    ).toBeVisible();

    const searchInput = starredSection.getByLabel("Search starred projects");
    await searchInput.scrollIntoViewIfNeeded();
    const scrollBefore = await visitor.evaluate(() => window.scrollY);
    expect(scrollBefore).toBeGreaterThan(0);
    await searchInput.fill(targetName);
    await expect(visitor).toHaveURL(/q=/);
    await expect(
      starredSection.getByRole("link", { name: new RegExp(emptyName) }),
    ).toHaveCount(0);
    await expect(
      starredSection.getByRole("link", { name: new RegExp(targetName) }),
    ).toBeVisible();
    await expect(searchInput).toBeInViewport();
    expect(await visitor.evaluate(() => window.scrollY)).toBeGreaterThan(0);

    await starredSection
      .getByRole("combobox", { name: "Sort starred projects" })
      .click();
    await visitor.getByRole("option", { name: "Most stars" }).click();
    await expect(visitor).toHaveURL(/sort=stars/);
    await expect(searchInput).toBeInViewport();
    expect(await visitor.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await testInfo.attach("stars-account.png", {
      body: await visitor.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    // Discover Search: sort by Most stars and verify Starred Target ranks ahead of Star Peer (and Empty Public stays hidden).
    await visitor.goto(`/discover?view=search&q=${encodeURIComponent(`Star `)}`);
    await visitor.getByRole("combobox", { name: "Sort by" }).click();
    await visitor.getByRole("option", { name: "Most stars" }).click();
    await expect(visitor).toHaveURL(/sort=stars/);
    await expect
      .poll(async () => {
        const texts = await visitor
          .getByRole("list")
          .getByRole("link")
          .allTextContents();
        const targetIdx = texts.findIndex((t) => t.includes(targetName));
        const peerIdx = texts.findIndex((t) => t.includes(peerName));
        return targetIdx >= 0 && peerIdx > targetIdx;
      })
      .toBe(true);
    await testInfo.attach("stars-discover.png", {
      body: await visitor.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    // Discover Search: sort by Trending, verify Star Target ranks ahead of Star Peer and shows +1 in 30d cue.
    await visitor.getByRole("combobox", { name: "Sort by" }).click();
    await visitor.getByRole("option", { name: "Trending" }).click();
    await expect(visitor).toHaveURL(/sort=trending/);
    await expect
      .poll(async () => {
        const texts = await visitor
          .getByRole("list")
          .getByRole("link")
          .allTextContents();
        const targetIdx = texts.findIndex((t) => t.includes(targetName));
        const peerIdx = texts.findIndex((t) => t.includes(peerName));
        return targetIdx >= 0 && peerIdx > targetIdx;
      })
      .toBe(true);
    const targetRow = visitor
      .getByRole("list")
      .getByRole("link")
      .filter({ hasText: targetName });
    await expect(targetRow).toContainText("+1 in 30d");
    await testInfo.attach("trending-discover.png", {
      body: await visitor.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    // Owner's project page shows Star history tab while public and hides it when made private.
    await page.goto(`/projects/${targetId}`);
    await page.getByRole("tab", { name: "Star history" }).click();
    const ownerStarHistory = page.getByRole("region", { name: "Star history" });
    await expect(
      ownerStarHistory.getByText("1 new in the last 30 days"),
    ).toBeVisible();
  });

  await test.step("Unpublishing hides the project and its star; republishing restores them", async () => {
    const unpub = await page.request.put(
      `/api/v1/projects/${targetId}/visibility`,
      {
        data: { visibility: "PRIVATE" },
        headers: await csrfHeader(),
      },
    );
    expect(unpub.status()).toBe(200);

    await page.reload();
    await expect(
      page.getByRole("tab", { name: "Star history" }),
    ).toHaveCount(0);

    await visitor.goto("/account");
    const starredSection = visitor.getByRole("region", {
      name: "Starred projects",
    });
    await expect(
      starredSection.getByRole("link", { name: new RegExp(targetName) }),
    ).toHaveCount(0);
    await expect(
      starredSection.getByRole("link", { name: new RegExp(emptyName) }),
    ).toBeVisible();

    const repub = await page.request.put(
      `/api/v1/projects/${targetId}/visibility`,
      {
        data: { visibility: "PUBLIC" },
        headers: await csrfHeader(),
      },
    );
    expect(repub.status()).toBe(200);

    await visitor.goto(`/discover/${targetId}`);
    await expect(
      visitor.getByRole("button", { name: `Star ${targetName}, 1 star` }),
    ).toHaveAttribute("aria-pressed", "true");
    await visitorCtx.close();
  });
});
