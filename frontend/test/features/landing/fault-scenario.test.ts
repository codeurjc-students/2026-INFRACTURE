import { describe, expect, it } from "vitest";
import {
  connectionState,
  DRAFT,
  formatP95,
  scenarioReducer,
  type NodeId,
  type ScenarioAction,
} from "~/features/landing/fault-scenario";

const at = "02:10";

function play(...actions: ScenarioAction[]) {
  return actions.reduce(scenarioReducer, DRAFT);
}

function broken(id: NodeId) {
  return play({ type: "inject", id, at }, { type: "spread", at });
}

describe("landing example scenario", () => {
  it("starts as a valid draft without readings", () => {
    expect(formatP95(DRAFT)).toBe("—");
    expect(connectionState(DRAFT, ["catalog", "db"])).toBe("draft");
  });

  it("degrades only the components that depend on the failed one", () => {
    const state = broken("db");

    expect(state.health).toEqual({
      checkout: "healthy",
      events: "healthy",
      orders: "degraded",
      catalog: "degraded",
      cache: "healthy",
      db: "failed",
    });
    expect(formatP95(state)).toBe("2.41 s");
    expect(connectionState(state, ["catalog", "db"])).toBe("failed");
    expect(connectionState(state, ["catalog", "cache"])).toBe("healthy");
  });

  it("keeps the rest healthy when nothing depends on the failed component", () => {
    const state = broken("orders");

    expect(Object.values(state.health).sort()).toEqual([
      "failed",
      ...Array(5).fill("healthy"),
    ]);
    expect(formatP95(state)).toBe("0.18 s");
    expect(state.log.at(-1)).toMatchObject({
      what: "nothing else is down",
      detail: "orders wait in the queue",
    });
  });

  it("reports errors instead of a latency while the catalog is down", () => {
    expect(formatP95(broken("catalog"))).toBe("errors");
  });

  it("recovers through Recovering and returns to the baseline", () => {
    const recovering = scenarioReducer(broken("db"), { type: "stop", at });
    expect(recovering.health.db).toBe("recovering");
    expect(recovering.health.catalog).toBe("healthy");
    expect(recovering.failed).toBeNull();

    const healthy = scenarioReducer(recovering, { type: "recovered", at });
    expect(healthy.health.db).toBe("healthy");
    expect(formatP95(healthy)).toBe("0.18 s");
  });

  it("ignores late events of a fault that is already over", () => {
    const running = play({ type: "run", at });

    for (const type of ["spread", "stop", "recovered"] as const) {
      expect(scenarioReducer(running, { type, at })).toBe(running);
    }
  });

  it("keeps the last three log lines with distinct ids", () => {
    const { log } = scenarioReducer(broken("db"), { type: "stop", at });

    expect(log).toHaveLength(3);
    expect(new Set(log.map(({ id }) => id)).size).toBe(3);
  });

  it("guides the visitor to the next button for the selected component", () => {
    const select: ScenarioAction = { type: "toggle", id: "cache" };

    expect(play(select).note).toBe("cache selected. Press Run.");
    expect(play({ type: "run", at }, select).note).toBe(
      "cache selected. Press Inject fault.",
    );
    expect(scenarioReducer(broken("db"), select).note).toBe(
      "cache selected. Press Stop fault, then Inject fault.",
    );
    expect(play(select, select).selected).toBeNull();
  });
});
