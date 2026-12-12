import { expect, test, type Page } from "@playwright/test";

const suffix = Date.now().toString(36);

function account(name: string) {
  return {
    displayName: `History ${name}`,
    username: `hist_${name}_${suffix}`,
    email: `hist.${name}.${suffix}@example.test`,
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

async function csrfToken(page: Page) {
  await page.request.get("/api/v1/auth/csrf");
  const cookie = (await page.context().cookies()).find(
    (entry) => entry.name === "XSRF-TOKEN",
  );
  if (!cookie) throw new Error("Missing XSRF-TOKEN cookie");
  return cookie.value;
}

test("browses own execution history with immutable snapshots, retention expiration, and account isolation", async ({
  browser,
  page,
}, testInfo) => {
  const owner = account("owner");
  const stranger = account("other");
  let detailPath = "";

  await test.step("Create a scenario, run and stop it, then edit the scenario afterwards", async () => {
    await register(page, owner);
    const projectRes = await page.request.post("/api/v1/projects", {
      data: { name: "History Lab", description: "Snapshot test" },
      headers: { "X-XSRF-TOKEN": await csrfToken(page) },
    });
    expect(projectRes.status()).toBe(201);
    const project = (await projectRes.json()) as { id: number };

    const scenarioRes = await page.request.post(
      `/api/v1/projects/${project.id}/scenarios`,
      {
        data: { name: "Original Checkout", description: "" },
        headers: { "X-XSRF-TOKEN": await csrfToken(page) },
      },
    );
    expect(scenarioRes.status()).toBe(201);
    const scenario = (await scenarioRes.json()) as { id: number };

    const apiKey = crypto.randomUUID();
    const graphRes = await page.request.put(
      `/api/v1/projects/${project.id}/scenarios/${scenario.id}/graph`,
      {
        data: {
          revision: 1,
          components: [
            {
              key: apiKey,
              templateKey: "http-service",
              name: "checkout-api",
              position: { x: 80, y: 120 },
              profile: "STATELESS",
              parameters: {
                responseDelayMs: 25,
                responseJitterMs: 0,
                maxConcurrentRequests: 20,
                errorRatePercent: 0,
              },
            },
          ],
          connections: [],
          workload: null,
        },
        headers: { "X-XSRF-TOKEN": await csrfToken(page) },
      },
    );
    expect(graphRes.status()).toBe(200);

    const runRes = await page.request.post(
      `/api/v1/projects/${project.id}/scenarios/${scenario.id}/executions`,
      {
        data: { revision: 2 },
        headers: { "X-XSRF-TOKEN": await csrfToken(page) },
      },
    );
    expect(runRes.status()).toBe(202);
    const execution = (await runRes.json()) as { id: number };

    const stopRes = await page.request.post(
      `/api/v1/projects/${project.id}/scenarios/${scenario.id}/executions/${execution.id}/stop`,
      { headers: { "X-XSRF-TOKEN": await csrfToken(page) } },
    );
    expect(stopRes.status()).toBe(202);

    // Wait for the reconciler to release the stopped execution.
    await expect
      .poll(
        async () => {
          const current = await page.request.get(
            `/api/v1/projects/${project.id}/scenarios/${scenario.id}/executions/${execution.id}`,
          );
          const body = (await current.json()) as { phase: string };
          return body.phase;
        },
        { timeout: 30_000 },
      )
      .toBe("RELEASED");

    // Rename the scenario and clear its canvas after the execution finished.
    const renameRes = await page.request.put(
      `/api/v1/projects/${project.id}/scenarios/${scenario.id}`,
      {
        data: { name: "Mutated Scenario", description: "Edited after run" },
        headers: { "X-XSRF-TOKEN": await csrfToken(page) },
      },
    );
    expect(renameRes.status()).toBe(200);
    const wipeRes = await page.request.put(
      `/api/v1/projects/${project.id}/scenarios/${scenario.id}/graph`,
      {
        data: { revision: 2, components: [], connections: [], workload: null },
        headers: { "X-XSRF-TOKEN": await csrfToken(page) },
      },
    );
    expect(wipeRes.status()).toBe(200);

    detailPath = `/projects/${project.id}/scenarios/${scenario.id}/executions/${execution.id}`;
  });

  await test.step("Browse history and verify frozen design survives edits", async () => {
    await page.getByRole("link", { name: "Open your projects" }).click();
    await expect(page).toHaveURL("/projects");
    await page.getByRole("link", { name: "History", exact: true }).click();
    await expect(page).toHaveURL("/history");
    await expect(
      page.getByRole("heading", { name: "Execution history" }),
    ).toBeVisible();
    await expect(page.getByText("Original Checkout")).toBeVisible();
    await expect(page.getByText("Stopped by you")).toBeVisible();

    await page.getByRole("link", { name: "Inspect" }).click();
    await expect(page).toHaveURL(detailPath);
    await expect(
      page.getByRole("heading", { level: 1, name: "Original Checkout" }),
    ).toBeVisible();
    await expect(page.getByText("checkout-api")).toBeVisible();
    await expect(page.getByText("Run reserved the scenario")).toBeVisible();
    await expect(
      page.getByText("No logs were collected for this execution."),
    ).toBeVisible();

    await testInfo.attach("history-detail-before-purge.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Advance retention evaluation and confirm expired events vs preserved snapshot", async () => {
    // At +8 days: logs were never collected (must stay never collected), events still available.
    const day8 = await page.request.post(
      "/api/v1/test-harness/retention/purge?advanceDays=8",
      { headers: { "X-XSRF-TOKEN": await csrfToken(page) } },
    );
    expect(day8.status()).toBe(200);
    await page.reload();
    await expect(page.getByText("Run reserved the scenario")).toBeVisible();
    await expect(
      page.getByText("No logs were collected for this execution."),
    ).toBeVisible();

    // At +31 days: events expire while summary and frozen design snapshot stay intact.
    const day31 = await page.request.post(
      "/api/v1/test-harness/retention/purge?advanceDays=31",
      { headers: { "X-XSRF-TOKEN": await csrfToken(page) } },
    );
    expect(day31.status()).toBe(200);
    await page.reload();
    await expect(page.getByText("Events expired")).toBeVisible();
    await expect(page.getByText("Status expired")).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: "Original Checkout" }),
    ).toBeVisible();
    await expect(page.getByText("checkout-api")).toBeVisible();

    await testInfo.attach("history-detail-after-purge.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Another account cannot view this history or detail", async () => {
    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    try {
      await register(otherPage, stranger);
      await otherPage.goto("/history");
      await expect(otherPage.getByText("No executions yet")).toBeVisible();

      await otherPage.goto(detailPath);
      await expect(
        otherPage.getByRole("heading", { name: "Execution not found" }),
      ).toBeVisible();
    } finally {
      await otherContext.close();
    }
  });
});
