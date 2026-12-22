// Draws solids seen from above at a fixed angle, as SVG paths. x runs down to the right, y down to the left
// and z up. One step along x or y moves one unit across the screen and half a unit down.
//
// Every visible face has a class, and app.css and the covers give it its colour: "x" and "y" are the sides
// facing right and left, "z" the top. A solid inside <g class="lit"> is the one the eye should go to.

export type Point = [x: number, y: number, z: number];

export interface Box {
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  h: number;
  r?: number;
}

const round = (value: number) => Math.round(value * 10) / 10;

// The outline of a set of points on the screen, in order.
function hull(points: [number, number][]) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (from: [number, number][]) => {
    const kept: [number, number][] = [];
    for (const [x, y] of from) {
      while (kept.length > 1) {
        const [[ax, ay], [bx, by]] = kept.slice(-2);
        if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0) break;
        kept.pop();
      }
      kept.push([x, y]);
    }
    return kept.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())].map((p) => p.join(" "));
}

export function isometric(originX: number, originY: number) {
  const project = ([x, y, z]: Point): [number, number] => [
    round(originX + x - y),
    round(originY + (x + y) / 2 - z),
  ];
  const at = (point: Point) => project(point).join(" ");

  const line = (...points: Point[]) =>
    `M${points.map((point) => at(point)).join("L")}`;

  const path = (className: string, d: string) =>
    `<path class="${className}" d="${d}"/>`;

  // A flat shape on any face.
  const shape = (className: string, ...points: Point[]) =>
    path(className, `${line(...points)}z`);

  // A rounded box. A corner is one quadratic curve, cut in half where the box turns away or changes side.
  function box({ x, y, z, w, d, h, r = 1.5 }: Box) {
    const top = z + h;
    const right = x + w;
    const front = y + d;
    const half = r / 2;
    const quarter = r / 4;
    const zFace =
      `M${at([x + r, y, top])}L${at([right - r, y, top])}` +
      `Q${at([right, y, top])} ${at([right, y + r, top])}L${at([right, front - r, top])}` +
      `Q${at([right, front, top])} ${at([right - r, front, top])}L${at([x + r, front, top])}` +
      `Q${at([x, front, top])} ${at([x, front - r, top])}L${at([x, y + r, top])}` +
      `Q${at([x, y, top])} ${at([x + r, y, top])}z`;
    const yFace =
      `M${at([x + quarter, front - quarter, top])}Q${at([x + half, front, top])} ${at([x + r, front, top])}` +
      `L${at([right - r, front, top])}Q${at([right - half, front, top])} ${at([right - quarter, front - quarter, top])}` +
      `v${h}Q${at([right - half, front, z])} ${at([right - r, front, z])}` +
      `L${at([x + r, front, z])}Q${at([x + half, front, z])} ${at([x + quarter, front - quarter, z])}z`;
    const xFace =
      `M${at([right - quarter, front - quarter, top])}Q${at([right, front - half, top])} ${at([right, front - r, top])}` +
      `L${at([right, y + r, top])}Q${at([right, y + half, top])} ${at([right - quarter, y + quarter, top])}` +
      `v${h}Q${at([right, y + half, z])} ${at([right, y + r, z])}` +
      `L${at([right, front - r, z])}Q${at([right, front - half, z])} ${at([right - quarter, front - quarter, z])}z`;
    return path("y", yFace) + path("x", xFace) + path("z", zFace);
  }

  // A circle lying flat is twice as wide as it is tall. "radius" is half its width on the screen.
  const disc = (className: string, [x, y, z]: Point, radius: number) => {
    const [cx, cy] = at([x, y, z]).split(" ");
    return `<ellipse class="${className}" cx="${cx}" cy="${cy}" rx="${radius}" ry="${round(radius / 2)}"/>`;
  };

  // The visible half of that circle, for the seams of a drum.
  function seam(className: string, [x, y, z]: Point, radius: number) {
    const cx = originX + x - y;
    const cy = originY + (x + y) / 2 - z;
    return path(
      className,
      `M${round(cx - radius)} ${round(cy)}a${radius} ${radius / 2} 0 0 0 ${2 * radius} 0`,
    );
  }

  // An upright cylinder. Its side gets darker in small steps as it turns to the right.
  function drum([x, y, z]: Point, radius: number, h: number) {
    const cx = originX + x - y;
    const cy = originY + (x + y) / 2 - z;
    const [rx, ry] = [radius, radius / 2];
    const side = (className: string, turn: number) =>
      path(
        className,
        `M${round(cx + rx * Math.sin(turn))} ${round(cy + ry * Math.cos(turn) - h)}v${h}` +
          `A${rx} ${ry} 0 0 0 ${round(cx + rx)} ${round(cy)}v${-h}` +
          `A${rx} ${ry} 0 0 1 ${round(cx + rx * Math.sin(turn))} ${round(cy + ry * Math.cos(turn) - h)}z`,
      );
    return (
      side("y", -Math.PI / 2) +
      [-0.1, 0.15, 0.4, 0.65, 0.9, 1.15]
        .map((turn) => side("turn", turn))
        .join("") +
      disc("z", [x, y, z + h], radius)
    );
  }

  // A convex outline standing up, facing left, with its thickness going back. Points are [x, z].
  function plate(outline: [number, number][], front: number, depth: number) {
    const near = outline.map(([x, z]): Point => [x, front, z]);
    const far = outline.map(([x, z]): Point => [x, front - depth, z]);
    return (
      path("x", `M${hull([...near, ...far].map(project)).join("L")}z`) +
      shape("y", ...near)
    );
  }

  const lit = (markup: string) => `<g class="lit">${markup}</g>`;

  return { at, line, path, shape, box, disc, seam, drum, plate, lit };
}
