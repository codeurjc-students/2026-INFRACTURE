import { expect, type Page } from "@playwright/test";
import {
  connect,
  containers,
  DEMO_APP,
  docker,
  experimentResources,
  fitView,
  inspector,
  INSTANCE_LABEL,
  line,
  loadContainers,
  measure,
  openPiece,
  platformSql,
  post,
  register,
  removeQuietly,
  row,
  run,
  runAndOpenDesign,
  runUntilHealthy,
  select,
  startIdleContainer,
  status,
  stop,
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
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toHaveAttribute("title", "Save your changes and run them");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await shot("1-saved");
  });

  await test.step("Run it and see it start, become healthy and answer", async () => {
    await run(page);
    await expect(status(page)).toHaveText(/Reserved|Starting/);
    await shot("2-starting");

    await expect(status(page)).toHaveText("Running", { timeout: 180_000 });
    await expect(row(page, "orders-api")).toContainText("Healthy");
    await openPiece(page, "orders-api");
    await expect(line(page, "Last answer")).toContainText(
      '"component":"orders-api"',
      { timeout: 30_000 },
    );
    await shot("3-running");
  });

  await test.step("Nothing can be edited while it runs", async () => {
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await expect(page.getByText("Read-only", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Add HTTP Service" }),
    ).toBeDisabled();
    await select(page, "orders-api");
    await expect(inspector(page).getByLabel("Name")).toBeDisabled();
    expect(experimentResources().length).toBeGreaterThan(0);
  });

  let followed: string[] = [];
  await test.step("Follow what happens and what the service prints", async () => {
    await page.getByRole("link", { name: "Live", exact: true }).click();
    await page.getByRole("button", { name: "What happened" }).click();
    const events = page.getByRole("region", { name: "What happened" });
    await expect(events).toContainText("Every component is healthy");
    await expect(events).toContainText("orders-api: healthy");
    followed = await events.getByRole("listitem").allInnerTexts();
    // The demo app's own Spring Boot log, read from Docker and shown as it was printed.
    await events.getByRole("checkbox", { name: "Logs" }).check();
    await expect(events).toContainText("Started DemoApplication", {
      timeout: 30_000,
    });
    await shot("3b-events");
  });

  await test.step("Stop it and check that nothing is left in Docker", async () => {
    await page.getByRole("button", { name: "Stop run", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stopping…" })).toBeVisible();
    await expect(page).toHaveURL(/\/executions\/\d+$/, { timeout: 120_000 });
    await expect(page.getByText("Stopped by you").first()).toBeVisible();
    await page.getByRole("button", { name: "What happened" }).click();
    const stored = page.getByRole("region", { name: "What happened" });
    await expect(stored).toContainText("Cleanup finished");
    // What Live showed is what Runs keeps, in the same order.
    expect(
      (await stored.getByRole("listitem").allInnerTexts()).slice(
        0,
        followed.length,
      ),
    ).toEqual(followed);
    await shot("4-completed");
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Add HTTP Service" }),
    ).toBeEnabled();
    expect(experimentResources()).toEqual([]);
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
    await runUntilHealthy(page);
    await expect(row(page, "PostgreSQL")).toContainText("Healthy");
    await openPiece(page, "orders-api");
    const answer = line(page, "Last answer");
    await expect(answer).toContainText('"mode":"DATABASE_CRUD"', {
      timeout: 30_000,
    });
    await expect(answer).toContainText('"items":100');
    await shot("2-running");
  });

  let pgVolume = "";
  await test.step("Read and create items through the service; PostgreSQL uses a labelled volume isolated from the platform", async () => {
    const [service] = containers(DEMO_APP);
    const [database] = containers("postgres:18.7-alpine");
    expect(
      docker("exec", service, "wget", "-qO-", "http://127.0.0.1:8080/items/7"),
    ).toContain('"name":"item-007"');
    const created = JSON.parse(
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
    ) as { id: number; name: string };
    expect(created.name).toBe("browser crate");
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

    // Execution-scoped labelled named volume on /var/lib/postgresql, isolated from platform PostgreSQL.
    expect(
      docker("container", "inspect", "-f", "{{len .Mounts}}", database),
    ).toBe("1");
    const [mountType, volumeName, destination] = docker(
      "container",
      "inspect",
      "-f",
      "{{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}}{{end}}",
      database,
    ).split(" ");
    expect(mountType).toBe("volume");
    expect(destination).toBe("/var/lib/postgresql");
    pgVolume = volumeName;
    const volumeLabels = docker(
      "volume",
      "inspect",
      "-f",
      '{{index .Labels "io.infracture.instance"}} {{index .Labels "io.infracture.execution"}} {{index .Labels "io.infracture.component"}}',
      pgVolume,
    ).split(" ");
    expect(volumeLabels[0]).toBe("e2e");
    expect(volumeLabels[1]).toMatch(/^\d+$/);
    expect(volumeLabels[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(platformSql("select to_regclass('items') is null")).toBe("t");
  });

  await test.step("See the service's Prometheus counters from the REPEATED_READ traffic", async () => {
    await expect(measure(page, /^Requests [1-9]/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(measure(page, /^Database queries [1-9]/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(measure(page, /^Errors 0$/)).toBeVisible();
    await shot("2b-counters");
  });

  await test.step("Stop it: the REPEATED_READ summary is kept and the volume is gone", async () => {
    await stop(page);
    await openPiece(page, "Load");
    await expect(line(page, "Profile")).toHaveText("Repeated read");
    await expect(line(page, "datasetSize")).toHaveText("5");
    await expect(line(page, "Seed")).toHaveText("42");
    await expect(line(page, "Requests")).toHaveText(/^[1-9]/);
    await expect(line(page, "Failed")).toHaveText("0");
    expect(loadContainers()).toEqual([]);
    expect(
      docker("volume", "ls", "-q", "--filter", `name=^${pgVolume}$`),
    ).toBe("");
    expect(experimentResources()).toEqual([]);
    await shot("3-completed");
  });

  await test.step("Run again: identical initial data, and service recovers without restart after PostgreSQL kill", async () => {
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await runUntilHealthy(page);
    await openPiece(page, "orders-api");
    const answer = line(page, "Last answer");
    await expect(answer).toContainText('"items":1000', { timeout: 30_000 });
    const [freshService] = containers(DEMO_APP);
    const [freshDatabase] = containers("postgres:18.7-alpine");
    expect(
      docker(
        "exec",
        freshDatabase,
        "sh",
        "-c",
        'PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -U app -d app -tAc ' +
          "\"select count(*) from items where name = 'browser crate'\"",
      ),
    ).toBe("0");

    const created = JSON.parse(
      docker(
        "exec",
        freshService,
        "wget",
        "-qO-",
        "--header",
        "Content-Type: application/json",
        "--post-data",
        '{"name":"recovered crate","quantity":9}',
        "http://127.0.0.1:8080/items",
      ),
    ) as { id: number; name: string };
    expect(created.name).toBe("recovered crate");

    // Abruptly kill and restart PostgreSQL (injected) while pausing the 0.1 reconciler (fault tolerance
    // arrives in #231), then poll the read through the same un-restarted service container.
    const serviceStartedAt = docker(
      "container",
      "inspect",
      "-f",
      "{{.State.StartedAt}}",
      freshService,
    );
    docker("pause", "infracture-backend");
    try {
      docker("container", "kill", freshDatabase);
      docker("container", "start", freshDatabase);
      await expect
        .poll(
          () =>
            docker(
              "container",
              "inspect",
              "-f",
              "{{.State.Health.Status}}",
              freshDatabase,
            ),
          { timeout: 60_000, intervals: [500] },
        )
        .toBe("healthy");
    } finally {
      docker("unpause", "infracture-backend");
    }
    await expect
      .poll(
        () => {
          try {
            return docker(
              "exec",
              freshService,
              "wget",
              "-qO-",
              `http://127.0.0.1:8080/items/${created.id}`,
            );
          } catch {
            return "";
          }
        },
        { timeout: 15_000, intervals: [500] },
      )
      .toContain('"name":"recovered crate"');
    expect(
      docker(
        "container",
        "inspect",
        "-f",
        "{{.State.StartedAt}}",
        freshService,
      ),
    ).toBe(serviceStartedAt);

    await stop(page);
    expect(experimentResources()).toEqual([]);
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
    await runUntilHealthy(page);
    await openPiece(page, "Load");
    await expect(
      page.getByText("Sending traffic", { exact: true }),
    ).toBeVisible();
    expect(loadContainers()).toHaveLength(1);
    // k6's own requests, beyond the one the platform sends to show the response.
    await waitForRequests(10);
    await shot("2-sending");
  });

  await test.step("Stop it: the summary counts real requests and nothing is left", async () => {
    await stop(page);
    await openPiece(page, "Load");
    await expect(
      page.getByText("Stopped early", { exact: true }),
    ).toBeVisible();
    await expect(line(page, "Requests")).toHaveText(/^[1-9]/);
    await expect(line(page, "Failed")).toHaveText("0");
    expect(loadContainers()).toEqual([]);
    expect(experimentResources()).toEqual([]);
    await shot("3-summary");
  });
});

test("measures the real CPU and memory of every component, live and after Stop", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`metrics-${name}.png`),
      fullPage: true,
    });
  const chart = page.getByRole("region", { name: "Along the run" });

  await test.step("Run a scenario with two HTTP Services", async () => {
    await register(page, "metrics");
    const project = await post(page, "/api/v1/projects", "Metrics lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "Two services",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    for (const name of ["orders-api", "users-api"]) {
      await page.getByRole("button", { name: "Add HTTP Service" }).click();
      await inspector(page).getByLabel("Name").fill(name);
    }
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    await runUntilHealthy(page);
  });

  await test.step("See every component's real readings at once", async () => {
    for (const name of ["orders-api", "users-api"]) {
      await expect(row(page, name)).toContainText(/\d%.*[1-9]\d*%/, {
        timeout: 30_000,
      });
    }
    await shot("1-live");
  });

  await test.step("Press a figure to draw it, and open a component to see its limits", async () => {
    await row(page, "users-api")
      .getByTitle("See memory used along the run")
      .click();
    await expect(chart).toContainText(/users-api: memory used [1-9]\d*%/);
    await openPiece(page, "orders-api");
    await expect(line(page, "CPU limit")).toHaveText("50% of one core");
    await expect(line(page, "Memory limit")).toHaveText("384 MiB");
    await shot("2-component");
  });

  await test.step("Keep the readings after Stop and after reloading", async () => {
    await stop(page);
    await page.reload();
    for (const name of ["orders-api", "users-api"])
      await expect(row(page, name)).toContainText(/\d%.*[1-9]\d*%/);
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
  const scenario = await savedStatelessScenario(page, "starter");

  await run(page);
  // Asked to the server: a quick start can be over before the page shows it.
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`${scenario}/executions/current`)
          ).json()
        ).phase,
      { timeout: 30_000, intervals: [100] },
    )
    .toBe("STARTING");
  await page.getByRole("button", { name: "Stop run", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stopping…" })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("startup-1-stopping.png"),
    fullPage: true,
  });

  await expect(page).toHaveURL(/\/executions\/\d+$/, { timeout: 60_000 });
  await expect(page.getByText("Stopped by you").first()).toBeVisible();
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
    await runAndOpenDesign(page);
    await expect(
      page.getByRole("button", { name: "Stop", exact: true }),
    ).toBeVisible();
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
    await expect(other.getByText("Read-only", { exact: true })).toBeVisible();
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
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toBeEnabled({
      timeout: 120_000,
    });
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
      await runUntilHealthy(page);
      await page.getByRole("link", { name: "Design", exact: true }).click();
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
      startIdleContainer(bystander, "-v", `${volume}:/data`);
    });

    await test.step("Stop: the cleanup fails, retries on its own and then waits", async () => {
      await page.getByRole("button", { name: "Stop", exact: true }).click();
      await expect(
        page.getByText("The cleanup failed, trying again"),
      ).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText("The cleanup could not finish")).toBeVisible({
        timeout: 120_000,
      });
      await expect(page.getByText(/docker volume rm failed/)).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Run", exact: true }),
      ).not.toBeVisible();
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
      await expect(
        page.getByRole("button", { name: "Run", exact: true }),
      ).toBeEnabled({
        timeout: 60_000,
      });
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
      await runUntilHealthy(page);
      await stop(page);
      await page.getByRole("link", { name: "Design", exact: true }).click();
      await runUntilHealthy(page);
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
      startIdleContainer(bystander, "-v", `${volume}:/data`);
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
      await expect(scenarios.getByRole("list").getByRole("link")).toHaveText([
        /Second/,
      ]);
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
      await page.goto("/projects");
      await expect(page).toHaveURL("/projects");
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

      await runUntilHealthy(page);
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
      startIdleContainer(bystander, "-v", `${volume}:/data`);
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
      await expect(row).toBeVisible();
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
      await adminPage.goto(`/admin/accounts?q=${victimUsername}`);
      await expect(adminPage).toHaveURL(`/admin/accounts?q=${victimUsername}`);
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

      await keeperPage.goto("/projects");
      await expect(keeperPage).toHaveURL("/projects");
      await expect(keeperPage.getByText("Keeper lab")).toBeVisible();
      expect(platformSql("SELECT count(*) FROM component_template")).toBe("6");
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
    await runUntilHealthy(page);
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

  await test.step("Reopen it: the run ended at the time limit and nothing is left", async () => {
    const reopened = await context.newPage();
    await reopened.goto(canvas);
    await expect(
      reopened.getByRole("button", { name: "Run", exact: true }),
    ).toBeEnabled();
    await reopened.getByRole("link", { name: "Runs", exact: true }).click();
    await expect(
      reopened.getByText("Time limit reached").first(),
    ).toBeVisible();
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
// Its JWT signing key is persisted across restarts, so the owner continues without signing in again.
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
      await runUntilHealthy(page);
      const { id } = await (
        await page.request.get(`${scenario}/executions/current`)
      ).json();
      startIdleContainer(
        foreigner,
        "--label",
        "io.infracture.instance=other",
        "--label",
        `io.infracture.execution=${id}`,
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

    await test.step("Continue without signing in: Run is back and the run says the restart interrupted it", async () => {
      await page.goto(canvas);
      await expect(page).toHaveURL(canvas);
      await expect(
        page.getByRole("button", { name: "Run", exact: true }),
      ).toBeEnabled({
        timeout: 60_000,
      });
      await page.getByRole("link", { name: "Runs", exact: true }).click();
      await expect(
        page.getByText("Interrupted by restart").first(),
      ).toBeVisible();
      await expect(
        page.getByText(/^The backend restarted on .+ while it was running\.$/),
      ).toBeVisible();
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
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toBeDisabled();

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
    await runUntilHealthy(page);
    // Enough for the fixed seed to send every operation.
    await waitForRequests(25);
    await stop(page);
    await openPiece(page, "Load");
    for (const operation of ["Create", "Read", "Update"]) {
      const cells = page
        .locator(".run-operations")
        .getByRole("row", { name: operation })
        .getByRole("cell");
      await expect(cells.nth(0)).toHaveText(/^[1-9]/);
      await expect(cells.nth(1)).toHaveText("0");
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

  await test.step("Run, observe real cache hits and misses, also seen from Redis, then Stop", async () => {
    await runUntilHealthy(page);

    // Wait for at least one metrics scrape after repeated reads warm the cache.
    await openPiece(page, "orders-api");
    await expect(measure(page, /^Cache hits [1-9]/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(measure(page, /^Cache misses [1-9]/)).toBeVisible();
    await expect(measure(page, /^Cache errors 0$/)).toBeVisible();
    await expect(measure(page, /^Database queries [1-9]/)).toBeVisible();
    await shot("1-running-counters");

    // Redis declares no counters of its own: what it answered comes from the service that asked.
    await openPiece(page, "Redis");
    await expect(measure(page, /^Answered by the cache [1-9]/)).toBeVisible();

    await stop(page);
    expect(experimentResources()).toEqual([]);
  });
});

test("runs QUEUE_PRODUCER with temporary RabbitMQ without Worker, warns, accumulates real tasks, shows what waits, and cleans up", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`queue-producer-${name}.png`),
      fullPage: true,
    });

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
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toBeEnabled();
  });

  await test.step("Run, publish real tasks, verify RabbitMQ accumulation and its figures, then Stop", async () => {
    await runUntilHealthy(page);
    await expect(row(page, "RabbitMQ")).toContainText("Healthy");
    await expect(row(page, "orders-api")).toContainText("Healthy");

    await openPiece(page, "orders-api");
    const answer = line(page, "Last answer");
    await expect(answer).toContainText('"mode":"QUEUE_PRODUCER"', {
      timeout: 30_000,
    });
    await expect(answer).toContainText('"queue":"infracture.tasks"');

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

    // Execution-scoped labelled volume on /var/lib/rabbitmq; broker holds all 3 ready messages.
    expect(
      docker("container", "inspect", "-f", "{{len .Mounts}}", broker),
    ).toBe("1");
    expect(
      docker(
        "container",
        "inspect",
        "-f",
        "{{range .Mounts}}{{.Type}} {{.Destination}}{{end}}",
        broker,
      ),
    ).toBe("volume /var/lib/rabbitmq");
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
    ).toMatch(/infracture\.tasks\s+3/);

    await expect(measure(page, /^Tasks published 3$/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(measure(page, /^Publish failures 0$/)).toBeVisible();

    await openPiece(page, "RabbitMQ");
    await expect(measure(page, /^Messages waiting up to 3$/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      measure(page, /^Messages in progress (up to )?0$/),
    ).toBeVisible();
    await expect(measure(page, /^Messages published 3$/)).toBeVisible();
    await expect(measure(page, /^Messages delivered 0$/)).toBeVisible();
    await shot("1-running-queue");

    await stop(page);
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
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "TASK_PRODUCER" }).click();
    await expect(inspector(page).getByLabel("Dataset size")).not.toBeVisible();

    // Only QUEUE_PRODUCER is offered as a compatible target; RabbitMQ is excluded.
    await inspector(page).getByLabel("Target").click();
    await expect(page.getByRole("option", { name: "RabbitMQ" })).toHaveCount(0);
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
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toBeEnabled();
  });

  await test.step("Run, verify continuous HTTP task creation and broker accumulation, then Stop and inspect summary", async () => {
    await runUntilHealthy(page);
    await expect(row(page, "RabbitMQ")).toContainText("Healthy");
    await expect(row(page, "tasks-api")).toContainText("Healthy");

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

    // Wait for k6 to send tasks and for the readings to show the real accumulation.
    await openPiece(page, "tasks-api");
    await expect(measure(page, /^Tasks published [1-9]/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(measure(page, /^Publish failures 0$/)).toBeVisible();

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
    ).toMatch(/infracture\.tasks\s+[1-9]\d*/);

    await openPiece(page, "RabbitMQ");
    await expect(measure(page, /^Messages waiting up to [1-9]/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(measure(page, /^Messages published [1-9]/)).toBeVisible();
    await expect(measure(page, /^Messages delivered 0$/)).toBeVisible();
    await shot("1-running");

    // Stop halts k6 first, keeps its summary, and removes both load generator and broker.
    await stop(page);
    expect(experimentResources()).toEqual([]);

    await openPiece(page, "Load");
    await expect(line(page, "Profile")).toHaveText("Task producer");
    await expect(line(page, "requestsPerSecond")).toHaveText("2");
    await expect(line(page, "Seed")).toHaveText("42");
    await expect(line(page, "Requests")).toHaveText(/^[1-9]/);
    await expect(line(page, "Failed")).toHaveText("0");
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
    await runUntilHealthy(page);
    for (const name of ["RabbitMQ", "tasks-api", "tasks-worker"])
      await expect(row(page, name)).toContainText("Healthy");

    // What the worker really did, with no way to stop it on its own.
    await openPiece(page, "tasks-worker");
    await expect(
      page.getByRole("button", { name: /restart|pause/i }),
    ).toHaveCount(0);
    for (const label of ["Tasks completed", "Tasks retried", "Tasks failed"]) {
      await expect(measure(page, new RegExp(`^${label} [1-9]`))).toBeVisible({
        timeout: 30_000,
      });
    }
    await expect(
      measure(page, /^Average time per task [1-9][\d.]* ms$/),
    ).toBeVisible();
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

    await openPiece(page, "RabbitMQ");
    await expect(measure(page, /^Messages delivered [1-9]/)).toBeVisible({
      timeout: 30_000,
    });

    await stop(page);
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
      .dragTo(pane, { targetPosition: { x: 80, y: 180 } });
    await inspector(page).getByLabel("Name").fill("tasks-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "QUEUE_PRODUCER" }).click();
    await page
      .getByRole("button", { name: "Add RabbitMQ" })
      .dragTo(pane, { targetPosition: { x: 380, y: 180 } });
    await page
      .getByRole("button", { name: "Add Worker", exact: true })
      .dragTo(pane, { targetPosition: { x: 80, y: 380 } });
    await inspector(page).getByLabel("Name").fill("tasks-worker");
    await inspector(page).getByLabel("Processing time").fill("25");
    await inspector(page).getByLabel("Failure rate").fill("0");
    await inspector(page).getByLabel("Max attempts").fill("3");
    await page
      .getByRole("button", { name: "Add PostgreSQL" })
      .dragTo(pane, { targetPosition: { x: 380, y: 360 } });
    await inspector(page).getByLabel("Name").fill("results-db");
    await page
      .getByRole("button", { name: "Add Redis" })
      .dragTo(pane, { targetPosition: { x: 380, y: 520 } });
    await inspector(page).getByLabel("Name").fill("extra-cache");
    await fitView(page);

    await connect(page, "tasks-api", "queue", "Publishes to", "RabbitMQ");
    await connect(page, "tasks-worker", "queue", "Consumes from", "RabbitMQ");
    await connect(
      page,
      "tasks-worker",
      "result",
      "Writes results to",
      "results-db",
    );
    await connect(
      page,
      "tasks-worker",
      "result",
      "Writes results to",
      "extra-cache",
    );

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
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toBeDisabled();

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
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toBeEnabled();
  });

  await test.step("Run, verify real PostgreSQL rows, platform isolation, UI result counters, and full cleanup", async () => {
    await runUntilHealthy(page);
    for (const name of ["RabbitMQ", "results-db", "tasks-api", "tasks-worker"])
      await expect(row(page, name)).toContainText("Healthy");

    await openPiece(page, "tasks-worker");
    await expect(measure(page, /^Results written [1-9]/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(measure(page, /^Tasks completed [1-9]/)).toBeVisible();
    await expect(measure(page, /^Result write failures 0$/)).toBeVisible();
    await shot("1-worker-counters");

    // Verify real rows in PostgreSQL (execution-scoped labelled volume) and isolation from platform PostgreSQL.
    const [expPostgres] = containers("postgres:18.7-alpine");
    expect(expPostgres).toBeTruthy();
    expect(
      docker("container", "inspect", "-f", "{{len .Mounts}}", expPostgres),
    ).toBe("1");
    expect(
      docker(
        "container",
        "inspect",
        "-f",
        "{{range .Mounts}}{{.Type}} {{.Destination}}{{end}}",
        expPostgres,
      ),
    ).toBe("volume /var/lib/postgresql");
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

    // PostgreSQL declares no counters of its own: what it keeps comes from the worker that wrote it.
    await openPiece(page, "results-db");
    await expect(measure(page, /^Results [1-9]/)).toBeVisible();

    await stop(page);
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
      .dragTo(pane, { targetPosition: { x: 80, y: 180 } });
    await inspector(page).getByLabel("Name").fill("tasks-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "QUEUE_PRODUCER" }).click();
    await page
      .getByRole("button", { name: "Add RabbitMQ" })
      .dragTo(pane, { targetPosition: { x: 380, y: 180 } });
    await page
      .getByRole("button", { name: "Add Worker", exact: true })
      .dragTo(pane, { targetPosition: { x: 80, y: 380 } });
    await inspector(page).getByLabel("Name").fill("tasks-worker");
    await inspector(page).getByLabel("Processing time").fill("25");
    await inspector(page).getByLabel("Failure rate").fill("0");
    await inspector(page).getByLabel("Max attempts").fill("3");
    await page
      .getByRole("button", { name: "Add Redis" })
      .dragTo(pane, { targetPosition: { x: 380, y: 380 } });
    await inspector(page).getByLabel("Name").fill("results-cache");
    await fitView(page);

    await connect(page, "tasks-api", "queue", "Publishes to", "RabbitMQ");
    await connect(page, "tasks-worker", "queue", "Consumes from", "RabbitMQ");
    await connect(
      page,
      "tasks-worker",
      "result",
      "Writes results to",
      "results-cache",
    );

    await select(page, "tasks-worker");
    await expect(
      inspector(page).getByText("Writes results to → results-cache"),
    ).toBeVisible();

    await page.getByRole("button", { name: "Load", exact: true }).click();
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
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toBeEnabled();
  });

  await test.step("Run, verify real Redis result:* keys with 30-min TTL, UI result counters, and full cleanup", async () => {
    await runUntilHealthy(page);
    for (const name of [
      "RabbitMQ",
      "results-cache",
      "tasks-api",
      "tasks-worker",
    ])
      await expect(row(page, name)).toContainText("Healthy");

    await openPiece(page, "tasks-worker");
    await expect(measure(page, /^Results written [1-9]/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(measure(page, /^Tasks completed [1-9]/)).toBeVisible();
    await expect(measure(page, /^Result write failures 0$/)).toBeVisible();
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

    // Redis declares no counters of its own: what it keeps comes from the worker that wrote it.
    await openPiece(page, "results-cache");
    await expect(measure(page, /^Results [1-9]/)).toBeVisible();

    await stop(page);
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
      .dragTo(pane, { targetPosition: { x: 70, y: 280 } });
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
      .dragTo(pane, { targetPosition: { x: 330, y: 170 } });
    await inspector(page).getByLabel("Name").fill("api-1");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "CACHE_ASIDE" }).click();

    await page
      .getByRole("button", { name: "Add HTTP Service" })
      .dragTo(pane, { targetPosition: { x: 330, y: 390 } });
    await inspector(page).getByLabel("Name").fill("api-2");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "CACHE_ASIDE" }).click();

    await page
      .getByRole("button", { name: "Add PostgreSQL" })
      .dragTo(pane, { targetPosition: { x: 590, y: 170 } });
    await page
      .getByRole("button", { name: "Add Redis" })
      .dragTo(pane, { targetPosition: { x: 590, y: 390 } });

    await fitView(page);

    await connect(page, "edge-lb", "backends", "Backends", "api-1");
    await connect(page, "edge-lb", "backends", "Backends", "api-2");
    await connect(page, "api-1", "database", "Database", "PostgreSQL");
    await connect(page, "api-1", "cache", "Cache", "Redis");
    await connect(page, "api-2", "database", "Database", "PostgreSQL");
    await connect(page, "api-2", "cache", "Cache", "Redis");

    await page.getByRole("button", { name: "Load", exact: true }).click();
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
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toBeEnabled();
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
    await runUntilHealthy(page);
    for (const name of ["edge-lb", "api-1", "api-2"])
      await expect(row(page, name)).toContainText("Healthy");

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

    await openPiece(page, "edge-lb");
    await expect(measure(page, /^Active backends 2$/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(measure(page, /^Sent to api-1 [1-9]/)).toBeVisible();
    await expect(measure(page, /^Sent to api-2 [1-9]/)).toBeVisible();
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

    await page.getByRole("button", { name: "All components" }).click();
    await expect(row(page, "api-1")).toContainText("Stopped", {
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

    await openPiece(page, "edge-lb");
    await expect(measure(page, /^Active backends 1$/)).toBeVisible({
      timeout: 15_000,
    });
    await shot("2-failover");
  });

  await test.step("Restart api-1 container: HAProxy restores it to UP and Stop cleans up all resources", async () => {
    docker("start", api1Container);
    await page.getByRole("button", { name: "All components" }).click();
    await expect(row(page, "api-1")).toContainText("Healthy", {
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

    await stop(page);
    expect(experimentResources()).toEqual([]);
    await shot("4-completed");
  });
});

test("stops PostgreSQL from Live, observes errors while running, starts it again and sees recovery", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`fault-${name}.png`),
      fullPage: true,
    });

  await test.step("Build an API + PostgreSQL scenario with repeated read load and run it", async () => {
    await register(page, "fault");
    const project = await post(page, "/api/v1/projects", "Fault lab");
    const scenario = await post(
      page,
      `/api/v1/projects/${project.id}/scenarios`,
      "DB crash",
    );
    await page.goto(`/projects/${project.id}/scenarios/${scenario.id}`);
    await page.getByRole("button", { name: "Add HTTP Service" }).click();
    await inspector(page).getByLabel("Name").fill("orders-api");
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "DATABASE_CRUD" }).click();
    await page.getByRole("button", { name: "Add PostgreSQL" }).click();
    await inspector(page).getByLabel("Name").fill("orders-db");
    await fitView(page);
    await connect(page, "orders-api", "database", "Database", "orders-db");
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await inspector(page).getByLabel("Target").click();
    await page.getByRole("option", { name: "orders-api" }).click();
    await inspector(page).getByLabel("Profile").click();
    await page.getByRole("option", { name: "REPEATED_READ" }).click();
    await inspector(page).getByLabel("Requests per second").fill("10");
    await inspector(page).getByLabel("Duration").fill("120");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();

    await runUntilHealthy(page);
    await waitForRequests(10);
  });

  await test.step("Stop orders-db from the visual board and confirm errors appear while the run stays alive", async () => {
    await page.locator(".run-board-node", { hasText: "orders-db" }).click();
    await page
      .locator(".run-board-action")
      .getByRole("button", { name: "Stop orders-db" })
      .click();

    await expect(
      page.getByRole("region", { name: "Active faults" }),
    ).toContainText("orders-db", { timeout: 20_000 });
    await expect(
      page
        .getByRole("region", { name: "Active faults" })
        .getByRole("button", { name: "Start orders-db" }),
    ).toBeVisible({ timeout: 25_000 });
    await expect(status(page)).toHaveText("Running");

    // Wait for the numeric "Failed so far" counter to rise strictly above 0 while the run stays alive.
    const failedCounter = page
      .locator(".run-headline div", { hasText: "Failed so far" })
      .locator("dd");
    const readCount = async (loc: ReturnType<typeof page.locator>) =>
      Number(((await loc.textContent()) ?? "0").replaceAll(",", "").trim());

    await expect
      .poll(() => readCount(failedCounter), {
        timeout: 30_000,
        intervals: [1_000],
      })
      .toBeGreaterThan(0);
    await expect(status(page)).toHaveText("Running");
    await shot("1-active");
  });

  await test.step("Start orders-db again and verify full recovery, healthy API and growing traffic", async () => {
    const failedCounter = page
      .locator(".run-headline div", { hasText: "Failed so far" })
      .locator("dd");
    const requestsCounter = page
      .locator(".run-headline div", { hasText: "Requests so far" })
      .locator("dd");
    const readCount = async (loc: ReturnType<typeof page.locator>) =>
      Number(((await loc.textContent()) ?? "0").replaceAll(",", "").trim());

    await page
      .getByRole("region", { name: "Active faults" })
      .getByRole("button", { name: "Start orders-db" })
      .click();

    // Wait for PostgreSQL and orders-api to return to Healthy and for Recovering to clear.
    await expect(
      page
        .getByRole("region", { name: "Active faults" })
        .getByRole("button", { name: "Start orders-db" }),
    ).toHaveCount(0, { timeout: 30_000 });
    await page.getByRole("button", { name: "All components" }).click();
    await expect(row(page, "orders-db")).toContainText("Healthy", {
      timeout: 60_000,
    });
    await expect(row(page, "orders-api")).toContainText("Healthy", {
      timeout: 60_000,
    });
    await expect(page.getByText(/Recovering ·/)).toHaveCount(0, {
      timeout: 30_000,
    });
    await expect(status(page)).toHaveText("Running");

    // Confirm requests continue growing after recovery without additional failures.
    const requestsAtRecovery = await readCount(requestsCounter);
    const failedAtRecovery = await readCount(failedCounter);
    await expect
      .poll(() => readCount(requestsCounter), {
        timeout: 25_000,
        intervals: [1_000],
      })
      .toBeGreaterThan(requestsAtRecovery + 5);
    expect(await readCount(failedCounter)).toBeLessThanOrEqual(
      failedAtRecovery + 5,
    );
    await shot("2-recovered");

    await stop(page);
    await expect(
      page.getByRole("button", { name: /orders-db stopped from/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Stop orders-db" }),
    ).toHaveCount(0);
    expect(experimentResources()).toEqual([]);
    await shot("3-runs-readonly");
  });
});
