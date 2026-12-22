import { DRAWINGS, type Drawing } from "./piece-drawings";

// How components sit on a canvas. The drawings are solid, but the board stays flat: every drawing lives in
// the same 180 by 154 space and its wires meet it on one horizontal axis, so components placed on the same
// row are joined by a straight line.
export const PIECE_BOX = { width: 180, height: 154, axis: 75 };
export const PIECE_SCALE = 1;

// A node on the board: the drawing on top and its name under it.
export const NODE_WIDTH = 224;
export const STAGE_HEIGHT = PIECE_BOX.height * PIECE_SCALE;
export const NODE_HEIGHT = STAGE_HEIGHT + 48;
export const AXIS = PIECE_BOX.axis * PIECE_SCALE;
const PIECE_LEFT = (NODE_WIDTH - PIECE_BOX.width * PIECE_SCALE) / 2;

// The load stands one step to the left of the component it reaches.
export const LOAD_LEAD = 280;

export const LOAD_PIECE = DRAWINGS.LOAD;

export function pieceOf(type: string): Drawing {
  return Object.hasOwn(DRAWINGS, type) ? DRAWINGS[type] : DRAWINGS.OTHER;
}

// Where a component's wires meet its node, measured from the node's left side.
export function sidesOf(type: string) {
  const { left, right } = pieceOf(type);
  return {
    left: PIECE_LEFT + left * PIECE_SCALE,
    right: PIECE_LEFT + right * PIECE_SCALE,
  };
}

// A worker reads from its queue, so messages travel against the connection the graph stores: the wire
// leaves the queue and enters the worker.
export function readsFromTarget(sourceType: string | undefined, port: string) {
  return sourceType === "WORKER" && port === "queue";
}

export interface WireEnd {
  x: number;
  y: number;
}

// A wire leaves to the right and arrives from the left, bending only as much as the distance asks for.
export function wirePath(from: WireEnd, to: WireEnd) {
  const dx = to.x - from.x;
  const bend = dx > 0 ? Math.max(24, dx / 2) : 60 + Math.min(120, -dx / 4);
  const c1 = from.x + bend;
  const c2 = to.x - bend;
  // The middle of the curve and the direction it has there, for the arrow and the label.
  const middle = {
    x: (from.x + 3 * c1 + 3 * c2 + to.x) / 8,
    y: (from.y + to.y) / 2,
    angle: (Math.atan2(to.y - from.y, to.x + c2 - c1 - from.x) * 180) / Math.PI,
  };
  return {
    d: `M${from.x} ${from.y}C${c1} ${from.y} ${c2} ${to.y} ${to.x} ${to.y}`,
    c1,
    c2,
    middle,
  };
}
