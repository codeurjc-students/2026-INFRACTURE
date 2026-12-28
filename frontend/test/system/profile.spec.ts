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
