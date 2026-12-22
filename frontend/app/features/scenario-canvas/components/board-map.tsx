import { Panel, useStore, ViewportPortal } from "@xyflow/react";
import type { PointerEvent } from "react";
import { cn } from "cn";
import { NODE_HEIGHT, NODE_WIDTH } from "../canvas-pieces";
import { BOARD } from "../graph-reducer";
import type { CanvasNode } from "../canvas-view";

function colorOf({ data }: CanvasNode) {
  if (data.errorCount > 0) return "var(--failed-fill)";
  return data.warningCount > 0 ? "var(--degraded-fill)" : "var(--connection)";
}

// Where the board ends, drawn on the canvas itself. What is outside looks switched off.
export function BoardEdge() {
  const zoom = useStore(({ transform }) => transform[2]);
  return (
    <ViewportPortal>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -z-1 border-input"
        style={{
          left: BOARD.x,
          top: BOARD.y,
          width: BOARD.width,
          height: BOARD.height,
          // The same thin line however far the board is.
          borderWidth: 1 / zoom,
          boxShadow:
            "0 0 0 2000px color-mix(in oklch, var(--background) 65%, transparent)",
        }}
      />
    </ViewportPortal>
  );
}

// The whole board in small, with its limits, its components and the part on screen. Press or drag to move there.
export default function BoardMap({
  nodes,
  onMove,
  className,
}: Readonly<{
  nodes: CanvasNode[];
  onMove: (centre: { x: number; y: number }) => void;
  className?: string;
}>) {
  const [x, y, zoom] = useStore(({ transform }) => transform);
  const width = useStore((store) => store.width);
  const height = useStore((store) => store.height);

  function move(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    onMove({
      x: BOARD.x + ((event.clientX - box.left) / box.width) * BOARD.width,
      y: BOARD.y + ((event.clientY - box.top) / box.height) * BOARD.height,
    });
  }

  return (
    <Panel
      position="bottom-left"
      className={cn(
        "m-3! overflow-hidden rounded-xl border bg-card shadow-lg shadow-black/25 max-sm:hidden",
        className,
      )}
    >
      <svg
        role="img"
        aria-label="Mini map"
        viewBox={`${BOARD.x} ${BOARD.y} ${BOARD.width} ${BOARD.height}`}
        className="block h-[7.5rem] w-40 cursor-pointer touch-none"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          move(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            move(event);
        }}
      >
        {nodes.map((node) => (
          <rect
            key={node.id}
            x={node.position.x}
            y={node.position.y}
            width={NODE_WIDTH}
            height={NODE_HEIGHT}
            rx={40}
            fill={colorOf(node)}
          />
        ))}
        <rect
          x={-x / zoom}
          y={-y / zoom}
          width={width / zoom}
          height={height / zoom}
          rx={40}
          fill="color-mix(in oklch, var(--foreground) 8%, transparent)"
          stroke="var(--foreground)"
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </Panel>
  );
}
