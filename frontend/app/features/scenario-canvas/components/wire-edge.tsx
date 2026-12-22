import {
  EdgeLabelRenderer,
  useStore,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { useState } from "react";
import { cn } from "cn";
import { wirePath } from "../canvas-pieces";
import { Cable } from "./cable";
import { TrafficDots } from "./traffic-dots";

export type WireEdge = Edge<
  {
    // What leaves the source through this wire, as the contract names it.
    portLabel: string;
    // The messages travel from the target to the source: a worker reading its queue.
    reversed: boolean;
    // The connection is not allowed, or one of its ends has failed.
    broken?: "issue" | "failed";
    // Requests per second measured on this wire, or null without a reading.
    rate?: number | null;
  },
  "wire"
>;

// A connection as a cable. It only shows its port's name when someone asks: by selecting it, one of its
// components, or by pointing at it. An arrow that is not allowed always says which one it is.
export default function WireEdgeView({
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  selected,
  data,
}: EdgeProps<WireEdge>) {
  const [pointed, setPointed] = useState(false);
  const near = useStore(
    (store) =>
      Boolean(store.nodeLookup.get(source)?.selected) ||
      Boolean(store.nodeLookup.get(target)?.selected),
  );
  const start = { x: sourceX, y: sourceY };
  const end = { x: targetX, y: targetY };
  const { d, middle } = data?.reversed
    ? wirePath(end, start)
    : wirePath(start, end);
  const broken = data?.broken;
  const active = selected || near || pointed;

  return (
    <g
      onPointerEnter={() => setPointed(true)}
      onPointerLeave={() => setPointed(false)}
    >
      <Cable d={d} lit={active} broken={Boolean(broken)} />
      {!broken && data?.rate ? (
        <TrafficDots d={d} rate={data.rate} lit={active} />
      ) : null}
      {/* A wide invisible line, so the cable is easy to point at. */}
      <path
        d={d}
        fill="none"
        stroke="transparent"
        strokeWidth={22}
        className="react-flow__edge-interaction"
      />
      {(active || broken === "issue") && data?.portLabel && (
        <EdgeLabelRenderer>
          <span
            className={cn(
              "enter-soft pointer-events-none absolute rounded-md bg-background px-1.5 py-0.5 type-small whitespace-nowrap",
              broken === "issue" ? "text-destructive" : "text-foreground",
            )}
            style={{
              transform: `translate(-50%, -50%) translate(${middle.x}px, ${middle.y}px)`,
            }}
          >
            {data.portLabel}
          </span>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}
