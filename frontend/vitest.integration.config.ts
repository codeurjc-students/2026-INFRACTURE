import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    // Every file talks to the same backend, and one of them disables a component for a moment.
    fileParallelism: false,
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        url: "http://127.0.0.1:8081",
      },
    },
    // The script runs the client twice: against a backend without examples and against one with them.
    include: [
      process.env.INFRACTURE_EXAMPLES === "load"
        ? "test/integration/examples/*.test.tsx"
        : "test/integration/*.test.tsx",
    ],
    setupFiles: "./test/setup.ts",
  },
});
