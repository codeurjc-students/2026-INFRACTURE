import {
  Handle,
  Position,
  useConnection,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { memo, useEffect, type CSSProperties } from "react";
import { cn } from "cn";
import {
  AXIS,
  NODE_WIDTH,
  PIECE_BOX,
  PIECE_SCALE,
  readsFromTarget,
  sidesOf,
  STAGE_HEIGHT,
} from "../canvas-pieces";
import { READERS_HANDLE } from "../canvas-view";
import type { ComponentNodeData } from "../graph-reducer";
import { Cable, CONNECTOR, Connector, LEAD } from "./cable";
import IssueCount from "./issue-count";
import Piece from "./piece";

// A node ready to draw: its data plus the template name and its issues, added by the editor.
export type DisplayedNode = Node<
  ComponentNodeData & {
    templateName: string;
    // The profile in words, or null when the type has only one.
    profileLabel: string | null;
    // The parameters that are not at their default, in words.
    changes: { name: string; text: string }[];
    errorCount: number;
    warningCount: number;
    // Fields with a contract error.
    issueFields: string[];
    // The outgoing ports drawn on the node. "stale" ports are not in the profile any more but still
    // have an arrow, so the arrow stays visible until the user removes it.
    ports: { name: string; label: string; stale: boolean; used: boolean }[];
  },
  "component"
>;

const MAX_CHANGES = 2;
// Distance between two ports on the same side.
const PORT_GAP = 30;
export const HANDLE = "rounded-none! border-0! bg-transparent!";

// The box of a connector, next to one side of the machine. React Flow starts the wire at its outer edge.
export function beside(
  side: "left" | "right",
  edge: number,
  top = AXIS,
): CSSProperties {
  const { width, height } = CONNECTOR;
  return {
    ...CONNECTOR,
    left: side === "left" ? edge - LEAD - width : edge + LEAD,
    top: top - height / 2,
    right: "auto",
    transform: "none",
  };
}

// The component is the machine itself, with no box: its shape says what it is, its wires say what it uses,
// and under it there is only its name and what someone changed. Everything else is in the inspector.
function ComponentNodeView({
  id,
  data,
  selected,
  isConnectable,
}: NodeProps<DisplayedNode>) {
  // While an arrow is being drawn, the whole node is the drop target, not only its small handle.
  const connecting = useConnection((connection) => connection.inProgress);
  // React Flow measures the ports again only when a node changes size, and this one keeps its size when its
  // profile changes. Without this, no wire can start from a new port.
  const updateNodeInternals = useUpdateNodeInternals();
  const portNames = data.ports.map((port) => port.name).join();
  useEffect(
    () => updateNodeInternals(id),
    [id, portNames, updateNodeInternals],
  );
  const sides = sidesOf(data.type);
  const outgoing = data.ports.filter(
    (port) => !readsFromTarget(data.type, port.name),
  );
  const dropOf = (index: number) =>
    (index - (outgoing.length - 1) / 2) * PORT_GAP;
  const changes = data.changes.slice(0, MAX_CHANGES);
  const hidden = data.changes.length - changes.length;

  return (
    <div
      className={cn(
        "relative flex flex-col items-center rounded-xl pb-2 text-center text-foreground",
        selected && "outline-2 outline-offset-3 outline-foreground",
      )}
      style={{ width: NODE_WIDTH }}
    >
      <div className="contents">
        {/* The leads come from behind the machine to its connectors. */}
        <svg
          aria-hidden="true"
          className="absolute top-0 left-0 overflow-visible"
          width={NODE_WIDTH}
          height={STAGE_HEIGHT}
        >
          <Cable d={`M${sides.left + 8} ${AXIS}h${-8 - LEAD}`} />
          {data.type === "RABBITMQ" && (
            <Cable d={`M${sides.right - 8} ${AXIS}h${8 + LEAD}`} />
          )}
          {outgoing.map((port, index) => {
            const drop = dropOf(index);
            const start = drop === 0 ? 8 : 20;
            const middle = (start + LEAD) / 2;
            return (
              <Cable
                key={port.name}
                d={`M${sides.right - start} ${AXIS}c${middle} 0 ${middle} ${drop} ${start + LEAD} ${drop}`}
              />
            );
          })}
        </svg>
        {/* Only the drawing enters with a movement: React Flow measures the ports as soon as they appear. */}
        <Piece
          type={data.type}
          width={PIECE_BOX.width * PIECE_SCALE}
          height={STAGE_HEIGHT}
          className="enter-soft relative shrink-0"
        />

        <Handle
          type="target"
          position={Position.Left}
          isConnectable={isConnectable}
          isConnectableStart={false}
          style={connecting ? undefined : beside("left", sides.left)}
          className={cn(
            HANDLE,
            connecting && "top-0! left-0! size-full! transform-none!",
          )}
        >
          {/* A worker shows the port of its queue here instead: nothing connects to it. */}
          {data.type !== "WORKER" && (
            <span
              className="absolute"
              style={connecting ? beside("left", sides.left) : { inset: 0 }}
            >
              <Connector way="in" />
            </span>
          )}
        </Handle>
        {data.type === "RABBITMQ" && (
          <Handle
            type="target"
            id={READERS_HANDLE}
            position={Position.Right}
            isConnectable={false}
            style={beside("right", sides.right)}
            className={HANDLE}
          >
            <Connector way="out" />
          </Handle>
        )}
        {/* Ports: drag from a connector, or tap it and then the target, to draw an arrow. */}
        {data.ports.map((port) => {
          const reads = readsFromTarget(data.type, port.name);
          const side = reads ? "left" : "right";
          const top = reads ? AXIS : AXIS + dropOf(outgoing.indexOf(port));
          return (
            <Handle
              key={port.name}
              type="source"
              id={port.name}
              position={reads ? Position.Left : Position.Right}
              isConnectable={isConnectable && !port.stale}
              isConnectableStart={isConnectable && !port.stale}
              style={beside(side, sides[side], top)}
              className={cn(HANDLE, port.stale && "stale")}
            >
              <Connector way={reads ? "in" : "out"} loose={!port.used} />
              {/* Only a port with nothing on it needs a name: a used one is explained by its wire. */}
              {!port.used && (
                <span
                  className={cn(
                    "pointer-events-none absolute top-1/2 -translate-y-1/2 type-caption whitespace-nowrap text-muted-foreground",
                    reads ? "right-full mr-3" : "left-full ml-3",
                  )}
                >
                  {port.label}
                </span>
              )}
            </Handle>
          );
        })}
      </div>

      <p
        title={data.name}
        className="max-w-full truncate px-2 text-[17px] leading-6 font-[620] tracking-[-0.01em]"
      >
        {data.name.trim() || "Unnamed"}
      </p>
      {/* A component still called like its type does not say it twice. */}
      {(data.profileLabel || data.name.trim() !== data.templateName) && (
        <p className="type-small whitespace-nowrap text-muted-foreground">
          {data.templateName}
          {data.profileLabel && ` · ${data.profileLabel}`}
        </p>
      )}
      {changes.length > 0 && (
        <ul className="mt-1 max-w-full px-2 font-mono text-[13px] leading-[18px] tabular-nums">
          {changes.map(({ name, text }) => (
            <li
              key={name}
              className={cn(
                "truncate",
                data.issueFields.includes(name) && "text-destructive",
              )}
            >
              {text}
            </li>
          ))}
          {hidden > 0 && (
            <li className="text-muted-foreground">{`${hidden} more`}</li>
          )}
        </ul>
      )}
      <IssueCount errors={data.errorCount} warnings={data.warningCount} />
    </div>
  );
}

// memo: React Flow redraws a node only when its own props change.
export default memo(ComponentNodeView);
