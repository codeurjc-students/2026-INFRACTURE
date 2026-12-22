import { expect, type Page } from "@playwright/test";
import {
  canvasNode,
  docker,
  experimentResources,
  inspector,
  PASSWORD,
  platformSql,
  post,
  register,
  status,
  suffix,
  test,
} from "./support";

// The password scripts/test-execution-stack.sh gives the example accounts.
const EXAMPLES_PASSWORD = "A disposable e2e example password 2026!";

async function signIn(page: Page, email: string, password: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
}

async function restartBackend(page: Page) {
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
}

// What the two example accounts own. Other tests of this stack create their own accounts and projects.
function examples() {
  return platformSql(`
    SELECT string_agg(concat_ws('|', u.username, u.encoded_password, u.avatar_key, p.id, p.name, p.visibility,
      p.cover_image_key, p.updated_at, s.id, s.name, s.revision, s.updated_at), E'\\n' ORDER BY p.id, s.id)
    FROM users u JOIN projects p ON p.owner_id = u.id JOIN scenarios s ON s.project_id = p.id
    WHERE u.email IN ('marta@example.com', 'iker@example.com')`);
}

test("browses the examples, keeps them and own data through two restarts and runs one", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    page.screenshot({
      path: testInfo.outputPath(`examples-${name}.png`),
      fullPage: true,
    });
  const example = (name: string) =>
    page.getByRole("heading", { name, exact: true });
  const projects = page
    .getByRole("list", { name: "Your projects" })
    .getByRole("listitem");

  await test.step("A visitor pages through the public examples and opens a graph", async () => {
    await page.goto("/users/marta");
    await expect(
      page.getByRole("heading", { level: 1, name: "Marta" }),
    ).toBeVisible();
    await page.goto("/discover?sort=name");
    await page.getByRole("button", { name: "More results" }).click();
    await expect(page.getByText(/Showing 1[2-9] of/)).toBeVisible();
    await shot("1-discover");
    await page.goto("/discover?q=Complete+platform");
    await example("Complete platform").click();
    await example("Balanced task platform").click();
    await expect(canvasNode(page, "results-cache")).toBeVisible();
    await shot("2-public-graph");
  });

  await test.step("No experiment was started by loading them", async () => {
    expect(
      platformSql(`SELECT COUNT(*) FROM executions e JOIN scenarios s ON s.id = e.scenario_id
        JOIN projects p ON p.id = s.project_id JOIN users u ON u.id = p.owner_id
        WHERE u.email IN ('marta@example.com', 'iker@example.com')`),
    ).toBe("0");
    expect(experimentResources()).toEqual([]);
  });

  await test.step("Own data and the examples survive two restarts unchanged", async () => {
    await register(page, "visitor");
    await post(page, "/api/v1/projects", "My own lab");
    const before = examples();
    expect(before.split("\n")).toHaveLength(26);

    await restartBackend(page);
    await restartBackend(page);

    expect(examples()).toBe(before);
    await signIn(page, `visitor.${suffix}@example.test`, PASSWORD);
    await page.goto("/projects");
    await expect(example("My own lab")).toBeVisible();
    await expect(projects).toHaveCount(1);
  });

  await test.step("Marta runs the example with the six component types and stops it", async () => {
    await signIn(page, "marta@example.com", EXAMPLES_PASSWORD);
    await page.goto("/projects");
    await expect(projects).toHaveCount(11);
    await shot("3-own-projects");
    await example("Complete platform").click();
    await example("Balanced task platform").click();
    await page.getByRole("button", { name: "Run" }).click();
    await expect(status(page)).toHaveText("Running", { timeout: 240_000 });
    await expect(
      canvasNode(page, "balancer").getByText("Healthy", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await expect(inspector(page).getByText("Sending traffic")).toBeVisible();
    await shot("4-running");
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toHaveText("Completed", { timeout: 120_000 });
    expect(experimentResources()).toEqual([]);
  });
});
