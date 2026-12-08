import { describe, expect, it } from "vitest";

import {
  connectionId,
  connectionIssue,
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
});
