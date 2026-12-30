import { cn } from "cn";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import type { Chapter, Mark } from "../run-chapters";
import { clock, formatRate, ticksOf, valueAt, type Point } from "../run-series";
import { useSize } from "./run-frame";

// The moment the whole page shows.
export interface Moment {
  // In seconds, up to the last thing known.
  length: number;
  // How much time the chart has room for. Longer than the run while it goes on.
  span: number;
  // Null for the whole run.
  t: number | null;
  // Time goes by on its own, so the requests move. A paused film stays still.
  moving: boolean;
  // The second it is now, while the page follows a run that goes on. The last reading is always a bit older.
  clock: (() => number) | null;
  // Goes to another moment. Null while the run goes on, that is always the present.
  seek: {
    onPoint: (t: number | null) => void;
    onPin: (t: number) => void;
  } | null;
}

const MomentContext = createContext<Moment | null>(null);

export const MomentProvider = MomentContext.Provider;

export function useMoment() {
  const moment = useContext(MomentContext);
  if (!moment) throw new Error("useMoment needs a MomentProvider");
  return moment;
}

// The points as a path, in seconds by a height of 100. Without a reading there is a gap.
function pathOf(points: Point[], top: number, closed: boolean) {
  let d = "";
  let start: number | null = null;
  let last = 0;
  const close = () => {
    if (closed && start !== null) d += `L${last} 100L${start} 100Z`;
    start = null;
  };
  for (const { t, v } of points) {
    if (v === null) {
      close();
      continue;
    }
    const x = Number(t.toFixed(1));
    d += `${start === null ? "M" : "L"}${x} ${(100 - (v / top) * 100).toFixed(1)}`;
    start ??= x;
    last = x;
  }
  close();
  return d;
}

// Calls again every second for as long as time goes by.
export function useTicking(read: (() => number) | null) {
  const [, setTicks] = useState(0);
  useEffect(() => {
    if (!read) return;
    const timer = setInterval(() => setTicks((ticks) => ticks + 1), 1_000);
    return () => clearInterval(timer);
  }, [read]);
  return read?.() ?? null;
}

// Half of the room the time of the cursor needs.
const NOW_ROOM = 34;

// The chapters and the times under the chart, which move forward with the clock of a live run.
function Scale({ chapters, width }: { chapters: Chapter[]; width: number }) {
  const { t, length, span, clock: read } = useMoment();
  const now = useTicking(read) ?? t;
  const share = (second: number) => `${(second / span) * 100}%`;
  const last = chapters.length - 1;
  return (
    <>
      <ol className="run-chapters" aria-label="Parts of the run">
        {chapters.map(({ name, from, to: known }, i) => {
          const growing = i === last && read !== null;
          const to = growing ? Math.max(from, Math.min(span, now!)) : known;
          // One that goes on has all the room that is left, and its bar fills it.
          const room = (growing ? span : to) - from;
          return (
            <li
              key={name}
              title={`${name}, from ${clock(from)} to ${clock(to)}`}
              aria-current={
                (now !== null && now >= from && (now < to || i === last)) ||
                undefined
              }
              style={{ left: share(from), width: share(room) }}
            >
              <span
                className="run-chapter-bar"
                data-growing={growing || undefined}
                style={{ scale: `${(to - from) / room} 1` }}
              />
              {/* Half a word says less than none, and it has a title. */}
              <span
                className={cn(
                  (room / span) * width < name.length * LETTER + 8 && "sr-only",
                )}
              >
                {name}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="run-chart-times" aria-hidden="true">
        {ticksOf([0, span], width < 560 ? 5 : 10)
          .filter(
            (tick) =>
              now === null || (Math.abs(tick - now) / span) * width > NOW_ROOM,
          )
          .map((tick) => (
            <span
              key={tick}
              style={{ left: share(tick) }}
              className={cn(
                tick / span < 0.03 && "is-first",
                tick / span > 0.97 && "is-last",
                tick > length && "is-ahead",
              )}
            >
              {clock(tick)}
            </span>
          ))}
      </p>
    </>
  );
}

// Where the film is. The last reading of a live run always waits a bit behind.
function Cursor() {
  const { t, span, clock: read } = useMoment();
  const at = Math.min(span, useTicking(read) ?? t ?? 0);
  return (
    <span
      aria-hidden="true"
      className="run-chart-cursor"
      style={{ translate: `${(at / span) * 100}%` }}
    >
      <span
        className={cn(
          at / span < 0.03 && "is-first",
          at / span > 0.97 && "is-last",
        )}
      >
        {clock(at)}
      </span>
    </span>
  );
}

const LETTER = 6.6;

// Which names fit one after another in the row above the chart. What failed goes first.
function placeNames(marks: Mark[], span: number, width: number) {
  const taken: [from: number, to: number][] = [];
  return [...marks]
    .sort((a, b) => Number(b.key !== undefined) - Number(a.key !== undefined))
    .flatMap((mark) => {
      const x = (mark.t / span) * width;
      const room = mark.text.length * LETTER + 16;
      const late = x + room > width;
      const own: [number, number] = late ? [x - room, x] : [x, x + room];
      if (taken.some(([from, to]) => own[0] < to && own[1] > from)) return [];
      taken.push(own);
      return [{ mark, late }];
    });
}

// One measure along the run, with its scale, its time and what happened. In a finished run, pointing at it
// moves the whole page to that moment, and pressing or dragging keeps it there.
export function RunChart({
  points,
  failed,
  bad = false,
  top,
  topLabel,
  asked,
  marks,
  chapters,
}: {
  points: Point[];
  // The part of the measure that went wrong, on the same scale.
  failed?: Point[];
  // The whole measure counts something that went wrong.
  bad?: boolean;
  top: number;
  topLabel: string;
  // What the load was told to send.
  asked?: number;
  marks: Mark[];
  chapters: Chapter[];
}) {
  const { t, length, span, moving, clock: read, seek } = useMoment();
  const box = useRef<HTMLDivElement>(null);
  const { width } = useSize(box, { width: 1100, height: 100 });
  const share = (second: number) => `${(second / span) * 100}%`;
  const at = (second: number) => ({ left: share(second) });
  const now = t ?? null;
  const value = now === null ? null : valueAt(points, now);
  // On the line, and not after its end.
  const dot = Math.min(
    now ?? 0,
    points.filter(({ v }) => v !== null).at(-1)?.t ?? 0,
  );
  const stretch = { "--stretch": 1000 / span } as CSSProperties;

  function secondOf(event: { clientX: number; currentTarget: Element }) {
    const edge = event.currentTarget.getBoundingClientRect();
    const part = (event.clientX - edge.left) / edge.width;
    return Math.min(length, Math.round(Math.min(1, Math.max(0, part)) * span));
  }

  return (
    <div
      className="run-chart"
      ref={box}
      data-moving={moving ? (read ? "live" : "replay") : undefined}
    >
      <div className="run-chart-names">
        {placeNames(marks, span, width).map(({ mark, late }) => {
          const shape = {
            className: cn(
              "run-mark",
              mark.key && "is-failed",
              late && "is-late",
            ),
            style: late
              ? { right: `${(1 - mark.t / span) * 100}%` }
              : at(mark.t),
          };
          const id = `${mark.text}@${mark.t}`;
          return seek ? (
            <button
              key={id}
              type="button"
              title={`Go to ${clock(mark.t)}`}
              onClick={() => seek.onPin(Math.ceil(mark.t))}
              {...shape}
            >
              {mark.text}
            </button>
          ) : (
            <span key={id} {...shape}>
              {mark.text}
            </span>
          );
        })}
      </div>
      <div className="run-chart-plot">
        <span className="run-chart-top">{topLabel}</span>
        {marks.map((mark) =>
          mark.key ? (
            <span
              key={`${mark.text}@${mark.t}`}
              className="run-chart-fall"
              style={{
                ...at(mark.t),
                width: share((mark.end ?? length) - mark.t),
              }}
            />
          ) : (
            <span
              key={`${mark.text}@${mark.t}`}
              className="run-chart-instant"
              style={at(mark.t)}
            />
          ),
        )}
        {asked !== undefined && asked <= top && (
          <span
            className="run-chart-asked"
            style={{ top: `${(1 - asked / top) * 100}%` }}
          >
            {`asked for ${formatRate(asked)}/s`}
          </span>
        )}
        <svg
          viewBox="0 0 1000 100"
          preserveAspectRatio="none"
          aria-hidden="true"
          className={cn(bad && "is-bad")}
        >
          <g style={stretch}>
            <path className="is-area" d={pathOf(points, top, true)} />
            {failed && (
              <path className="is-failed" d={pathOf(failed, top, true)} />
            )}
            <path className="is-line" d={pathOf(points, top, false)} />
          </g>
        </svg>
        {value !== null && (
          <span
            className="run-chart-dot"
            style={{
              ...at(dot),
              top: `${(1 - Math.min(1, value / top)) * 100}%`,
            }}
          />
        )}
      </div>
      <Scale chapters={chapters} width={width} />
      {now !== null && <Cursor />}
      {seek && (
        <input
          type="range"
          aria-label="Moment of the run"
          aria-valuetext={now === null ? "The whole run" : clock(now)}
          min={0}
          max={Math.round(span)}
          value={Math.round(now ?? 0)}
          onChange={(event) =>
            seek.onPin(Math.min(length, Number(event.target.value)))
          }
          // The browser places its thumb a few pixels away from the pointer.
          onClick={(event) => seek.onPin(secondOf(event))}
          onPointerMove={(event: PointerEvent) => seek.onPoint(secondOf(event))}
          onPointerLeave={() => seek.onPoint(null)}
        />
      )}
    </div>
  );
}
