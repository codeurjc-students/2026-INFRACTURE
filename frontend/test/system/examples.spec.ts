import { expect, test } from "@playwright/test";

// This stack starts with the examples off; test/execution/examples.spec.ts covers them on.
test("starts without examples and keeps registration and the catalogue usable", async ({
  page,
}) => {
  const suffix = Date.now().toString(36);

  await page.goto("/users/marta");
  await expect(
    page.getByRole("heading", { name: "Profile not found" }),
  ).toBeVisible();
  await page.goto("/discover?q=Complete+platform");
  await expect(
    page.getByRole("heading", { name: "No matching public projects" }),
  ).toBeVisible();

  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill("Marta");
  await page.getByLabel("Username", { exact: true }).fill(`marta_${suffix}`);
  await page
    .getByLabel("Email", { exact: true })
    .fill(`marta.${suffix}@example.test`);
  await page
    .getByLabel("Password", { exact: true })
    .fill("A secure browser password 2026!");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/account/verify-email");

  const templates = await page.request.get("/api/v1/component-templates");
  expect(await templates.json()).toMatchObject({
    content: expect.arrayContaining([
      expect.objectContaining({ name: "Load Balancer" }),
    ]),
  });
});
