import { describe, expect, it } from "vitest";

import { changesFrom, composition } from "~/features/projects/scenario-changes";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";

function graph(
  parts: [
    type: string,
    profile?: string,
    parameters?: Record<string, number>,
  ][],
  requestsPerSecond = 5,
): PublicScenarioGraphDTO {
  return {
    revision: 1,
    components: parts.map(
      ([type, profile = "DEFAULT", parameters = {}], i) => ({
        key: `node-${i}`,
        templateKey: type.toLowerCase(),
        type,
        name: `node-${i}`,
        position: { x: 0, y: 0 },
        profile,
        parameters,
      }),
    ),
    connections: [],
    workload: {
      targetKey: "node-0",
      profile: "REPEATED_READ",
      parameters: { requestsPerSecond, durationSeconds: 60 },
      seed: 1,
    },
  };
}

describe("scenario changes", () => {
  it("names the blocks of a design", () => {
    expect(
      composition(graph([["HTTP_SERVICE"], ["HTTP_SERVICE"], ["REDIS"]])),
    ).toBe("2\u00a0×\u00a0HTTP Service, Redis");
    expect(composition(graph([]))).toBe("Empty canvas");
  });

  it("lists the blocks added and removed and the new load", () => {
    expect(
      changesFrom(
        graph([["HTTP_SERVICE"], ["POSTGRESQL"]]),
        graph([["HTTP_SERVICE"], ["HTTP_SERVICE"], ["REDIS"]], 15),
      ),
    ).toEqual(["+ HTTP Service", "− PostgreSQL", "+ Redis", "5 → 15 req/s"]);
  });

  it("explains a parameter and a profile that changed", () => {
    expect(
      changesFrom(
        graph([
          ["LOAD_BALANCER", "ROUND_ROBIN"],
          ["POSTGRESQL", "DEFAULT", { queryDelayMs: 20 }],
        ]),
        graph([
          ["LOAD_BALANCER", "LEAST_CONNECTIONS"],
          ["POSTGRESQL", "DEFAULT", { queryDelayMs: 200 }],
        ]),
      ),
    ).toEqual(["Round robin → Least connections", "Query delay 20 → 200 ms"]);
  });

  it("finds nothing to say about two equal designs", () => {
    const design = graph([
      ["HTTP_SERVICE", "HTTP_API", { responseDelayMs: 20 }],
    ]);
    expect(changesFrom(design, design)).toEqual([]);
  });
});
