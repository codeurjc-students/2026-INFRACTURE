import {
  useReactFlow,
  useStore,
  type FitViewOptions,
  type Viewport,
} from "@xyflow/react";
import { useCallback, useEffect, type CSSProperties } from "react";
import type { ComponentTypeContractDTO } from "~/features/component-catalogue/model/ComponentTypeContractDTO";
import { BOARD } from "./graph-reducer";
import type { WorkloadDTO } from "./model/WorkloadDTO";
import type { Traffic } from "./components/traffic-lane";

// How the view frames the nodes: never zoomed in past 100%, and leaving the bottom band
// free for the minimap on screens wider than a phone.
export const FIT_VIEW: FitViewOptions = {
  maxZoom: 1,
  padding:
    typeof window !== "undefined" &&
    window.matchMedia?.("(min-width: 640px)").matches
      ? { top: "48px", left: "64px", right: "48px", bottom: "190px" }
      : "24px",
};

type Extent = [[number, number], [number, number]];

// Where a node can be.
export const BOARD_EXTENT: Extent = [
  [0, 0],
  [BOARD.width, BOARD.height],
];

// Where the view can go: some room around the board, so a graph in its corner can still be centred.
const VIEW_MARGIN = { x: 800, y: 600 };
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
    "color-mix(in oklch, var(--foreground) 18%, transparent)",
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
  "--xy-edge-stroke": "var(--muted-foreground)",
  "--xy-edge-stroke-selected": "var(--foreground)",
  "--xy-edge-label-background-color": "var(--background)",
  "--xy-edge-label-color": "var(--muted-foreground)",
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
  ).map((port) => ({ name: port.name, label: port.label, stale: false }));
  for (const port of outgoingPorts) {
    if (!ports.some((candidate) => candidate.name === port)) {
      ports.push({ name: port, label: port, stale: true });
    }
  }
  return ports;
}

// Keeps the React Flow viewport inside VIEW_EXTENT across resizes, fitView and keyboard pans.
export function useBoardViewport() {
  const { fitView, getViewport, setViewport } = useReactFlow();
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

  const fitToBoard = useCallback(
    async (options?: FitViewOptions) => {
      await fitView({ ...FIT_VIEW, ...options });
      keepOnBoard();
    },
    [fitView, keepOnBoard],
  );

  return { minZoom, clampViewport, keepOnBoard, fitToBoard };
}
