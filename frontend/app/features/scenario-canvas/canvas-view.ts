import {
  getViewportForBounds,
  useReactFlow,
  useStore,
  useStoreApi,
  type FitViewOptions,
  type Viewport,
} from "@xyflow/react";
import { useCallback, useEffect, type CSSProperties } from "react";
import type { ComponentTypeContractDTO } from "~/features/component-catalogue/model/ComponentTypeContractDTO";
import { LOAD_LEAD, NODE_HEIGHT, NODE_WIDTH } from "./canvas-pieces";
import type { Traffic } from "./components/load-piece";
import { formatProfile } from "./components/component-icon";
import type { DisplayedNode } from "./components/component-node";
import { BOARD, type ComponentNodeData } from "./graph-reducer";
import type { WorkloadDTO } from "./model/WorkloadDTO";

// How far the view zooms in to frame a small scenario, and the room it leaves around it.
const FIT_ZOOM = 1.25;
const FIT_PADDING = "48px";

// The side of a queue its workers read from.
export const READERS_HANDLE = "readers";

// With more nodes than this the board is worth a map.
export const MAP_FROM = 12;

type Extent = [[number, number], [number, number]];

// Where a node can be.
export const BOARD_EXTENT: Extent = [
  [0, 0],
  [BOARD.width, BOARD.height],
];

// Where the view can go: some room around the board, so a graph in its corner can still be centred,
// also on a phone, where the view is tall and far away.
const VIEW_MARGIN = { x: 800, y: 1200 };
export const VIEW_EXTENT: Extent = [
  [-VIEW_MARGIN.x, -VIEW_MARGIN.y],
  [BOARD.width + VIEW_MARGIN.x, BOARD.height + VIEW_MARGIN.y],
];

// Style of the links in the canvas breadcrumb.
export const CRUMB_LINK =
  "active:text-foreground pointer-fine:hover:text-foreground motion-safe:transition-colors";

// React Flow draws its own chrome; its variables take the app's tokens so both themes follow DESIGN.md.
export const FLOW_THEME = {
  "--xy-background-color": "var(--background)",
  "--xy-background-pattern-color":
    "color-mix(in oklch, var(--foreground) 12%, transparent)",
  "--xy-controls-button-background-color": "var(--card)",
  "--xy-controls-button-background-color-hover": "var(--accent)",
  "--xy-controls-button-color": "var(--foreground)",
  "--xy-controls-button-border-color": "var(--border)",
  "--xy-node-boxshadow-selected": "none",
  "--xy-attribution-background-color": "transparent",
  "--xy-minimap-background-color": "var(--card)",
  "--xy-minimap-mask-background-color":
    "color-mix(in oklch, var(--background) 70%, transparent)",
  "--xy-minimap-mask-stroke-color": "var(--foreground)",
  "--xy-minimap-node-stroke-color": "var(--input)",
  "--xy-connectionline-stroke": "var(--foreground)",
} as CSSProperties;

// What the target node draws of the load: the request rate, when the profile has one, and whether
// k6 is sending it right now.
export function toTraffic(workload: WorkloadDTO, sending: boolean): Traffic {
  const rate = workload.parameters.requestsPerSecond ?? null;
  return { label: rate === null ? "load" : `${rate} req/s`, rate, sending };
}

export function profileContractOf(
  type: string,
  profile: string | null,
  contractsByType: Map<string, ComponentTypeContractDTO>,
) {
  if (!profile) return undefined;
  return contractsByType
    .get(type)
    ?.profiles.find((candidate) => candidate.name === profile);
}

// What a node says about its configuration without opening it: its profile, when its type has more than
// one, and only the parameters someone moved from their default.
export function configurationOf(
  { type, profile, parameters }: ComponentNodeData,
  contractsByType: Map<string, ComponentTypeContractDTO>,
) {
  const contract = profileContractOf(type, profile, contractsByType);
  const profiles = contractsByType.get(type)?.profiles ?? [];
  return {
    profileLabel:
      profile && profiles.length > 1 ? formatProfile(profile) : null,
    changes: (contract?.parameters ?? []).flatMap((parameter) => {
      const value = parameters[parameter.name];
      if (value === undefined || value === parameter.defaultValue) return [];
      const unit = parameter.unit ? ` ${parameter.unit}` : "";
      return [
        { name: parameter.name, text: `${parameter.label} ${value}${unit}` },
      ];
    }),
  };
}

// The label a port shows: the contract's, or its name when the profile no longer has it.
export function portLabelOf(
  type: string | undefined,
  profile: string | null | undefined,
  port: string,
  contractsByType: Map<string, ComponentTypeContractDTO>,
) {
  if (!type || !profile) return port;
  return (
    profileContractOf(type, profile, contractsByType)?.ports.find(
      (candidate) => candidate.name === port,
    )?.label ?? port
  );
}

// Outgoing ports drawn on a node, keeping stale ports while an arrow still leaves from them.
export function nodePorts(
  type: string,
  profile: string | null,
  outgoingPorts: string[],
  contractsByType: Map<string, ComponentTypeContractDTO>,
) {
  const ports = (
    profileContractOf(type, profile, contractsByType)?.ports ?? []
  ).map((port) => ({
    name: port.name,
    label: port.label,
    stale: false,
    used: outgoingPorts.includes(port.name),
  }));
  for (const port of outgoingPorts) {
    if (!ports.some((candidate) => candidate.name === port)) {
      ports.push({ name: port, label: port, stale: true, used: true });
    }
  }
  return ports;
}

// Keeps the React Flow viewport inside VIEW_EXTENT across resizes, fitView and keyboard pans.
export function useBoardViewport() {
  const { fitView, getNodes, getViewport, setViewport } = useReactFlow();
  const store = useStoreApi();
  const width = useStore((store) => store.width);
  const height = useStore((store) => store.height);
  const minZoom =
    width && height
      ? Math.max(
          width / (BOARD.width + 2 * VIEW_MARGIN.x),
          height / (BOARD.height + 2 * VIEW_MARGIN.y),
        )
      : 0.25;

  const clampViewport = useCallback(
    (viewport: Viewport): Viewport => {
      if (!width || !height) return viewport;
      const zoom = Math.max(viewport.zoom, minZoom);
      return {
        zoom,
        x: Math.min(
          VIEW_MARGIN.x * zoom,
          Math.max(width - VIEW_EXTENT[1][0] * zoom, viewport.x),
        ),
        y: Math.min(
          VIEW_MARGIN.y * zoom,
          Math.max(height - VIEW_EXTENT[1][1] * zoom, viewport.y),
        ),
      };
    },
    [width, height, minZoom],
  );

  const keepOnBoard = useCallback(() => {
    if (!width || !height) return;
    setViewport(clampViewport(getViewport()));
  }, [width, height, clampViewport, getViewport, setViewport]);
  useEffect(keepOnBoard, [keepOnBoard]);

  // Frames the whole scenario, with the load that stands to the left of its target, or only some nodes.
  const fitToBoard = useCallback(
    async (options?: FitViewOptions) => {
      const nodes = getNodes() as DisplayedNode[];
      const size = store.getState();
      if (options || nodes.length === 0 || !size.width || !size.height) {
        await fitView({ maxZoom: FIT_ZOOM, padding: FIT_PADDING, ...options });
        keepOnBoard();
        return;
      }
      const left = Math.min(
        ...nodes.map(
          ({ position, data }) => position.x - (data.traffic ? LOAD_LEAD : 0),
        ),
      );
      const top = Math.min(...nodes.map(({ position }) => position.y));
      const right = Math.max(...nodes.map(({ position }) => position.x));
      const bottom = Math.max(...nodes.map(({ position }) => position.y));
      await setViewport(
        clampViewport(
          getViewportForBounds(
            {
              x: left,
              y: top,
              width: right + NODE_WIDTH - left,
              height: bottom + NODE_HEIGHT - top,
            },
            size.width,
            size.height,
            minZoom,
            FIT_ZOOM,
            FIT_PADDING,
          ),
        ),
      );
    },
    [fitView, getNodes, setViewport, store, clampViewport, keepOnBoard, minZoom],
  );

  return { minZoom, clampViewport, keepOnBoard, fitToBoard };
}
