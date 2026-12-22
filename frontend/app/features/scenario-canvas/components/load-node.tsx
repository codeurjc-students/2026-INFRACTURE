import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { memo } from "react";
import { cn } from "cn";
import {
  AXIS,
  LOAD_PIECE,
  NODE_WIDTH,
  PIECE_BOX,
  PIECE_SCALE,
  sidesOf,
  STAGE_HEIGHT,
} from "../canvas-pieces";
import { Cable, Connector, LEAD } from "./cable";
import { beside, HANDLE } from "./component-node";
import IssueCount from "./issue-count";
import Piece from "./piece";

export type LoadNode = Node<
  {
    // The request rate, or "load" when the profile has none.
    label: string;
    // Whether it has a component to send its requests to.
    connected: boolean;
    errorCount: number;
    warningCount: number;
  },
  "load"
>;

// The load as the people who use the system. It moves, connects and is removed like a component, but it has a
// single cable: to the component that receives its requests.
function LoadNodeView({ data, selected, isConnectable }: NodeProps<LoadNode>) {
  const { right } = sidesOf("LOAD");
  return (
    <div
      className={cn(
        "relative flex flex-col items-center rounded-xl pb-2 text-center text-foreground",
        selected && "outline-2 outline-offset-3 outline-foreground",
      )}
      style={{ width: NODE_WIDTH }}
    >
      <svg
        aria-hidden="true"
        className="absolute top-0 left-0 overflow-visible"
        width={NODE_WIDTH}
        height={STAGE_HEIGHT}
      >
        <Cable d={`M${right - 12} ${AXIS}h${12 + LEAD}`} />
      </svg>
      {/* Only the drawing enters with a movement: React Flow measures the port as soon as it appears. */}
      <Piece
        type="LOAD"
        markup={LOAD_PIECE.markup}
        width={PIECE_BOX.width * PIECE_SCALE}
        height={STAGE_HEIGHT}
        className="enter-soft relative shrink-0"
      />
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={isConnectable}
        style={beside("right", right)}
        className={HANDLE}
      >
        <Connector way="out" loose={!data.connected} />
        {!data.connected && (
          <span className="pointer-events-none absolute top-1/2 left-full ml-3 -translate-y-1/2 type-caption whitespace-nowrap text-muted-foreground">
            Target
          </span>
        )}
      </Handle>
      <p className="text-[17px] leading-6 font-[620] tracking-[-0.01em]">
        Load
      </p>
      <p className="font-mono text-[13px] leading-[18px] text-muted-foreground tabular-nums">
        {data.label}
      </p>
      <IssueCount errors={data.errorCount} warnings={data.warningCount} />
    </div>
  );
}

export default memo(LoadNodeView);
