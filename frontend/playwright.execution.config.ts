import { defineConfig, devices } from "@playwright/test";

// The experiment test runs against the backend in a container, the way Infracture is installed,
// because only there the backend joins the execution network and sees the service's response.
// It starts its own Compose project, so it cannot run beside a development backend on port 8080.
export default defineConfig({
  testDir: "./test/execution",
  forbidOnly: Boolean(process.env.CI),
  // The platform runs one experiment at a time. CI shares the tests out between machines, each with its own.
  workers: 1,
  // Health and measures are taken every 5 s and asked for every 5 s, so they can be 10 s behind the experiment.
  // The default wait of 5 s only saw them when both happened to match.
  expect: { timeout: 20_000 },
  // One slip on a shared machine does not repeat the whole run. The report keeps the test as flaky.
  retries: process.env.CI ? 1 : 0,
  fullyParallel: true,
  timeout: 300_000,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report/execution" }],
  ],
  outputDir: "test-results/execution",
  use: {
    baseURL: "http://127.0.0.1:8080",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "./scripts/test-execution-stack.sh",
    cwd: "..",
    name: "Containerized platform",
    url: "http://127.0.0.1:8080/actuator/health",
    reuseExistingServer: false,
    // Building the backend and demo images takes a few minutes on a clean machine.
    timeout: 900_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 60_000 },
  },
});
