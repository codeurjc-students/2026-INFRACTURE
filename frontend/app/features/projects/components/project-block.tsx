// A project as a block of buildings, one per scenario: the more components, the taller. They are red while the
// last run of the scenario is a failed one.
import { useMemo } from "react";
import "~/features/scenario-canvas/components/piece.css";
import { isometric } from "~/features/scenario-canvas/isometric";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import type { ScenarioOverview } from "../project-overview";

// With more, the buildings are too small to tell one block from another.
export const MOST_BUILDINGS = 16;
const MOST_FLOORS = 8;
const FLOOR = 19;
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

// From the ground to the roof. The tallest buildings get further along the colours of the brand.
const TONES = {
  low: ["var(--heat-1)", "var(--heat-2)"],
  middle: [
    "var(--heat-1)",
    "var(--heat-2)",
    "color-mix(in oklab, var(--heat-2) 55%, var(--heat-3))",
  ],
  high: ["var(--heat-1)", "var(--heat-2)", "var(--heat-3)"],
  failed: [
    "color-mix(in oklab, var(--failed-fill) 22%, var(--ground))",
    "var(--failed-fill)",
  ],
};
const shade = (color: string, amount: string, into: string) =>
  `color-mix(in oklab, ${color} ${amount}, ${into})`;

type Design = PublicScenarioGraphDTO | null;

interface Building {
  floors: number;
  failed: boolean;
}

export const lastRunFailed = ({ runs }: ScenarioOverview) =>
  runs.at(0)?.outcome === "FAILED";

function toneOf({ floors, failed }: Building): keyof typeof TONES {
  if (failed) return "failed";
  if (floors < 3) return "low";
  return floors < 6 ? "middle" : "high";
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
    HEIGHT / (ground + MOST_FLOORS * FLOOR - STREET),
  );
  const iso = isometric((depth - width) / 2, -ground);
  // The tallest stand at the back, so none hides another.
  const tallestFirst = [...all].sort((a, b) => b.floors - a.floors);
  const buildings = Array.from({ length: columns * rows }, (_, i) => ({
    column: i % columns,
    row: Math.floor(i / columns),
  }))
    .sort((a, b) => a.column + a.row - (b.column + b.row) || a.row - b.row)
    .slice(0, count)
    .map(({ column, row }, i) => {
      const x = STREET + column * STEP;
      const y = STREET + row * STEP;
      const building = tallestFirst[i];
      const tone = toneOf(building);
      const h = building.floors * FLOOR || FOUNDATION;
      const roof = shade(TONES[tone].at(-1)!, "88%", "#fff");
      return (
        `<g class="${tone}" style="--p-top:${roof};--p-line:${shade(roof, "72%", "#fff")};` +
        `--p-left:url(#block-left-${tone});--p-right:url(#block-right-${tone})">` +
        `${iso.box({ x, y, z: 0, w: SIDE, d: SIDE, h, r: 3 })}</g>`
      );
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
  return { markup: slab + buildings.join(""), scale };
}

function Tones({ id, light }: { id: string; light: string }) {
  return Object.entries(TONES).map(([tone, colors]) => (
    <linearGradient key={tone} id={`${id}-${tone}`} x2="0" y1="1" y2="0">
      {colors.map((color, i) => (
        <stop
          key={color}
          offset={i / (colors.length - 1)}
          style={{ stopColor: shade(color, light, "var(--ground)") }}
        />
      ))}
    </linearGradient>
  ));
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
      <defs>
        <Tones id="block-left" light="96%" />
        <Tones id="block-right" light="62%" />
      </defs>
      <g
        className="piece project-city"
        transform={`translate(${WIDTH / 2} ${HEIGHT}) scale(${scale})`}
        dangerouslySetInnerHTML={{ __html: markup }}
      />
    </svg>
  );
}
