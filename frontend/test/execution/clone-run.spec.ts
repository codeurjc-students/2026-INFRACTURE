import { expect } from "@playwright/test";
import {
  experimentResources,
  openEvents,
  openPiece,
  piece,
  post,
  register,
  run,
  status,
  test,
} from "./support";

test("clones a public scenario into a new private project and runs it on Docker", async ({
  browser,
  page,
}, testInfo) => {
  let publicProjectId = 0;
  let publicScenarioId = 0;

  await test.step("Author creates and publishes a runnable HTTP Service scenario", async () => {
    await register(page, "author");
    const project = await post(page, "/api/v1/projects", "Public Run Lab");
    publicProjectId = project.id;
    const scenario = await post(
      page,
      `/api/v1/projects/${publicProjectId}/scenarios`,
      "Stateless Public",
    );
    publicScenarioId = scenario.id;

    await page.goto(
      `/projects/${publicProjectId}/scenarios/${publicScenarioId}`,
    );
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();

    const csrf = (await page.context().cookies()).find(
      (c) => c.name === "XSRF-TOKEN",
    )!.value;
    const publish = await page.request.put(
      `/api/v1/projects/${publicProjectId}/visibility`,
      {
        data: { visibility: "PUBLIC" },
        headers: { "X-XSRF-TOKEN": csrf },
      },
    );
    expect(publish.status()).toBe(200);
  });

  const clonerContext = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  const clonerPage = await clonerContext.newPage();

  try {
    await test.step("Second user clones the public scenario into a new private project", async () => {
      await register(clonerPage, "cloner");
      await clonerPage.goto(
        `/discover/${publicProjectId}/scenarios/${publicScenarioId}`,
      );
      await clonerPage
        .getByRole("button", { name: "Clone Stateless Public" })
        .click();
      const dialog = clonerPage.getByRole("dialog", { name: "Clone scenario" });
      await dialog.getByLabel("Project name").fill("Cloned Run Project");
      await dialog.getByRole("button", { name: "Clone" }).click();

      await expect(clonerPage).toHaveURL(/\/projects\/\d+\/scenarios\/\d+$/);
      await expect(
        clonerPage.getByRole("heading", { level: 1, name: "Stateless Public" }),
      ).toBeVisible();
    });

    await test.step("Runs the cloned scenario on Docker, sees it healthy and answering, and stops it cleanly", async () => {
      await run(clonerPage);
      await expect(status(clonerPage)).toHaveText("Running", {
        timeout: 180_000,
      });
      await expect(piece(clonerPage, "HTTP Service")).toContainText("Healthy");
      await openPiece(clonerPage, "HTTP Service");
      await expect(await openEvents(clonerPage)).toContainText(
        '"component":"HTTP Service"',
        { timeout: 30_000 },
      );
      expect(experimentResources().length).toBeGreaterThan(0);

      await testInfo.attach("cloned-running.png", {
        body: await clonerPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });

      await clonerPage
        .getByRole("button", { name: "Stop run", exact: true })
        .click();
      await expect(clonerPage).toHaveURL(/\/executions\/\d+$/, {
        timeout: 120_000,
      });
      await expect(
        clonerPage.getByText("Stopped by you").first(),
      ).toBeVisible();
      expect(experimentResources()).toHaveLength(0);
    });
  } finally {
    await clonerContext.close();
  }
});
