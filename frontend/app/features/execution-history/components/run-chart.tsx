import { cn } from "cn";
import { createContext, useContext, type PointerEvent } from "react";
import { clock, ticksOf, type Point } from "../run-series";

// The moment the whole page shows.
export interface Moment {
  // In seconds, up to the end of the run.
  length: number;
  // Null for the whole run.
  t: number | null;
  // When a component went down.
  failure: number | null;
  onPoint: (t: number | null) => void;
  onPin: (t: number) => void;
}

const MomentContext = createContext<Moment | null>(null);

export const MomentProvider = MomentContext.Provider;

export function useMoment() {
  const moment = useContext(MomentContext);
  if (!moment) throw new Error("useMoment needs a MomentProvider");
  return moment;
}

// The points as a path in a box of 1000 by 100. Without a reading there is a gap.
function pathOf(points: Point[], length: number, top: number, closed: boolean) {
  const x = (t: number) => ((t / length) * 1000).toFixed(1);
  let d = "";
  let start: number | null = null;
  let last = 0;
  const close = () => {
    if (closed && start !== null) d += `L${x(last)} 100L${x(start)} 100Z`;
    start = null;
  };
  for (const { t, v } of points) {
    if (v === null) {
      close();
      continue;
    }
    d += `${start === null ? "M" : "L"}${x(t)} ${(100 - (v / top) * 100).toFixed(1)}`;
    start ??= t;
    last = t;
  }
  close();
  return d;
}

export interface Mark {
  t: number;
  text: string;
  failed?: boolean;
}

// One measure along the run, with its scale, its time and what happened. Pointing at it moves the whole
// page to that moment, and pressing or dragging keeps it there.
export function RunChart({
  points,
  failed,
  top,
  topLabel,
  marks,
}: {
  points: Point[];
  // The part of the measure that went wrong, on the same scale.
  failed?: Point[];
  top: number;
  topLabel: string;
  marks: Mark[];
}) {
  const { t, length, failure, onPoint, onPin } = useMoment();
  const left = (second: number) => ({ left: `${(second / length) * 100}%` });

  function secondOf(event: { clientX: number; currentTarget: Element }) {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - box.left) / box.width;
    return Math.round(Math.min(1, Math.max(0, share)) * length);
  }

  return (
    <div className="run-chart">
      <div className={cn("run-chart-plot", points.length === 0 && "is-empty")}>
        <span className="run-chart-top">{topLabel}</span>
        <svg
          viewBox="0 0 1000 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path className="is-area" d={pathOf(points, length, top, true)} />
          {failed && (
            <path className="is-failed" d={pathOf(failed, length, top, true)} />
          )}
          <path className="is-line" d={pathOf(points, length, top, false)} />
        </svg>
        {failure !== null && (
          <span className="run-chart-failure" style={left(failure)} />
        )}
        {t !== null && <span className="run-chart-cursor" style={left(t)} />}
      </div>
      <ol className="run-marks">
        {marks.map((mark) => {
          const share = mark.t / length;
          const late = share > 0.6;
          return (
            <li
              key={mark.text}
              className={cn(mark.failed && "is-failed", late && "is-late")}
              style={late ? { right: `${(1 - share) * 100}%` } : left(mark.t)}
            >
              {mark.text}
            </li>
          );
        })}
      </ol>
      <p className="run-chart-times" aria-hidden="true">
        {ticksOf([0, length], 10).map((tick) => (
          <span
            key={tick}
            style={left(tick)}
            className={cn(
              tick / length < 0.05 && "is-first",
              tick / length > 0.95 && "is-last",
            )}
          >
            {clock(tick)}
          </span>
        ))}
      </p>
      <input
        type="range"
        aria-label="Moment of the run"
        aria-valuetext={t === null ? "The whole run" : clock(t)}
        min={0}
        max={Math.round(length)}
        value={Math.round(t ?? 0)}
        onChange={(event) => onPin(Number(event.target.value))}
        // The browser places its thumb a few pixels away from the pointer.
        onClick={(event) => onPin(secondOf(event))}
        onPointerMove={(event: PointerEvent) => onPoint(secondOf(event))}
        onPointerLeave={() => onPoint(null)}
      />
    </div>
  );
}
