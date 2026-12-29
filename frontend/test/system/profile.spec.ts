import { expect, test, type Page } from "@playwright/test";

const suffix = Date.now().toString(36);
const author = {
  displayName: "Profile Owner",
  username: `prof_${suffix}`,
  email: `prof.${suffix}@example.test`,
  password: "A secure browser password 2026!",
};

async function send(
  page: Page,
  method: "post" | "put",
  path: string,
  data: object,
) {
  const token = (await page.context().cookies()).find(
    (cookie) => cookie.name === "XSRF-TOKEN",
  )!.value;
  const response = await page.request[method](`/api/v1${path}`, {
    data,
    headers: { "X-XSRF-TOKEN": token },
  });
  expect(response.ok()).toBe(true);
  return response.json();
}

test("an account writes its bio, pins public projects and shows them to visitors", async ({
  browser,
  page,
}, testInfo) => {
  const section = (name: string) => page.getByRole("region", { name });
  const pinned = section("Pinned projects").getByRole("listitem");

  await test.step("A new account sees how to fill its profile", async () => {
    await page.goto("/register");
    await page.getByLabel("Name", { exact: true }).fill(author.displayName);
    await page.getByLabel("Username", { exact: true }).fill(author.username);
    await page.getByLabel("Email", { exact: true }).fill(author.email);
    await page.getByLabel("Password", { exact: true }).fill(author.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL("/account/verify-email");
    await page.goto("/account");
    await expect(section("Pinned projects")).toContainText(
      "You have no projects yet",
    );
    await expect(section("Activity")).toContainText("Nothing in the last year");
  });

  await test.step("Write a bio", async () => {
    await page.getByRole("button", { name: "Edit profile" }).click();
    const editor = page.getByRole("dialog", { name: "Edit profile" });
    await editor.getByLabel("Bio").fill("I break caches on purpose.");
    await editor.getByRole("button", { name: "Save profile" }).click();
    await expect(editor).toBeHidden();
    await expect(page.getByText("I break caches on purpose.")).toBeVisible();
  });

  await test.step("Pin three of four public projects and change their order", async () => {
    for (const name of ["Alpha", "Bravo", "Charlie", "Delta", "Echo"]) {
      const { id } = await send(page, "post", "/projects", { name });
      if (name !== "Echo") {
        await send(page, "put", `/projects/${id}/visibility`, {
          visibility: "PUBLIC",
        });
      }
    }
    await page.reload();
    await expect(page.getByRole("link", { name: "5 projects" })).toBeVisible();
    await expect(section("Activity")).toContainText(
      "5 new projects in the last year.",
    );

    await page.getByRole("button", { name: "Choose projects" }).click();
    const dialog = page.getByRole("dialog", { name: "Pinned projects" });
    await expect(dialog.getByRole("checkbox")).toHaveCount(4);
    for (const name of ["Alpha", "Bravo", "Charlie"]) {
      await dialog.getByText(name, { exact: true }).click();
    }
    await expect(dialog.getByRole("checkbox", { name: "Delta" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(pinned).toContainText(["Alpha", "Bravo", "Charlie"]);

    // With the keyboard: the first one leaves and comes back last.
    await page.getByRole("button", { name: "Choose projects" }).click();
    await dialog.getByRole("checkbox", { name: /Alpha/ }).focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("Space");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(pinned).toContainText(["Bravo", "Charlie", "Alpha"]);
    await page.reload();
    await expect(pinned).toContainText(["Bravo", "Charlie", "Alpha"]);
    await testInfo.attach("own-profile.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("The year fits a phone without scrolling the page", async () => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.reload();
    const today = page.locator("[data-date]").last();
    // Moves the page only: the map has to be on today by itself.
    await today.evaluate((day) =>
      window.scrollTo(0, day.getBoundingClientRect().top + window.scrollY - 300),
    );
    await expect(today).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await testInfo.attach("own-profile-mobile.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("A visitor sees the bio and only what is public", async () => {
    const visitor = await browser.newPage({
      baseURL: testInfo.project.use.baseURL,
    });
    await visitor.goto(`/users/${author.username}`);
    await expect(visitor.getByText("I break caches on purpose.")).toBeVisible();
    await expect(visitor.getByText("4 public projects")).toBeVisible();
    await expect(
      visitor
        .getByRole("region", { name: "Pinned projects" })
        .getByRole("listitem"),
    ).toContainText(["Bravo", "Charlie", "Alpha"]);
    const more = visitor.getByRole("region", { name: "More projects" });
    await expect(more.getByRole("listitem")).toHaveCount(1);
    await expect(more).toContainText("Delta");
    await expect(
      visitor.getByRole("region", { name: "Activity" }),
    ).toContainText("4 new projects in the last year.");
    await expect(visitor.getByText("Echo")).toHaveCount(0);
    await testInfo.attach("public-profile.png", {
      body: await visitor.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await visitor
      .getByRole("searchbox", { name: "Search published projects" })
      .fill("bravo");
    await expect(
      visitor
        .getByRole("region", { name: "Published projects" })
        .getByRole("listitem"),
    ).toContainText(["Bravo"]);
    await visitor.close();
  });
});

test("follows an author after login return, toggles list privacy in settings, and filters Discover", async ({
  browser,
  page,
}, testInfo) => {
  const followSuffix = `${Date.now().toString(36)}f`;
  const creator = {
    displayName: "Creator One",
    username: `cre_${followSuffix}`,
    email: `cre.${followSuffix}@example.test`,
    password: "A secure browser password 2026!",
  };
  const reader = {
    displayName: "Reader Two",
    username: `rdr_${followSuffix}`,
    email: `rdr.${followSuffix}@example.test`,
    password: "A secure browser password 2026!",
  };

  // Register creator and publish a drawn project via API helpers (precondition).
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill(creator.displayName);
  await page.getByLabel("Username", { exact: true }).fill(creator.username);
  await page.getByLabel("Email", { exact: true }).fill(creator.email);
  await page.getByLabel("Password", { exact: true }).fill(creator.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/account/verify-email");

  const projectName = `Followed Redis ${followSuffix}`;
  const project = await send(page, "post", "/projects", {
    name: projectName,
    description: "Published topology for follow E2E",
  });
  const scenario = await send(
    page,
    "post",
    `/projects/${project.id}/scenarios`,
    { name: "Main" },
  );
  await send(
    page,
    "put",
    `/projects/${project.id}/scenarios/${scenario.id}/graph`,
    {
      revision: 1,
      components: [
        {
          key: crypto.randomUUID(),
          templateKey: "redis",
          name: "Cache",
          position: { x: 100, y: 100 },
          profile: "DEFAULT",
          parameters: {},
        },
      ],
      connections: [],
      workload: null,
    },
  );
  await send(page, "put", `/projects/${project.id}/visibility`, {
    visibility: "PUBLIC",
  });

  // Register reader in a separate browser context, then sign out so we test visitor login return.
  const readerContext = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  const readerPage = await readerContext.newPage();
  await readerPage.goto("/register");
  await readerPage
    .getByLabel("Name", { exact: true })
    .fill(reader.displayName);
  await readerPage
    .getByLabel("Username", { exact: true })
    .fill(reader.username);
  await readerPage.getByLabel("Email", { exact: true }).fill(reader.email);
  await readerPage
    .getByLabel("Password", { exact: true })
    .fill(reader.password);
  await readerPage.getByRole("button", { name: "Create account" }).click();
  await expect(readerPage).toHaveURL("/account/verify-email");
  await readerPage.goto("/account/settings");
  await readerPage.getByRole("button", { name: "Sign out" }).click();
  await expect(readerPage).toHaveURL(/\/login/);

  await test.step("Visitor clicks Follow, signs in, returns without auto-follow, and follows", async () => {
    await readerPage.goto(`/users/${creator.username}`);
    await expect(readerPage.getByText("0 followers")).toBeVisible();
    await readerPage
      .getByRole("link", { name: `Sign in to follow ${creator.displayName}` })
      .click();
    await expect(readerPage).toHaveURL(
      new RegExp(`/login\\?redirectTo=%2Fusers%2F${creator.username}`),
    );

    await readerPage.getByLabel("Email", { exact: true }).fill(reader.email);
    await readerPage
      .getByLabel("Password", { exact: true })
      .fill(reader.password);
    await readerPage.getByRole("button", { name: "Sign in" }).click();
    await expect(readerPage).toHaveURL(`/users/${creator.username}`);

    // Returned without mutating: button still says Follow.
    const followBtn = readerPage.getByRole("button", {
      name: `Follow ${creator.displayName}`,
    });
    await expect(followBtn).toHaveAttribute("aria-pressed", "false");

    // Verify Discover Following empty state before following anyone.
    await readerPage.goto("/discover?view=search&following=true");
    await expect(
      readerPage.getByText("Not following anyone yet"),
    ).toBeVisible();

    // Go back to creator profile, follow, and verify persistence after reload.
    await readerPage.goto(`/users/${creator.username}`);
    const profileFollowBtn = readerPage.getByRole("button", {
      name: `Follow ${creator.displayName}`,
    });
    await profileFollowBtn.click();
    await expect(profileFollowBtn).toHaveAttribute("aria-pressed", "true");
    await expect(readerPage.getByText("1 follower")).toBeVisible();

    await readerPage.reload();
    await expect(
      readerPage.getByRole("button", {
        name: `Follow ${creator.displayName}`,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(readerPage.getByText("1 follower")).toBeVisible();
  });

  await test.step("Private list blocks other users until enabled in Settings", async () => {
    await readerPage.goto(`/users/${creator.username}/followers`);
    await expect(readerPage.getByText("This list is private")).toBeVisible();

    // Creator enables public follow lists in /account/settings.
    await page.goto("/account/settings");
    const privacySwitch = page.getByRole("switch", {
      name: "Followers and following",
    });
    await expect(privacySwitch).toHaveAttribute("aria-checked", "false");
    await privacySwitch.click();
    await expect(privacySwitch).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText("Saved")).toBeVisible();

    await testInfo.attach("settings-follow-privacy.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    // Reader can now open creator's Followers list from the profile count link.
    await readerPage.goto(`/users/${creator.username}`);
    await readerPage.getByRole("link", { name: /1 follower/i }).click();
    await expect(readerPage).toHaveURL(`/users/${creator.username}/followers`);
    await expect(readerPage.getByText(`@${reader.username}`)).toBeVisible();
    await testInfo.attach("followers-list-page.png", {
      body: await readerPage.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Filter Discover Search by Following combined with text search", async () => {
    await readerPage.goto("/discover?view=search");
    await readerPage.getByRole("button", { name: "Following" }).click();
    await expect(readerPage).toHaveURL(/following=true/);
    await readerPage
      .getByRole("searchbox", { name: "Search projects" })
      .fill(followSuffix);
    await expect(readerPage.getByText(projectName)).toBeVisible();
    await testInfo.attach("discover-following.png", {
      body: await readerPage.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await readerContext.close();
});
