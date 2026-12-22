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
import { NODE_HEIGHT, NODE_WIDTH } from "./canvas-pieces";
import { formatProfile } from "./components/component-icon";
import type { DisplayedNode } from "./components/component-node";
import type { LoadNode } from "./components/load-node";
import type { WireEdge } from "./components/wire-edge";
import { BOARD, loadPosition, type ComponentNodeData } from "./graph-reducer";
import type { ValidationIssueDTO } from "./model/ValidationIssueDTO";
import type { WorkloadDTO } from "./model/WorkloadDTO";

// How far the view zooms in to frame a small scenario, and the room it leaves around it.
const FIT_ZOOM = 1.25;
const FIT_PADDING = "48px";

// The side of a queue its workers read from.
export const READERS_HANDLE = "readers";

type Extent = [[number, number], [number, number]];

// Where a node can be.
export const BOARD_EXTENT: Extent = [
  [BOARD.x, BOARD.y],
  [BOARD.x + BOARD.width, BOARD.y + BOARD.height],
];

// Where the view can go: some room around the board, so a graph in its corner can still be centred,
// also on a phone, where the view is tall and far away.
const VIEW_MARGIN = { x: 800, y: 1200 };
export const VIEW_EXTENT: Extent = [
  [BOARD.x - VIEW_MARGIN.x, BOARD.y - VIEW_MARGIN.y],
  [
    BOARD.x + BOARD.width + VIEW_MARGIN.x,
    BOARD.y + BOARD.height + VIEW_MARGIN.y,
  ],
];

// Style of the links in the canvas breadcrumb.
export const CRUMB_LINK =
  "active:text-foreground pointer-fine:hover:text-foreground motion-safe:transition-colors";

// React Flow draws its own chrome; its variables take the app's tokens so both themes follow DESIGN.md.
export const FLOW_THEME = {
  "--xy-background-color": "var(--background)",
  "--xy-background-pattern-color":
    "color-mix(in oklch, var(--foreground) 22%, transparent)",
  "--xy-node-boxshadow-selected": "none",
  "--xy-attribution-background-color": "transparent",
  "--xy-connectionline-stroke": "var(--foreground)",
} as CSSProperties;

// Everything drawn on a canvas: the components and the load.
export type CanvasNode = DisplayedNode | LoadNode;

// The load's id on the canvas, also the one of its cable. A component's is always a UUID.
export const LOAD_ID = "load";

// The request rate of a load, when its profile has one.
export function loadLabel(workload: WorkloadDTO) {
  const rate = workload.parameters.requestsPerSecond;
  return rate === undefined ? "load" : `${rate} req/s`;
}

// The load as the canvas draws it, and the cable to the component that receives it.
export function toLoadNode(
  workload: WorkloadDTO,
  components: DisplayedNode[],
  issues: ValidationIssueDTO[] = [],
): LoadNode {
  const count = (severity: ValidationIssueDTO["severity"]) =>
    issues.filter(
      (issue) =>
        issue.target.kind === "WORKLOAD" && issue.severity === severity,
    ).length;
  const label = loadLabel(workload);
  return {
    id: LOAD_ID,
    type: "load",
    position: loadPosition(workload, components),
    // Without a size React Flow hides a node until it measures it, and this one is built again on each change.
    measured: { width: NODE_WIDTH, height: NODE_HEIGHT },
    ariaLabel: `Load, ${label}`,
    data: {
      label,
      connected: components.some(({ id }) => id === workload.targetKey),
      errorCount: count("ERROR"),
      warningCount: count("WARNING"),
    },
  };
}

export function toLoadEdge(
  workload: WorkloadDTO,
  components: DisplayedNode[],
): WireEdge[] {
  const target = components.find(({ id }) => id === workload.targetKey);
  if (!target) return [];
  return [
    {
      id: LOAD_ID,
      type: "wire",
      source: LOAD_ID,
      target: target.id,
      ariaLabel: `Load sends requests to ${target.data.name}`,
      data: { portLabel: "", reversed: false },
    },
  ];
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

// Keeps the React Flow viewport inside VIEW_EXTENT across resizes, fitView and keyboard pans. The padding is the
// room to leave when framing, for example for what floats over the canvas.
export function useBoardViewport(
  padding: FitViewOptions["padding"] = FIT_PADDING,
) {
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
          -VIEW_EXTENT[0][0] * zoom,
          Math.max(width - VIEW_EXTENT[1][0] * zoom, viewport.x),
        ),
        y: Math.min(
          -VIEW_EXTENT[0][1] * zoom,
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

  // Moves the view to a point of the board, as near as it was.
  const centreOn = useCallback(
    ({ x, y }: { x: number; y: number }) => {
      const { zoom } = getViewport();
      void setViewport(
        clampViewport({
          zoom,
          x: width / 2 - x * zoom,
          y: height / 2 - y * zoom,
        }),
      );
    },
    [width, height, clampViewport, getViewport, setViewport],
  );

  // Frames the whole scenario, or only some nodes.
  const fitToBoard = useCallback(
    async (options?: FitViewOptions) => {
      const nodes = getNodes();
      const size = store.getState();
      if (options || nodes.length === 0 || !size.width || !size.height) {
        await fitView({ maxZoom: FIT_ZOOM, padding, ...options });
        keepOnBoard();
        return;
      }
      const left = Math.min(...nodes.map(({ position }) => position.x));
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
            padding,
          ),
        ),
      );
    },
    [
      fitView,
      getNodes,
      setViewport,
      store,
      clampViewport,
      keepOnBoard,
      minZoom,
      padding,
    ],
  );

  return { minZoom, clampViewport, keepOnBoard, centreOn, fitToBoard };
}
