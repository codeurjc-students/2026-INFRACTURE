import { describe, expect, it } from "vitest";

import {
  backendReadings,
  counterLabel,
  counterReadings,
  formatBackendTraffic,
  formatCounter,
  latestCounterAt,
} from "~/features/scenario-canvas/execution-counters";
import type {
  MetricComponentDTO,
  MetricDescriptorDTO,
  MetricSampleDTO,
} from "~/features/scenario-canvas/model/ExecutionMetricsDTO";

const ORDERS = "3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10";
const DATABASE = "7c2e4a6b-8d0f-4b1c-9e3a-5f7b9d1c3e5a";
const BROKER = "0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e";

function counter(name: string, unit: string | null = null): MetricDescriptorDTO {
  return { name, kind: "COUNTER", unit };
}

function component(
  counters: (string | MetricDescriptorDTO)[],
  key = ORDERS,
): MetricComponentDTO {
  return {
    key,
    name: key === BROKER ? "tasks-broker" : "orders-api",
    cpuLimitPercent: 50,
    memoryLimitBytes: 384 * 1024 * 1024,
    counters: counters.map((entry) =>
      typeof entry === "string" ? counter(entry) : entry,
    ),
  };
}

function sample(
  id: number,
  seconds: number,
  counters: Record<string, number>,
  componentKey = ORDERS,
): MetricSampleDTO {
  return {
    id,
    componentKey,
    at: new Date(Date.UTC(2026, 10, 23, 10, 0, seconds)).toISOString(),
    cpuPercent: 1,
    memoryBytes: 1024,
    counters,
  };
}

const T5 = new Date(Date.UTC(2026, 10, 23, 10, 0, 5)).toISOString();
const T10 = new Date(Date.UTC(2026, 10, 23, 10, 0, 10)).toISOString();

describe("execution counters", () => {
  it("computes the latest total and per-second rate between the two latest readings of each counter", () => {
    const readings = counterReadings(
      component(["database_queries", "errors", "requests"]),
      [
        sample(1, 0, { requests: 100, errors: 0, database_queries: 50 }),
        sample(2, 5, { requests: 100 }, DATABASE),
        // Gap where scraping missed this node: the rate still spans the two samples that had a reading.
        sample(3, 5, {}),
        sample(4, 10, { requests: 200, errors: 0, database_queries: 125 }),
      ],
    );

    expect(readings).toEqual([
      {
        name: "requests",
        label: "Requests",
        kind: "COUNTER",
        unit: null,
        total: 200,
        ratePerSecond: 10,
        at: T10,
      },
      {
        name: "errors",
        label: "Errors",
        kind: "COUNTER",
        unit: null,
        total: 0,
        ratePerSecond: 0,
        at: T10,
      },
      {
        name: "database_queries",
        label: "Database queries",
        kind: "COUNTER",
        unit: null,
        total: 125,
        ratePerSecond: 7.5,
        at: T10,
      },
    ]);
    expect(counterLabel("requests_rejected")).toBe("Rejected (503)");
    expect(readings.map(formatCounter)).toEqual([
      "200 · 10/s",
      "0 · 0/s",
      "125 · 7.5/s",
    ]);
    expect(latestCounterAt(readings)).toBe(T10);
  });

  it("omits the rate on a single reading or when the counter went down, and reports absent counters as No reading", () => {
    const readings = counterReadings(component(["requests", "errors"]), [
      sample(1, 0, { requests: 80 }),
      sample(2, 5, { requests: 12 }),
    ]);

    expect(readings).toEqual([
      {
        name: "requests",
        label: "Requests",
        kind: "COUNTER",
        unit: null,
        total: 12,
        ratePerSecond: null,
        at: T5,
      },
      {
        name: "errors",
        label: "Errors",
        kind: "COUNTER",
        unit: null,
        total: null,
        ratePerSecond: null,
        at: null,
      },
    ]);
    expect(readings.map(formatCounter)).toEqual(["12", "No reading"]);
  });

  it("returns no readings when the component declares no counters", () => {
    expect(counterReadings(undefined, [])).toEqual([]);
    expect(
      counterReadings(component([]), [sample(1, 0, { requests: 1 })]),
    ).toEqual([]);
    expect(latestCounterAt([])).toBeNull();
  });

  it("orders and labels downstream HTTP counters", () => {
    const readings = counterReadings(
      component([
        "downstream_timeouts",
        "errors",
        "downstream_calls",
        "requests",
        "downstream_failures",
      ]),
      [
        sample(1, 0, {
          requests: 10,
          errors: 2,
          downstream_calls: 10,
          downstream_failures: 1,
          downstream_timeouts: 1,
        }),
        sample(2, 5, {
          requests: 20,
          errors: 3,
          downstream_calls: 20,
          downstream_failures: 2,
          downstream_timeouts: 1,
        }),
      ],
    );

    expect(readings).toEqual([
      {
        name: "requests",
        label: "Requests",
        kind: "COUNTER",
        unit: null,
        total: 20,
        ratePerSecond: 2,
        at: T5,
      },
      {
        name: "errors",
        label: "Errors",
        kind: "COUNTER",
        unit: null,
        total: 3,
        ratePerSecond: 0.2,
        at: T5,
      },
      {
        name: "downstream_calls",
        label: "Downstream calls",
        kind: "COUNTER",
        unit: null,
        total: 20,
        ratePerSecond: 2,
        at: T5,
      },
      {
        name: "downstream_failures",
        label: "Downstream failures",
        kind: "COUNTER",
        unit: null,
        total: 2,
        ratePerSecond: 0.2,
        at: T5,
      },
      {
        name: "downstream_timeouts",
        label: "Downstream timeouts",
        kind: "COUNTER",
        unit: null,
        total: 1,
        ratePerSecond: 0,
        at: T5,
      },
    ]);
  });

  it("orders and labels cache-aside counters before database queries", () => {
    const readings = counterReadings(
      component([
        "database_queries",
        "cache_errors",
        "cache_misses",
        "errors",
        "cache_hits",
        "requests",
      ]),
      [
        sample(1, 0, {
          requests: 20,
          errors: 0,
          cache_hits: 10,
          cache_misses: 10,
          cache_errors: 0,
          database_queries: 11,
        }),
        sample(2, 5, {
          requests: 70,
          errors: 1,
          cache_hits: 55,
          cache_misses: 14,
          cache_errors: 1,
          database_queries: 16,
        }),
      ],
    );

    expect(readings.map((reading) => reading.name)).toEqual([
      "requests",
      "errors",
      "cache_hits",
      "cache_misses",
      "cache_errors",
      "database_queries",
    ]);
    expect(readings.map(formatCounter)).toEqual([
      "70 · 10/s",
      "1 · 0.2/s",
      "55 · 9/s",
      "14 · 0.8/s",
      "1 · 0.2/s",
      "16 · 1/s",
    ]);
  });

  it("treats RabbitMQ queue depth metrics as gauges without per-second rates and formats units", () => {
    const readings = counterReadings(
      component(
        [
          { name: "messages_delivered", kind: "COUNTER", unit: "messages" },
          { name: "messages_ready", kind: "GAUGE", unit: "messages" },
          { name: "messages_published", kind: "COUNTER", unit: "messages" },
          { name: "messages_unacked", kind: "GAUGE", unit: "messages" },
        ],
        BROKER,
      ),
      [
        sample(
          1,
          0,
          {
            messages_ready: 2,
            messages_unacked: 1,
            messages_published: 2,
            messages_delivered: 0,
          },
          BROKER,
        ),
        sample(
          2,
          5,
          {
            messages_ready: 7,
            messages_unacked: 0,
            messages_published: 8,
            messages_delivered: 0,
          },
          BROKER,
        ),
      ],
    );

    expect(readings).toEqual([
      {
        name: "messages_ready",
        label: "Messages ready",
        kind: "GAUGE",
        unit: "messages",
        total: 7,
        ratePerSecond: null,
        at: T5,
      },
      {
        name: "messages_unacked",
        label: "Messages unacked",
        kind: "GAUGE",
        unit: "messages",
        total: 0,
        ratePerSecond: null,
        at: T5,
      },
      {
        name: "messages_published",
        label: "Messages published",
        kind: "COUNTER",
        unit: "messages",
        total: 8,
        ratePerSecond: 1.2,
        at: T5,
      },
      {
        name: "messages_delivered",
        label: "Messages delivered",
        kind: "COUNTER",
        unit: "messages",
        total: 0,
        ratePerSecond: 0,
        at: T5,
      },
    ]);
    expect(readings.map(formatCounter)).toEqual([
      "7 messages",
      "0 messages",
      "8 messages · 1.2/s",
      "0 messages · 0/s",
    ]);
    expect(latestCounterAt(readings)).toBe(T5);
  });

  it("orders and formats QUEUE_PRODUCER task publication counters with units", () => {
    const readings = counterReadings(
      component([
        { name: "tasks_publish_failed", kind: "COUNTER", unit: "tasks" },
        "errors",
        { name: "tasks_published", kind: "COUNTER", unit: "tasks" },
        "requests",
      ]),
      [
        sample(1, 0, {
          requests: 5,
          errors: 0,
          tasks_published: 5,
          tasks_publish_failed: 0,
        }),
        sample(2, 5, {
          requests: 15,
          errors: 1,
          tasks_published: 14,
          tasks_publish_failed: 1,
        }),
      ],
    );

    expect(readings.map((reading) => reading.label)).toEqual([
      "Requests",
      "Errors",
      "Tasks published",
      "Publish failures",
    ]);
    expect(readings.map(formatCounter)).toEqual([
      "15 · 2/s",
      "1 · 0.2/s",
      "14 tasks · 1.8/s",
      "1 tasks · 0.2/s",
    ]);
  });

  it("orders and formats Worker task counters and average processing time gauge", () => {
    const WORKER = "4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f";
    const readings = counterReadings(
      component(
        [
          { name: "processing_time_avg_ms", kind: "GAUGE", unit: "ms" },
          { name: "tasks_failed", kind: "COUNTER", unit: "tasks" },
          { name: "tasks_completed", kind: "COUNTER", unit: "tasks" },
          { name: "tasks_retried", kind: "COUNTER", unit: "tasks" },
        ],
        WORKER,
      ),
      [
        sample(
          1,
          0,
          {
            tasks_completed: 2,
            tasks_retried: 2,
            tasks_failed: 1,
            processing_time_avg_ms: 102.5,
          },
          WORKER,
        ),
        sample(
          2,
          5,
          {
            tasks_completed: 7,
            tasks_retried: 6,
            tasks_failed: 3,
            processing_time_avg_ms: 105.25,
          },
          WORKER,
        ),
      ],
    );

    expect(readings.map((reading) => reading.label)).toEqual([
      "Tasks completed",
      "Tasks retried",
      "Tasks failed",
      "Avg processing time",
    ]);
    expect(readings.map(formatCounter)).toEqual([
      "7 tasks · 1/s",
      "6 tasks · 0.8/s",
      "3 tasks · 0.4/s",
      "105.25 ms",
    ]);

    // Before any task runs, avg processing time is omitted by scraper and renders as No reading.
    const emptyAvg = counterReadings(
      component(
        [
          { name: "tasks_completed", kind: "COUNTER", unit: "tasks" },
          { name: "processing_time_avg_ms", kind: "GAUGE", unit: "ms" },
        ],
        WORKER,
      ),
      [sample(1, 0, { tasks_completed: 0 }, WORKER)],
    );
    expect(emptyAvg.map(formatCounter)).toEqual(["0 tasks", "No reading"]);
  });

  it("orders and formats Worker result storage counters between task failures and avg processing time", () => {
    const WORKER = "4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f";
    const readings = counterReadings(
      component(
        [
          { name: "processing_time_avg_ms", kind: "GAUGE", unit: "ms" },
          { name: "results_write_failed", kind: "COUNTER", unit: "results" },
          { name: "tasks_failed", kind: "COUNTER", unit: "tasks" },
          { name: "results_written", kind: "COUNTER", unit: "results" },
          { name: "tasks_completed", kind: "COUNTER", unit: "tasks" },
          { name: "tasks_retried", kind: "COUNTER", unit: "tasks" },
        ],
        WORKER,
      ),
      [
        sample(
          1,
          0,
          {
            tasks_completed: 3,
            tasks_retried: 1,
            tasks_failed: 0,
            results_written: 3,
            results_write_failed: 1,
            processing_time_avg_ms: 42.5,
          },
          WORKER,
        ),
        sample(
          2,
          5,
          {
            tasks_completed: 13,
            tasks_retried: 2,
            tasks_failed: 1,
            results_written: 13,
            results_write_failed: 2,
            processing_time_avg_ms: 48,
          },
          WORKER,
        ),
      ],
    );

    expect(readings.map((reading) => reading.label)).toEqual([
      "Tasks completed",
      "Tasks retried",
      "Tasks failed",
      "Results written",
      "Result write failures",
      "Avg processing time",
    ]);
    expect(readings.map(formatCounter)).toEqual([
      "13 tasks · 2/s",
      "2 tasks · 0.2/s",
      "1 tasks · 0.2/s",
      "13 results · 2/s",
      "2 results · 0.2/s",
      "48 ms",
    ]);
  });

  it("separates Load Balancer top-level counters from per-backend UP/DOWN state and traffic readings", () => {
    const LB = "11111111-1111-4111-8111-111111111111";
    const API_A = "22222222-2222-4222-8222-222222222222";
    const API_B = "33333333-3333-4333-8333-333333333333";
    const lbComponent = component(
      [
        { name: "active_backends", kind: "GAUGE", unit: null },
        { name: "requests", kind: "COUNTER", unit: null },
        {
          name: `backend:${API_B}:requests`,
          kind: "COUNTER",
          unit: null,
          subject: API_B,
          subjectLabel: "api-2",
        },
        {
          name: `backend:${API_B}:up`,
          kind: "GAUGE",
          unit: "state",
          subject: API_B,
          subjectLabel: "api-2",
        },
        {
          name: `backend:${API_A}:requests`,
          kind: "COUNTER",
          unit: null,
          subject: API_A,
          subjectLabel: "api-1",
        },
        {
          name: `backend:${API_A}:up`,
          kind: "GAUGE",
          unit: "state",
          subject: API_A,
          subjectLabel: "api-1",
        },
      ],
      LB,
    );
    const samples = [
      sample(
        1,
        0,
        {
          requests: 20,
          active_backends: 2,
          [`backend:${API_A}:requests`]: 10,
          [`backend:${API_A}:up`]: 1,
          [`backend:${API_B}:requests`]: 10,
          [`backend:${API_B}:up`]: 1,
        },
        LB,
      ),
      sample(
        2,
        5,
        {
          requests: 45,
          active_backends: 1,
          [`backend:${API_A}:requests`]: 10,
          [`backend:${API_A}:up`]: 0,
          [`backend:${API_B}:requests`]: 35,
          [`backend:${API_B}:up`]: 1,
        },
        LB,
      ),
    ];

    const topLevel = counterReadings(lbComponent, samples);
    expect(topLevel.map((reading) => reading.label)).toEqual([
      "Requests",
      "Active backends",
    ]);
    expect(topLevel.map(formatCounter)).toEqual(["45 · 5/s", "1"]);

    const backends = backendReadings(lbComponent, samples);
    // Sorted alphabetically by subjectLabel regardless of descriptor order.
    expect(backends).toEqual([
      {
        key: API_A,
        label: "api-1",
        state: "DOWN",
        requests: 10,
        ratePerSecond: 0,
        at: T5,
      },
      {
        key: API_B,
        label: "api-2",
        state: "UP",
        requests: 35,
        ratePerSecond: 5,
        at: T5,
      },
    ]);
    expect(backends.map(formatBackendTraffic)).toEqual(["10 · 0/s", "35 · 5/s"]);
    expect(latestCounterAt([], backends)).toBe(T5);

    // Missing samples report state=null and "No reading".
    const unread = backendReadings(lbComponent, []);
    expect(unread[0].state).toBeNull();
    expect(formatBackendTraffic(unread[0])).toBe("No reading");
  });

  it("humanizes future counter names", () => {
    expect(counterLabel("queue_depth")).toBe("Queue depth");
  });
});
