// A project as a block of buildings, one per scenario: the more components, the taller. They are red while the
// last run of the scenario is a failed one.
import { useMemo } from "react";
import "~/features/scenario-canvas/components/piece.css";
import "./project-block.css";
import { isometric, type Point } from "~/features/scenario-canvas/isometric";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import type { ScenarioOverview } from "../project-overview";

// With more, the buildings are too small to see their floors.
export const MOST_BUILDINGS = 36;
const MOST_FLOORS = 8;
const FLOOR = 19;
const WINDOWS = 3;
// The ledge around the roof, and the room where the stairs end.
const LEDGE = 4;
const ROOM = 8;
// A scenario with nothing on its canvas yet, or whose design is still loading.
const FOUNDATION = 7;
const SIDE = 44;
const STREET = 14;
const STEP = SIDE + STREET;
const SLAB = 8;
// Every block stands on the same spot of the same picture, so changing project only changes the block.
const WIDTH = 400;
const HEIGHT = 330;
const BIGGEST = 1.3;

const mix = (color: string, percent: number, into: string) =>
  `color-mix(in oklab, ${color} ${Math.round(percent)}%, ${into})`;

// From the ground to the roof. The tallest buildings get further along the colours of the brand.
const TONES = {
  low: ["var(--heat-1)", "var(--heat-2)"],
  middle: [
    "var(--heat-1)",
    "var(--heat-2)",
    mix("var(--heat-2)", 55, "var(--heat-3)"),
  ],
  high: ["var(--heat-1)", "var(--heat-2)", "var(--heat-3)"],
  failed: [
    mix("var(--failed-fill)", 22, "var(--ground)"),
    "var(--failed-fill)",
  ],
  copy: [mix("var(--ink)", 80, "var(--ground)"), "var(--ink)"],
};
const DARK = "#07070d";

type Design = PublicScenarioGraphDTO | null;
type Solid = ReturnType<typeof isometric>;

interface Building {
  floors: number;
  failed: boolean;
  copy?: boolean;
}

export const lastRunFailed = ({ runs }: ScenarioOverview) =>
  runs.at(0)?.outcome === "FAILED";

function toneOf({ floors, failed, copy }: Building): keyof typeof TONES {
  if (copy) return "copy";
  if (failed) return "failed";
  if (floors < 3) return "low";
  return floors < 6 ? "middle" : "high";
}

// The colour at a height, from 0 on the ground to 1 on the roof.
function colorAt(colors: string[], height: number) {
  const place = height * (colors.length - 1);
  const below = Math.min(colors.length - 2, Math.floor(place));
  return mix(colors[below + 1], (place - below) * 100, colors[below]);
}

const paint = (
  markup: string,
  top: string,
  left: string,
  right: string,
  line: string,
) =>
  `<g style="--p-top:${top};--p-left:${left};--p-right:${right};--p-line:${line}">${markup}</g>`;

const wall = (color: string, markup: string) =>
  paint(
    markup,
    mix(color, 78, "#fff"),
    mix(color, 96, "var(--ground)"),
    mix(color, 62, "var(--ground)"),
    mix(color, 62, "#fff"),
  );
// Below the wall: the windows and the floor of the roof.
const hole = (color: string, markup: string) =>
  paint(
    markup,
    mix(color, 74, DARK),
    mix(color, 48, DARK),
    mix(color, 30, DARK),
    mix(color, 48, DARK),
  );
const glass = (color: string, markup: string) =>
  paint(
    markup,
    color,
    mix(color, 48, "#fff"),
    mix(color, 72, "#fff"),
    "transparent",
  );

// The windows of a floor on the two walls that can be seen, "margin" away from the corners.
function windows(
  iso: Solid,
  x: number,
  y: number,
  z: number,
  { height, margin, gap }: { height: number; margin: number; gap: number },
) {
  const size = (SIDE - margin * 2 - gap * (WINDOWS - 1)) / WINDOWS;
  const face = (className: string, at: (along: number, z: number) => Point) =>
    iso.path(
      className,
      Array.from({ length: WINDOWS }, (_, i) => {
        const from = margin + i * (size + gap);
        const to = from + size;
        const top = z + height;
        return `${iso.line(at(from, z), at(to, z), at(to, top), at(from, top))}z`;
      }).join(""),
    );
  return (
    face("y", (along, z) => [x + along, y + SIDE, z]) +
    face("x", (along, z) => [x + SIDE, y + along, z])
  );
}

function drawBuilding(iso: Solid, x: number, y: number, building: Building) {
  const colors = TONES[toneOf(building)];
  const storey = (z: number, h: number, out = 0) =>
    iso.box({
      x: x - out,
      y: y - out,
      z,
      w: SIDE + out * 2,
      d: SIDE + out * 2,
      h,
      r: 3,
    });
  if (building.floors === 0) return wall(colors[1], storey(0, FOUNDATION));

  const top = building.floors * FLOOR;
  const color = (z: number) => colorAt(colors, z / top);
  const floors = Array.from({ length: building.floors }, (_, i) => {
    const z = i * FLOOR;
    const sill = z + 4;
    return (
      wall(color(z + FLOOR / 2), storey(z, FLOOR)) +
      hole(
        color(z),
        windows(iso, x, y, sill, { height: 11, margin: 6, gap: 4 }),
      ) +
      // The copied building keeps its lights off because nothing has run in it yet.
      (building.copy
        ? ""
        : glass(
            color(z + FLOOR),
            windows(iso, x, y, sill, { height: 8, margin: 7.5, gap: 7 }),
          ))
    );
  });
  const roof = top + LEDGE;
  const [near, far] = [2, SIDE - 2];
  return (
    floors.join("") +
    wall(color(top), storey(top, LEDGE, 2)) +
    hole(
      color(top),
      iso.shape(
        "z",
        [x + near, y + near, roof],
        [x + far, y + near, roof],
        [x + far, y + far, roof],
        [x + near, y + far, roof],
      ),
    ) +
    wall(
      color(top),
      iso.box({ x: x + 6, y: y + 6, z: roof, w: 15, d: 15, h: ROOM, r: 1 }),
    )
  );
}

function draw(all: Building[]) {
  const count = all.length;
  const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.max(1, Math.ceil(count / columns));
  const width = columns * STEP + STREET;
  const depth = rows * STEP + STREET;
  const ground = (width + depth) / 2 + SLAB;
  const scale = Math.min(
    BIGGEST,
    WIDTH / (width + depth),
    HEIGHT / (ground + MOST_FLOORS * FLOOR + LEDGE + ROOM - STREET),
  );
  const iso = isometric((depth - width) / 2, -ground);
  // The tallest stand at the back, so none hides another.
  const tallestFirst = [...all].sort((a, b) => b.floors - a.floors);
  const lots = Array.from({ length: columns * rows }, (_, i) => ({
    column: i % columns,
    row: Math.floor(i / columns),
  }))
    .sort((a, b) => a.column + a.row - (b.column + b.row) || a.row - b.row)
    .slice(0, count);

  let pole: [number, number] = [WIDTH / 2, HEIGHT];
  const buildings = lots.map(({ column, row }, i) => {
    const building = tallestFirst[i];
    const x = STREET + column * STEP;
    const y = STREET + row * STEP;
    if (building.copy) {
      const topZ =
        building.floors === 0
          ? FOUNDATION
          : building.floors * FLOOR + LEDGE;
      const [px, py] = iso
        .at([x + SIDE / 2, y + SIDE / 2, topZ])
        .split(" ")
        .map(Number);
      pole = [WIDTH / 2 + px * scale, HEIGHT + py * scale];
    }
    let kind = "building";
    if (building.copy) {
      kind = "building clone-copy-building";
    } else if (building.failed) {
      kind = "building failed";
    }
    return `<g class="${kind}">${drawBuilding(iso, x, y, building)}</g>`;
  });
  const slab = iso.box({
    x: 0,
    y: 0,
    z: -SLAB,
    w: width,
    d: depth,
    h: SLAB,
    r: 8,
  });
  return {
    markup: slab + buildings.join(""),
    scale,
    poleX: pole[0],
    poleY: pole[1],
    flagPercent: (pole[0] / WIDTH) * 100,
  };
}

export default function ProjectBlock({
  scenarios,
  designs,
}: {
  scenarios: ScenarioOverview[];
  // In the order of the scenarios; undefined until they load.
  designs: Design[] | undefined;
}) {
  const { markup, scale } = useMemo(
    () =>
      draw(
        scenarios.slice(0, MOST_BUILDINGS).map((scenario, i) => ({
          floors: Math.min(
            MOST_FLOORS,
            designs?.[i]?.components.length ?? 0,
          ),
          failed: lastRunFailed(scenario),
        })),
      ),
    [scenarios, designs],
  );
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
      <g
        className="piece project-city"
        transform={`translate(${WIDTH / 2} ${HEIGHT}) scale(${scale})`}
        dangerouslySetInnerHTML={{ __html: markup }}
      />
    </svg>
  );
}

export function CloneCityBlock({
  existingFloors,
  copyFloors,
  copyLabel,
  animateKey,
}: Readonly<{
  existingFloors: number[];
  copyFloors: number;
  copyLabel: string;
  animateKey: string;
}>) {
  const { markup, scale, poleX, poleY, flagPercent } = useMemo(
    () =>
      draw([
        ...existingFloors.slice(0, MOST_BUILDINGS - 1).map((floors) => ({
          floors: Math.min(MOST_FLOORS, Math.max(0, floors)),
          failed: false,
        })),
        {
          floors: Math.min(MOST_FLOORS, Math.max(0, copyFloors)),
          failed: false,
          copy: true,
        },
      ]),
    [existingFloors, copyFloors],
  );
  const label = copyLabel.trim();

  return (
    <div key={animateKey} className="clone-city">
      <svg
        viewBox={`0 -44 ${WIDTH} ${HEIGHT + 44}`}
        aria-hidden="true"
        className="block w-full overflow-visible"
      >
        <path
          className="clone-city-pole"
          d={`M${poleX} ${poleY}V-30`}
          stroke="var(--ink)"
          strokeWidth="2.5"
        />
        <g
          className="piece project-city"
          transform={`translate(${WIDTH / 2} ${HEIGHT}) scale(${scale})`}
          dangerouslySetInnerHTML={{ __html: markup }}
        />
      </svg>
      {label && (
        <span
          aria-hidden="true"
          className="clone-city-flag"
          style={{
            left: `${flagPercent}%`,
            translate: `${-flagPercent}% 0`,
          }}
        >
          {label}
        </span>
      )}
    </div>
  );
}
