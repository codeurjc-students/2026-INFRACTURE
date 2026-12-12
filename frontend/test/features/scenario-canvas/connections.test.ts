import { describe, expect, it } from "vitest";

import {
  connectionId,
  connectionIssue,
  offeredCapabilitiesMap,
  toConnection,
  toEdge,
} from "~/features/scenario-canvas/connections";
import type { ComponentNode } from "~/features/scenario-canvas/graph-reducer";
import { componentContracts } from "../../fixtures/component-templates";

const contractsByType = new Map(
  componentContracts.map((contract) => [contract.type, contract]),
);

function node(
  id: string,
  name: string,
  templateKey: string,
  type: string,
  profile: string,
): ComponentNode {
  return {
    id,
    type: "component",
    position: { x: 0, y: 0 },
    data: { templateKey, type, name, profile, parameters: {} },
  };
}

const orders = node(
  "a",
  "orders-api",
  "http-service",
  "HTTP_SERVICE",
  "CACHE_ASIDE",
);
const cache = node("b", "cache", "redis", "REDIS", "DEFAULT");
const database = node("c", "orders-db", "postgresql", "POSTGRESQL", "DEFAULT");

describe("connections", () => {
  it("lets a port reach only nodes that offer a capability it accepts", () => {
    expect(connectionIssue(orders, "cache", cache, contractsByType)).toBeNull();
    expect(
      connectionIssue(orders, "database", database, contractsByType),
    ).toBeNull();
    expect(connectionIssue(orders, "cache", database, contractsByType)).toBe(
      "Port cache of orders-api needs KEY_VALUE, which orders-db does not offer",
    );
  });

  it("checks connections by component type even when the node's template key is disabled or retired", () => {
    const disabledTemplateNode = node(
      "d",
      "legacy-api",
      "disabled-http-template",
      "HTTP_SERVICE",
      "CACHE_ASIDE",
    );
    expect(
      connectionIssue(disabledTemplateNode, "cache", cache, contractsByType),
    ).toBeNull();
    expect(
      connectionIssue(disabledTemplateNode, "cache", database, contractsByType),
    ).toBe(
      "Port cache of legacy-api needs KEY_VALUE, which orders-db does not offer",
    );
  });

  it("flags a connection whose port the new profile no longer has", () => {
    const stateless = {
      ...orders,
      data: { ...orders.data, profile: "STATELESS" },
    };
    expect(connectionIssue(stateless, "cache", cache, contractsByType)).toBe(
      "orders-api has no port cache in profile STATELESS",
    );
  });

  it("does not judge nodes whose type contract or profile it does not know", () => {
    const unknown = node("d", "legacy", "retired", "UNKNOWN_TYPE", "OLD");
    expect(
      connectionIssue(unknown, "cache", cache, contractsByType),
    ).toBeNull();
    expect(
      connectionIssue(orders, "cache", unknown, contractsByType),
    ).toBeNull();
  });

  it("allows Worker result port to connect to PostgreSQL or Redis and rejects RabbitMQ or HTTP", () => {
    const workerNode = node(
      "w",
      "tasks-worker",
      "worker",
      "WORKER",
      "CONSUMER",
    );
    const broker = node("m", "tasks-broker", "rabbitmq", "RABBITMQ", "DEFAULT");

    expect(
      connectionIssue(workerNode, "queue", broker, contractsByType),
    ).toBeNull();
    expect(
      connectionIssue(workerNode, "result", database, contractsByType),
    ).toBeNull();
    expect(
      connectionIssue(workerNode, "result", cache, contractsByType),
    ).toBeNull();
    expect(connectionIssue(workerNode, "result", broker, contractsByType)).toBe(
      "Port result of tasks-worker needs SQL_DATABASE or KEY_VALUE, which tasks-broker does not offer",
    );
    expect(connectionIssue(workerNode, "result", orders, contractsByType)).toBe(
      "Port result of tasks-worker needs SQL_DATABASE or KEY_VALUE, which orders-api does not offer",
    );
  });

  it("uses the backend issue key as the arrow id and keeps the port as its handle", () => {
    const connection = { sourceKey: "a", port: "cache", targetKey: "b" };

    expect(connectionId(connection)).toBe("a:cache:b");
    expect(toEdge(connection)).toMatchObject({
      id: "a:cache:b",
      source: "a",
      sourceHandle: "cache",
      target: "b",
    });
    expect(toConnection(toEdge(connection))).toEqual(connection);
  });

  it("computes Load Balancer offered capabilities as HTTP plus the intersection of its backends", () => {
    const lb = node(
      "lb",
      "edge-lb",
      "load-balancer",
      "LOAD_BALANCER",
      "ROUND_ROBIN",
    );
    const api1 = node(
      "api1",
      "api-1",
      "http-service",
      "HTTP_SERVICE",
      "CACHE_ASIDE",
    );
    const api2 = node(
      "api2",
      "api-2",
      "http-service",
      "HTTP_SERVICE",
      "CACHE_ASIDE",
    );
    const stateless = node(
      "api3",
      "api-3",
      "http-service",
      "HTTP_SERVICE",
      "STATELESS",
    );

    expect(connectionIssue(lb, "backends", api1, contractsByType)).toBeNull();
    expect(connectionIssue(lb, "backends", database, contractsByType)).toBe(
      "Port backends of edge-lb needs HTTP, which orders-db does not offer",
    );

    // Zero backends -> only HTTP.
    expect(offeredCapabilitiesMap([lb], [], contractsByType).get("lb")).toEqual(
      ["HTTP"],
    );

    // Two CACHE_ASIDE backends -> HTTP + RESOURCE_READ + RESOURCE_WRITE.
    const bothCache = offeredCapabilitiesMap(
      [lb, api1, api2],
      [
        toEdge({ sourceKey: "lb", port: "backends", targetKey: "api1" }),
        toEdge({ sourceKey: "lb", port: "backends", targetKey: "api2" }),
      ],
      contractsByType,
    );
    expect(bothCache.get("lb")).toEqual([
      "HTTP",
      "RESOURCE_READ",
      "RESOURCE_WRITE",
    ]);

    // Mixed CACHE_ASIDE + STATELESS -> only HTTP.
    const mixed = offeredCapabilitiesMap(
      [lb, api1, stateless],
      [
        toEdge({ sourceKey: "lb", port: "backends", targetKey: "api1" }),
        toEdge({ sourceKey: "lb", port: "backends", targetKey: "api3" }),
      ],
      contractsByType,
    );
    expect(mixed.get("lb")).toEqual(["HTTP"]);

    // Cycle LB1 -> LB2 -> LB1 terminates cleanly without infinite recursion.
    const lb2 = node(
      "lb2",
      "inner-lb",
      "load-balancer",
      "LOAD_BALANCER",
      "LEAST_CONNECTIONS",
    );
    const cyclic = offeredCapabilitiesMap(
      [lb, lb2],
      [
        toEdge({ sourceKey: "lb", port: "backends", targetKey: "lb2" }),
        toEdge({ sourceKey: "lb2", port: "backends", targetKey: "lb" }),
      ],
      contractsByType,
    );
    expect(cyclic.get("lb")).toEqual(["HTTP"]);

    // Unknown backend profile returns null so workload validation does not fabricate a mismatch.
    const unknown = node(
      "bad",
      "bad-api",
      "http-service",
      "HTTP_SERVICE",
      "NO_SUCH_PROFILE",
    );
    const withUnknown = offeredCapabilitiesMap(
      [lb, unknown],
      [toEdge({ sourceKey: "lb", port: "backends", targetKey: "bad" })],
      contractsByType,
    );
    expect(withUnknown.get("lb")).toBeNull();

    // Miswired non-HTTP backend (PostgreSQL) never leaks SQL_DATABASE through LB.
    const withDb = offeredCapabilitiesMap(
      [lb, database],
      [toEdge({ sourceKey: "lb", port: "backends", targetKey: "c" })],
      contractsByType,
    );
    expect(withDb.get("lb")).toEqual(["HTTP"]);
  });

  it("forwards capabilities through DOWNSTREAM_HTTP chains and stacked gateways + Load Balancers", () => {
    const gateway = node(
      "gw",
      "gateway-api",
      "http-service",
      "HTTP_SERVICE",
      "DOWNSTREAM_HTTP",
    );
    const lb = node(
      "lb",
      "edge-lb",
      "load-balancer",
      "LOAD_BALANCER",
      "ROUND_ROBIN",
    );
    const api1 = node(
      "api1",
      "api-1",
      "http-service",
      "HTTP_SERVICE",
      "CACHE_ASIDE",
    );
    const api2 = node(
      "api2",
      "api-2",
      "http-service",
      "HTTP_SERVICE",
      "CACHE_ASIDE",
    );
    const producer = node(
      "prod",
      "tasks-api",
      "http-service",
      "HTTP_SERVICE",
      "QUEUE_PRODUCER",
    );

    // Gateway -> LB -> 2x CACHE_ASIDE
    const stacked = offeredCapabilitiesMap(
      [gateway, lb, api1, api2],
      [
        toEdge({ sourceKey: "gw", port: "downstream", targetKey: "lb" }),
        toEdge({ sourceKey: "lb", port: "backends", targetKey: "api1" }),
        toEdge({ sourceKey: "lb", port: "backends", targetKey: "api2" }),
      ],
      contractsByType,
    );
    expect(stacked.get("gw")).toEqual([
      "HTTP",
      "RESOURCE_READ",
      "RESOURCE_WRITE",
    ]);

    const toProducer = offeredCapabilitiesMap(
      [gateway, producer],
      [toEdge({ sourceKey: "gw", port: "downstream", targetKey: "prod" })],
      contractsByType,
    );
    expect(toProducer.get("gw")).toEqual(["HTTP", "TASK_CREATE"]);

    // A cycle ends instead of recursing forever.
    const gateway2 = node(
      "gw2",
      "gateway-2",
      "http-service",
      "HTTP_SERVICE",
      "DOWNSTREAM_HTTP",
    );
    const cyclic = offeredCapabilitiesMap(
      [gateway, gateway2],
      [
        toEdge({ sourceKey: "gw", port: "downstream", targetKey: "gw2" }),
        toEdge({ sourceKey: "gw2", port: "downstream", targetKey: "gw" }),
      ],
      contractsByType,
    );
    expect(cyclic.get("gw")).toEqual(["HTTP"]);
  });

  it("forwards only what the downstream offers and intersects mixed Load Balancer backends", () => {
    const gateway = node(
      "gw",
      "gateway-api",
      "http-service",
      "HTTP_SERVICE",
      "DOWNSTREAM_HTTP",
    );
    const stateless = node(
      "plain",
      "plain-api",
      "http-service",
      "HTTP_SERVICE",
      "STATELESS",
    );
    const cacheAside = node(
      "api1",
      "api-1",
      "http-service",
      "HTTP_SERVICE",
      "CACHE_ASIDE",
    );
    const lb = node(
      "lb",
      "edge-lb",
      "load-balancer",
      "LOAD_BALANCER",
      "ROUND_ROBIN",
    );

    const toStateless = offeredCapabilitiesMap(
      [gateway, stateless],
      [toEdge({ sourceKey: "gw", port: "downstream", targetKey: "plain" })],
      contractsByType,
    );
    expect(toStateless.get("gw")).toEqual(["HTTP"]);

    // LB -> {gateway -> CACHE_ASIDE, STATELESS} offers only what both share.
    const mixed = offeredCapabilitiesMap(
      [lb, gateway, cacheAside, stateless],
      [
        toEdge({ sourceKey: "lb", port: "backends", targetKey: "gw" }),
        toEdge({ sourceKey: "lb", port: "backends", targetKey: "plain" }),
        toEdge({ sourceKey: "gw", port: "downstream", targetKey: "api1" }),
      ],
      contractsByType,
    );
    expect(mixed.get("gw")).toEqual([
      "HTTP",
      "RESOURCE_READ",
      "RESOURCE_WRITE",
    ]);
    expect(mixed.get("lb")).toEqual(["HTTP"]);
  });
});
