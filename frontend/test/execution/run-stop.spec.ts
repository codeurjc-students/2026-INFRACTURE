import { expect, type Page } from "@playwright/test";
import {
  canvasNode,
  connect,
  containers,
  DEMO_APP,
  docker,
  experimentResources,
  fitView,
  inspector,
  INSTANCE_LABEL,
  loadContainers,
  PASSWORD,
  platformSql,
  post,
  register,
  removeQuietly,
  select,
  status,
  suffix,
  test,
  waitForRequests,
} from "./support";

test("runs an HTTP Service from the canvas, watches it and stops it", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`${name}.png`),
      fullPage: true,
    });

  await test.step("Save a scenario with one stateless HTTP Service", async () => {
    await register(page);
    const project = await post(page, "/api/v1/projects", "Run lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Stateless",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await inspector(page).getByLabel("Name").fill("orders-api");
    // Run would save these changes first; this step saves them by hand.
    await expect(page.getByRole("button", { name: "Run" })).toHaveAttribute(
      "title",
      "Save your changes and run them",
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await shot("1-saved");
  });

  await test.step("Run it and see it start, become healthy and answer", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(status(page)).toHaveText(/Reserved|Starting/);
    await expect(
      page.getByText("Read-only", { exact: true }),
    ).toBeVisible();
    await shot("2-starting");

    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    const node = page
      .locator(".react-flow__node")
      .filter({ hasText: "orders-api" });
    await expect(node.getByText("Healthy")).toBeVisible();
    await node.getByText("orders-api").click();
    await expect(
      inspector(page).getByRole("figure", { name: "Response" }),
    ).toContainText('"component":"orders-api"', { timeout: 30_000 });
    await shot("3-running");
  });

  await test.step("Nothing can be edited while it runs", async () => {
    await expect(
      page.getByRole("button", { name: "Add HTTP Service" }),
    ).toBeDisabled();
    await expect(inspector(page).getByLabel("Name")).toBeDisabled();
    expect(experimentResources().length).toBeGreaterThan(0);
  });

  await test.step("Follow what happens and what the service prints in Activity", async () => {
    await page.getByRole("button", { name: "Activity" }).click();
    const activity = page.getByRole("region", { name: "Activity" });
    await expect(activity.getByRole("status")).toHaveText("Live");
    const events = activity.getByRole("list", { name: "Events" });
    await expect(events).toContainText("Every component is healthy");
    await expect(
      events.getByRole("listitem").filter({ hasText: "orders-api" }).first(),
    ).toBeVisible();
    // The demo app's own Spring Boot log, read from Docker and shown as it was printed.
    await expect(events).toContainText("Started DemoApplication", {
      timeout: 30_000,
    });
    await shot("3b-activity");
  });

  await test.step("Stop it and check that nothing is left in Docker", async () => {
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(page.getByRole("button", { name: "Stopping…" })).toBeVisible();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    await expect(
      page
        .getByRole("region", { name: "Activity" })
        .getByRole("list", { name: "Events" }),
    ).toContainText("Cleanup finished");
    await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Add HTTP Service" }),
    ).toBeEnabled();
    expect(experimentResources()).toEqual([]);
    await shot("4-completed");
  });
});

test("runs an HTTP DATABASE_CRUD service on its own temporary PostgreSQL and removes it on Stop", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`database-${name}.png`),
      fullPage: true,
    });
  const node = (name: string) => canvasNode(page, name);

  await test.step("Save a DATABASE_CRUD service connected to a PostgreSQL", async () => {
    await register(page, "database");
    const project = await post(page, "/api/v1/projects", "Database lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "CRUD",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await inspector(page).getByLabel("Name").fill("orders-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "DATABASE_CRUD" }).click();
    await page.getByRole("button", { name: "Add PostgreSQL" }).click();
    await fitView(page);
    await connect(page, "orders-api", "database", "Database", "PostgreSQL");
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await inspector(page).getByRole("button", { name: "Add load" }).click();
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "REPEATED_READ" }).click();
    await inspector(page).getByLabel("Target").click();
    await page.getByRole("option", { name: "orders-api" }).click();
    await inspector(page).getByLabel("Requests per second").fill("5");
    await inspector(page).getByLabel("Virtual users").fill("2");
    await inspector(page).getByLabel("Duration").fill("120");
    await inspector(page).getByLabel("Dataset size").fill("5");
    await inspector(page).getByLabel("Random seed").fill("42");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await shot("1-saved");
  });

  await test.step("Run it: PostgreSQL gets healthy and the service answers with the items it read", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    await expect(node("PostgreSQL").getByText("Healthy")).toBeVisible();
    await expect(node("orders-api").getByText("Healthy")).toBeVisible();
    await select(page, "orders-api");
    const response = inspector(page).getByRole("figure", { name: "Response" });
    await expect(response).toContainText('"mode":"DATABASE_CRUD"', {
      timeout: 30_000,
    });
    await expect(response).toContainText('"items":100');
    await shot("2-running");
  });

  await test.step("Read and create items through the service; the data lives only in the experiment", async () => {
    const [service] = containers(DEMO_APP);
    const [database] = containers("postgres:18.7-alpine");
    expect(
      docker("exec", service, "wget", "-qO-", "http://127.0.0.1:8080/items/7"),
    ).toContain('"name":"item-007"');
    expect(
      docker(
        "exec",
        service,
        "wget",
        "-qO-",
        "--header",
        "Content-Type: application/json",
        "--post-data",
        '{"name":"browser crate","quantity":3}',
        "http://127.0.0.1:8080/items",
      ),
    ).toContain('"name":"browser crate"');
    expect(
      docker(
        "exec",
        database,
        "sh",
        "-c",
        'PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -U app -d app -tAc ' +
          "\"select quantity from items where name = 'browser crate'\"",
      ),
    ).toBe("3");
    // In memory, not in a volume, and the platform's own database never got the table.
    expect(
      docker("container", "inspect", "-f", "{{len .Mounts}}", database),
    ).toBe("0");
    expect(
      platformSql("select to_regclass('items') is null"),
    ).toBe("t");
  });

  await test.step("See the service's Prometheus counters from the REPEATED_READ traffic in the inspector", async () => {
    const counters = inspector(page).getByRole("figure", { name: "Counters" });
    const value = (label: string) =>
      counters.locator("div", { hasText: label }).locator("dd");
    await expect(value("Requests")).toHaveText(
      /^[1-9][\d,]*(\.\d+)?( · .+\/s)?$/,
      { timeout: 30_000 },
    );
    await expect(value("Database queries")).toHaveText(
      /^[1-9][\d,]*(\.\d+)?( · .+\/s)?$/,
      { timeout: 30_000 },
    );
    await expect(value("Errors")).toHaveText(/^0( · 0\/s)?$/);
    await shot("2b-counters");
  });

  await test.step("Stop it: the REPEATED_READ summary is kept and everything is gone", async () => {
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    await page.getByRole("button", { name: "Load", exact: true }).click();
    const executed = inspector(page).getByLabel("Executed load");
    await expect(
      executed.locator("div", { hasText: /^profile/ }).locator("dd"),
    ).toHaveText("REPEATED_READ");
    await expect(
      executed.locator("div", { hasText: /^datasetSize/ }).locator("dd"),
    ).toHaveText("5");
    await expect(
      executed.locator("div", { hasText: /^seed/ }).locator("dd"),
    ).toHaveText("42");
    const summary = inspector(page).getByLabel("Load summary");
    const requests = Number(
      (await summary
        .locator("div", { hasText: /^requests/ })
        .locator("dd")
        .textContent()) ?? "0",
    );
    expect(requests).toBeGreaterThan(0);
    await expect(
      summary.locator("div", { hasText: /^failed/ }).locator("dd"),
    ).toHaveText("0");
    expect(loadContainers()).toEqual([]);
    expect(experimentResources()).toEqual([]);
    await shot("3-completed");
  });
});

test("sends real traffic with a constant load, stops it first and keeps its summary", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`load-${name}.png`),
      fullPage: true,
    });

  await test.step("Save a scenario with an HTTP Service and a low constant load", async () => {
    await register(page, "loader");
    const project = await post(page, "/api/v1/projects", "Load lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Constant load",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await inspector(page).getByLabel("Name").fill("orders-api");
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await inspector(page).getByRole("button", { name: "Add load" }).click();
    await inspector(page).getByLabel("Target").click();
    await page.getByRole("option", { name: "orders-api" }).click();
    await inspector(page).getByLabel("Requests per second").fill("5");
    await inspector(page).getByLabel("Virtual users").fill("2");
    await inspector(page).getByLabel("Duration").fill("120");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("group", { name: /receives the load at 5 req\/s/ }),
    ).toBeVisible();
    await shot("1-saved");
  });

  await test.step("Run it: k6 starts once the service is healthy and sends traffic", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    await expect(inspector(page).getByText("Sending traffic")).toBeVisible();
    expect(loadContainers()).toHaveLength(1);
    // k6's own requests, beyond the one the platform sends to show the response.
    await waitForRequests(10);
    await shot("2-sending");
  });

  await test.step("Stop it: the summary counts real requests and nothing is left", async () => {
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    await expect(inspector(page).getByText("Stopped early")).toBeVisible();
    const summary = inspector(page).getByLabel("Load summary");
    const requests = Number(
      (await summary
        .locator("div", { hasText: /^requests/ })
        .locator("dd")
        .textContent()) ?? "0",
    );
    expect(requests).toBeGreaterThan(0);
    await expect(
      summary.locator("div", { hasText: /^failed/ }).locator("dd"),
    ).toHaveText("0");
    expect(loadContainers()).toEqual([]);
    expect(experimentResources()).toEqual([]);
    await shot("3-summary");
  });
});

test("charts the real CPU and memory of every component under the canvas, live and after Stop", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`metrics-${name}.png`),
      fullPage: true,
    });
  const metrics = page.getByRole("region", { name: "CPU and memory" });
  const toggle = metrics.getByRole("button", { name: "CPU and memory" });
  const rows = metrics.getByRole("list", { name: "Components" });
  const ordersCpu = metrics.getByRole("figure", {
    name: "orders-api CPU, percent of one core",
  });
  const ordersMemory = metrics.getByRole("figure", {
    name: "orders-api memory, MiB",
  });
  const usersMemory = metrics.getByRole("figure", {
    name: "users-api memory, MiB",
  });

  await test.step("Run a scenario with two HTTP Services", async () => {
    await register(page, "metrics");
    const project = await post(page, "/api/v1/projects", "Metrics lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Two services",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    await expect(metrics).toHaveCount(0);
    for (const name of ["orders-api", "users-api"]) {
      await page.getByRole("button", { name: "Add HTTP Service" }).click();
      await inspector(page).getByLabel("Name").fill(name);
    }
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Run" }).click();
    // Run opens the panel under the canvas.
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
  });

  await test.step("See every component's real samples at once", async () => {
    await expect(ordersCpu).toContainText(/Latest \d+(\.\d+)?%/, {
      timeout: 30_000,
    });
    await expect(ordersCpu).toContainText("Limit 50%");
    await expect(ordersMemory).toContainText(/Latest [1-9]\d*(\.\d+)? MiB/);
    await expect(ordersMemory).toContainText("Limit 384 MiB");
    await expect(usersMemory).toContainText(/Latest [1-9]\d*(\.\d+)? MiB/);
    await expect(metrics).toContainText("Live · every 5 s");
    await expect(metrics).toContainText("2 components");
    // Two real readings at different moments draw a line over time.
    await expect(ordersCpu.locator("path.recharts-line-curve")).toHaveAttribute(
      "d",
      /^M[^L]+[LC]/,
      { timeout: 20_000 },
    );
    await shot("1-live");
  });

  await test.step("Fold the panel and open it again", async () => {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(rows).toBeHidden();
    await shot("2-folded");
    await toggle.click();
    await expect(rows).toBeVisible();
  });

  await test.step("Keep the series after Stop and after reloading", async () => {
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    await expect(ordersMemory).toContainText(/Latest/);
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(ordersCpu).toContainText(/Latest/);
    await expect(usersMemory).toContainText(/Latest/);
    await expect(metrics).toContainText("Docker stats · every 5 s");
    expect(experimentResources()).toEqual([]);
    await shot("3-after-stop");
  });
});

async function savedStatelessScenario(page: Page, user: string) {
  await register(page, user);
  const project = await post(page, "/api/v1/projects", "Recovery lab");
  const scenario = await post(
    page,
    `/api/v1/projects/${project.id}/scenarios`,
    "Stateless",
  );
  const path = `/api/v1/projects/${project.id}/scenarios/${scenario.id}`;
  await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
  await page.getByRole("button", { name: "Add HTTP Service" }).click();
  await inspector(page).getByLabel("Name").fill("orders-api");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Saved", exact: true }),
  ).toBeVisible();
  return path;
}

test("stops an experiment that is still starting and leaves nothing behind", async ({
  page,
}, testInfo) => {
  await savedStatelessScenario(page, "starter");

  await page.getByRole("button", { name: "Run" }).click();
  await expect(status(page)).toHaveText("Starting", { timeout: 30_000 });
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: "Stopping…" })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("startup-1-stopping.png"),
    fullPage: true,
  });

  await expect(status(page)).toHaveText("Completed", { timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
  expect(experimentResources()).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("startup-2-completed.png"),
    fullPage: true,
  });
});

test("runs the revision this tab saves and locks another tab without losing its work", async ({
  page,
}, testInfo) => {
  const path = await savedStatelessScenario(page, "tabs");
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByText("orders-api").click();
  await inspector(other).getByLabel("Name").fill("orders-other-tab");

  await test.step("Run saves this tab's change and runs exactly that revision", async () => {
    await page.bringToFront();
    await inspector(page).getByLabel("Name").fill("orders-v2");
    await page.getByRole("button", { name: "Run" }).click();
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    const graph = await (await page.request.get(`${path}/graph`)).json();
    const execution = await (
      await page.request.get(`${path}/executions/current`)
    ).json();
    expect(graph.revision).toBe(3);
    expect(execution.scenarioRevision).toBe(3);
    expect(
      execution.components.map((node: { name: string }) => node.name),
    ).toEqual(["orders-v2"]);
  });

  await test.step("The other tab keeps its change in the browser and turns read-only", async () => {
    await other.bringToFront();
    await other.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      other.getByText("Read-only", { exact: true }),
    ).toBeVisible();
    await expect(
      other.getByText("You have unsaved changes from earlier"),
    ).toBeVisible();
    await expect(
      other.getByRole("button", { name: "Restore", exact: true }),
    ).toBeDisabled();
    await expect(other.getByText("orders-v2")).toBeVisible();
    await expect(
      other.getByText("This scenario was saved somewhere else"),
    ).toBeHidden();
    await other.screenshot({
      path: testInfo.outputPath("tabs-1-other-tab-locked.png"),
      fullPage: true,
    });
  });

  await test.step("After Stop both tabs unlock and nothing is left in Docker", async () => {
    await page.bringToFront();
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    await expect(
      other.getByRole("button", { name: "Restore", exact: true }),
    ).toBeEnabled({ timeout: 10_000 });
    expect(experimentResources()).toEqual([]);
  });
});

// A volume of the experiment that a container of someone else uses cannot be removed, so the cleanup
// fails for real. Once that container goes, Retry cleanup removes the rest.
test("keeps Run blocked while a cleanup fails and finishes it with Retry cleanup", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`cleanup-${name}.png`),
      fullPage: true,
    });
  const bystander = `infracture-bystander-${suffix}`;
  let volume = "";

  try {
    await test.step("Run a scenario and let another container use one of its volumes", async () => {
      const scenario = await savedStatelessScenario(page, "cleaner");
      await page.getByRole("button", { name: "Run" }).click();
      await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
      const current = await page.request.get(`${scenario}/executions/current`);
      const { id } = await current.json();
      volume = docker(
        "volume",
        "create",
        "--label",
        "io.infracture.instance=e2e",
        "--label",
        `io.infracture.execution=${id}`,
      );
      docker(
        "container",
        "run",
        "-d",
        "--name",
        bystander,
        "-v",
        `${volume}:/data`,
        "busybox:1.37",
        "sleep",
        "600",
      );
    });

    await test.step("Stop: the cleanup fails, retries on its own and then waits", async () => {
      await page.getByRole("button", { name: "Stop" }).click();
      await expect(
        page.getByText("The cleanup failed, trying again"),
      ).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText("The cleanup could not finish")).toBeVisible({
        timeout: 120_000,
      });
      await expect(status(page)).toHaveText("Cleanup failed");
      await expect(page.getByText(/docker volume rm failed/)).toBeVisible();
      await expect(page.getByRole("button", { name: "Run" })).not.toBeVisible();
      await expect(
        page.getByRole("button", { name: "Add HTTP Service" }),
      ).toBeDisabled();
      expect(
        docker("container", "inspect", "-f", "{{.State.Running}}", bystander),
      ).toBe("true");
      await shot("1-failed");
    });

    await test.step("Free the volume and retry: the experiment ends as stopped, not failed", async () => {
      docker("container", "rm", "-f", bystander);
      await page.getByRole("button", { name: "Retry cleanup" }).click();
      await expect(status(page)).toHaveText("Completed", { timeout: 60_000 });
      await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
      expect(experimentResources()).toEqual([]);
      await shot("2-completed");
    });
  } finally {
    // Gone already when the test passed.
    removeQuietly("container", bystander);
    if (volume) removeQuietly("volume", volume);
  }
});

// The same stuck volume, but the owner deletes the running scenario and then its project instead of pressing
// Stop, and the backend restarts before the cleanup can finish.
test("deletes a running scenario and its project through a failed cleanup and a backend restart", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`delete-${name}.png`),
      fullPage: true,
    });
  const bystander = `infracture-delete-bystander-${suffix}`;
  let volume = "";
  let projectPath = "";
  let projectId = "";
  let scenarioId = "";

  try {
    await test.step("Run the cover scenario twice and let another container use a volume of the second run", async () => {
      const scenario = await savedStatelessScenario(page, "remover");
      [, projectId, scenarioId] = /projects\/(\d+)\/scenarios\/(\d+)$/.exec(
        scenario,
      )!;
      projectPath = `/projects/${projectId}`;
      await post(page, "/api/v1/projects", "Kept lab");
      await post(page, `/api/v1${projectPath}/scenarios`, "Second");
      await page.getByRole("button", { name: "Run" }).click();
      await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
      await page.getByRole("button", { name: "Stop" }).click();
      await expect(status(page)).toHaveText("Completed", { timeout: 60_000 });
      await page.getByRole("button", { name: "Run" }).click();
      await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
      const { id } = await (
        await page.request.get(`${scenario}/executions/current`)
      ).json();
      volume = docker(
        "volume",
        "create",
        "--label",
        "io.infracture.instance=e2e",
        "--label",
        `io.infracture.execution=${id}`,
      );
      docker(
        "container",
        "run",
        "-d",
        "--name",
        bystander,
        "-v",
        `${volume}:/data`,
        "busybox:1.37",
        "sleep",
        "600",
      );
    });

    const scenarios = page.getByRole("region", { name: "Scenarios" });
    await test.step("Delete the scenario: it leaves the list, the cover changes and the failed cleanup is explained", async () => {
      await page.goto(projectPath);
      await page
        .getByRole("button", { name: "More options for Stateless" })
        .click();
      await page.getByRole("menuitem", { name: "Delete scenario…" }).click();
      await page.getByRole("button", { name: "Confirm deletion" }).click();
      await expect(scenarios.getByText("Deleting Stateless…")).toBeVisible();
      await expect(
        scenarios.getByRole("list").getByRole("link"),
      ).toHaveText([/Second/]);
      await shot("1-deleting");
      await page
        .getByRole("button", { name: "More options for Second" })
        .click();
      await expect(
        page.getByRole("menuitemcheckbox", { name: "This is the cover" }),
      ).toBeChecked();
      await page.keyboard.press("Escape");
      await expect(
        scenarios.getByText(/^Stateless is not deleted yet: docker volume rm/),
      ).toBeVisible({ timeout: 180_000 });
      await shot("2-failed");
    });

    const projects = page
      .getByRole("list", { name: "Your projects" })
      .getByRole("listitem");
    await test.step("Delete the project too: it leaves the list and the cleanup starts again", async () => {
      await page
        .getByRole("button", { name: "More options for Recovery lab" })
        .click();
      await page.getByRole("menuitem", { name: "Delete project…" }).click();
      await page.getByRole("button", { name: "Confirm deletion" }).click();
      await expect(page).toHaveURL("/projects");
      await expect(page.getByText("Deleting Recovery lab…")).toBeVisible();
      await expect(projects).toHaveText([/Kept lab/]);
      await expect(
        page.getByText(/^Recovery lab is not deleted yet: docker volume rm/),
      ).toBeVisible({ timeout: 180_000 });
      await shot("3-project-failed");
    });

    await test.step("Retry and restart the backend meanwhile: the deletion is still pending", async () => {
      await page
        .getByRole("button", { name: "Retry deleting Recovery lab" })
        .click();
      await expect(page.getByText("Deleting Recovery lab…")).toBeVisible();
      docker("restart", "infracture-backend");
      await expect
        .poll(
          () =>
            page.request
              .get("http://127.0.0.1:8080/actuator/health", { timeout: 5_000 })
              .then((response) => response.status())
              .catch(() => 0),
          { timeout: 180_000, intervals: [2_000] },
        )
        .toBe(200);
      await page.goto("/login");
      await page
        .getByLabel("Email", { exact: true })
        .fill(`remover.${suffix}@example.test`);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL("/");
      await page.goto("/projects");
      await expect(page.getByText("Deleting Recovery lab…")).toBeVisible();
    });

    await test.step("Free the volume: project, history and containers go on their own", async () => {
      docker("container", "rm", "-f", bystander);
      await expect(page.getByText("Deleted Recovery lab.")).toBeVisible({
        timeout: 60_000,
      });
      expect(experimentResources()).toEqual([]);
      expect(
        platformSql(
          `SELECT (SELECT count(*) FROM projects WHERE id = ${projectId})
                + (SELECT count(*) FROM scenarios WHERE project_id = ${projectId})
                + (SELECT count(*) FROM executions WHERE scenario_id = ${scenarioId})`,
        ),
      ).toBe("0");
      await expect(projects).toHaveText([/Kept lab/]);
      await shot("4-deleted");
    });
  } finally {
    // Gone already when the test passed.
    removeQuietly("container", bystander);
    if (volume) removeQuietly("volume", volume);
  }
});

test("admin deletes a published, running account through a failed cleanup and a backend restart", async ({
  browser,
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`delete-account-${name}.png`),
      fullPage: true,
    });
  const bystander = `infracture-acct-del-bystander-${suffix}`;
  const adminEmail = "e2e.admin@example.test";
  const adminPassword = "A disposable e2e admin password 2026!";
  const victimUsername = `doomed_${suffix}`;
  let volume = "";
  let victimId = 0;
  let projectId = "";
  let scenarioId = "";

  const keeperContext = await browser.newContext();
  const keeperPage = await keeperContext.newPage();
  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();

  try {
    await test.step("Prepare keeper account and published, running victim account with a held volume", async () => {
      await register(keeperPage, "acct_keeper");
      await post(keeperPage, "/api/v1/projects", "Keeper lab");

      const scenario = await savedStatelessScenario(page, "doomed");
      [, projectId, scenarioId] = /projects\/(\d+)\/scenarios\/(\d+)$/.exec(
        scenario,
      )!;
      const me = (await (
        await page.request.get("/api/v1/users/me")
      ).json()) as { id: number };
      victimId = me.id;
      const xsrf = (await page.context().cookies()).find(
        (cookie) => cookie.name === "XSRF-TOKEN",
      )!.value;
      const pubResp = await page.request.put(
        `/api/v1/projects/${projectId}/visibility`,
        {
          headers: { "X-XSRF-TOKEN": xsrf },
          data: { visibility: "PUBLIC" },
        },
      );
      expect(pubResp.status()).toBe(200);

      await page.getByRole("button", { name: "Run" }).click();
      await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
      const { id } = await (
        await page.request.get(`${scenario}/executions/current`)
      ).json();
      volume = docker(
        "volume",
        "create",
        "--label",
        "io.infracture.instance=e2e",
        "--label",
        `io.infracture.execution=${id}`,
      );
      docker(
        "container",
        "run",
        "-d",
        "--name",
        bystander,
        "-v",
        `${volume}:/data`,
        "busybox:1.37",
        "sleep",
        "600",
      );
    });

    await test.step("Admin deletes the account: session and publication end immediately, cleanup failure surfaces with Retry", async () => {
      await adminPage.goto("/login");
      await adminPage.getByLabel("Email", { exact: true }).fill(adminEmail);
      await adminPage
        .getByLabel("Password", { exact: true })
        .fill(adminPassword);
      await adminPage.getByRole("button", { name: "Sign in" }).click();
      await expect(adminPage).toHaveURL("/");
      await adminPage.goto(`/admin/accounts?q=${victimUsername}`);

      const row = adminPage.getByRole("article", {
        name: `Account ${victimUsername}`,
      });
      // The first visit to this page compiles it, slowly while an experiment runs.
      await expect(row).toBeVisible({ timeout: 30_000 });
      await row
        .getByRole("button", { name: `Delete ${victimUsername}` })
        .click();
      await row.getByRole("button", { name: "Confirm deletion" }).click();

      await expect(row).toHaveCount(0);
      await expect(
        adminPage.getByText(new RegExp(`Deleting @${victimUsername}`)),
      ).toBeVisible();
      expect((await page.request.get("/api/v1/users/me")).status()).toBe(401);
      expect(
        (
          await adminPage.request.get(`/api/v1/public/projects/${projectId}`)
        ).status(),
      ).toBe(404);
      await shot("1-revoked");

      await expect(
        adminPage.getByText(
          new RegExp(`@${victimUsername} is not deleted yet.*docker volume rm`),
        ),
      ).toBeVisible({ timeout: 180_000 });
    });

    await test.step("Retry and restart the backend, then free the volume: account and Docker resources disappear while keeper survives", async () => {
      await adminPage
        .getByRole("button", { name: `Retry deleting ${victimUsername}` })
        .click();
      docker("restart", "infracture-backend");
      await expect
        .poll(
          () =>
            adminPage.request
              .get("http://127.0.0.1:8080/actuator/health", { timeout: 5_000 })
              .then((response) => response.status())
              .catch(() => 0),
          { timeout: 180_000, intervals: [2_000] },
        )
        .toBe(200);
      await adminPage.goto("/login");
      await adminPage.getByLabel("Email", { exact: true }).fill(adminEmail);
      await adminPage
        .getByLabel("Password", { exact: true })
        .fill(adminPassword);
      await adminPage.getByRole("button", { name: "Sign in" }).click();
      await expect(adminPage).toHaveURL("/");
      await adminPage.goto(`/admin/accounts?q=${victimUsername}`);
      await expect(
        adminPage.getByText(new RegExp(`@${victimUsername}`)),
      ).toBeVisible();

      docker("container", "rm", "-f", bystander);
      await expect(
        adminPage.getByText(`Deleted @${victimUsername}.`),
      ).toBeVisible({ timeout: 60_000 });
      expect(experimentResources()).toEqual([]);
      expect(
        platformSql(
          `SELECT (SELECT count(*) FROM users WHERE id = ${victimId})
                + (SELECT count(*) FROM projects WHERE owner_id = ${victimId})
                + (SELECT count(*) FROM scenarios WHERE project_id = ${projectId})
                + (SELECT count(*) FROM executions WHERE scenario_id = ${scenarioId})`,
        ),
      ).toBe("0");

      await keeperPage.goto("/login");
      await keeperPage
        .getByLabel("Email", { exact: true })
        .fill(`acct_keeper.${suffix}@example.test`);
      await keeperPage.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await keeperPage.getByRole("button", { name: "Sign in" }).click();
      await expect(keeperPage).toHaveURL("/");
      await keeperPage.goto("/projects");
      await expect(keeperPage.getByText("Keeper lab")).toBeVisible();
      expect(
        platformSql("SELECT count(*) FROM component_template"),
      ).toBe("6");
    });
  } finally {
    await keeperContext.close();
    await adminContext.close();
    removeQuietly("container", bystander);
    if (volume) removeQuietly("volume", volume);
  }
});

// The server fixes the deadline of 30 minutes and then only reads it from its row, so the test brings the
// stored deadline forward instead of waiting for it.
test("ends the experiment at its time limit with the tab closed and shows why on return", async ({
  context,
  page,
}, testInfo) => {
  const shot = (target: Page, name: string) =>
    target.screenshot({
      path: testInfo.outputPath(`time-limit-${name}.png`),
      fullPage: true,
    });
  const scenario = await savedStatelessScenario(page, "timer");
  const canvas = page.url();
  let deadline = "";

  await test.step("Run it and see the server's countdown", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    await expect(page.getByRole("timer", { name: "Time left" })).toHaveText(
      /^(30:00|29:\d\d) left$/,
    );
    const { id } = await (
      await page.request.get(`${scenario}/executions/current`)
    ).json();
    platformSql(
      `UPDATE executions SET deadline_at = now() + interval '15 seconds' WHERE id = ${id}`,
    );
    const current = await page.request.get(`${scenario}/executions/current`);
    ({ deadlineAt: deadline } = await current.json());
    expect(deadline).toBeTruthy();
    await shot(page, "1-running");
  });

  await test.step("Close the tab: the experiment keeps running with the same deadline", async () => {
    await page.close();
    const current = await context.request.get(`${scenario}/executions/current`);
    expect(await current.json()).toMatchObject({
      phase: "RUNNING",
      stopCause: null,
      deadlineAt: deadline,
    });
  });

  await test.step("Wait past the deadline with no tab open", async () => {
    await expect
      .poll(
        async () =>
          (
            await (
              await context.request.get(`${scenario}/executions/current`)
            ).json()
          ).phase,
        { timeout: 90_000, intervals: [500] },
      )
      .toBe("RELEASED");
  });

  await test.step("Reopen the canvas: it ended at the time limit and nothing is left", async () => {
    const reopened = await context.newPage();
    await reopened.goto(canvas);
    await expect(status(reopened)).toHaveText("Time limit reached");
    await expect(reopened.getByRole("timer")).not.toBeVisible();
    await expect(reopened.getByRole("button", { name: "Run" })).toBeEnabled();
    const current = await reopened.request.get(
      `${scenario}/executions/current`,
    );
    expect(await current.json()).toMatchObject({
      outcome: "COMPLETED",
      stopCause: "TIME_LIMIT",
      deadlineAt: deadline,
    });
    expect(experimentResources()).toEqual([]);
    await shot(reopened, "2-reopened");
  });
});

// The backend container is killed mid-run and started again, the way a crash and a restart look.
// Its JWT key is new after the restart, so the owner signs in again.
test("interrupts the experiment after a backend restart, removes only its containers and unlocks Run", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`restart-${name}.png`),
      fullPage: true,
    });
  const foreigner = `infracture-other-instance-${suffix}`;

  try {
    const scenario = await savedStatelessScenario(page, "restarter");
    const canvas = page.url();

    await test.step("Run it and add a container of another installation with the same execution id", async () => {
      await page.getByRole("button", { name: "Run" }).click();
      await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
      const { id } = await (
        await page.request.get(`${scenario}/executions/current`)
      ).json();
      docker(
        "container",
        "run",
        "-d",
        "--name",
        foreigner,
        "--label",
        "io.infracture.instance=other",
        "--label",
        `io.infracture.execution=${id}`,
        "busybox:1.37",
        "sleep",
        "600",
      );
    });

    await test.step("Kill the backend and start it again: it removes the experiment on its own", async () => {
      docker("kill", "infracture-backend");
      docker("start", "infracture-backend");
      await expect
        .poll(() => experimentResources(), {
          timeout: 180_000,
          intervals: [2_000],
        })
        .toEqual([]);
    });

    // Docker Desktop stops forwarding the published port once the restarted backend leaves the
    // experiment network, so the test restarts it once more, as the documentation tells users.
    await test.step("Restart the backend once more and wait until it answers", async () => {
      docker("restart", "infracture-backend");
      await expect
        .poll(
          () =>
            page.request
              .get("http://127.0.0.1:8080/actuator/health", { timeout: 5_000 })
              .then((response) => response.status())
              .catch(() => 0),
          { timeout: 180_000, intervals: [2_000] },
        )
        .toBe(200);
    });

    await test.step("Sign in again: the canvas says the restart interrupted it and Run is back", async () => {
      await page.goto("/login");
      await page
        .getByLabel("Email", { exact: true })
        .fill(`restarter.${suffix}@example.test`);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL("/");
      await page.goto(canvas);
      await expect(
        page.getByText(
          "The backend restarted while this experiment was running",
        ),
      ).toBeVisible({ timeout: 60_000 });
      await expect(status(page)).toHaveText("Interrupted", { timeout: 60_000 });
      await expect(
        page.getByText("It was not resumed. Run starts a new experiment."),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
      const current = await page.request.get(`${scenario}/executions/current`);
      expect(await current.json()).toMatchObject({
        phase: "RELEASED",
        stopCause: "INTERRUPTION",
        outcome: "INTERRUPTED",
        interruptedPhase: "RUNNING",
      });
      await shot("1-interrupted");
    });

    await test.step("Only this installation's containers are gone", async () => {
      expect(experimentResources()).toEqual([]);
      expect(
        docker("container", "inspect", "-f", "{{.State.Running}}", foreigner),
      ).toBe("true");
    });
  } finally {
    removeQuietly("container", foreigner);
  }
});

test("runs WEIGHTED_CRUD against DATABASE_CRUD, rejects invalid weights, and shows per-operation summary", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`weighted-crud-${name}.png`),
      fullPage: true,
    });

  await test.step("Configure DATABASE_CRUD + PostgreSQL with WEIGHTED_CRUD and reject bad weight sum", async () => {
    await register(page, "weighted");
    const project = await post(page, "/api/v1/projects", "Weighted lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Weighted CRUD",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await inspector(page).getByLabel("Name").fill("orders-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "DATABASE_CRUD" }).click();
    await page.getByRole("button", { name: "Add PostgreSQL" }).click();
    await fitView(page);
    await connect(page, "orders-api", "database", "Database", "PostgreSQL");
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await inspector(page).getByRole("button", { name: "Add load" }).click();
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "WEIGHTED_CRUD" }).click();
    await inspector(page).getByLabel("Target").click();
    await page.getByRole("option", { name: "orders-api" }).click();
    await inspector(page).getByLabel("Read weight").fill("50");
    await expect(inspector(page).getByText("Total: 90 / 100")).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      inspector(page).getByText(/must sum to 100 \(got 90\)/),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Run" })).toBeDisabled();

    await inspector(page).getByLabel("Read weight").fill("50");
    await inspector(page).getByLabel("Create weight").fill("25");
    await inspector(page).getByLabel("Update weight").fill("25");
    await expect(inspector(page).getByText("Total: 100 / 100")).toBeVisible();
    await inspector(page).getByLabel("Requests per second").fill("5");
    await inspector(page).getByLabel("Virtual users").fill("2");
    await inspector(page).getByLabel("Duration").fill("120");
    await inspector(page).getByLabel("Dataset size").fill("10");
    await inspector(page).getByLabel("Random seed").fill("42");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
  });

  await test.step("Run, wait for mixed CRUD traffic, Stop, and inspect per-operation summary", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    // Enough for the fixed seed to send every operation.
    await waitForRequests(25);
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    const ops = inspector(page).getByRole("table", {
      name: "Operations summary",
    });
    await expect(ops).toBeVisible();
    for (const op of ["create", "read", "update"]) {
      const row = ops.locator("tbody tr", { hasText: op });
      await expect(row).toBeVisible();
      await expect(row.locator("td").nth(1)).toHaveText(/^[1-9]\d*$/);
      await expect(row.locator("td").nth(2)).toHaveText("0");
    }
    expect(experimentResources()).toEqual([]);
    await shot("1-summary");
  });
});

test("runs REPEATED_READ against CACHE_ASIDE with Redis and PostgreSQL, shows cache counters, and cleans up", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`cache-aside-${name}.png`),
      fullPage: true,
    });

  await test.step("Configure CACHE_ASIDE connected to Redis and PostgreSQL with REPEATED_READ", async () => {
    await register(page, "cacheaside");
    const project = await post(page, "/api/v1/projects", "Cache lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Cache aside",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await inspector(page).getByLabel("Name").fill("orders-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "CACHE_ASIDE" }).click();
    await page.getByRole("button", { name: "Add Redis" }).click();
    await page.getByRole("button", { name: "Add PostgreSQL" }).click();
    await fitView(page);

    await connect(page, "orders-api", "cache", "Cache", "Redis");
    await connect(page, "orders-api", "database", "Database", "PostgreSQL");

    await page.getByRole("button", { name: "Load", exact: true }).click();
    await inspector(page).getByRole("button", { name: "Add load" }).click();
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "REPEATED_READ" }).click();
    await inspector(page).getByLabel("Target").click();
    await page.getByRole("option", { name: "orders-api" }).click();
    await inspector(page).getByLabel("Requests per second").fill("5");
    await inspector(page).getByLabel("Virtual users").fill("2");
    await inspector(page).getByLabel("Duration").fill("120");
    await inspector(page).getByLabel("Dataset size").fill("5");
    await inspector(page).getByLabel("Random seed").fill("42");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
  });

  await test.step("Run, observe real cache hits/misses on orders-api and no fabricated counters on Redis, then Stop", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });

    // Wait for at least one metrics scrape after repeated reads warm the cache.
    await select(page, "orders-api");
    const counters = inspector(page).getByRole("figure", { name: "Counters" });
    await expect(counters).toBeVisible({ timeout: 30_000 });
    await expect(counters).toContainText(/Cache hits[1-9]\d*/, {
      timeout: 30_000,
    });
    await expect(counters).toContainText(/Cache misses[1-9]\d*/);
    await expect(counters).toContainText(/Cache errors0/);
    await expect(counters).toContainText(/Database queries[1-9]\d*/);
    await shot("1-running-counters");

    // Redis declares no Prometheus counters of its own and must not fabricate zeros.
    await select(page, "Redis");
    await expect(
      inspector(page).getByRole("figure", { name: "Counters" }),
    ).not.toBeVisible();

    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    expect(experimentResources()).toEqual([]);
  });
});

test("runs QUEUE_PRODUCER with temporary RabbitMQ without Worker, warns, accumulates real tasks, shows gauges with timestamp, and cleans up", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`queue-producer-${name}.png`),
      fullPage: true,
    });
  const node = (name: string) => canvasNode(page, name);

  await test.step("Configure QUEUE_PRODUCER connected to RabbitMQ without Worker and observe NO_CONSUMER warning", async () => {
    await register(page, "queueprod");
    const project = await post(page, "/api/v1/projects", "Queue lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Queue producer",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await inspector(page).getByLabel("Name").fill("orders-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "QUEUE_PRODUCER" }).click();
    await page.getByRole("button", { name: "Add RabbitMQ" }).click();
    await fitView(page);

    await connect(page, "orders-api", "queue", "Publishes to", "RabbitMQ");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();

    await select(page, "RabbitMQ");
    await expect(
      inspector(page).getByText(
        "Tasks published to RabbitMQ accumulate because no Worker consumes them",
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
  });

  await test.step("Run, publish real tasks, verify RabbitMQ accumulation and UI gauges with timestamp, then Stop", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    await expect(node("RabbitMQ").getByText("Healthy")).toBeVisible();
    await expect(node("orders-api").getByText("Healthy")).toBeVisible();

    await select(page, "orders-api");
    const response = inspector(page).getByRole("figure", { name: "Response" });
    await expect(response).toContainText('"mode":"QUEUE_PRODUCER"', {
      timeout: 30_000,
    });
    await expect(response).toContainText('"queue":"infracture.tasks"');

    // Publish 3 real tasks through the producer HTTP API and verify real accumulation in RabbitMQ.
    const [service] = containers(DEMO_APP);
    const [broker] = containers("rabbitmq:4-management-alpine");
    for (let seq = 1; seq <= 3; seq++) {
      const reply = docker(
        "exec",
        service,
        "wget",
        "-qO-",
        "--header",
        "Content-Type: application/json",
        "--post-data",
        `{"workMs":50,"sequence":${seq}}`,
        "http://127.0.0.1:8080/tasks",
      );
      expect(reply).toContain('"status":"QUEUED"');
      expect(reply).toContain('"queue":"infracture.tasks"');
    }

    // D1: data lives in tmpfs, no Docker volumes mounted; broker holds all 3 ready messages.
    expect(
      docker("container", "inspect", "-f", "{{len .Mounts}}", broker),
    ).toBe("0");
    expect(
      docker("exec", broker, "rabbitmqctl", "list_queues", "-q", "name", "messages_ready"),
    ).toMatch(/infracture\.tasks\s+3/);

    // Producer inspector displays published task counters with units.
    const producerCounters = inspector(page).getByRole("figure", {
      name: "Counters",
    });
    await expect(producerCounters).toContainText(/Tasks published3 tasks/, {
      timeout: 30_000,
    });
    await expect(producerCounters).toContainText(/Publish failures0 tasks/);

    // RabbitMQ inspector shows gauges without /s rate, units, and latest reading timestamp.
    await select(page, "RabbitMQ");
    await expect(inspector(page)).not.toContainText("No response yet");
    const brokerCounters = inspector(page).getByRole("figure", {
      name: "Counters",
    });
    await expect(brokerCounters).toBeVisible({ timeout: 30_000 });
    await expect(brokerCounters.locator("time")).toBeVisible();
    await expect(brokerCounters).toContainText(/Messages ready3 messages/, {
      timeout: 30_000,
    });
    await expect(brokerCounters).not.toContainText(/Messages ready3 messages ·/);
    await expect(brokerCounters).toContainText(/Messages unacked0 messages/);
    await expect(brokerCounters).toContainText(/Messages published3 messages/);
    await expect(brokerCounters).toContainText(/Messages delivered0 messages/);
    await shot("1-running-gauges");

    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    expect(experimentResources()).toEqual([]);
  });
});

test("runs TASK_PRODUCER against QUEUE_PRODUCER and RabbitMQ, accumulates real tasks, reports summary, and cleans up", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`task-producer-${name}.png`),
      fullPage: true,
    });
  const node = (name: string) => canvasNode(page, name);

  await test.step("Configure TASK_PRODUCER aimed at QUEUE_PRODUCER -> RabbitMQ without Worker", async () => {
    await register(page, "taskload");
    const project = await post(page, "/api/v1/projects", "Task load lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Task producer load",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await inspector(page).getByLabel("Name").fill("tasks-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "QUEUE_PRODUCER" }).click();
    await page.getByRole("button", { name: "Add RabbitMQ" }).click();
    await fitView(page);

    await connect(page, "tasks-api", "queue", "Publishes to", "RabbitMQ");

    await page.getByRole("button", { name: "Load", exact: true }).click();
    await inspector(page).getByRole("button", { name: "Add load" }).click();
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "TASK_PRODUCER" }).click();
    await expect(
      inspector(page).getByLabel("Dataset size"),
    ).not.toBeVisible();

    // Only QUEUE_PRODUCER is offered as a compatible target; RabbitMQ is excluded.
    await inspector(page).getByLabel("Target").click();
    await expect(
      page.getByRole("option", { name: "RabbitMQ" }),
    ).toHaveCount(0);
    await page.getByRole("option", { name: "tasks-api" }).click();

    await inspector(page).getByLabel("Requests per second").fill("2");
    await inspector(page).getByLabel("Virtual users").fill("2");
    await inspector(page).getByLabel("Duration").fill("30");
    await inspector(page).getByLabel("Random seed").fill("42");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await select(page, "RabbitMQ");
    await expect(
      inspector(page).getByText(
        "Tasks published to RabbitMQ accumulate because no Worker consumes them",
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
  });

  await test.step("Run, verify continuous HTTP task creation and broker accumulation, then Stop and inspect summary", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    await expect(node("RabbitMQ").getByText("Healthy")).toBeVisible();
    await expect(node("tasks-api").getByText("Healthy")).toBeVisible();

    // k6 receives only the HTTP target URL and numbers, never direct RabbitMQ credentials or URL.
    const [loadContainer] = containers("infracture/load-generator:0.1.0");
    expect(loadContainer).toBeTruthy();
    const loadEnv = docker(
      "container",
      "inspect",
      "-f",
      "{{range .Config.Env}}{{println .}}{{end}}",
      loadContainer,
    );
    expect(loadEnv).toContain("WORKLOAD_PROFILE=TASK_PRODUCER");
    expect(loadEnv).not.toContain("QUEUE_URL=");
    expect(loadEnv).not.toContain("QUEUE_PASSWORD=");

    // Wait for k6 to send tasks and for RabbitMQ gauges/producer counters to reflect real accumulation.
    await select(page, "tasks-api");
    const producerCounters = inspector(page).getByRole("figure", {
      name: "Counters",
    });
    await expect(producerCounters).toContainText(/Tasks published[1-9]\d* tasks/, {
      timeout: 30_000,
    });
    await expect(producerCounters).toContainText(/Publish failures0 tasks/);

    const [broker] = containers("rabbitmq:4-management-alpine");
    expect(
      docker("exec", broker, "rabbitmqctl", "list_queues", "-q", "name", "messages_ready"),
    ).toMatch(/infracture\.tasks\s+[1-9]\d*/);

    await select(page, "RabbitMQ");
    const brokerCounters = inspector(page).getByRole("figure", {
      name: "Counters",
    });
    await expect(brokerCounters).toContainText(/Messages ready[1-9]\d* messages/, {
      timeout: 30_000,
    });
    await expect(brokerCounters).toContainText(
      /Messages published[1-9]\d* messages/,
    );
    await expect(brokerCounters).toContainText(/Messages delivered0 messages/);
    await shot("1-running");

    // Stop halts k6 first, keeps its summary, and removes both load generator and broker.
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    expect(experimentResources()).toEqual([]);

    await page.getByRole("button", { name: "Load", exact: true }).click();
    const executed = inspector(page).getByLabel("Executed load");
    await expect(executed).toContainText("profileTASK_PRODUCER");
    await expect(executed).toContainText("requestsPerSecond2");
    await expect(executed).toContainText("seed42");
    const summary = inspector(page).getByLabel("Load summary");
    await expect(summary).toContainText(/requests[1-9]\d*/);
    await expect(summary).toContainText("failed0");
    await shot("2-summary");
  });
});

test("runs TASK_PRODUCER -> QUEUE_PRODUCER -> RabbitMQ <- Worker with bounded retries, clears NO_CONSUMER, observes real outcomes, and cleans up", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`worker-${name}.png`),
      fullPage: true,
    });
  const node = (name: string) => canvasNode(page, name);

  await test.step("Build TASK_PRODUCER -> QUEUE_PRODUCER -> RabbitMQ <- Worker and verify NO_CONSUMER clears", async () => {
    await register(page, "worker");
    const project = await post(page, "/api/v1/projects", "Worker lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Worker bounded retries",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);

    // Producer -> RabbitMQ first: NO_CONSUMER warning appears.
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await inspector(page).getByLabel("Name").fill("tasks-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "QUEUE_PRODUCER" }).click();
    await page.getByRole("button", { name: "Add RabbitMQ" }).click();
    await fitView(page);

    await connect(page, "tasks-api", "queue", "Publishes to", "RabbitMQ");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await select(page, "RabbitMQ");
    await expect(
      inspector(page).getByText(
        "Tasks published to RabbitMQ accumulate because no Worker consumes them",
      ),
    ).toBeVisible();

    // Add Worker with controlled processingMs=50, failurePercent=50, maxAttempts=3 and connect to RabbitMQ.
    await page.getByRole("button", { name: "Add Worker" }).click();
    await inspector(page).getByLabel("Name").fill("tasks-worker");
    await inspector(page).getByLabel("Processing time").fill("50");
    await inspector(page).getByLabel("Failure rate").fill("50");
    await inspector(page).getByLabel("Max attempts").fill("3");
    await fitView(page);

    await connect(page, "tasks-worker", "queue", "Consumes from", "RabbitMQ");

    // Configure TASK_PRODUCER aimed at tasks-api; Worker is never offered as a target.
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await inspector(page).getByRole("button", { name: "Add load" }).click();
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "TASK_PRODUCER" }).click();
    await inspector(page).getByLabel("Target").click();
    await expect(
      page.getByRole("option", { name: "tasks-worker" }),
    ).toHaveCount(0);
    await page.getByRole("option", { name: "tasks-api" }).click();
    await inspector(page).getByLabel("Requests per second").fill("6");
    await inspector(page).getByLabel("Virtual users").fill("2");
    await inspector(page).getByLabel("Duration").fill("30");
    await inspector(page).getByLabel("Random seed").fill("42");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();

    // Connecting Worker removed the NO_CONSUMER warning from RabbitMQ.
    await select(page, "RabbitMQ");
    await expect(
      inspector(page).getByText(
        "Tasks published to RabbitMQ accumulate because no Worker consumes them",
      ),
    ).toHaveCount(0);
    await shot("1-saved");
  });

  await test.step("Run, observe real consumption, retries/exhaustion and broker metrics, then Stop cleanly", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    await expect(node("RabbitMQ").getByText("Healthy")).toBeVisible();
    await expect(node("tasks-api").getByText("Healthy")).toBeVisible();
    await expect(node("tasks-worker").getByText("Healthy")).toBeVisible();

    // Inspect Worker: real completed/retried/failed counters, avg processing time gauge, no HTTP response or per-worker stop control.
    await select(page, "tasks-worker");
    await expect(inspector(page)).not.toContainText("No response yet");
    await expect(
      inspector(page).getByRole("button", { name: /stop|restart|pause/i }),
    ).toHaveCount(0);

    const workerCounters = inspector(page).getByRole("figure", {
      name: "Counters",
    });
    await expect(workerCounters).toContainText(
      /Tasks completed[1-9]\d* tasks/,
      { timeout: 30_000 },
    );
    await expect(workerCounters).toContainText(/Tasks retried[1-9]\d* tasks/, {
      timeout: 30_000,
    });
    await expect(workerCounters).toContainText(/Tasks failed[1-9]\d* tasks/, {
      timeout: 30_000,
    });
    await expect(workerCounters).toContainText(
      /Avg processing time[1-9]\d*(?:\.\d+)? ms/,
    );
    await expect(workerCounters).not.toContainText(
      /Avg processing time[1-9]\d*(?:\.\d+)? ms ·/,
    );
    await shot("2-worker-counters");

    // Verify in RabbitMQ that exhausted tasks reached infracture.tasks.failed and real deliveries occurred.
    const [broker] = containers("rabbitmq:4-management-alpine");
    expect(
      docker(
        "exec",
        broker,
        "rabbitmqctl",
        "list_queues",
        "-q",
        "name",
        "messages_ready",
      ),
    ).toMatch(/infracture\.tasks\.failed\s+[1-9]\d*/);

    await select(page, "RabbitMQ");
    const brokerCounters = inspector(page).getByRole("figure", {
      name: "Counters",
    });
    await expect(brokerCounters).toContainText(
      /Messages delivered[1-9]\d* messages/,
      { timeout: 30_000 },
    );

    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    expect(experimentResources()).toEqual([]);
    await shot("3-completed");
  });
});

test("runs Worker -> PostgreSQL result store, rejects dual destinations, verifies real task_results isolation, shows result counters, and cleans up", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`worker-postgres-${name}.png`),
      fullPage: true,
    });
  const node = (name: string) => canvasNode(page, name);

  await test.step("Build TASK_PRODUCER -> QUEUE_PRODUCER -> RabbitMQ <- Worker -> PostgreSQL and verify dual-destination rejection", async () => {
    await register(page, "workerpg");
    const project = await post(page, "/api/v1/projects", "Worker PG lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Worker PostgreSQL results",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);

    const pane = page.locator(".react-flow__pane");
    await page
      .getByRole("button", { name: "Add HTTP Service" })
      .dragTo(pane, { targetPosition: { x: 80, y: 80 } });
    await inspector(page).getByLabel("Name").fill("tasks-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "QUEUE_PRODUCER" }).click();
    await page
      .getByRole("button", { name: "Add RabbitMQ" })
      .dragTo(pane, { targetPosition: { x: 380, y: 80 } });
    await page
      .getByRole("button", { name: "Add Worker", exact: true })
      .dragTo(pane, { targetPosition: { x: 80, y: 280 } });
    await inspector(page).getByLabel("Name").fill("tasks-worker");
    await inspector(page).getByLabel("Processing time").fill("25");
    await inspector(page).getByLabel("Failure rate").fill("0");
    await inspector(page).getByLabel("Max attempts").fill("3");
    await page
      .getByRole("button", { name: "Add PostgreSQL" })
      .dragTo(pane, { targetPosition: { x: 380, y: 260 } });
    await inspector(page).getByLabel("Name").fill("results-db");
    await page
      .getByRole("button", { name: "Add Redis" })
      .dragTo(pane, { targetPosition: { x: 380, y: 420 } });
    await inspector(page).getByLabel("Name").fill("extra-cache");
    await fitView(page);

    await connect(page, "tasks-api", "queue", "Publishes to", "RabbitMQ");
    await connect(page, "tasks-worker", "queue", "Consumes from", "RabbitMQ");
    await connect(page, "tasks-worker", "result", "Writes results to", "results-db");
    await connect(page, "tasks-worker", "result", "Writes results to", "extra-cache");

    // Two destinations on Worker.result must fail validation and block Run while preserving the draft.
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await select(page, "tasks-worker");
    await expect(
      inspector(page).getByText(
        "tasks-worker accepts at most 1 connection on port result",
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Run" })).toBeDisabled();

    // Remove the extra Redis destination and configure TASK_PRODUCER load.
    await select(page, "extra-cache");
    await inspector(page)
      .getByRole("button", { name: "Delete component" })
      .click();
    await select(page, "tasks-worker");
    await expect(
      inspector(page).getByText("Writes results to → results-db"),
    ).toBeVisible();

    await page.getByRole("button", { name: "Load", exact: true }).click();
    await inspector(page).getByRole("button", { name: "Add load" }).click();
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "TASK_PRODUCER" }).click();
    await inspector(page).getByLabel("Target").click();
    await page.getByRole("option", { name: "tasks-api" }).click();
    await inspector(page).getByLabel("Requests per second").fill("5");
    await inspector(page).getByLabel("Virtual users").fill("2");
    await inspector(page).getByLabel("Duration").fill("30");
    await inspector(page).getByLabel("Random seed").fill("42");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
  });

  await test.step("Run, verify real PostgreSQL rows, platform isolation, UI result counters, and full cleanup", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    await expect(node("RabbitMQ").getByText("Healthy")).toBeVisible();
    await expect(node("results-db").getByText("Healthy")).toBeVisible();
    await expect(node("tasks-api").getByText("Healthy")).toBeVisible();
    await expect(node("tasks-worker").getByText("Healthy")).toBeVisible();

    await select(page, "tasks-worker");
    const workerCounters = inspector(page).getByRole("figure", {
      name: "Counters",
    });
    await expect(workerCounters).toContainText(
      /Results written[1-9]\d* results/,
      { timeout: 30_000 },
    );
    await expect(workerCounters).toContainText(
      /Tasks completed[1-9]\d* tasks/,
    );
    await expect(workerCounters).toContainText(
      /Result write failures0 results/,
    );
    await shot("1-worker-counters");

    // Verify real rows in temporary PostgreSQL (D1 tmpfs, zero mounts) and isolation from platform PostgreSQL.
    const [expPostgres] = containers("postgres:18.7-alpine");
    expect(expPostgres).toBeTruthy();
    expect(
      docker("container", "inspect", "-f", "{{len .Mounts}}", expPostgres),
    ).toBe("0");
    const rowCount = Number(
      docker(
        "exec",
        expPostgres,
        "sh",
        "-c",
        'PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -U app -d app -tAc "SELECT count(*) FROM task_results WHERE worker = \'tasks-worker\' AND attempts = 1 AND sequence IS NOT NULL"',
      ),
    );
    expect(rowCount).toBeGreaterThan(0);

    expect(platformSql("SELECT to_regclass('public.task_results')")).toBe("");

    // PostgreSQL inspector does not fabricate counters of its own.
    await select(page, "results-db");
    await expect(
      inspector(page).getByRole("figure", { name: "Counters" }),
    ).not.toBeVisible();

    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    expect(experimentResources()).toEqual([]);
    await shot("2-completed");
  });
});

test("runs Worker -> Redis result store, verifies real result:* keys with TTL, shows result counters, and cleans up", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`worker-redis-${name}.png`),
      fullPage: true,
    });
  const node = (name: string) => canvasNode(page, name);

  await test.step("Build TASK_PRODUCER -> QUEUE_PRODUCER -> RabbitMQ <- Worker -> Redis", async () => {
    await register(page, "workerredis");
    const project = await post(page, "/api/v1/projects", "Worker Redis lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Worker Redis results",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);

    const pane = page.locator(".react-flow__pane");
    await page
      .getByRole("button", { name: "Add HTTP Service" })
      .dragTo(pane, { targetPosition: { x: 80, y: 80 } });
    await inspector(page).getByLabel("Name").fill("tasks-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "QUEUE_PRODUCER" }).click();
    await page
      .getByRole("button", { name: "Add RabbitMQ" })
      .dragTo(pane, { targetPosition: { x: 380, y: 80 } });
    await page
      .getByRole("button", { name: "Add Worker", exact: true })
      .dragTo(pane, { targetPosition: { x: 80, y: 280 } });
    await inspector(page).getByLabel("Name").fill("tasks-worker");
    await inspector(page).getByLabel("Processing time").fill("25");
    await inspector(page).getByLabel("Failure rate").fill("0");
    await inspector(page).getByLabel("Max attempts").fill("3");
    await page
      .getByRole("button", { name: "Add Redis" })
      .dragTo(pane, { targetPosition: { x: 380, y: 280 } });
    await inspector(page).getByLabel("Name").fill("results-cache");
    await fitView(page);

    await connect(page, "tasks-api", "queue", "Publishes to", "RabbitMQ");
    await connect(page, "tasks-worker", "queue", "Consumes from", "RabbitMQ");
    await connect(
      page, "tasks-worker",
      "result",
      "Writes results to",
      "results-cache",
    );

    await select(page, "tasks-worker");
    await expect(
      inspector(page).getByText("Writes results to → results-cache"),
    ).toBeVisible();

    await page.getByRole("button", { name: "Load", exact: true }).click();
    await inspector(page).getByRole("button", { name: "Add load" }).click();
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "TASK_PRODUCER" }).click();
    await inspector(page).getByLabel("Target").click();
    await page.getByRole("option", { name: "tasks-api" }).click();
    await inspector(page).getByLabel("Requests per second").fill("5");
    await inspector(page).getByLabel("Virtual users").fill("2");
    await inspector(page).getByLabel("Duration").fill("30");
    await inspector(page).getByLabel("Random seed").fill("42");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
  });

  await test.step("Run, verify real Redis result:* keys with 30-min TTL, UI result counters, and full cleanup", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    await expect(node("RabbitMQ").getByText("Healthy")).toBeVisible();
    await expect(node("results-cache").getByText("Healthy")).toBeVisible();
    await expect(node("tasks-api").getByText("Healthy")).toBeVisible();
    await expect(node("tasks-worker").getByText("Healthy")).toBeVisible();

    await select(page, "tasks-worker");
    const workerCounters = inspector(page).getByRole("figure", {
      name: "Counters",
    });
    await expect(workerCounters).toContainText(
      /Results written[1-9]\d* results/,
      { timeout: 30_000 },
    );
    await expect(workerCounters).toContainText(
      /Tasks completed[1-9]\d* tasks/,
    );
    await expect(workerCounters).toContainText(
      /Result write failures0 results/,
    );
    await shot("1-worker-counters");

    // Verify real result:* keys, valid JSON payload, positive TTL <= 1800s, and D1 zero mounts in temporary Redis.
    const [expRedis] = containers("redis:8-alpine");
    expect(expRedis).toBeTruthy();
    expect(
      docker("container", "inspect", "-f", "{{len .Mounts}}", expRedis),
    ).toBe("0");
    const keys = docker(
      "exec",
      expRedis,
      "redis-cli",
      "--raw",
      "--scan",
      "--pattern",
      "result:*",
    )
      .split("\n")
      .filter(Boolean);
    expect(keys.length).toBeGreaterThan(0);
    const firstKey = keys[0];
    const ttl = Number(
      docker("exec", expRedis, "redis-cli", "--raw", "TTL", firstKey),
    );
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(1800);
    const payload = JSON.parse(
      docker("exec", expRedis, "redis-cli", "--raw", "GET", firstKey),
    );
    expect(payload).toMatchObject({
      worker: "tasks-worker",
      attempts: 1,
    });
    expect(typeof payload.taskId).toBe("string");
    expect(typeof payload.processedAt).toBe("string");

    // Redis inspector does not fabricate counters of its own.
    await select(page, "results-cache");
    await expect(
      inspector(page).getByRole("figure", { name: "Counters" }),
    ).not.toBeVisible();

    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    expect(experimentResources()).toEqual([]);
    await shot("2-completed");
  });
});

test("runs a ROUND_ROBIN Load Balancer over two CACHE_ASIDE backends with REPEATED_READ, survives stopping one backend, and restores it", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`load-balancer-${name}.png`),
      fullPage: true,
    });
  const node = (name: string) => canvasNode(page, name);

  let scenarioPath = "";

  await test.step("Build REPEATED_READ -> ROUND_ROBIN Load Balancer -> two CACHE_ASIDE backends sharing PostgreSQL and Redis", async () => {
    await register(page, "loadbalancer");
    const project = await post(page, "/api/v1/projects", "Load Balancer lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "HAProxy failover",
    );
    scenarioPath = `/api/v1/projects/${project.id}/scenarios/${scenario.id}`;
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);

    const pane = page.locator(".react-flow__pane");
    await page
      .getByRole("button", { name: "Add Load Balancer" })
      .dragTo(pane, { targetPosition: { x: 70, y: 180 } });
    await inspector(page).getByLabel("Name").fill("edge-lb");
    await inspector(page)
      .getByLabel("Health check interval", { exact: true })
      .fill("1000");
    await inspector(page)
      .getByLabel("Unhealthy threshold", { exact: true })
      .fill("2");
    await inspector(page)
      .getByLabel("Healthy threshold", { exact: true })
      .fill("2");

    await page
      .getByRole("button", { name: "Add HTTP Service" })
      .dragTo(pane, { targetPosition: { x: 330, y: 70 } });
    await inspector(page).getByLabel("Name").fill("api-1");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "CACHE_ASIDE" }).click();

    await page
      .getByRole("button", { name: "Add HTTP Service" })
      .dragTo(pane, { targetPosition: { x: 330, y: 290 } });
    await inspector(page).getByLabel("Name").fill("api-2");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "CACHE_ASIDE" }).click();

    await page
      .getByRole("button", { name: "Add PostgreSQL" })
      .dragTo(pane, { targetPosition: { x: 590, y: 70 } });
    await page
      .getByRole("button", { name: "Add Redis" })
      .dragTo(pane, { targetPosition: { x: 590, y: 290 } });

    await fitView(page);

    await connect(page, "edge-lb", "backends", "Backends", "api-1");
    await connect(page, "edge-lb", "backends", "Backends", "api-2");
    await connect(page, "api-1", "database", "Database", "PostgreSQL");
    await connect(page, "api-1", "cache", "Cache", "Redis");
    await connect(page, "api-2", "database", "Database", "PostgreSQL");
    await connect(page, "api-2", "cache", "Cache", "Redis");

    await page.getByRole("button", { name: "Load", exact: true }).click();
    await inspector(page).getByRole("button", { name: "Add load" }).click();
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "REPEATED_READ" }).click();
    await inspector(page).getByLabel("Target").click();
    await page.getByRole("option", { name: "edge-lb" }).click();
    await inspector(page).getByLabel("Requests per second").fill("6");
    await inspector(page).getByLabel("Virtual users").fill("2");
    await inspector(page).getByLabel("Duration").fill("120");
    await inspector(page).getByLabel("Dataset size").fill("10");
    await inspector(page).getByLabel("Random seed").fill("7");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
  });

  let executionId = 0;
  let lbKey = "";
  let api1Key = "";
  let api2Key = "";
  let api1Container = "";

  const latestLbCounters = async () => {
    const response = await page.request.get(
      `${scenarioPath}/executions/${executionId}/metrics`,
    );
    expect(response.status()).toBe(200);
    const body = (await response.json()) as {
      samples: {
        componentKey: string;
        counters: Record<string, number>;
      }[];
    };
    const lbSamples = body.samples.filter(
      (sample) => sample.componentKey === lbKey,
    );
    return lbSamples.at(-1)?.counters ?? {};
  };

  await test.step("Run and observe shared round-robin traffic on both UP backends", async () => {
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    await expect(
      node("edge-lb").getByText("Healthy", { exact: true }),
    ).toBeVisible();
    await expect(
      node("api-1").getByText("Healthy", { exact: true }),
    ).toBeVisible();
    await expect(
      node("api-2").getByText("Healthy", { exact: true }),
    ).toBeVisible();

    const current = await (
      await page.request.get(`${scenarioPath}/executions/current`)
    ).json();
    executionId = current.id;
    lbKey = current.components.find(
      (c: { name: string }) => c.name === "edge-lb",
    ).key;
    api1Key = current.components.find(
      (c: { name: string }) => c.name === "api-1",
    ).key;
    api2Key = current.components.find(
      (c: { name: string }) => c.name === "api-2",
    ).key;

    // Wait until HAProxy Prometheus metrics report both backends UP and receiving traffic.
    await expect
      .poll(
        async () => {
          const c = await latestLbCounters();
          return (
            c.active_backends === 2 &&
            c[`backend:${api1Key}:up`] === 1 &&
            c[`backend:${api2Key}:up`] === 1 &&
            (c[`backend:${api1Key}:requests`] ?? 0) > 0 &&
            (c[`backend:${api2Key}:requests`] ?? 0) > 0
          );
        },
        { timeout: 30_000, intervals: [1_000] },
      )
      .toBe(true);

    await select(page, "edge-lb");
    const lbCounters = inspector(page).getByRole("figure", {
      name: "Counters",
    });
    await expect(lbCounters).toContainText(/Active backends2/);
    const lbBackends = inspector(page).getByRole("figure", {
      name: "Backends",
    });
    await expect(lbBackends).toContainText(/api-1UP[1-9]\d*/);
    await expect(lbBackends).toContainText(/api-2UP[1-9]\d*/);
    await shot("1-both-up");
  });

  await test.step("Stop api-1 container: execution stays Running while api-2 is healthy, api-1 becomes DOWN, and api-2 absorbs all traffic", async () => {
    const backends = docker(
      "container",
      "ls",
      "-q",
      "--filter",
      INSTANCE_LABEL,
      "--filter",
      `label=io.infracture.component=${api1Key}`,
    )
      .split("\n")
      .filter(Boolean);
    expect(backends).toHaveLength(1);
    api1Container = backends[0];
    docker("stop", api1Container);

    await expect(
      node("api-1").getByText("Stopped", { exact: true }),
    ).toBeVisible({
      timeout: 30_000,
    });
    await expect(status(page)).toHaveText("Running");

    // Wait until HAProxy marks api-1 DOWN (active_backends = 1) and record both counters.
    await expect
      .poll(
        async () => {
          const c = await latestLbCounters();
          return (
            c.active_backends === 1 &&
            c[`backend:${api1Key}:up`] === 0 &&
            c[`backend:${api2Key}:up`] === 1
          );
        },
        { timeout: 30_000, intervals: [1_000] },
      )
      .toBe(true);

    const afterDrop = await latestLbCounters();
    const api1Frozen = afterDrop[`backend:${api1Key}:requests`];
    const api2Before = afterDrop[`backend:${api2Key}:requests`];

    // Confirm api-2 continues absorbing new traffic while api-1 receives zero additional requests.
    await expect
      .poll(
        async () => {
          const c = await latestLbCounters();
          return (c[`backend:${api2Key}:requests`] ?? 0) > api2Before + 3;
        },
        { timeout: 25_000, intervals: [1_000] },
      )
      .toBe(true);
    const afterAbsorb = await latestLbCounters();
    expect(afterAbsorb[`backend:${api1Key}:requests`]).toBe(api1Frozen);
    await expect(status(page)).toHaveText("Running");

    const lbBackends = inspector(page).getByRole("figure", {
      name: "Backends",
    });
    await expect(lbBackends).toContainText(/api-1DOWN/, { timeout: 15_000 });
    await expect(lbBackends).toContainText(/api-2UP/, { timeout: 15_000 });
    await shot("2-failover");
  });

  await test.step("Restart api-1 container: HAProxy restores it to UP and Stop cleans up all resources", async () => {
    docker("start", api1Container);
    await expect(
      node("api-1").getByText("Healthy", { exact: true }),
    ).toBeVisible({
      timeout: 60_000,
    });

    await expect
      .poll(
        async () => {
          const c = await latestLbCounters();
          return (
            c.active_backends === 2 &&
            c[`backend:${api1Key}:up`] === 1 &&
            c[`backend:${api2Key}:up`] === 1
          );
        },
        { timeout: 30_000, intervals: [1_000] },
      )
      .toBe(true);
    await shot("3-restored");

    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    expect(experimentResources()).toEqual([]);
    await shot("4-completed");
  });
});
