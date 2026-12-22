import { describe, expect, it } from "vitest";
import { layOut } from "~/features/execution-history/run-layout";

const link = (from: string, to: string) => ({ from, to });

describe("layOut", () => {
  it("puts each component a column after whoever calls it", () => {
    const cells = layOut(
      ["load", "api", "queue", "worker"],
      [link("load", "api"), link("api", "queue"), link("queue", "worker")],
    );

    expect([...cells.values()]).toEqual([
      { column: 0, row: 0 },
      { column: 1, row: 0 },
      { column: 2, row: 0 },
      { column: 3, row: 0 },
    ]);
  });

  it("stacks the components of a column around the one that calls them", () => {
    const cells = layOut(
      ["load", "balancer", "a", "b", "db"],
      [
        link("load", "balancer"),
        link("balancer", "a"),
        link("balancer", "b"),
        link("a", "db"),
        link("b", "db"),
      ],
    );

    expect(cells.get("a")).toEqual({ column: 2, row: 0 });
    expect(cells.get("b")).toEqual({ column: 2, row: 1 });
    expect(cells.get("balancer")).toEqual({ column: 1, row: 0.5 });
    expect(cells.get("db")).toEqual({ column: 3, row: 0.5 });
  });

  it("leaves a free row for a connection that jumps over a column", () => {
    const cells = layOut(
      ["api", "queue", "worker", "db"],
      [
        link("api", "queue"),
        link("queue", "worker"),
        link("worker", "db"),
        link("api", "db"),
      ],
    );

    expect(cells.get("db")!.row).toBe(cells.get("api")!.row);
    expect(cells.get("queue")!.row).not.toBe(cells.get("api")!.row);
  });

  it("places services that call each other in a circle, and those nobody calls", () => {
    const cells = layOut(["a", "b", "alone"], [link("a", "b"), link("b", "a")]);

    expect(cells.get("a")!.column).toBe(0);
    expect(cells.get("b")!.column).toBe(1);
    expect(cells.get("alone")).toEqual({ column: 0, row: 1 });
  });
});
