import { cn } from "cn";
import { useMemo, useRef, type CSSProperties } from "react";
import {
  AXIS,
  NODE_WIDTH,
  PIECE_BOX,
  sidesOf,
  STAGE_HEIGHT,
  wirePath,
} from "~/features/scenario-canvas/canvas-pieces";
import { Cable } from "~/features/scenario-canvas/components/cable";
import Piece from "~/features/scenario-canvas/components/piece";
import { TrafficDots } from "~/features/scenario-canvas/components/traffic-dots";
import { nodeView } from "~/features/scenario-canvas/execution-status";
import { layOut } from "../run-layout";
import {
  figureOf,
  isMain,
  measuresOf,
  readingOf,
  usageOf,
} from "../run-measures";
import type { RunRecord } from "../run-record";
import {
  flowsOf,
  formatCount,
  formatRate,
  grown,
  isLive,
  isDown,
  LOAD,
  missesCounters,
  perSecond,
  statusAt,
  valueAt,
} from "../run-series";
import {
  canInjectFaults,
  FaultActionButton,
  openFaultFor,
  type FaultControls,
} from "./fault-controls";
import { useMoment } from "./run-chart";

const COLUMN = 290;
const ROW = 232;
const MARGIN = 12;
// The names may be wider than their pieces.
const SIDE = 30;
const PIECE_LEFT = (NODE_WIDTH - PIECE_BOX.width) / 2;
// The wires of a service leave it one under another.
const PORT_GAP = 26;
const NOTHING = "–";

// The design that ran, with what went through every connection. Each piece opens its own readings.
export default function RunBoard({
  run,
  selected,
  onSelect,
  faultControls,
}: {
  run: RunRecord;
  selected: string | null;
  onSelect: (key: string | null) => void;
  faultControls?: FaultControls;
}) {
  const { t } = useMoment();
  const nodeButtons = useRef(new Map<string, HTMLButtonElement | null>());
  const { components, workload } = run.execution;
  const interactiveFaults = Boolean(faultControls && canInjectFaults(run));
  const measured = run.samples.size > 0;
  const counted = measured && !missesCounters(run);
  const summary = workload?.summary;
  const { all, width, height, staticWires } = useMemo(() => {
    const flows = flowsOf(run);
    const pieces = [
      ...(workload ? [{ key: LOAD, name: "Load", type: "LOAD" }] : []),
      ...components,
    ];
    const cells = layOut(
      pieces.map(({ key }) => key),
      flows,
    );
    const nodes = new Map(
      pieces.map((piece) => {
        const { column, row } = cells.get(piece.key)!;
        return [piece.key, { ...piece, x: column * COLUMN, y: row * ROW }];
      }),
    );
    const all = [...nodes.values()];
    const width = Math.max(...all.map(({ x }) => x)) + NODE_WIDTH + 2 * SIDE;
    const height = Math.max(...all.map(({ y }) => y)) + ROW + MARGIN;
    const leavingBySource = new Map<string, typeof flows>();
    for (const flow of flows) {
      const list = leavingBySource.get(flow.from);
      if (list) list.push(flow);
      else leavingBySource.set(flow.from, [flow]);
    }
    const staticWires = flows.map((flow) => {
      const from = nodes.get(flow.from)!;
      const to = nodes.get(flow.to)!;
      const leaving = leavingBySource.get(flow.from) ?? [];
      // The services behind a balancer share its way out.
      const shift =
        from.type === "HTTP_SERVICE"
          ? (leaving.indexOf(flow) - (leaving.length - 1) / 2) * PORT_GAP
          : 0;
      return {
        ...flow,
        ...wirePath(
          { x: from.x + sidesOf(from.type).right, y: from.y + AXIS + shift },
          { x: to.x + sidesOf(to.type).left, y: to.y + AXIS },
        ),
        names: `${from.name} to ${to.name}: `,
        rateSeries: perSecond(flow.totals),
        // The load knows everything it sent, also after the last reading.
        total:
          (flow.from === LOAD ? summary?.requests : undefined) ??
          grown(flow.totals, [0, run.length]),
      };
    });
    return { all, width, height, staticWires };
  }, [run, components, workload, summary]);

  const place = (x: number, y: number) => ({
    left: `${((x + SIDE) / width) * 100}%`,
    top: `${((y + MARGIN) / height) * 100}%`,
  });
  // Only apply live open-fault overrides when viewing the present; scrubbing to the past uses statusAt.
  const atPresent = isLive(run) && (t === null || t >= run.length);
  const failed = (key: string) =>
    isDown(run, key, t) ||
    (atPresent && openFaultFor(run.execution, key)?.status === "ACTIVE");

  const wires = staticWires.map((wire) => ({
    ...wire,
    now: t === null ? null : valueAt(wire.rateSeries, t),
    broken: failed(wire.from) || failed(wire.to),
  }));

  function throughOf({ now, total, broken }: (typeof wires)[number]) {
    if (t === null) return formatCount(total);
    if (now === null) return broken && counted ? "No" : NOTHING;
    return `${formatRate(now)}/s`;
  }

  // The one figure that says how a piece is doing, or its processor and memory.
  function lineUnder(key: string): { text: string; extra?: boolean } {
    if (key === LOAD) {
      const rate = workload?.parameters.requestsPerSecond;
      return {
        text: rate === undefined ? "Sends requests" : `${rate} per second`,
        extra: true,
      };
    }
    const openFault = atPresent ? openFaultFor(run.execution, key) : undefined;
    if (openFault?.status === "PENDING") return { text: "Stopping…" };
    if (openFault?.status === "REVERTING") return { text: "Starting…" };
    if (openFault?.status === "ACTIVE") return { text: "Stopped" };
    const status = statusAt(run, key, t);
    if (failed(key) || !measured) {
      const gone = run.execution.evidence?.events.expiredAt
        ? "Status expired"
        : "Not observed";
      const unknown = isLive(run) ? "Waiting" : gone;
      return { text: status ? nodeView(status).label : unknown };
    }
    const main = counted && measuresOf(run, key).find(isMain);
    if (main && readingOf(main, t).value !== null)
      return {
        text: `${readingOf(main, t).most ? "up to " : ""}${figureOf(main, t)} ${main.words}`,
      };
    const [cpu, memory] = (["cpu", "memory"] as const).map((of) =>
      figureOf(usageOf(run, key, of), t),
    );
    return { text: `CPU ${cpu} · Mem ${memory}`, extra: true };
  }

  return (
    <div
      className="run-board"
      style={{ "--width": width, "--height": height } as CSSProperties}
    >
      <svg
        viewBox={`${-SIDE} ${-MARGIN} ${width} ${height}`}
        aria-hidden="true"
      >
        {wires.map((wire) => (
          <g key={wire.id}>
            <Cable
              d={wire.d}
              lit={wire.to === selected || wire.from === selected}
              broken={wire.broken}
            />
            {wire.now ? <TrafficDots d={wire.d} rate={wire.now} /> : null}
          </g>
        ))}
        {all.map(({ key, type, x, y }) => (
          <Piece
            key={key}
            type={type}
            className={failed(key) ? "is-down" : undefined}
            x={x + PIECE_LEFT}
            y={y}
            width={PIECE_BOX.width}
            height={STAGE_HEIGHT}
          />
        ))}
      </svg>
      {all.map(({ key, name, x, y }) => {
        const { text, extra } = lineUnder(key);
        const openFault = openFaultFor(run.execution, key);
        const showInlineAction =
          interactiveFaults && selected === key && key !== LOAD && faultControls;
        return (
          <div
            key={key}
            className="run-board-slot"
            style={{
              ...place(x + 8, y - 8),
              width: `${((NODE_WIDTH - 16) / width) * 100}%`,
              // The drawing grows with the board; its name does not.
              height: `calc(${((STAGE_HEIGHT + 8) / height) * 100}% + 2.5rem)`,
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && selected === key) {
                event.stopPropagation();
                onSelect(null);
                nodeButtons.current.get(key)?.focus();
              }
            }}
          >
            <button
              ref={(el) => {
                if (el) nodeButtons.current.set(key, el);
                else nodeButtons.current.delete(key);
              }}
              type="button"
              className={cn("run-board-node", failed(key) && "is-failed")}
              aria-pressed={selected === key}
              onClick={() => onSelect(selected === key ? null : key)}
            >
              <span>
                <strong>{name}</strong>{" "}
                <span className={extra ? "run-board-extra" : undefined}>
                  {text}
                </span>
              </span>
            </button>
            {showInlineAction && (
              <div className="run-board-action">
                <FaultActionButton
                  componentKey={key}
                  componentName={name}
                  fault={openFault}
                  busy={faultControls.busyKeys.has(key)}
                  compact
                  onStop={faultControls.stopComponent}
                  onStart={faultControls.startComponent}
                />
              </div>
            )}
          </div>
        );
      })}
      <ul aria-label="Connections">
        {wires.map((wire) => {
          const figure = throughOf(wire);
          const shown = counted || figure !== NOTHING;
          return (
            <li
              key={wire.id}
              className={cn(
                shown ? "run-board-flow" : "sr-only",
                wire.broken && "is-failed",
              )}
              style={shown ? place(wire.middle.x, wire.middle.y) : undefined}
            >
              <span className="sr-only">{wire.names}</span>
              <strong>{shown && figure}</strong>{" "}
              <span className="run-board-extra">{wire.unit}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
