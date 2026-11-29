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
    await expect(page).toHaveURL("/");

    // Upload avatar via own account page.
    await page.goto("/account");
    await page.locator('input[type="file"]').setInputFiles({
      name: "avatar.png",
      mimeType: "image/png",
      buffer: SQUARE_PNG,
    });
    await page.getByRole("button", { name: "Save photo" }).click();
    await expect(page.getByText("Photo saved")).toBeVisible();

    // Ordinary user cannot see Admin link and gets access denied on /admin/accounts and direct API calls.
    await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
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
      await adminPage.getByRole("link", { name: "Admin", exact: true }).click();
      await expect(adminPage).toHaveURL("/admin/accounts");
      await expect(
        adminPage.getByRole("heading", { name: "Account administration" }),
      ).toBeVisible();

      await adminPage.getByLabel("Search accounts").fill(member.username);
      await expect(adminPage).toHaveURL(new RegExp(`q=${member.username}`));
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
    await expect(page.getByText("Moderated Member")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Upload photo" }),
    ).toBeVisible();
  });
});
