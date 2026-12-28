import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./test/system",
  forbidOnly: Boolean(process.env.CI),
  // Specs share one backend instance with global catalogue and execution state.
  workers: 1,
  // One slip on a shared machine does not repeat the whole run. The report keeps the test as flaky.
  retries: process.env.CI ? 1 : 0,
  // Lets CI share the tests of one file between machines.
  fullyParallel: true,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:8081",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // The backend serves the built application, as it is installed. The development server compiled each page on
  // its first visit, in the middle of a test.
  webServer: {
    command: "./scripts/test-client-server-integration.sh --serve",
    cwd: "..",
    name: "Testcontainers backend",
    url: "http://127.0.0.1:8081/actuator/health/readiness",
    reuseExistingServer: false,
    timeout: 180_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
  },
});
