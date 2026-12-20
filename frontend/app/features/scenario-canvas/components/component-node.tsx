import {
  Handle,
  Position,
  useConnection,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { CircleXIcon, TriangleAlertIcon } from "lucide-react";
import { memo } from "react";
import { cn } from "cn";
import { toneText, type StatusView } from "../execution-status";
import type { ComponentNodeData } from "../graph-reducer";
import ComponentIcon from "./component-icon";
import { StatusIcon } from "./status-icon";
import { TrafficLane, type Traffic } from "./traffic-lane";

// A node ready to draw: its data plus the template name and its issues, added by the editor.
export type DisplayedNode = Node<
  ComponentNodeData & {
    templateName: string;
    errorCount: number;
    warningCount: number;
    // Fields with a contract error.
    issueFields: string[];
    // The outgoing ports drawn on the node. "stale" ports are not in the profile any more but still
    // have an arrow, so the arrow stays visible until the user removes it.
    ports: { name: string; label: string; stale: boolean }[];
    // What Docker says about the node while an experiment runs, or null.
    runtime: StatusView | null;
    // The load this node receives, or null when it is not the load's target.
    traffic: Traffic | null;
  },
  "component"
>;

// "1 error", "2 warnings", or nothing for zero.
function count(value: number, noun: string) {
  if (value === 0) return "";
  return value === 1 ? `1 ${noun}` : `${value} ${noun}s`;
}

// The node reads like an instrument: what it is, then its configuration in mono, as DESIGN.md asks for technical data.
function ComponentNodeView({
  data,
  selected,
  isConnectable,
}: NodeProps<DisplayedNode>) {
  const parameters = Object.entries(data.parameters);
  // While an arrow is being drawn, the whole node is the drop target, not only its small handle.
  const connecting = useConnection((connection) => connection.inProgress);
  const failed = data.runtime?.tone === "failed";

  return (
    <div
      data-tone={data.runtime?.tone}
      className={cn(
        "enter-soft relative flex w-56 flex-col gap-2.5 rounded-xl border border-input bg-card p-3 text-card-foreground motion-safe:transition-colors motion-safe:duration-400 motion-safe:ease-out",
        selected && "outline-2 outline-offset-3 outline-foreground",
        // DESIGN.md: a failed node is filled infrared, a starting one has a dashed border.
        failed && "border-transparent bg-failed-fill text-on-failed",
        data.runtime?.tone === "recovering" &&
          "border-[1.5px] border-dashed border-recovering-text",
        // Requests arriving: a soft glow on the side the load enters from.
        data.traffic?.sending &&
          "shadow-[-10px_0_18px_-10px_var(--color-healthy-text)]",
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={isConnectable}
        isConnectableStart={false}
        className={cn(
          "size-3! border-input! bg-card!",
          connecting &&
            "top-0! left-0! size-full! transform-none! rounded-xl! opacity-0!",
        )}
      />
      {data.traffic && <TrafficLane traffic={data.traffic} />}
      {/* Header: the machine, the node's own name and its template. */}
      <div className="-mt-1 flex min-w-0 items-center gap-2.5">
        <ComponentIcon type={data.type} className="-ml-1 h-15 w-17.5" />
        <div className="flex min-w-0 flex-col-reverse">
          <p
            className={cn(
              "truncate type-caption",
              failed ? "text-on-failed" : "text-muted-foreground",
            )}
          >
            {data.templateName}
          </p>
          <p
            title={data.name}
            className="line-clamp-2 font-display text-base leading-[1.15] font-[620] tracking-[-0.015em] [overflow-wrap:anywhere]"
          >
            {data.name.trim() || "Unnamed"}
          </p>
        </div>
      </div>
      {/* Configuration: profile and each parameter. A value with an error turns red. */}
      <dl className="flex flex-col gap-1 rounded-lg bg-background px-2.5 py-2 text-xs leading-4 text-foreground">
        {[["profile", data.profile ?? "—"] as const, ...parameters].map(
          ([name, value]) => (
            <div key={name} className="flex min-w-0 justify-between gap-3">
              <dt className="truncate text-muted-foreground">{name}</dt>
              <dd
                className={cn(
                  "shrink-0 font-mono tabular-nums",
                  data.issueFields.includes(name) && "text-destructive",
                )}
              >
                {value}
              </dd>
            </div>
          ),
        )}
      </dl>
      {/* Outgoing ports: drag from a dot, or tap it and then the target, to draw an arrow. */}
      {data.ports.length > 0 && (
        <ul className="-mr-3 flex flex-col gap-1.5">
          {data.ports.map((port) => (
            <li
              key={port.name}
              className={cn(
                "relative pr-4 text-right type-caption text-muted-foreground",
                port.stale && "text-degraded-text line-through",
              )}
            >
              {port.label}
              <Handle
                type="source"
                id={port.name}
                position={Position.Right}
                isConnectable={isConnectable && !port.stale}
                isConnectableStart={isConnectable && !port.stale}
                className="size-3! border-foreground! bg-card!"
              />
            </li>
          ))}
        </ul>
      )}
      {data.runtime && (
        <p
          className={cn(
            "flex items-center gap-1.5 type-caption font-[520]",
            failed ? "text-on-failed" : toneText[data.runtime.tone],
          )}
        >
          <StatusIcon tone={data.runtime.tone} />
          {data.runtime.label}
        </p>
      )}
      {data.errorCount + data.warningCount > 0 && (
        <p
          className={cn(
            "flex items-center gap-1.5 type-caption font-[520]",
            data.errorCount > 0 ? "text-destructive" : "text-degraded-text",
          )}
        >
          {data.errorCount > 0 ? (
            <CircleXIcon className="size-3.5" aria-hidden />
          ) : (
            <TriangleAlertIcon className="size-3.5" aria-hidden />
          )}
          {[
            count(data.errorCount, "error"),
            count(data.warningCount, "warning"),
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
      )}
    </div>
  );
}

// memo: React Flow redraws a node only when its own props change.
export default memo(ComponentNodeView);
