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
  await expect(page).toHaveURL("/account/verify-email");
  await page.getByRole("link", { name: "Verify later" }).click();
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

// The scenario was renamed and emptied after the run, which keeps what it had.
async function expectFrozenDesign(page: Page) {
  await expect(
    page.getByRole("heading", { level: 1, name: "Mutated Scenario" }),
  ).toBeVisible();
  await expect(
    page.getByText("The scenario was called Original Checkout then."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^checkout-api/ }).first(),
  ).toBeVisible();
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

    // Run opens the live view, and the run is not history until it is stopped.
    const scenarioPath = `/projects/${project.id}/scenarios/${scenario.id}`;
    await page.goto(scenarioPath);
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(page).toHaveURL(`${scenarioPath}/live`);
    await expect(
      page.getByRole("button", { name: /^checkout-api/ }).first(),
    ).toBeVisible();
    const currentRes = await page.request.get(
      `/api/v1${scenarioPath}/executions/current`,
    );
    const execution = (await currentRes.json()) as { id: number };
    await page.getByRole("link", { name: "Runs", exact: true }).click();
    await expect(page).toHaveURL(`${scenarioPath}/live`);
    await testInfo.attach("live-run.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.getByRole("button", { name: "Stop run", exact: true }).click();
    await expect(page).toHaveURL(`${scenarioPath}/executions/${execution.id}`, {
      timeout: 30_000,
    });
    await expect(
      page.getByRole("link", { name: "Live", exact: true }),
    ).toHaveCount(0);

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

  await test.step("Open the last run of the scenario and verify frozen design survives edits", async () => {
    await page.goto(detailPath.replace(/\/\d+$/, ""));
    await expect(page.getByText("Stopped by you").first()).toBeVisible();
    await expectFrozenDesign(page);
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "What happened" }).click();
    await expect(page.getByText("Run reserved the scenario")).toBeVisible();
    await page.getByRole("checkbox", { name: "With logs" }).check();
    await expect(
      page.getByText("No logs were collected in this run."),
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
    await page.getByRole("button", { name: "What happened" }).click();
    await expect(page.getByText("Run reserved the scenario")).toBeVisible();
    await page.getByRole("checkbox", { name: "With logs" }).check();
    await expect(
      page.getByText("No logs were collected in this run."),
    ).toBeVisible();

    // At +31 days: events expire while summary and frozen design snapshot stay intact.
    const day31 = await page.request.post(
      "/api/v1/test-harness/retention/purge?advanceDays=31",
      { headers: { "X-XSRF-TOKEN": await csrfToken(page) } },
    );
    expect(day31.status()).toBe(200);
    await page.reload();
    await expectFrozenDesign(page);
    await page.getByRole("button", { name: "Report", exact: true }).click();
    await expect(page.getByText("Status expired").first()).toBeVisible();
    await expect(
      page.getByText("Events are kept 30 days, and these are gone."),
    ).toBeVisible();

    await testInfo.attach("history-detail-after-purge.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Reach the run from its scenario and go back to the design", async () => {
    const scenarioPath = detailPath.replace(/\/executions\/\d+$/, "");
    await page.goto(scenarioPath);
    await page.getByRole("link", { name: "Runs", exact: true }).click();
    await expect(page).toHaveURL(detailPath);
    await page.getByRole("button", { name: "Show the runs" }).click();
    await expect(
      page
        .getByRole("navigation", { name: "Runs of this scenario" })
        .getByRole("link", { name: /Stopped by you/ }),
    ).toHaveAttribute("aria-current", "page");
    await page.getByRole("button", { name: "Failed", exact: true }).click();
    await expect(
      page.getByText("No run of this scenario has failed."),
    ).toBeVisible();
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await expect(page).toHaveURL(scenarioPath);
  });

  await test.step("Another account cannot view this run", async () => {
    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    try {
      await register(otherPage, stranger);
      await otherPage.goto(detailPath);
      await expect(
        otherPage.getByRole("heading", { name: "Execution not found" }),
      ).toBeVisible();
    } finally {
      await otherContext.close();
    }
  });
});
