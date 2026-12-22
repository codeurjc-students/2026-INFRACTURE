import { describe, expect, it } from "vitest";

const ALLOWED = new Set([
  "default",
  "clientLoader",
  "clientAction",
  "ErrorBoundary",
  "HydrateFallback",
  "Layout",
  "handle",
  "headers",
  "links",
  "meta",
  "shouldRevalidate",
]);

const routes = import.meta.glob("../../app/routes/*.tsx");

describe("route modules", () => {
  // The production build drops any other export, and the page fails there while it works in development.
  it.each(Object.keys(routes))("%s only exports what a route can", async (path) => {
    const exported = Object.keys((await routes[path]()) as object);
    expect(exported.filter((name) => !ALLOWED.has(name))).toEqual([]);
  });
});
