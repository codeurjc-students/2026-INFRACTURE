import { configDefaults, defineConfig } from "vitest/config";

const sharedExclude = [
  ...configDefaults.exclude,
  "test/integration/**",
  "test/system/**",
  "test/execution/**",
];

// Pure unit tests that do not touch DOM APIs run in Node to skip jsdom boot overhead.
const nodeTests = [
  "test/components/heat-columns.test.ts",
  "test/features/admin/admin-catalogue-service.test.ts",
  "test/features/admin/admin-project-service.test.ts",
  "test/features/admin/admin-user-service.test.ts",
  "test/features/auth/live-check.test.ts",
  "test/features/auth/public-profile-service.test.ts",
  "test/features/auth/session.test.ts",
  "test/features/component-catalogue/api/component-template-service.test.ts",
  "test/features/execution-history/execution-history-service.test.ts",
  "test/features/execution-history/history-format.test.ts",
  "test/features/execution-history/run-findings.test.ts",
  "test/features/execution-history/run-layout.test.ts",
  "test/features/execution-history/run-measures.test.ts",
  "test/features/execution-history/run-series.test.ts",
  "test/features/landing/fault-scenario.test.ts",
  "test/features/profile/activity-service.test.ts",
  "test/features/projects/details-form-data.test.ts",
  "test/features/scenario-canvas/connections.test.ts",
  "test/features/scenario-canvas/event-text.test.ts",
  "test/features/scenario-canvas/execution-counters.test.ts",
  "test/features/scenario-canvas/execution-status.test.ts",
  "test/features/scenario-canvas/graph-reducer.test.ts",
  "test/features/scenario-canvas/piece-drawings.test.ts",
  "test/routes/route-exports.test.ts",
];

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    coverage: {
      // Generated React Router files live outside app/, so no exclusions are needed.
      include: ["app/**/*.{ts,tsx}"],
      provider: "v8",
      reporter: ["text", "html", ["lcov", { projectRoot: ".." }]],
      thresholds: {
        lines: 70,
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: nodeTests,
          exclude: sharedExclude,
        },
      },
      {
        extends: true,
        test: {
          name: "jsdom",
          environment: "jsdom",
          exclude: [...sharedExclude, ...nodeTests],
          setupFiles: "./test/setup.ts",
        },
      },
    ],
  },
});
