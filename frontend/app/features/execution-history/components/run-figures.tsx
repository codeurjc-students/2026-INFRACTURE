import { cn } from "cn";
import {
  figureOf,
  inSentence,
  isOut,
  readingOf,
  whoAt,
  type Measure,
} from "../run-measures";
import { formatCount, formatRate, grown, peak, perSecond } from "../run-series";
import { useMoment } from "./run-chart";

const BYTES_PER_MIB = 1024 * 1024;

// Averages and shares say it all with their last value.
const WITHOUT_PEAK = ["processing_time_avg_ms", "active_backends", "hit_share"];

// How many there were, and not how fast they come: that goes under it.
function countOf({ overall, settled = Infinity, points }: Measure, t: number) {
  return t >= settled && overall != null ? overall : grown(points, [0, t]);
}

const mib = (bytes: number) => formatCount(bytes / BYTES_PER_MIB);

// What goes under a value: how fast it goes, how far it got, or who it belongs to.
function noteOf(measure: Measure, t: number | null) {
  const { kind, points, name, unit, fixed, limitBytes } = measure;
  const who = whoAt(measure, t);
  if (who) return who;
  if (isOut(measure, t)) return "out of rotation";
  if (fixed) return t === null ? "" : "whole load";
  if (kind === "COUNTER") {
    if (t !== null)
      return countOf(measure, t) && readingOf(measure, t).value !== null
        ? `${figureOf(measure, t)} now`
        : "";
    const most = peak(perSecond(points)) ?? 0;
    return most > 0 ? `up to ${formatRate(most)}/s` : "";
  }
  if (limitBytes) {
    const { value } = readingOf(measure, t);
    return value === null
      ? ""
      : `${mib((value / 100) * limitBytes)} of ${mib(limitBytes)} MiB`;
  }
  if (WITHOUT_PEAK.includes(name.split(":")[0])) return "";
  if (t === null) return peak(points) === null ? "" : "at its highest";
  const most = peak(points.filter((point) => point.t <= t));
  return most === null ? "" : `highest ${formatCount(most)}${unit ?? ""}`;
}

// The figures of a piece, or of the whole system. The one pressed is the one drawn right below.
export default function RunFigures({
  figures,
  shown,
  onShow,
}: {
  figures: Measure[];
  shown: string;
  onShow: (name: string) => void;
}) {
  const { t } = useMoment();
  return (
    <div role="group" aria-label="Figures" className="run-figures">
      {figures.map((measure) => {
        const { name, label, bad, fixed, kind } = measure;
        const count =
          kind === "COUNTER" && t !== null
            ? countOf(measure, t)
            : readingOf(measure, t).value;
        const figure =
          kind === "COUNTER" ? formatCount(count) : figureOf(measure, t);
        const [, value, unit] = /^([\d.,–]+)(.*)$/.exec(figure) ?? [
          "",
          figure,
          "",
        ];
        const content = (
          <>
            <span>{label}</span>{" "}
            <strong
              className={cn(bad && (count ? "is-failed" : "is-quiet"))}
            >
              {value}
              {unit && <small>{unit}</small>}
            </strong>{" "}
            <span className={cn(isOut(measure, t) && "is-failed")}>
              {noteOf(measure, t)}
            </span>
          </>
        );
        return fixed ? (
          <div key={name} className="run-figure">
            {content}
          </div>
        ) : (
          <button
            key={name}
            type="button"
            className="run-figure"
            title={`See ${inSentence(label)} along the run`}
            aria-pressed={shown === name}
            onClick={() => onShow(name)}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}
