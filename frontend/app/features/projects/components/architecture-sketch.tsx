// A scenario graph drawn as a small live diagram. While live, requests
// leave the load and travel the system the way they would in the experiment: hop by hop at one speed,
// shared out in turns by balancers and queues, held while a component works. More load, more requests.
import { memo, useEffect, useId, useMemo, useRef, type RefObject } from "react";
import {
  AXIS,
  LOAD_LEAD,
  LOAD_PIECE,
  NODE_HEIGHT,
  NODE_WIDTH,
  PIECE_BOX,
  PIECE_SCALE,
  readsFromTarget,
  sidesOf,
  STAGE_HEIGHT,
  wirePath,
} from "~/features/scenario-canvas/canvas-pieces";
import { formatComponentType } from "~/features/scenario-canvas/components/component-icon";
import Piece from "~/features/scenario-canvas/components/piece";
import type { PositionDTO } from "~/features/scenario-canvas/model/PositionDTO";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import "./architecture-sketch.css";

const PAD = 24;
const PIECE_LEFT = (NODE_WIDTH - PIECE_BOX.width * PIECE_SCALE) / 2;
const PORT_GAP = 30;

export const HEAT = [
  "var(--heat-1)",
  "var(--heat-2)",
  "var(--heat-3)",
  "var(--heat-4)",
];

export function requestsPerSecond(
  graph: PublicScenarioGraphDTO | null | undefined,
) {
  return graph?.workload?.parameters.requestsPerSecond ?? 0;
}

// Ordinal heat level 1–4 of the requests per second a scenario sends.
export function loadLevel(graph: PublicScenarioGraphDTO | null | undefined) {
  const rps = requestsPerSecond(graph);
  if (rps >= 20) return 4;
  if (rps >= 15) return 3;
  if (rps >= 10) return 2;
  return rps > 0 ? 1 : 0;
}

// A thumbnail brings the pieces closer, so they look bigger.
function spread({ x, y }: PositionDTO, compact: boolean) {
  const scale = compact ? 0.68 : 1;
  return { x: x * scale, y: y * scale };
}

// Where the drawing puts each component.
function placed(graph: PublicScenarioGraphDTO, compact: boolean) {
  return graph.components.map((component) => ({
    ...component,
    position: spread(component.position, compact),
  }));
}

// Where the drawing puts the load: where the user left it or, by default, to the left of its target.
function loadPlace(graph: PublicScenarioGraphDTO, compact: boolean) {
  const target = placed(graph, compact).find(
    ({ key }) => key === graph.workload?.targetKey,
  );
  if (!target) return null;
  const saved = graph.workload?.position;
  if (saved) return spread(saved, compact);
  return {
    x: target.position.x - (compact ? 200 : LOAD_LEAD),
    y: target.position.y,
  };
}

// The drawing's box in board pixels, the same one its viewBox uses.
export function sketchBox(graph: PublicScenarioGraphDTO, compact = false) {
  const components = placed(graph, compact);
  if (components.length === 0)
    return { minX: 0, minY: 0, width: NODE_WIDTH, height: NODE_HEIGHT };
  const load = loadPlace(graph, compact);
  const positions = components.map(({ position }) => position);
  if (load) positions.push(load);
  const xs = positions.map(({ x }) => x);
  const ys = positions.map(({ y }) => y);
  const minX = Math.min(...xs) - PAD;
  const minY = Math.min(...ys) - PAD;
  const maxX = Math.max(...xs) + NODE_WIDTH + PAD;
  const height = compact ? STAGE_HEIGHT : NODE_HEIGHT;
  const maxY = Math.max(...ys) + height + PAD;
  return { minX, minY, width: maxX - minX, height: maxY - minY };
}

// Where the camera starts and ends when it follows the requests: the load and the last component.
export function sketchTour(graph: PublicScenarioGraphDTO): {
  from: Point;
  to: Point;
} {
  const middle = ({ x, y }: { x: number; y: number }): Point => [
    x + NODE_WIDTH / 2,
    y + AXIS,
  ];
  const first =
    graph.components.find(({ key }) => key === graph.workload?.targetKey) ??
    graph.components[0];
  const last = [...graph.components].sort(
    (a, b) => b.position.x - a.position.x || a.position.y - b.position.y,
  )[0];
  const [x, y] = first ? middle(first.position) : [0, 0];
  const load = loadPlace(graph, false);
  return {
    from: load ? middle(load) : [x - LOAD_LEAD, y],
    to: last ? middle(last.position) : [0, 0],
  };
}

export type Point = [number, number];

export type Wire = {
  id: string;
  from: string;
  to: string;
  d: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  length: number;
};

export const LOAD = "load";

// The connections in the direction requests travel. A worker's "queue" connection names the queue it
// consumes from, so its messages flow the other way.
export function flowEdges(graph: PublicScenarioGraphDTO) {
  const byKey = new Map(graph.components.map((c) => [c.key, c]));
  return graph.connections.flatMap((connection, index) => {
    const consumes = readsFromTarget(
      byKey.get(connection.sourceKey)?.type,
      connection.port,
    );
    const from = consumes ? connection.targetKey : connection.sourceKey;
    const to = consumes ? connection.sourceKey : connection.targetKey;
    return byKey.has(from) && byKey.has(to)
      ? [{ index, from, to, port: connection.port }]
      : [];
  });
}

function cubicLength(p: Point[]) {
  let length = 0;
  let prev = p[0];
  for (let i = 1; i <= 24; i++) {
    const t = i / 24;
    const u = 1 - t;
    const point: Point = [0, 1].map(
      (k) =>
        u * u * u * p[0][k] +
        3 * u * u * t * p[1][k] +
        3 * u * t * t * p[2][k] +
        t * t * t * p[3][k],
    ) as Point;
    length += Math.hypot(point[0] - prev[0], point[1] - prev[1]);
    prev = point;
  }
  return length;
}

function wire(id: string, from: string, to: string, a: Point, b: Point): Wire {
  const start = { x: a[0], y: a[1] };
  const end = { x: b[0], y: b[1] };
  const { d, c1, c2 } = wirePath(start, end);
  return {
    id,
    from,
    to,
    x1: start.x,
    y1: start.y,
    x2: end.x,
    y2: end.y,
    d,
    length: cubicLength([a, [c1, start.y], [c2, end.y], b]),
  };
}

// One cycle of traffic repeats every PERIOD seconds; requests move at SPEED board pixels per second.
export const PERIOD = 3;
const SPEED = 240;
const REQUESTS_PER_CYCLE = [3, 4, 6, 8];
// The comet: a tail that fades in three steps, a soft glow and a bright head, all ending at the same point.
export const TRAIL = [
  { length: 72, width: 2, opacity: 0.16 },
  { length: 40, width: 2.5, opacity: 0.32 },
  { length: 18, width: 3.5, opacity: 0.6 },
  { length: 2, width: 11, opacity: 0.18 },
  { length: 1, width: 5.5, opacity: 1 },
];
export const TAIL = TRAIL[0].length;

type Packet = { wire: number; depart: number; speed: number };
type Pulse = { x: number; y: number; at: number };
type Busy = { key: string; at: number; seconds: number };

// How long a component holds a request before passing it on, from its own parameters.
function workSeconds(component: PublicScenarioGraphDTO["components"][number]) {
  const ms = Number(
    component.parameters.responseDelayMs ??
      component.parameters.queryDelayMs ??
      0,
  );
  return Math.min(1.6, Math.max(0, ms) / 1000);
}

// Follows each request of one cycle through the graph in dependency order. A queue hands each message to
// one worker in turn; a balancer does the same, or with least_connections picks the target with the
// fewest requests still in progress. Any other component calls every component it depends on.
export function planTraffic(
  graph: PublicScenarioGraphDTO,
  wires: Wire[],
  level: number,
) {
  const byKey = new Map(graph.components.map((c) => [c.key, c]));
  const outgoing = new Map<string, number[]>();
  const incoming = new Map<string, number>();
  wires.forEach((w, i) => {
    outgoing.set(w.from, [...(outgoing.get(w.from) ?? []), i]);
    incoming.set(w.to, (incoming.get(w.to) ?? 0) + 1);
  });
  const order: string[] = [LOAD];
  const ready = [LOAD];
  const waiting = new Map(incoming);
  while (ready.length) {
    const key = ready.shift()!;
    for (const i of outgoing.get(key) ?? []) {
      const next = wires[i].to;
      const left = (waiting.get(next) ?? 1) - 1;
      waiting.set(next, left);
      if (left === 0) {
        order.push(next);
        ready.push(next);
      }
    }
  }

  const count = REQUESTS_PER_CYCLE[level - 1];
  const arrivals = new Map<string, number[]>([
    [LOAD, Array.from({ length: count }, (_, k) => (k * PERIOD) / count)],
  ]);
  const packets: Packet[] = [];
  const pulses: Pulse[] = [];
  const busy: Busy[] = [];

  for (const key of order) {
    const times = (arrivals.get(key) ?? []).sort((a, b) => a - b).slice(0, 12);
    const component = byKey.get(key);
    const work = component ? workSeconds(component) : 0;
    const hold =
      key === LOAD ? 0 : component?.type === "RABBITMQ" ? 0.35 : 0.08 + work;
    if (component && (work > 0.04 || component.type === "RABBITMQ")) {
      times.forEach((at) => busy.push({ key, at, seconds: hold }));
    }
    const outs = outgoing.get(key) ?? [];
    const takeTurns =
      outs.length > 1 &&
      (component?.type === "LOAD_BALANCER" || component?.type === "RABBITMQ");
    // When each target finishes the requests it was given, for least_connections.
    const finishes = new Map<number, number[]>();
    const sent = new Map<number, number>();
    const pick = (at: number, n: number) => {
      if (component?.profile !== "LEAST_CONNECTIONS")
        return outs[n % outs.length];
      const open = (i: number) =>
        (finishes.get(i) ?? []).filter((end) => end > at).length;
      return [...outs].sort(
        (a, b) => open(a) - open(b) || (sent.get(a) ?? 0) - (sent.get(b) ?? 0),
      )[0];
    };
    times.forEach((at, n) => {
      for (const i of takeTurns ? [pick(at + hold, n)] : outs) {
        const w = wires[i];
        // A wire longer than a cycle would overlap its own next request, so it runs faster.
        const speed = Math.max(SPEED, (w.length + TAIL) / (0.85 * PERIOD));
        const depart = at + hold;
        const arrive = depart + w.length / speed;
        packets.push({ wire: i, depart, speed });
        sent.set(i, (sent.get(i) ?? 0) + 1);
        const next = byKey.get(w.to);
        finishes.set(i, [
          ...(finishes.get(i) ?? []),
          arrive + (next ? workSeconds(next) : 0),
        ]);
        pulses.push({ x: w.x2, y: w.y2, at: arrive });
        arrivals.set(w.to, [...(arrivals.get(w.to) ?? []), arrive]);
      }
    });
  }
  return { packets, pulses, busy };
}

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

function loop(
  element: Element | null,
  keyframes: Keyframe[],
  delaySeconds: number,
  easing = "linear",
) {
  return element?.animate(keyframes, {
    duration: PERIOD * 1000,
    delay: delaySeconds * 1000,
    iterations: Infinity,
    fill: "both",
    easing,
  });
}

export type Traffic = ReturnType<typeof planTraffic>;

// Plays one cycle of traffic on a loop: packets along their wires, a ring where each one arrives and the
// work bars of the components that hold it. Each look draws those elements with the data attributes used here.
export function useTrafficAnimation(
  svg: RefObject<SVGSVGElement | null>,
  live: boolean,
  traffic: Traffic,
  wires: Wire[],
) {
  useEffect(() => {
    const root = svg.current;
    if (!live || !root) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animations: (Animation | undefined)[] = [];
    traffic.packets.forEach((packet, p) => {
      const w = wires[packet.wire];
      const end = (w.length + TAIL) / packet.speed / PERIOD;
      const fadeIn = Math.min(0.02, end / 4);
      TRAIL.forEach((piece, k) => {
        animations.push(
          loop(
            root.querySelector(`[data-packet="${p}-${k}"]`),
            [
              { offset: 0, strokeDashoffset: piece.length, opacity: 0 },
              { offset: fadeIn, opacity: piece.opacity },
              {
                offset: end,
                strokeDashoffset: piece.length - w.length - TAIL,
                opacity: piece.opacity,
              },
              { offset: end + 0.001, opacity: 0 },
              {
                offset: 1,
                strokeDashoffset: piece.length - w.length - TAIL,
                opacity: 0,
              },
            ],
            packet.depart,
          ),
        );
      });
    });
    const ring = 0.5 / PERIOD;
    traffic.pulses.forEach((pulse, i) => {
      animations.push(
        loop(
          root.querySelector(`[data-pulse="${i}"]`),
          [
            { offset: 0, transform: "scale(0.6)", opacity: 0.9 },
            { offset: ring, transform: "scale(2.8)", opacity: 0 },
            { offset: 1, transform: "scale(2.8)", opacity: 0 },
          ],
          pulse.at,
          EASE_OUT,
        ),
      );
    });
    traffic.busy.forEach((job, i) => {
      const done = Math.min(0.85, job.seconds / PERIOD);
      animations.push(
        loop(
          root.querySelector(`[data-busy="${i}"]`),
          [
            { offset: 0, transform: "scaleX(0)", opacity: 1 },
            { offset: done, transform: "scaleX(1)", opacity: 1 },
            { offset: done + 0.06, transform: "scaleX(1)", opacity: 0 },
            { offset: 1, transform: "scaleX(1)", opacity: 0 },
          ],
          job.at,
        ),
      );
    });
    return () => animations.forEach((animation) => animation?.cancel());
  }, [svg, live, traffic, wires]);
}

function ArchitectureSketch({
  graph,
  live = false,
  highlight,
  compact = false,
  zoom = 1,
  className,
}: {
  graph: PublicScenarioGraphDTO;
  live?: boolean;
  highlight?: readonly string[];
  // A thumbnail: pieces closer together and no names, which would be too small to read.
  compact?: boolean;
  // The scale the drawing is shown at; traffic thickens when it is small so requests stay visible.
  zoom?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const level = Math.max(1, loadLevel(graph));
  const components = useMemo(() => placed(graph, compact), [graph, compact]);
  const box = useMemo(() => sketchBox(graph, compact), [graph, compact]);
  const load = useMemo(() => loadPlace(graph, compact), [graph, compact]);

  const wires = useMemo(() => {
    const byKey = new Map(components.map((c) => [c.key, c]));
    const edges = flowEdges(graph);
    const list = edges.map(({ index, from, to, port }) => {
      const source = byKey.get(from)!;
      const end = byKey.get(to)!;
      // Each port of a component leaves from its own height, as on the canvas; a queue has only one way out.
      const ports =
        source.type === "RABBITMQ"
          ? [port]
          : [
              ...new Set(
                edges.filter((e) => e.from === from).map((e) => e.port),
              ),
            ];
      const shift = (ports.indexOf(port) - (ports.length - 1) / 2) * PORT_GAP;
      return wire(
        `${uid}-e${index}`,
        from,
        to,
        [
          source.position.x + sidesOf(source.type).right,
          source.position.y + AXIS + shift,
        ],
        [end.position.x + sidesOf(end.type).left, end.position.y + AXIS],
      );
    });
    const first = byKey.get(graph.workload?.targetKey ?? "");
    const load = loadPlace(graph, compact);
    if (first && load) {
      list.unshift(
        wire(
          `${uid}-in`,
          LOAD,
          first.key,
          [load.x + sidesOf("LOAD").right, load.y + AXIS],
          [
            first.position.x + sidesOf(first.type).left,
            first.position.y + AXIS,
          ],
        ),
      );
    }
    return list;
  }, [graph, components, compact, uid]);

  const traffic = useMemo(
    () => planTraffic(graph, wires, level),
    [graph, wires, level],
  );

  const svg = useRef<SVGSVGElement>(null);
  useTrafficAnimation(svg, live, traffic, wires);

  // Wires run cold to hot along their length; a request's head is Magenta, Infrared only at the busiest load.
  const stops = HEAT.slice(0, Math.max(3, level));
  const head = level >= 4 ? HEAT[3] : HEAT[2];
  const thick = Math.min(1.8, Math.max(1, 1 / zoom));
  const size = {
    width: PIECE_BOX.width * PIECE_SCALE,
    height: STAGE_HEIGHT,
  };

  return (
    <svg
      ref={svg}
      viewBox={`${box.minX} ${box.minY} ${box.width} ${box.height}`}
      aria-hidden="true"
      className={className}
      fill="none"
    >
      <defs>
        {wires.map((w) => (
          <linearGradient
            key={w.id}
            id={`${w.id}-g`}
            gradientUnits="userSpaceOnUse"
            x1={w.x1}
            y1={w.y1}
            x2={w.x2 === w.x1 && w.y2 === w.y1 ? w.x1 + 1 : w.x2}
            y2={w.y2}
          >
            {stops.map((color, i) => (
              <stop
                key={color}
                offset={i / (stops.length - 1)}
                stopColor={color}
              />
            ))}
          </linearGradient>
        ))}
      </defs>
      {wires.map((w) => (
        <path
          key={w.id}
          d={w.d}
          stroke={live ? `url(#${w.id}-g)` : "var(--connection)"}
          strokeWidth={compact ? 4 : 2 * thick}
          className={live ? "sketch-wire" : undefined}
        />
      ))}
      {live &&
        traffic.packets.map((packet, p) =>
          TRAIL.map((piece, k) => (
            <path
              key={`${p}-${k}`}
              data-packet={`${p}-${k}`}
              d={wires[packet.wire].d}
              stroke={head}
              strokeWidth={piece.width * thick}
              strokeLinecap="round"
              strokeDasharray={`${piece.length} ${wires[packet.wire].length + TAIL + 60}`}
              opacity={0}
            />
          )),
        )}
      {live &&
        traffic.pulses.map((pulse, i) => (
          <circle
            key={i}
            data-pulse={i}
            cx={pulse.x}
            cy={pulse.y}
            r={6 * thick}
            stroke={head}
            strokeWidth={2 * thick}
            opacity={0}
            style={{ transformBox: "fill-box", transformOrigin: "center" }}
          />
        ))}
      {load && (
        <g>
          <Piece
            type="LOAD"
            markup={LOAD_PIECE.markup}
            live={live}
            x={load.x + PIECE_LEFT}
            y={load.y}
            {...size}
          />
          {!compact && (
            <>
              <text
                x={load.x + NODE_WIDTH / 2}
                y={load.y + STAGE_HEIGHT + 18}
                textAnchor="middle"
                fill="var(--ink-muted)"
                fontSize={17}
                fontWeight={620}
                fontFamily="var(--font-sans)"
              >
                Load
              </text>
              <text
                x={load.x + NODE_WIDTH / 2}
                y={load.y + STAGE_HEIGHT + 37}
                textAnchor="middle"
                fill="var(--ink-muted)"
                fontSize={13}
                fontFamily="var(--font-mono)"
              >
                {requestsPerSecond(graph)} req/s
              </text>
            </>
          )}
        </g>
      )}
      {components.map((component) => {
        const on = !highlight || highlight.includes(component.type);
        const { x, y } = component.position;
        const middle = x + NODE_WIDTH / 2;
        return (
          <g
            key={component.key}
            opacity={on ? 1 : 0.3}
            style={{ transition: "opacity 200ms ease" }}
          >
            <Piece
              type={component.type}
              live={live}
              x={x + PIECE_LEFT}
              y={y}
              {...size}
            />
            {!compact && (
              <>
                <text
                  x={middle}
                  y={y + STAGE_HEIGHT + 18}
                  textAnchor="middle"
                  fill="var(--ink)"
                  fontSize={17}
                  fontWeight={620}
                  fontFamily="var(--font-sans)"
                >
                  {component.name.length > 20
                    ? `${component.name.slice(0, 19)}…`
                    : component.name}
                </text>
                <text
                  x={middle}
                  y={y + STAGE_HEIGHT + 37}
                  textAnchor="middle"
                  fill="var(--ink-muted)"
                  fontSize={13}
                  fontFamily="var(--font-sans)"
                >
                  {formatComponentType(component.type)}
                </text>
              </>
            )}
            {live &&
              traffic.busy.map(
                (job, i) =>
                  job.key === component.key && (
                    <rect
                      key={i}
                      data-busy={i}
                      x={middle - 40}
                      y={y + STAGE_HEIGHT + 46}
                      width={80}
                      height={3}
                      rx={1.5}
                      fill={head}
                      opacity={0}
                      style={{
                        transformBox: "fill-box",
                        transformOrigin: "left center",
                      }}
                    />
                  ),
              )}
          </g>
        );
      })}
    </svg>
  );
}

export default memo(ArchitectureSketch);

// The load as a short heat scale: cells fill up to the level, with the number beside it.
export function LoadMeter({
  graph,
  className = "",
}: {
  graph: PublicScenarioGraphDTO | null | undefined;
  className?: string;
}) {
  const level = loadLevel(graph);
  const rps = requestsPerSecond(graph);
  if (!rps) return null;
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <span className="flex gap-0.5" aria-hidden="true">
        {HEAT.map((color, i) => (
          <span
            key={color}
            className="h-3 w-1.5 rounded-[2px]"
            style={{
              background: i < level ? color : "var(--surface-selected)",
            }}
          />
        ))}
      </span>
      <span className="font-mono text-xs tabular-nums">{rps} req/s</span>
    </span>
  );
}
