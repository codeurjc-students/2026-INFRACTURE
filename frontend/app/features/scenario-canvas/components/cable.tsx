import type { ConnectionLineComponentProps } from "@xyflow/react";
import { cn } from "cn";
import { wirePath } from "../canvas-pieces";
import { connectorMarkup } from "../piece-drawings";
import "./piece.css";

// A cable of the canvas, in the colours of the machines it joins.
export function Cable({
  d,
  lit = false,
  broken = false,
}: Readonly<{ d: string; lit?: boolean; broken?: boolean }>) {
  const cut = broken ? "10 7" : undefined;
  return (
    <g
      className={cn("piece wire", lit && "is-lit", broken && "is-down")}
      strokeDasharray={cut}
    >
      <path className="cable" d={d} />
      <path className="core" d={d} />
    </g>
  );
}

// How far a connector stands from its machine, and its size.
export const LEAD = 14;
export const CONNECTOR = { width: 14, height: 14 };

// The end of a cable (piece-drawings.ts). While nothing is plugged to it, its two pins show.
export function Connector({
  way,
  loose = false,
}: Readonly<{ way: "in" | "out"; loose?: boolean }>) {
  return (
    <svg
      aria-hidden="true"
      className="piece connector pointer-events-none absolute inset-0 overflow-visible"
      viewBox={`0 0 ${CONNECTOR.width} ${CONNECTOR.height}`}
    >
      {loose && (
        <path
          className="pins"
          d={way === "in" ? "M0 4h-5M0 10h-5" : "M14 4h5M14 10h5"}
        />
      )}
      <g dangerouslySetInnerHTML={{ __html: connectorMarkup(way) }} />
    </svg>
  );
}

// The cable under the pointer while someone draws a connection.
export function DraggedCable({
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
}: ConnectionLineComponentProps) {
  const from = { x: fromX, y: fromY };
  const to = { x: toX, y: toY };
  // A worker pulls the cable of its queue from its left side.
  const { d } =
    fromPosition === "left" ? wirePath(to, from) : wirePath(from, to);
  return (
    <>
      <Cable d={d} lit />
      <circle cx={toX} cy={toY} r={6} className="fill-foreground" />
    </>
  );
}
