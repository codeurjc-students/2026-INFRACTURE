import { execFileSync } from "node:child_process";
import { expect, test as base, type Page } from "@playwright/test";

export const suffix = Date.now().toString(36);
export const PASSWORD = "A secure browser password 2026!";
// The instance id that scripts/test-execution-stack.sh gives the backend.
export const INSTANCE_LABEL = "label=io.infracture.instance=e2e";
export const DEMO_APP = "infracture/demo-app:0.1.0";

// The platform runs one experiment at a time, so a failed test that left its own running would also fail
// every test after it.
export const test = base.extend<{ stopLeftover: void }>({
  stopLeftover: [
    async ({ page }, use, testInfo) => {
      await use();
      if (testInfo.status !== testInfo.expectedStatus) await stopLeftover(page);
    },
    { auto: true },
  ],
});

async function stopLeftover(page: Page) {
  const canvas = /\/projects\/\d+\/scenarios\/\d+/.exec(page.url())?.[0];
  if (!canvas) return;
  const executions = `/api/v1${canvas}/executions`;
  const { request } = page.context();
  const current = async () => {
    const response = await request.get(`${executions}/current`);
    return response.status() === 200 ? response.json() : null;
  };
  const execution = await current();
  if (!execution || execution.phase === "RELEASED") return;
  await request.post(`${executions}/${execution.id}/stop`, {
    headers: { "X-XSRF-TOKEN": await xsrfToken(page) },
  });
  await expect
    .poll(async () => (await current())?.phase, { timeout: 60_000 })
    .toBe("RELEASED");
}

async function xsrfToken(page: Page) {
  return (await page.context().cookies()).find(
    (cookie) => cookie.name === "XSRF-TOKEN",
  )!.value;
}

export async function register(page: Page, user = "runner") {
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill("Experiment owner");
  await page.getByLabel("Username", { exact: true }).fill(`${user}_${suffix}`);
  await page
    .getByLabel("Email", { exact: true })
    .fill(`${user}.${suffix}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/account/verify-email");
  await page.getByRole("link", { name: "Verify later" }).click();
  await expect(page).toHaveURL("/");
}

// Run leads to the live view, where the experiment is followed until it ends. The code of every page is loaded
// first, because Docker adds and removes the networks of the experiment meanwhile and Chromium then cancels what
// it is loading (ERR_NETWORK_CHANGED), which makes the application reload the page.
export async function run(page: Page) {
  await page.evaluate(async () => {
    const { routes } = (
      window as unknown as {
        __reactRouterManifest: {
          routes: Record<string, { module: string; css?: string[] }>;
        };
      }
    ).__reactRouterManifest;
    await Promise.all(
      Object.values(routes).flatMap(({ module, css = [] }) => [
        import(module),
        ...css.map((file) => fetch(file).then((response) => response.text())),
      ]),
    );
  });
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page).toHaveURL(/\/live$/);
}

export async function runUntilHealthy(page: Page, timeout = 180_000) {
  await run(page);
  await expect(status(page)).toHaveText("Running", { timeout });
}

// What an experiment does to the design it holds is seen in Design.
export async function runAndOpenDesign(page: Page) {
  await run(page);
  await page.getByRole("link", { name: "Design", exact: true }).click();
}

// The live view goes to the finished run by itself, once nothing is left of the experiment.
export async function stop(page: Page) {
  await page.getByRole("button", { name: "Stop run", exact: true }).click();
  await expect(page).toHaveURL(/\/executions\/\d+$/, { timeout: 120_000 });
  await expect(page.getByText("Stopped by you").first()).toBeVisible();
}

export async function post(page: Page, path: string, name: string) {
  const response = await page.request.post(path, {
    data: { name, description: "" },
    headers: { "X-XSRF-TOKEN": await xsrfToken(page) },
  });
  expect(response.status()).toBe(201);
  return response.json();
}

export const status = (page: Page) => page.locator("header output[aria-live]");
export const inspector = (page: Page) =>
  page.getByRole("complementary", { name: "Inspector" });
export const canvasNode = (page: Page, name: string) =>
  page.locator(".react-flow__node").filter({ hasText: name });

// Opens a component in the inspector.
export async function select(page: Page, name: string) {
  await canvasNode(page, name).click();
  await expect(
    inspector(page).getByRole("heading", { name, level: 2, exact: true }),
  ).toBeVisible();
}

// A component, or the load, on the board of the live view or of a finished run, with how it is doing.
export const piece = (page: Page, name: string) =>
  page
    .getByRole("group", { name: "Components" })
    .getByRole("button")
    .filter({ has: page.getByText(name, { exact: true }) });

// Shows the figures of a component, or of the load, under the board.
export async function openPiece(page: Page, name: string) {
  await piece(page, name).click();
  await expect(
    page
      .getByRole("region", { name: "Along the run" })
      .getByRole("heading", { name, exact: true }),
  ).toBeVisible();
}

// One figure of the open component, such as "Requests 12 5/s now".
export const figure = (page: Page, text: RegExp) =>
  page.getByRole("group", { name: "Figures" }).getByRole("button", {
    name: text,
  });

// How much there was of something since the start, such as "12" requests.
export const soFar = (page: Page, label: string, count = "[1-9]\\d*") =>
  figure(page, new RegExp(`^${label} ${count}( |$)`));

// What the whole system, or the open component, did and printed.
export async function openEvents(page: Page) {
  // It has one name while the run goes on, and another once it ends.
  const name = /^(Events|What happened)$/;
  await page.getByRole("button", { name }).click();
  return page.getByRole("region", { name });
}

// One line of the report of a finished run, about a component or the load.
export const line = (page: Page, name: string, label: string) =>
  page
    .locator(".run-report")
    .getByLabel(name, { exact: true })
    .locator(".run-facts > div")
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator("dd");

export const openReport = (page: Page) =>
  page.getByRole("button", { name: "Report", exact: true }).click();

// Frames every node and waits until the canvas stops moving, so positions read afterwards stay valid.
export async function fitView(page: Page) {
  const viewport = page.locator(".react-flow__viewport");
  await page.getByRole("button", { name: "Fit view" }).click();
  const positions: (string | null)[] = [];
  await expect
    .poll(
      async () => {
        positions.push(await viewport.getAttribute("style"));
        return positions.length > 2 && new Set(positions.slice(-3)).size === 1;
      },
      { intervals: [50] },
    )
    .toBe(true);
}

// Drags a connection from a port of one component to another component.
export async function connect(
  page: Page,
  from: string,
  port: string,
  label: string,
  to: string,
) {
  const handle = await canvasNode(page, from)
    .locator(`.react-flow__handle[data-handleid="${port}"]`)
    .boundingBox();
  const target = await canvasNode(page, to).boundingBox();
  await page.mouse.move(
    handle!.x + handle!.width / 2,
    handle!.y + handle!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    target!.x + target!.width / 2,
    target!.y + target!.height / 2,
    { steps: 10 },
  );
  await page.mouse.up();
  await expect(
    page.getByRole("group", { name: `${from} ${label} ${to}` }),
  ).toBeVisible();
}

export function docker(...args: string[]) {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

// A container of someone else, which does nothing. It has no network because Docker adds an interface to the
// computer for each one, and Chromium then cancels the page it is loading (ERR_NETWORK_CHANGED).
export function startIdleContainer(name: string, ...options: string[]) {
  docker(
    "container",
    "run",
    "-d",
    "--network",
    "none",
    "--name",
    name,
    ...options,
    "busybox:1.37",
    "sleep",
    "600",
  );
}

export function removeQuietly(kind: string, id: string) {
  try {
    execFileSync("docker", [kind, "rm", "-f", id], { stdio: "ignore" });
  } catch {
    // Nothing to remove.
  }
}

// The running containers of this installation whose image reference starts with this one, such as the
// demo-app or postgres. It reads the reference the plan gave Compose, because the postgres image runs by
// digest and a local tag with the same name may point at another image.
export function containers(image: string) {
  return docker("container", "ls", "-q", "--filter", INSTANCE_LABEL)
    .split("\n")
    .filter(Boolean)
    .filter((id) =>
      docker("container", "inspect", "-f", "{{.Config.Image}}", id).startsWith(
        image,
      ),
    );
}

// The k6 containers of this test's installation, running or not.
export function loadContainers() {
  return docker(
    "container",
    "ls",
    "-q",
    "--all",
    "--filter",
    INSTANCE_LABEL,
    "--filter",
    "label=com.docker.compose.service=workload",
  )
    .split("\n")
    .filter(Boolean);
}

// Everything Docker holds for this test's installation: containers, networks and volumes.
export function experimentResources() {
  return ["container", "network", "volume"].flatMap((kind) =>
    docker(
      kind,
      "ls",
      "-q",
      "--filter",
      INSTANCE_LABEL,
      ...(kind === "container" ? ["--all"] : []),
    )
      .split("\n")
      .filter(Boolean),
  );
}

// Waits for real traffic by the service's own counter. A fixed pause sends nothing on a slow machine.
export async function waitForRequests(atLeast: number) {
  const [service] = containers(DEMO_APP);
  await expect
    .poll(
      () => {
        const metrics = docker(
          "exec",
          service,
          "wget",
          "-qO-",
          "http://127.0.0.1:8080/metrics",
        );
        return Number(
          /^infracture_requests_total ([\d.]+)/m.exec(metrics)?.[1] ?? 0,
        );
      },
      { timeout: 60_000, intervals: [250] },
    )
    .toBeGreaterThanOrEqual(atLeast);
}

// One value from the platform's own PostgreSQL, where no experiment data may appear.
export function platformSql(query: string) {
  return docker(
    "exec",
    "infracture-e2e-platform-postgres-1",
    "psql",
    "-U",
    "infracture",
    "-d",
    "infracture",
    "-qtAc",
    query,
  );
}
