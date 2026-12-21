import { describe, expect, it } from "vitest";
import { heatPaths } from "~/components/heat-columns";

describe("heat columns", () => {
  it("stacks one dot per unit, from cold at the bottom to hot at the top", () => {
    expect(heatPaths([1, 5], 5)).toEqual([
      "M8 72h0M24 72h0",
      "M24 56h0",
      "M24 40h0M24 24h0",
      "M24 8h0",
    ]);
  });

  it("never draws above its height", () => {
    expect(heatPaths([9], 5)).toEqual(heatPaths([5], 5));
  });
});
