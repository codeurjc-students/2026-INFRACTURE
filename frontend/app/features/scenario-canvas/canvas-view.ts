import {
  useReactFlow,
  useStore,
  type FitViewOptions,
  type Viewport,
} from "@xyflow/react";
import { useCallback, useEffect, type CSSProperties } from "react";
import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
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

// One area for both panning and dragging: whatever is visible is somewhere a node can go.
export const BOARD_EXTENT: [[number, number], [number, number]] = [
  [0, 0],
  [BOARD.width, BOARD.height],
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
  templateKey: string,
  profile: string | null,
  templatesByKey: Map<string, ComponentTemplateDTO>,
) {
  if (!profile) return undefined;
  return templatesByKey
    .get(templateKey)
    ?.contract.profiles.find((candidate) => candidate.name === profile);
}

// The label a port shows: the contract's, or its name when the profile no longer has it.
export function portLabelOf(
  templateKey: string | undefined,
  profile: string | null | undefined,
  port: string,
  templatesByKey: Map<string, ComponentTemplateDTO>,
) {
  if (!templateKey || !profile) return port;
  return (
    profileContractOf(templateKey, profile, templatesByKey)?.ports.find(
      (candidate) => candidate.name === port,
    )?.label ?? port
  );
}

// Outgoing ports drawn on a node, keeping stale ports while an arrow still leaves from them.
export function nodePorts(
  templateKey: string,
  profile: string | null,
  outgoingPorts: string[],
  templatesByKey: Map<string, ComponentTemplateDTO>,
) {
  const ports = (
    profileContractOf(templateKey, profile, templatesByKey)?.ports ?? []
  ).map((port) => ({ name: port.name, label: port.label, stale: false }));
  for (const port of outgoingPorts) {
    if (!ports.some((candidate) => candidate.name === port)) {
      ports.push({ name: port, label: port, stale: true });
    }
  }
  return ports;
}

// Keeps the React Flow viewport inside the board bounds across resizes, fitView and keyboard pans.
export function useBoardViewport() {
  const { fitView, getViewport, setViewport } = useReactFlow();
  const width = useStore((store) => store.width);
  const height = useStore((store) => store.height);
  const minZoom =
    width && height
      ? Math.max(width / BOARD.width, height / BOARD.height)
      : 0.25;

  const clampViewport = useCallback(
    (viewport: Viewport): Viewport => {
      if (!width || !height) return viewport;
      const zoom = Math.max(viewport.zoom, minZoom);
      return {
        zoom,
        x: Math.min(0, Math.max(width - BOARD.width * zoom, viewport.x)),
        y: Math.min(0, Math.max(height - BOARD.height * zoom, viewport.y)),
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
