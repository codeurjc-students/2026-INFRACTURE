import { cn } from "cn";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  PIECE_BOX,
  pieceOf,
  wirePath,
} from "~/features/scenario-canvas/canvas-pieces";
import { Cable } from "~/features/scenario-canvas/components/cable";
import { formatComponentType } from "~/features/scenario-canvas/components/component-icon";
import Piece from "~/features/scenario-canvas/components/piece";
import { StatusIcon } from "~/features/scenario-canvas/components/status-icon";
import { TrafficDots } from "~/features/scenario-canvas/components/traffic-dots";
import { nodeView } from "~/features/scenario-canvas/execution-status";
import { loadSpanOf } from "../run-chapters";
import { held } from "../run-findings";
import { fitBoard, layOut } from "../run-layout";
import {
  figureOf,
  mainOf,
  problemsOf,
  readingOf,
  usageOf,
  wordsFor,
} from "../run-measures";
import { openFaultFor } from "../run-faults";
import type { RunRecord } from "../run-record";
import {
  errorsOf,
  flowsOf,
  formatCount,
  formatRate,
  grown,
  isDown,
  isLive,
  LOAD,
  missesCounters,
  perSecond,
  statusAt,
  valueAt,
} from "../run-series";
import { useMoment } from "./run-chart";
import { useSize } from "./run-frame";

const NEAR_LIMIT = 80;
// The wires of a service leave it one under another.
const PORT_GAP = 26;
// Until it is measured.
const ROOM = { width: 1200, height: 520 };

// Two readings are never the same, and a small change is not worth a jump of every request on the cable.
const steady = (rate: number) => (rate < 1 ? rate : Math.round(rate * 2) / 2);

// How much of its limit a component uses.
function Meter({
  label,
  measure,
}: {
  label: string;
  measure: ReturnType<typeof usageOf>;
}) {
  const { t } = useMoment();
  const { value } = readingOf(measure, t);
  if (value === null) return null;
  const lasting = t === null ? held(measure.points) : value;
  return (
    <span
      className={cn("run-meter", (lasting ?? 0) >= NEAR_LIMIT && "is-near")}
    >
      {label}{" "}
      <span aria-hidden="true" className="run-meter-bar">
        <span style={{ scale: `${Math.min(1, value / 100)} 1` }} />
      </span>
      <span>{figureOf(measure, t)}</span>
    </span>
  );
}

// The design at work: what goes through every cable, and how every piece is doing.
export default function RunBoard({
  run,
  selected,
  onSelect,
  action,
}: {
  run: RunRecord;
  selected: string | null;
  onSelect: (key: string | null) => void;
  // What can be done to a piece, on its frame.
  action?: (key: string) => ReactNode;
}) {
  const { t, moving } = useMoment();
  const ref = useRef<HTMLDivElement>(null);
  const room = useSize(ref, ROOM);
  const { components, workload } = run.execution;
  const measured = run.samples.size > 0;
  const counted = measured && !missesCounters(run);

  // Neither the pieces nor the cables change during a run, so a new reading does not place them again.
  const { pieces, cells } = useMemo(() => {
    const pieces = [
      ...(workload ? [{ key: LOAD, name: "Load", type: "LOAD" }] : []),
      ...components,
    ];
    return {
      pieces,
      cells: layOut(
        pieces.map(({ key }) => key),
        flowsOf(run),
      ),
    };
  }, [run, components, workload]);
  const fit = fitBoard([...cells.values()], room, PIECE_BOX);
  const { scale } = fit;
  // A panel beside the board may leave the chosen piece out of sight.
  useEffect(() => {
    ref.current
      ?.querySelector('.run-board-node[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected, room.width]);
  const nodes = new Map(
    pieces.map((piece) => {
      const cell = cells.get(piece.key)!;
      return [piece.key, { ...piece, ...cell, ...fit.place(cell) }];
    }),
  );
  const down = (key: string) => isDown(run, key, t);
  const status = (key: string) => statusAt(run, key, t);

  const flows = flowsOf(run);
  const wires = flows.map((flow) => {
    const from = nodes.get(flow.from)!;
    const to = nodes.get(flow.to)!;
    const leaving = flows.filter((one) => one.from === flow.from);
    // The services behind a balancer share its way out.
    const shift =
      from.type === "HTTP_SERVICE"
        ? (leaving.indexOf(flow) - (leaving.length - 1) / 2) * PORT_GAP
        : 0;
    const broken = down(flow.from) || down(flow.to);
    const read = t === null ? null : valueAt(perSecond(flow.totals), t);
    // What it carried before it broke is not what it carries now.
    const now = broken && read ? null : read;
    const failing =
      now && flow.unit === "requests"
        ? (valueAt(perSecond(errorsOf(run, flow.to)), t!) ?? 0)
        : 0;
    return {
      ...flow,
      ...wirePath(
        {
          x: from.x / scale + pieceOf(from.type).right,
          y: from.y / scale + PIECE_BOX.axis + shift,
        },
        {
          x: to.x / scale + pieceOf(to.type).left,
          y: to.y / scale + PIECE_BOX.axis,
        },
      ),
      level: from.y === to.y && shift === 0,
      names: `${from.name} to ${to.name}: `,
      now,
      failing: Math.min(now ?? 0, failing),
      // The load knows everything it sent, also after the last reading.
      total:
        (flow.from === LOAD ? workload?.summary?.requests : undefined) ??
        grown(flow.totals, [0, run.length]),
      broken,
    };
  });

  const load = loadSpanOf(run);

  const busy = (key: string) =>
    wires.some(({ from, to, now }) => (from === key || to === key) && now);

  // The first thing to say about a piece: its trouble, what tells how that type is doing, or what it is.
  function wordOf(key: string, type: string): { text: string; bad?: boolean } {
    if (key === LOAD) {
      if (t !== null && load && workload?.summaryCollectedAt && t >= load[1])
        return { text: "Load ended" };
      const rate = workload?.parameters.requestsPerSecond;
      return {
        text: rate === undefined ? "Sends requests" : `Asks for ${rate}/s`,
      };
    }
    const now = status(key);
    if (isLive(run) && openFaultFor(run.execution, key)?.status === "PENDING")
      return { text: "Stopping…" };
    if (down(key)) return { text: nodeView(now!).label, bad: true };
    if (isLive(run) && now !== "HEALTHY") return { text: "Starting" };
    if (counted) {
      const trouble = problemsOf(run, key, t)
        .map(({ measure, count }) => ({
          words: measure.words,
          count:
            t === null ? count : (valueAt(perSecond(measure.points), t) ?? 0),
        }))
        .sort((a, b) => b.count - a.count)
        .at(0);
      if (trouble && trouble.count > 0)
        return {
          text:
            t === null
              ? `${formatCount(trouble.count)} ${wordsFor(trouble.words, formatCount(trouble.count))}`
              : `${formatRate(trouble.count)}/s ${trouble.words}`,
          bad: true,
        };
      const main = mainOf(run, key);
      const reading = main && readingOf(main, t);
      if (main && reading!.value !== null)
        return {
          text: `${reading!.most ? "up to " : ""}${figureOf(main, t)} ${main.words}`,
        };
    }
    return { text: formatComponentType(type) };
  }

  return (
    <div
      ref={ref}
      className="run-board-room"
      onClick={(event) => {
        if (!(event.target as Element).closest("button")) onSelect(null);
      }}
    >
      <div
        role="group"
        aria-label="Components"
        className="run-board"
        data-still={!moving || undefined}
        data-small={scale < 0.55 || undefined}
        style={{ inlineSize: fit.width, blockSize: fit.height }}
      >
        <svg
          viewBox={`0 0 ${fit.width / scale} ${fit.height / scale}`}
          aria-hidden="true"
        >
          {wires.map((wire) => {
            const lit = wire.to === selected || wire.from === selected;
            return (
              <g key={wire.id}>
                <Cable d={wire.d} lit={lit} broken={wire.broken} />
                {wire.now !== null && wire.now - wire.failing > 0 && (
                  <TrafficDots
                    d={wire.d}
                    rate={steady(wire.now - wire.failing)}
                    lit={lit}
                  />
                )}
                {wire.failing > 0 && (
                  <g className="run-traffic-failed">
                    <TrafficDots d={wire.d} rate={steady(wire.failing)} />
                  </g>
                )}
              </g>
            );
          })}
          {[...nodes.values()].map(({ key, type, column, x, y }) => {
            const now = key === LOAD ? null : status(key);
            const ready = key === LOAD || now === "HEALTHY" || down(key);
            return (
              <g
                key={key}
                className={cn(
                  "run-board-piece",
                  t !== null && now === "HEALTHY" && "is-on",
                  !ready && t !== null && "is-asleep",
                )}
                style={{ "--wave": column } as CSSProperties}
              >
                <Piece
                  type={type}
                  live={t !== null && now === "HEALTHY" && !!busy(key)}
                  className={cn(down(key) && "is-down")}
                  x={x / scale}
                  y={y / scale}
                  width={PIECE_BOX.width}
                  height={PIECE_BOX.height}
                />
              </g>
            );
          })}
        </svg>
        {[...nodes.values()].map(({ key, name, type, x, y }) => {
          const { text, bad } = wordOf(key, type);
          const now = key === LOAD ? null : status(key);
          const button = action?.(key);
          return (
            <Fragment key={key}>
              <button
                type="button"
                className={cn("run-board-node", down(key) && "is-failed")}
                aria-pressed={selected === key}
                style={
                  {
                    left: x + (PIECE_BOX.width * scale) / 2,
                    top: y,
                    width: PIECE_BOX.width * scale,
                    "--drawing": `${PIECE_BOX.height * scale}px`,
                  } as CSSProperties
                }
                onClick={() => onSelect(selected === key ? null : key)}
              >
                <span className="run-board-name">
                  <strong>{name}</strong>{" "}
                  {now === "HEALTHY" && (
                    <span className="sr-only">Healthy</span>
                  )}{" "}
                  <span className={cn("run-board-word", bad && "is-failed")}>
                    {bad && <StatusIcon tone="failed" className="size-3" />}
                    {text}
                  </span>{" "}
                  {measured && key !== LOAD && !down(key) && (
                    <span className="run-board-usage">
                      <Meter label="CPU" measure={usageOf(run, key, "cpu")} />{" "}
                      <Meter
                        label="Memory"
                        measure={usageOf(run, key, "memory")}
                      />
                    </span>
                  )}
                </span>
              </button>
              {button && (
                <div
                  className="run-board-action"
                  style={
                    {
                      left: x + (PIECE_BOX.width * scale) / 2,
                      top: y,
                      "--drawing": `${PIECE_BOX.height * scale}px`,
                    } as CSSProperties
                  }
                  onKeyDown={(event) => {
                    if (event.key !== "Escape") return;
                    event.stopPropagation();
                    // The button goes away, and the keyboard goes back to its piece.
                    const piece = event.currentTarget.previousElementSibling;
                    onSelect(null);
                    (piece as HTMLElement).focus();
                  }}
                >
                  {button}
                </div>
              )}
            </Fragment>
          );
        })}
        <ul aria-label="Connections">
          {wires.map((wire) => {
            const known =
              counted || (wire.from === LOAD && workload?.summary != null);
            const value = t === null ? wire.total : wire.now;
            const figure =
              !known || value === null
                ? null
                : t === null
                  ? formatCount(value)
                  : `${formatRate(value)}/s`;
            return (
              <li
                key={wire.id}
                className={cn(
                  figure === null ? "sr-only" : "run-board-flow",
                  wire.level && "is-level",
                  wire.now === 0 && "is-idle",
                  wire.broken && "is-failed",
                )}
                style={{
                  left: wire.middle.x * scale,
                  top: wire.middle.y * scale,
                }}
              >
                <span className="sr-only">{wire.names}</span>
                {figure !== null && <strong>{figure}</strong>}{" "}
                <span className="run-board-unit">
                  {wordsFor(wire.unit, figure ?? "")}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
