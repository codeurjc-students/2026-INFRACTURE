import { describe, expect, it } from "vitest";
import { PIECE_BOX } from "~/features/scenario-canvas/canvas-pieces";
import {
  DRAWINGS,
  queueMarkup,
} from "~/features/scenario-canvas/piece-drawings";

const lit = (markup: string) => markup.split('class="lit"').length - 1;

describe("component drawings", () => {
  it("are the same on the project covers, which the backend draws from this file", async () => {
    const lines = Object.entries(DRAWINGS).map(
      ([type, { left, right, markup }]) =>
        `${type} ${left} ${right} ${markup}\n`,
    );
    // After changing a drawing: npx vitest run piece-drawings -u, and raise STYLE in ProjectCoverService.
    await expect(lines.join("")).toMatchFileSnapshot(
      "../../../../backend/src/main/resources/covers/pieces.txt",
    );
  });

  it.each(Object.entries(DRAWINGS))(
    "%s meets its wires inside its own space",
    (_, { left, right, markup }) => {
      expect(left).toBeGreaterThan(0);
      expect(right).toBeGreaterThan(left);
      expect(right).toBeLessThan(PIECE_BOX.width);
      expect(markup).not.toContain("NaN");
    },
  );

  it.each([
    [0, 0],
    [1, 1],
    [3, 3],
    [4, 4],
    [80, 4],
  ])(
    "a queue with %i waiting messages shows %i letters",
    (waiting, letters) => {
      expect(lit(queueMarkup(waiting))).toBe(letters);
    },
  );
});
