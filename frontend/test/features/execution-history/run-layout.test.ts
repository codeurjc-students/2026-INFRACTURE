import { describe, expect, it } from "vitest";
import {
  fitBoard,
  layOut,
} from "~/features/execution-history/run-layout";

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

describe("fitBoard", () => {
  const piece = { width: 180, height: 154 };
  const row = (columns: number) =>
    Array.from({ length: columns }, (_, column) => ({ column, row: 0 }));

  it("draws the pieces as large as the room allows, and in its middle", () => {
    const small = fitBoard(row(5), { width: 1000, height: 500 }, piece);
    const large = fitBoard(row(5), { width: 1600, height: 500 }, piece);

    expect(large.scale).toBeGreaterThan(small.scale);
    expect([small.width, small.height]).toEqual([1000, 500]);
    const first = small.place({ column: 0, row: 0 });
    const last = small.place({ column: 4, row: 0 });
    expect(first.x).toBeCloseTo(1000 - last.x - piece.width * small.scale);
  });

  it("never makes a single piece larger than what looks good", () => {
    const { scale } = fitBoard(row(1), { width: 3000, height: 2000 }, piece);
    expect(scale).toBe(1.3);
  });

  it("grows past a small screen instead of putting the names on top of each other", () => {
    const { width, place } = fitBoard(
      row(6),
      { width: 375, height: 400 },
      piece,
    );
    expect(width).toBeGreaterThan(375);
    expect(
      place({ column: 1, row: 0 }).x - place({ column: 0, row: 0 }).x,
    ).toBeGreaterThanOrEqual(168);
  });
});
