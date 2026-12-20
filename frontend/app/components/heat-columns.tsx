import { cn } from "cn";

const STEP = 16;
const LEVEL_CLASS = [
  "stroke-heat-1",
  "stroke-heat-2",
  "stroke-heat-3",
  "stroke-heat-4",
];

// One path per heat level. Every value is a column of that many dots, coldest at the bottom.
export function heatPaths(values: readonly number[], height: number) {
  const paths = LEVEL_CLASS.map(() => "");
  values.forEach((value, column) => {
    for (let dot = 0; dot < Math.min(height, value); dot += 1) {
      const level = Math.round((dot * (paths.length - 1)) / (height - 1));
      paths[level] +=
        `M${(column + 0.5) * STEP} ${(height - dot - 0.5) * STEP}h0`;
    }
  });
  return paths;
}

// A magnitude over time drawn with the dots and the heat of the globe. Decorative: say what it shows next to it.
export default function HeatColumns({
  values,
  columns = values.length,
  height = 5,
  className,
}: Readonly<{
  values: readonly number[];
  // Room for this many columns, when several charts share a time scale.
  columns?: number;
  height?: number;
  className?: string;
}>) {
  return (
    <svg
      viewBox={`0 0 ${columns * STEP} ${height * STEP}`}
      aria-hidden="true"
      fill="none"
      strokeWidth={STEP * 0.7}
      strokeLinecap="round"
      className={cn("block w-full", className)}
    >
      {heatPaths(values, height).map((d, level) => (
        <path key={level} d={d} className={LEVEL_CLASS[level]} />
      ))}
    </svg>
  );
}
