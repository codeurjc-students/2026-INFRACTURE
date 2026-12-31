import { useId, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "~/components/ui/chart";
import type {
  StarHistoryGrouping,
  StarHistoryPointDTO,
} from "../model/StarHistoryDTO";
import {
  formatAxisDay,
  formatPeriodLabel,
  formatRangeValueText,
  GROUPING_NOUN,
  starNumberFormat,
  starWord,
} from "../star-history-format";

const chartConfig = {
  total: {
    label: "Stars",
    color: "var(--ink)",
  },
} satisfies ChartConfig;

interface ChartDatum {
  index: number;
  to: string;
  axisLabel: string;
  tooltipLabel: string;
  added: number;
  total: number;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export default function StarHistoryChart({
  points,
  grouping,
  asOf,
}: Readonly<{
  points: StarHistoryPointDTO[];
  grouping: StarHistoryGrouping;
  asOf: string;
}>) {
  const gradientId = useId().replace(/:/g, "");
  const [keyboardIndex, setKeyboardIndex] = useState<number | null>(null);
  const lastIndex = points.length - 1;
  const asOfYear = asOf.slice(0, 4);
  const reducedMotion = prefersReducedMotion();

  const data = useMemo<ChartDatum[]>(
    () =>
      points.map((point, index) => ({
        index,
        to: point.to,
        axisLabel:
          point.to === asOf ? "Today" : formatAxisDay(point.to, asOfYear),
        tooltipLabel:
          index === 0
            ? `${formatAxisDay(point.to, asOfYear)} · before first star`
            : formatPeriodLabel(point, grouping, asOf),
        added: point.added,
        total: point.total,
      })),
    [points, grouping, asOf, asOfYear],
  );

  const sparseSeries = useMemo(
    () => points.filter((point) => point.added > 0).length <= 12,
    [points],
  );

  const activeIndex =
    keyboardIndex !== null && keyboardIndex <= lastIndex ? keyboardIndex : null;
  const activeDatum = activeIndex !== null ? data[activeIndex] : null;

  return (
    <div className="flex flex-col gap-2">
      <div className="relative" aria-hidden="true">
        <ChartContainer
          config={chartConfig}
          initialDimension={{ width: 640, height: 240 }}
          className="aspect-auto h-[210px] w-full sm:h-[252px]"
        >
          <AreaChart
            accessibilityLayer={false}
            data={data}
            margin={{ top: 14, right: 12, left: 0, bottom: 4 }}
          >
            <defs>
              <linearGradient
                id={`starFill-${gradientId}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor="var(--color-total)"
                  stopOpacity={0.26}
                />
                <stop
                  offset="100%"
                  stopColor="var(--color-total)"
                  stopOpacity={0.01}
                />
              </linearGradient>
            </defs>
            <CartesianGrid
              vertical={false}
              strokeDasharray="3 4"
              stroke="var(--border)"
            />
            <XAxis
              dataKey="axisLabel"
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
              tickMargin={10}
              minTickGap={36}
              interval="preserveStartEnd"
              tick={{
                fill: "var(--ink-muted)",
                fontSize: 12,
                fontFamily: "var(--font-mono)",
              }}
            />
            <YAxis
              allowDecimals={false}
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              width={40}
              domain={[0, "auto"]}
              tickFormatter={(value: number) => starNumberFormat.format(value)}
              tick={{
                fill: "var(--ink-muted)",
                fontSize: 12,
                fontFamily: "var(--font-mono)",
              }}
            />
            <ChartTooltip
              cursor={{
                stroke: "var(--connection)",
                strokeWidth: 1,
                strokeDasharray: "3 3",
              }}
              content={
                <ChartTooltipContent
                  hideIndicator
                  className="bg-popover"
                  labelFormatter={(_, payload) => {
                    const datum = payload?.[0]?.payload as
                      | ChartDatum
                      | undefined;
                    return datum?.tooltipLabel ?? "";
                  }}
                  formatter={(value, _name, item) => {
                    const datum = item.payload as ChartDatum | undefined;
                    const total = Number(value);
                    return (
                      <div className="flex flex-1 items-baseline justify-between gap-4">
                        <span className="font-semibold text-foreground tabular-nums">
                          {starNumberFormat.format(total)} {starWord(total)}
                        </span>
                        {datum && datum.added > 0 && (
                          <span className="font-mono text-muted-foreground tabular-nums">
                            +{starNumberFormat.format(datum.added)} new
                          </span>
                        )}
                      </div>
                    );
                  }}
                />
              }
            />
            <Area
              type="monotone"
              dataKey="total"
              stroke="var(--color-total)"
              strokeWidth={2}
              fill={`url(#starFill-${gradientId})`}
              fillOpacity={1}
              isAnimationActive={!reducedMotion}
              animationDuration={420}
              dot={
                sparseSeries
                  ? {
                      r: 3.5,
                      fill: "var(--card)",
                      stroke: "var(--color-total)",
                      strokeWidth: 2,
                    }
                  : false
              }
              activeDot={{
                r: 5,
                fill: "var(--color-total)",
                stroke: "var(--card)",
                strokeWidth: 2,
              }}
            />
          </AreaChart>
        </ChartContainer>
      </div>

      <div className="flex items-center justify-between gap-4">
        <input
          type="range"
          aria-label={`Stars by ${GROUPING_NOUN[grouping]}`}
          aria-valuetext={formatRangeValueText(
            points,
            activeIndex ?? lastIndex,
            grouping,
            asOf,
          )}
          min={0}
          max={lastIndex}
          value={activeIndex ?? lastIndex}
          onChange={(event) => setKeyboardIndex(Number(event.target.value))}
          onFocus={() => setKeyboardIndex((prev) => prev ?? lastIndex)}
          onBlur={() => setKeyboardIndex(null)}
          className="sr-only focus:not-sr-only focus:w-48 focus:accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        {activeDatum && (
          <p
            aria-hidden="true"
            className="type-small text-muted-foreground tabular-nums"
          >
            <strong className="font-semibold text-foreground">
              {starNumberFormat.format(activeDatum.total)}{" "}
              {starWord(activeDatum.total)}
            </strong>{" "}
            · {activeDatum.tooltipLabel}
            {activeDatum.added > 0 &&
              ` · +${starNumberFormat.format(activeDatum.added)} new`}
          </p>
        )}
      </div>
    </div>
  );
}
