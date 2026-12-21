import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { getComponentTemplates } from "~/features/component-catalogue/api/component-template-service";

const nodeFetch = globalThis.fetch;

beforeAll(() => {
  // Resolve browser-relative paths for Node while keeping real HTTP requests.
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    nodeFetch(typeof input === "string" ? new URL(input, window.location.origin) : input, init),
  );
});

afterAll(() => vi.unstubAllGlobals());

it("reads every page of the templates persisted by the real backend", async () => {
  const first = await getComponentTemplates();

  expect(first.content).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        key: "http-service",
        name: "HTTP Service",
        type: "HTTP_SERVICE",
      }),
    ]),
  );
  expect(first.content).toHaveLength(10);
  expect(first.page).toEqual({ size: 10, number: 0, totalElements: 12, totalPages: 2 });

  const last = await getComponentTemplates(1);
  expect(last.content.map((template) => template.key)).toEqual([
    "worker-variant-5",
    "worker-variant-6",
  ]);
});

it("rejects an invalid page through the real API", async () => {
  await expect(getComponentTemplates(-1)).rejects.toMatchObject({ status: 400 });
});
