import type {
  StarHistoryGrouping,
  StarHistoryPointDTO,
} from "./model/StarHistoryDTO";

export const starNumberFormat = new Intl.NumberFormat("en-GB");

// History buckets are UTC calendar dates, so every label formats in UTC to avoid shifting a day in negative offsets.
const inUtc = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });

const shortDayFormat = inUtc({ day: "numeric", month: "short" });
const fullShortDayFormat = inUtc({
  day: "numeric",
  month: "short",
  year: "numeric",
});
const longMonthYearFormat = inUtc({ month: "long", year: "numeric" });
export const longUtcDateFormat = inUtc({
  day: "numeric",
  month: "long",
  year: "numeric",
});

export const GROUPING_NOUN: Record<StarHistoryGrouping, string> = {
  DAY: "day",
  WEEK: "week",
  MONTH: "month",
};

export const GROUPING_COLUMN: Record<StarHistoryGrouping, string> = {
  DAY: "Day",
  WEEK: "Week",
  MONTH: "Month",
};

export const GROUPING_BADGE: Record<StarHistoryGrouping, string> = {
  DAY: "Daily · UTC",
  WEEK: "Weekly · UTC",
  MONTH: "Monthly · UTC",
};

const CURRENT_PERIOD_LABEL: Record<StarHistoryGrouping, string> = {
  DAY: "Today",
  WEEK: "This week",
  MONTH: "This month",
};

export function starWord(count: number) {
  return count === 1 ? "star" : "stars";
}

export function parseUtcDay(isoDate: string) {
  return Date.parse(`${isoDate}T00:00:00Z`);
}

export function formatAxisDay(isoDate: string, asOfYear: string) {
  const formatter =
    isoDate.slice(0, 4) === asOfYear ? shortDayFormat : fullShortDayFormat;
  return formatter.format(new Date(parseUtcDay(isoDate)));
}

export function formatPeriodLabel(
  point: StarHistoryPointDTO,
  grouping: StarHistoryGrouping,
  asOf: string,
) {
  if (point.to === asOf) {
    return CURRENT_PERIOD_LABEL[grouping];
  }
  if (grouping === "MONTH") {
    return longMonthYearFormat.format(new Date(parseUtcDay(point.from)));
  }
  if (grouping === "WEEK") {
    return `Week of ${formatAxisDay(point.from, asOf.slice(0, 4))}`;
  }
  return formatAxisDay(point.from, asOf.slice(0, 4));
}

export function formatRangeValueText(
  points: StarHistoryPointDTO[],
  index: number,
  grouping: StarHistoryGrouping,
  asOf: string,
) {
  const point = points[index];
  const label =
    index === 0
      ? `${formatAxisDay(point.to, asOf.slice(0, 4))}, before the first star`
      : formatPeriodLabel(point, grouping, asOf);
  const delta =
    point.added > 0 ? `, ${starNumberFormat.format(point.added)} new` : "";
  return `${label}: ${starNumberFormat.format(point.total)} ${starWord(point.total)}${delta}`;
}
