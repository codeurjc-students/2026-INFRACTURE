import { isometric } from "./isometric";

// The catalogue components as small machines, in a 180 by 154 space. Each one is a real object that shows
// what the component does, built from parts that rest on each other and painted from back to front. Only one
// part is lit: the one that does the work. Extra classes: "v" fine line, "o" opening, "on" and "off" lights,
// "ink" line over a lit part, "cable" and "core" the two strokes of a cable, "track" what travels along it,
// "reach" and "blink" parts that move in a run.

// Where each letter waits along the belt.
const SLOTS = [-46, -22, 2, 26];

// A server cabinet with one unit slid out: the one that answers.
function httpService() {
  const { box, shape, line, path, lit } = isometric(90, 120);
  const unit = (z: number) =>
    box({ x: -28, y: -24, z, w: 56, d: 48, h: 24, r: 3 });
  const spine = (z: number) =>
    box({ x: -25, y: -21, z, w: 50, d: 42, h: 4, r: 2 });
  // The panel of a closed unit: a handle, its slots and a light.
  const panel = (z: number, light: string) =>
    path(
      "v",
      [0, 5, 10]
        .map((dz) => line([-20, 24, z + 7 + dz], [2, 24, z + 7 + dz]))
        .join(""),
    ) +
    shape(
      "o",
      [8, 24, z + 7],
      [20, 24, z + 7],
      [20, 24, z + 11],
      [8, 24, z + 11],
    ) +
    shape(
      light,
      [16, 24, z + 14],
      [20, 24, z + 14],
      [20, 24, z + 18],
      [16, 24, z + 18],
    );
  const vents = (z: number) =>
    path(
      "v",
      [-14, -9, -4, 1, 6, 11]
        .map((y) => line([28, y, z + 7], [28, y, z + 17]))
        .join(""),
    );
  const feet = (
    [
      [-24, -20],
      [18, -20],
      [-24, 14],
      [18, 14],
    ] as const
  )
    .map(([x, y]) => box({ x, y, z: 0, w: 6, d: 6, h: 4, r: 1 }))
    .join("");
  return (
    feet +
    unit(4) +
    panel(4, "on") +
    vents(4) +
    spine(28) +
    unit(32) +
    vents(32) +
    lit(
      box({ x: -25, y: 24, z: 34, w: 50, d: 13, h: 20, r: 2 }) +
        path(
          "ink",
          [0, 5]
            .map((dz) => line([-18, 37, 41 + dz], [0, 37, 41 + dz]))
            .join("") + line([7, 37, 40], [18, 37, 40]),
        ) +
        shape(
          "led blink",
          [14, 37, 45],
          [18, 37, 45],
          [18, 37, 49],
          [14, 37, 49],
        ),
    ) +
    spine(56) +
    unit(60) +
    panel(60, "off") +
    vents(60) +
    path(
      "v",
      `${line([-20, -16, 84], [20, -16, 84], [20, 16, 84], [-20, 16, 84])}z`,
    )
  );
}

// The outline of a bar with round ends, from one joint to the next.
function bar(
  [ax, az]: [number, number],
  [bx, bz]: [number, number],
  radius: number,
) {
  const turn = Math.atan2(bz - az, bx - ax);
  const end = (x: number, z: number, from: number) =>
    Array.from({ length: 9 }, (_, i): [number, number] => {
      const angle = from + (i * Math.PI) / 8;
      return [x + radius * Math.cos(angle), z + radius * Math.sin(angle)];
    });
  return [
    ...end(bx, bz, turn - Math.PI / 2),
    ...end(ax, az, turn + Math.PI / 2),
  ];
}

// A robot arm that takes one letter after another: the worker of the queue.
function worker() {
  const { at, box, drum, line, path, plate, shape, lit } = isometric(90, 112);
  const shoulder: [number, number] = [26, 34];
  const elbow: [number, number] = [14, 88];
  const wrist: [number, number] = [-24, 66];
  // The forearm swings around the elbow in its own plane.
  const [ex, ey] = at([elbow[0], 8, elbow[1]]).split(" ").map(Number);
  const swing = (markup: string) =>
    `<g transform="matrix(1 .5 0 1 ${ex} ${ey})"><g class="reach"><g transform="matrix(1 -.5 0 1 ${-ex} ${ex / 2 - ey})">${markup}</g></g></g>`;
  const joint = ([x, z]: [number, number], y: number, radius: number) =>
    plate(bar([x, z], [x, z], radius), y, 3) +
    plate(bar([x, z], [x, z], radius / 3), y + 1, 1);
  const letter =
    box({ x: -38, y: -13, z: 28, w: 28, d: 30, h: 6, r: 1 }) +
    path("ink", line([-37, 16, 34], [-24, 3, 34], [-11, 16, 34]));
  return (
    box({ x: -46, y: -24, z: 0, w: 92, d: 50, h: 10, r: 4 }) +
    path("v", line([-40, 26, 5], [24, 26, 5])) +
    shape("on blink", [34, 26, 3], [39, 26, 3], [39, 26, 7], [34, 26, 7]) +
    box({ x: -42, y: -17, z: 10, w: 36, d: 38, h: 4, r: 2 }) +
    drum([26, 0, 10], 20, 8) +
    drum([26, 0, 18], 14, 8) +
    lit(plate(bar(shoulder, elbow, 9), 4, 12) + joint(shoulder, 6, 6)) +
    swing(
      lit(
        letter +
          box({ x: -29, y: -3, z: 34, w: 10, d: 10, h: 26, r: 1.5 }) +
          plate(bar(elbow, wrist, 7.5), 10, 10) +
          joint(elbow, 12, 6) +
          joint(wrist, 12, 4.5),
      ),
    )
  );
}

// Three disks on one spindle, from the bottom to the top. The lit one is being read.
export const DISKS = (() => {
  const { disc, drum, seam, shape, line, path, lit } = isometric(90, 121);
  const spindle = (z: number) => drum([0, 0, z], 42, 5);
  const label = (z: number, light: string) =>
    seam("v", [0, 0, z + 6], 50) + disc(light, [22, 22, z + 14], 2.4);
  return [
    drum([0, 0, 0], 50, 26) + label(0, "on"),
    spindle(26) +
      lit(drum([0, 0, 31], 50, 26) + seam("ink", [0, 0, 37], 50)) +
      disc("led blink", [22, 22, 45], 2.4),
    spindle(57) +
      drum([0, 0, 62], 50, 26) +
      label(62, "off") +
      disc("v", [0, 0, 88], 40) +
      disc("v", [0, 0, 88], 24) +
      drum([0, 0, 88], 9, 4) +
      disc("v", [0, 0, 92], 4) +
      // The arm that reads it, resting on its pivot by the edge.
      drum([26, -16, 88], 4, 5) +
      path("arm", line([26, -16, 93], [8, -8, 91])) +
      shape("off", [6, -10, 91], [10, -10, 91], [10, -6, 91], [6, -6, 91]),
  ];
})();

// A cabinet of small drawers, each one a key kept at hand, and the twelve drawers on their own.
export const [CABINET, KEYS] = (() => {
  const { box, line, path, shape } = isometric(90, 109);
  const cells = Array.from({ length: 12 }, (_, index) => ({
    x: -46 + (index % 4) * 23,
    z: 53 - Math.floor(index / 4) * 21,
  }));
  const cabinet =
    box({ x: -46, y: -12, z: 0, w: 92, d: 24, h: 5, r: 2 }) +
    box({ x: -50, y: -14, z: 5, w: 100, d: 28, h: 71, r: 3 }) +
    cells
      .map(
        ({ x, z }) =>
          shape(
            "o",
            [x, 14, z],
            [x + 20, 14, z],
            [x + 20, 14, z + 18],
            [x, 14, z + 18],
          ) + path("v", line([x + 6, 14, z + 9], [x + 14, 14, z + 9])),
      )
      .join("") +
    path(
      "v",
      [18, 26, 34, 42, 50, 58, 66]
        .map((z) => line([50, -8, z], [50, 8, z]))
        .join("") +
        `${line([-44, -9, 76], [44, -9, 76], [44, 9, 76], [-44, 9, 76])}z`,
    );
  const keys = cells.map(
    ({ x, z }) =>
      box({ x: x + 1, y: 14, z: z + 1, w: 18, d: 4, h: 16, r: 1.5 }) +
      path("ink", line([x + 6, 18, z + 9], [x + 14, 18, z + 9])),
  );
  return [cabinet, keys];
})();

// The keys that a cache at rest shows in use.
export const KEYS_IN_USE = [1, 6, 8];

function redis() {
  const { lit } = isometric(0, 0);
  return CABINET + lit(KEYS_IN_USE.map((index) => KEYS[index]).join(""));
}

// A conveyor: what is behind its letters, a letter in the middle of the belt, and what is in front.
export const [BELT, LETTER, BELT_FRONT] = (() => {
  const { box, line, path, shape, lit } = isometric(90, 99);
  const opening = (x: number) =>
    shape("o", [x, 24, 6], [x + 25, 24, 6], [x + 25, 24, 24], [x, 24, 24]);
  const rollers = [-18, -9, 0, 9, 18]
    .map((y) => line([50, y, 30], [50, y, 38]))
    .join("");
  const places = SLOTS.map((x) =>
    shape("v", [x, -15, 38], [x + 19, -15, 38], [x + 19, 15, 38], [x, 15, 38]),
  ).join("");
  return [
    box({ x: -50, y: -24, z: 0, w: 100, d: 48, h: 30, r: 3 }) +
      opening(-43) +
      opening(-12.5) +
      opening(18) +
      shape("o", [50, 15, 6], [50, -15, 6], [50, -15, 22], [50, 15, 22]) +
      box({ x: -50, y: -24, z: 30, w: 100, d: 48, h: 8, r: 3 }) +
      path("v", rollers) +
      box({ x: -50, y: -24, z: 38, w: 100, d: 5, h: 5, r: 1 }) +
      places,
    lit(
      box({ x: 0, y: -15, z: 38, w: 19, d: 30, h: 7, r: 1 }) +
        path("ink", line([1, -14, 45], [11, 0, 45], [1, 14, 45])),
    ),
    box({ x: -50, y: 19, z: 38, w: 100, d: 5, h: 5, r: 1 }) +
      shape("on blink", [42, 24, 32], [46, 24, 32], [46, 24, 36], [42, 24, 36]),
  ];
})();

// One letter for each waiting message, up to the four that fit. The first to leave is the one at the exit.
export function queueMarkup(waiting: number) {
  const letters = SLOTS.filter((_, index) => 3 - index < waiting).map(
    (x) => `<g transform="translate(${x} ${x / 2})">${LETTER}</g>`,
  );
  return BELT + letters.join("") + BELT_FRONT;
}

// One way in and three ways out, joined by cables. The lit one (0 to 2, from the top) takes the next
// request.
export function balancerMarkup(open = 1) {
  const { at, box, disc, line, path, shape, lit } = isometric(90, 85);
  // Steps to the right and down on the screen, on the floor.
  const spot = (right: number, down: number): [number, number] => [
    right / 2 + down,
    down - right / 2,
  ];
  const ways = [-44, 0, 44];
  const cable = (down: number) => {
    const point = (right: number, y: number) => at([...spot(right, y), 11]);
    const d = `M${point(-42, 0)}C${point(16, 0)} ${point(-8, down)} ${point(52, down)}`;
    return (
      path("cable", d) +
      path("core", d) +
      (down === ways[open] ? path("track", d) : "")
    );
  };
  const exit = (down: number) => {
    const [x, y] = spot(52, down);
    const isOpen = down === ways[open];
    const cube =
      box({ x: x - 12, y: y - 12, z: 0, w: 24, d: 24, h: 20, r: 2.5 }) +
      path("ink v", line([x - 8, y + 12, 7], [x + 2, y + 12, 7])) +
      shape(
        isOpen ? "led blink" : "off",
        [x + 5, y + 12, 11],
        [x + 9, y + 12, 11],
        [x + 9, y + 12, 15],
        [x + 5, y + 12, 15],
      );
    return isOpen ? lit(cube) : cube;
  };
  const [x, y] = spot(-42, 0);
  return (
    ways
      .filter((way) => way !== ways[open])
      .map(cable)
      .join("") +
    lit(cable(ways[open])) +
    exit(-44) +
    exit(0) +
    box({ x: x - 20, y: y - 20, z: -7, w: 40, d: 40, h: 36, r: 3 }) +
    path(
      "v",
      [2, 8, 14]
        .map((z) => line([x - 13, y + 20, z], [x + 4, y + 20, z]))
        .join(""),
    ) +
    shape(
      "on",
      [x + 9, y + 20, 13],
      [x + 14, y + 20, 13],
      [x + 14, y + 20, 18],
      [x + 9, y + 20, 18],
    ) +
    disc("o", [x, y, 29], 20) +
    disc("z", [x, y, 29], 12) +
    exit(44)
  );
}

// The people who use the system: every request starts with one of them. And one of them alone.
export const [PEOPLE, PERSON] = (() => {
  const { at, path, lit } = isometric(82, 110);
  const person = (x: number, y: number) => {
    const [cx, cy] = at([x, y, 0]).split(" ").map(Number);
    const head = cy - 58;
    return (
      path(
        "y",
        `M${cx - 21} ${cy}c0 -30 5 -46 21 -46s21 16 21 46a21 10.5 0 0 1 -42 0z`,
      ) +
      path(
        "turn",
        `M${cx + 4} ${cy - 45.6}c12 3 17 18 17 45.6a21 10.5 0 0 1 -15 10.1c3 -20 4 -42 -2 -55.7z`,
      ) +
      path("z", `M${cx - 14} ${head}a14 14 0 1 1 28 0a14 14 0 1 1 -28 0z`) +
      path(
        "turn",
        `M${cx + 4} ${head - 13.4}a14 14 0 0 1 -4 27.4c8 -6 9 -18 4 -27.4z`,
      )
    );
  };
  return [
    person(-4, 22) + person(20, -26) + lit(person(24, 14)),
    lit(person(8, 0)),
  ];
})();

// The end of a cable, 14 by 14. A message goes in through a pointed one and comes out of a straight one.
export function connectorMarkup(way: "in" | "out") {
  return way === "in"
    ? '<path class="y" d="M2 0H8L14 4.5V9.5L8 14H2Q0 14 0 12V2Q0 0 2 0z"/><path class="shine" d="M2 1H7.7L12.5 4.7V6.5H1V2Q1 1 2 1z"/><path class="v" d="M4 1V13"/>'
    : '<path class="y" d="M2.5 0H11.5Q14 0 14 2.5V11.5Q14 14 11.5 14H2.5Q0 14 0 11.5V2.5Q0 0 2.5 0z"/><path class="shine" d="M1 6.5V3.5Q1 1 3.5 1H10.5Q13 1 13 3.5V6.5z"/><path class="v" d="M5 1V13M9 1V13"/>';
}

function unknown() {
  const { box, line, path, shape } = isometric(90, 118);
  return (
    box({ x: -27, y: -27, z: 0, w: 54, d: 54, h: 66, r: 3 }) +
    path(
      "v",
      line([-24, 27, 50], [24, 27, 50]) + line([27, -24, 50], [27, 24, 50]),
    ) +
    shape("o", [-16, 27, 14], [16, 27, 14], [16, 27, 38], [-16, 27, 38])
  );
}

export interface Drawing {
  markup: string;
  // Where wires enter and leave the drawing, in its own space.
  left: number;
  right: number;
}

export const DRAWINGS: Record<string, Drawing> = {
  HTTP_SERVICE: { markup: httpService(), left: 29, right: 141 },
  WORKER: { markup: worker(), left: 39, right: 129 },
  POSTGRESQL: { markup: DISKS.join(""), left: 40, right: 140 },
  REDIS: { markup: redis(), left: 25, right: 153 },
  RABBITMQ: { markup: queueMarkup(1), left: 17, right: 163 },
  LOAD_BALANCER: { markup: balancerMarkup(), left: 9, right: 165 },
  LOAD: { markup: PEOPLE, left: 34, right: 148 },
  OTHER: { markup: unknown(), left: 37, right: 143 },
};
