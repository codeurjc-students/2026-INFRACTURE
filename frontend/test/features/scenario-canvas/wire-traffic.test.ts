import { describe, expect, it } from "vitest";

import type {
  ExecutionMetricsDTO,
  MetricDescriptorDTO,
} from "~/features/scenario-canvas/model/ExecutionMetricsDTO";
import {
  messagesWaiting,
  wireRate,
} from "~/features/scenario-canvas/wire-traffic";

const API = "3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10";
const CACHE = "7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a";

// Two readings of one component, 5 seconds apart.
function series(first: Record<string, number>, last: Record<string, number>) {
  const counters: MetricDescriptorDTO[] = Object.keys(last).map((name) => ({
    name,
    kind: name === "messages_ready" ? "GAUGE" : "COUNTER",
    unit: null,
  }));
  const metrics: ExecutionMetricsDTO = {
    source: "DOCKER_STATS",
    cpuUnit: "PERCENT_OF_ONE_CORE",
    memoryUnit: "BYTES",
    intervalSeconds: 5,
    capturing: true,
    hasMore: false,
    nextAfter: 2,
    components: [
      {
        key: API,
        name: "api",
        cpuLimitPercent: 50,
        memoryLimitBytes: 1024,
        counters,
      },
    ],
    samples: [],
  };
  const samples = [first, last].map((values, index) => ({
    id: index + 1,
    componentKey: API,
    at: new Date(Date.UTC(2026, 10, 23, 10, 0, index * 5)).toISOString(),
    cpuPercent: 1,
    memoryBytes: 1,
    counters: values,
  }));
  return { metrics, samples };
}

describe("wire traffic", () => {
  it("adds hits and misses into the rate of the cache wire", () => {
    const readings = series(
      { cache_hits: 10, cache_misses: 0 },
      { cache_hits: 25, cache_misses: 5 },
    );
    expect(wireRate(API, "cache", CACHE, readings)).toBe(4);
  });

  it("invents no rate without a reading for that port or component", () => {
    const readings = series({ cache_hits: 0 }, { cache_hits: 5 });
    expect(wireRate(API, "database", CACHE, readings)).toBeNull();
    expect(wireRate(CACHE, "cache", API, readings)).toBeNull();
    expect(
      wireRate(API, "cache", CACHE, { metrics: null, samples: [] }),
    ).toBeNull();
  });

  it("reads the messages a queue holds now, not how many arrived", () => {
    const readings = series({ messages_ready: 9 }, { messages_ready: 3 });
    expect(messagesWaiting(API, readings)).toBe(3);
    expect(messagesWaiting(CACHE, readings)).toBeNull();
  });
});
