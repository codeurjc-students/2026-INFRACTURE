import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ActivityDayDTO, ActivityDTO } from "../model/ActivityDTO";
import "./activity-map.css";

const DAY_MS = 86_400_000;
// Things done in a day from which its square is one level hotter.
const LEVELS = [1, 2, 4, 8];

// Calendar days have no time zone, so they are handled as UTC and never skip a day.
const inUtc = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
const monthFormat = inUtc({ month: "short" });
const longMonthFormat = inUtc({ month: "long", year: "numeric" });
const dayFormat = inUtc({ weekday: "long", day: "numeric", month: "long" });

type Counts = Pick<ActivityDayDTO, "projects" | "scenarios" | "runs">;

const totalOf = ({ projects, scenarios, runs }: Counts) =>
  projects + scenarios + runs;

const sum = (days: Counts[]): Counts => ({
  projects: days.reduce((total, day) => total + day.projects, 0),
  scenarios: days.reduce((total, day) => total + day.scenarios, 0),
  runs: days.reduce((total, day) => total + day.runs, 0),
});

const listFormat = new Intl.ListFormat("en-GB");
function inWords({ projects, scenarios, runs }: Counts) {
  const parts = [
    [runs, "run"] as const,
    [scenarios, "new scenario"] as const,
    [projects, "new project"] as const,
  ].flatMap(([count, noun]) =>
    count > 0 ? [`${count} ${noun}${count === 1 ? "" : "s"}`] : [],
  );
  return listFormat.format(parts);
}

function levelOf(day: Counts | undefined) {
  return day ? LEVELS.filter((from) => totalOf(day) >= from).length : 0;
}

function calendar({ from, to, days }: ActivityDTO) {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const start = Date.parse(from);
  const length = Math.round((Date.parse(to) - start) / DAY_MS) + 1;
  return Array.from({ length }, (_, i) => {
    const at = new Date(start + i * DAY_MS);
    const date = at.toISOString().slice(0, 10);
    return { at, date, done: byDate.get(date) };
  });
}

function byMonth(days: ActivityDayDTO[]) {
  const months = new Map<string, ActivityDayDTO[]>();
  for (const day of days) {
    const month = longMonthFormat.format(new Date(day.date));
    months.set(month, [...(months.get(month) ?? []), day]);
  }
  return [...months];
}

// The last year as a calendar of squares, one column per week: the more done in a day, the hotter.
export default function ActivityMap({ activity }: { activity: ActivityDTO }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const { days, byDate, summaryText, months } = useMemo(() => {
    const computedDays = calendar(activity);
    return {
      days: computedDays,
      byDate: new Map(computedDays.map((entry) => [entry.date, entry])),
      summaryText:
        activity.days.length > 0
          ? `${inWords(sum(activity.days))} in the last year.`
          : "Nothing in the last year. Every project, scenario and run counts.",
      months: byMonth(activity.days),
    };
  }, [activity]);
  const day = pointed ? byDate.get(pointed) : undefined;
  const gridCells = useMemo(
    () => (
      <>
        {days.map(({ at, date }, i) =>
          at.getUTCDate() <= 7 && i % 7 === 0 ? (
            <span
              key={`month-${date}`}
              className="activity-month"
              style={{ gridColumn: `${i / 7 + 1} / span 4` }}
            >
              {monthFormat.format(at)}
            </span>
          ) : null,
        )}
        {days.map(({ date, done }, i) => (
          <span
            key={date}
            data-date={date}
            data-level={levelOf(done)}
            className="activity-day"
            style={{
              gridColumn: Math.floor(i / 7) + 1,
              gridRow: (i % 7) + 2,
            }}
          />
        ))}
      </>
    ),
    [days],
  );

  // Where the whole year does not fit, it opens on the latest weeks.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element) element.scrollLeft = element.scrollWidth;
  }, []);

  return (
    <div className="activity">
      <p className="type-body text-muted-foreground">{summaryText}</p>
      <div ref={scroller} className="activity-scroller">
        <div
          aria-hidden="true"
          className="activity-map"
          onPointerOver={(event) =>
            setPointed((event.target as HTMLElement).dataset.date ?? null)
          }
          onPointerLeave={(event) => {
            // A finger always leaves when it lifts, and the day it touched stays.
            if (event.pointerType === "mouse") setPointed(null);
          }}
        >
          {gridCells}
        </div>
      </div>
      <div
        aria-hidden="true"
        className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 type-small text-muted-foreground"
      >
        <span className="min-h-[18px]">
          {day &&
            `${day.done ? inWords(day.done) : "Nothing"} on ${dayFormat.format(day.at)}`}
        </span>
        <span className="activity-legend">
          Less
          {[0, ...LEVELS].map((from, level) => (
            <span key={from} data-level={level} className="activity-day" />
          ))}
          More
        </span>
      </div>
      {months.length > 0 && (
        <ul className="sr-only">
          {months.map(([month, done]) => (
            <li key={month}>
              {month}: {inWords(sum(done))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
